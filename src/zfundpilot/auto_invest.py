"""定投计划自动执行模块。

核心功能：
- 创建/修改/删除/查询定投计划
- 计算下一次执行日期
- 执行定投（创建买入交易）
- 批量执行所有到期计划
"""

from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
import threading
from datetime import datetime, timedelta
from typing import Any

from . import analysis, config, db, fetch_fund
from .models import ACTION_BUY, Transaction
from .us_calendar import is_us_market_holiday, is_us_trading_day

logger = logging.getLogger(__name__)
CADENCES = ("daily", "week", "biweek", "month")

# 计划级手续费策略：
#   auto —— 按基金公开申购费率分档计算（历史行为，默认）
#   free —— 免手续费（定投卡券场景）：fee 固定 0、执行时不抓费率，
#           并给流水打 fee_locked=1 防止净值回填重算。
FEE_MODES = ("auto", "free")
DEFAULT_FEE_MODE = "auto"

# ak.fund_purchase_em 的「申购状态」中不可定投的取值
_SUSPENDED_STATUSES = ("暂停申购", "封闭期")

_execute_lock = threading.Lock()


def _is_qdii_fund_conn(
        conn: sqlite3.Connection, fund_code: str) -> bool:
    """判断基金是否为 QDII（海外）基金，需跳过美股休市日。

    口径与 risk.py / config.EQUITY_LIKE_TYPES 一致：fund_type == "QDII"。
    基金不在库中或类型未知时返回 False，不影响国内基金定投。
    """
    fund = db.get_fund_conn(conn, fund_code)
    return fund is not None and fund.fund_type == "QDII"


def _is_qdii_fund(fund_code: str) -> bool:
    """自开只读连接的薄包装（web 路径用）。

    走非连接感知的 ``db.get_fund``（自开只读连接），与现有 mock 测试兼容；
    web 路径不在 ``BEGIN IMMEDIATE`` 事务内，自开连接安全。连接感知版本
    ``_is_qdii_fund_conn`` 仅供 ``approve_proposal`` 事务内复用。
    """
    fund = db.get_fund(fund_code)
    return fund is not None and fund.fund_type == "QDII"


def _check_purchasable_fund(
        fund: Any | None, amount: float) -> tuple[bool, str, dict]:
    """纯函数：按基金状态判断是否可定投（不读库、不联网）。"""
    if fund is None:
        return True, "", {}
    status = fund.purchase_status if isinstance(fund.purchase_status, str) else ""
    status = status.strip()
    daily_limit = fund.daily_limit if isinstance(fund.daily_limit, (int, float)) else 0.0
    min_purchase = (
        fund.min_purchase if isinstance(fund.min_purchase, (int, float)) else 0.0
    )
    if status in _SUSPENDED_STATUSES:
        return False, "suspended", {"purchase_status": status}
    if daily_limit > 0 and amount > daily_limit:
        return False, "limit_exceeded", {
            "daily_limit": daily_limit, "amount": amount,
        }
    if min_purchase > 0 and amount < min_purchase:
        return False, "below_minimum", {
            "min_purchase": min_purchase, "amount": amount,
        }
    return True, "", {}


def _check_purchasable(fund_code: str, amount: float) -> tuple[bool, str, dict]:
    """检查基金当前是否可定投（申购状态 / 限购额度 / 购买起点）。

    返回 (ok, reason_code, detail)。ok=True 表示可执行。
    reason_code: "" / "suspended" / "limit_exceeded" / "below_minimum"

    数据来自 funds 表（由 fetch_fund.refresh_purchase_status 每日刷新）。
    基金不在库或状态未知时放行，避免误伤。
    """
    return _check_purchasable_fund(db.get_fund(fund_code), amount)


def _check_purchasable_conn(
        conn: sqlite3.Connection, fund_code: str,
        amount: float) -> tuple[bool, str, dict]:
    """连接感知版本：供 ``approve_proposal`` 的写事务内复用。"""
    return _check_purchasable_fund(db.get_fund_conn(conn, fund_code), amount)


def _next_trading_day_conn(
        conn: sqlite3.Connection, fund_code: str, from_date: str) -> str:
    """从 from_date 起找下一个可定投交易日（连接感知）。

    跳过周末（所有基金）、国内法定节假日/调休（A 股交易日历，所有基金）
    和美股休市日（仅 QDII 基金）。
    有净值数据时用净值数据推断实际交易日（覆盖中国法定节假日跳空）；
    无净值数据（将来日期）至少跳过周末 + 交易日历节假日 + 美股休市日。

    QDII 基金在美股休市日仍可能发布持平净值，因此不能仅凭净值存在与否判断
    美股是否开市，必须用独立的美国市场日历校验。
    """
    d = datetime.strptime(from_date, "%Y-%m-%d").date()
    qdii = _is_qdii_fund_conn(conn, fund_code)
    for _ in range(20):
        if d.weekday() >= 5:  # 周末
            d += timedelta(days=1)
            continue
        if not db.is_trading_day_conn(conn, d.isoformat()):  # 国内法定节假日/调休
            d += timedelta(days=1)
            continue
        if qdii and is_us_market_holiday(d):  # QDII 跳美股休市
            d += timedelta(days=1)
            continue
        # d 是候选可投日；查净值推断实际交易日（覆盖中国节假日跳空）
        nav = db.get_nav_on_or_after_conn(conn, fund_code, d.isoformat())
        if nav and nav["date"] == d.isoformat():
            return nav["date"]  # 命中当日净值 → 真实交易日
        if nav and nav["date"] > d.isoformat():
            # 中国节假日跳空：跳到净值日并重新校验（净值日可能落在美股休市日）
            d = datetime.strptime(nav["date"], "%Y-%m-%d").date()
            continue
        # 无净值数据（将来日期）→ d 即为预测交易日
        return d.isoformat()
    return d.isoformat()


def _next_trading_day(fund_code: str, from_date: str) -> str:
    """从 from_date 起找下一个可定投交易日（web 路径，自开只读连接）。

    与 ``_next_trading_day_conn`` 口径完全一致，但走非连接感知的 db 函数
    （``db.is_trading_day``/``db.get_nav_on_or_after``/``_is_qdii_fund``），
    保持与现有 mock 测试兼容。连接感知版本 ``_next_trading_day_conn`` 仅供
    ``approve_proposal`` 的 ``BEGIN IMMEDIATE`` 事务内复用。
    """
    d = datetime.strptime(from_date, "%Y-%m-%d").date()
    qdii = _is_qdii_fund(fund_code)
    for _ in range(20):
        if d.weekday() >= 5:  # 周末
            d += timedelta(days=1)
            continue
        if not db.is_trading_day(d.isoformat()):  # 国内法定节假日/调休
            d += timedelta(days=1)
            continue
        if qdii and is_us_market_holiday(d):  # QDII 跳美股休市
            d += timedelta(days=1)
            continue
        # d 是候选可投日；查净值推断实际交易日（覆盖中国节假日跳空）
        nav = db.get_nav_on_or_after(fund_code, d.isoformat())
        if nav and nav["date"] == d.isoformat():
            return nav["date"]  # 命中当日净值 → 真实交易日
        if nav and nav["date"] > d.isoformat():
            # 中国节假日跳空：跳到净值日并重新校验（净值日可能落在美股休市日）
            d = datetime.strptime(nav["date"], "%Y-%m-%d").date()
            continue
        # 无净值数据（将来日期）→ d 即为预测交易日
        return d.isoformat()
    return d.isoformat()


def _next_weekday(from_date: str, target_dow: int) -> str:
    """从 from_date 起找到下一个 target_dow（0=周一..6=周日）。"""
    d = datetime.strptime(from_date, "%Y-%m-%d").date()
    diff = (target_dow - d.weekday()) % 7
    if diff == 0:
        diff = 7
    return (d + timedelta(days=diff)).isoformat()


def _biweek_reanchor(next_date: str, dow: int, last_run: str | None) -> str:
    """biweek 重锚：next_date 距 last_run 不足 14 天时，推迟到不早于
    last_run+14 的第一个 dow。

    last_run+14 恰好落在 dow 当天时直接取该日——``_next_weekday`` 语义是
    「严格晚于」（diff==0 强制 +7），若仍走它会把双周静默拉长成 21 天。
    last_run 为空（首次执行前）或间隔已 >=14 天时不重锚。
    """
    if not last_run:
        return next_date
    gap = (datetime.strptime(next_date, "%Y-%m-%d") -
           datetime.strptime(last_run, "%Y-%m-%d")).days
    if gap >= 14:
        return next_date
    d = (datetime.strptime(last_run, "%Y-%m-%d") + timedelta(days=14)).date()
    if d.weekday() == dow:
        return d.isoformat()
    return _next_weekday(d.isoformat(), dow)


def _next_month_day(from_date: str, target_day: int) -> str:
    """target_day 的下一个日期。当月未到用当月，已过用下月，超限取月末。"""
    d = datetime.strptime(from_date, "%Y-%m-%d").date()
    from calendar import monthrange
    # 当月 target_day 还没到 → 用当月
    max_day_this = monthrange(d.year, d.month)[1]
    target_this = min(target_day, max_day_this)
    if d.day < target_this:
        return f"{d.year:04d}-{d.month:02d}-{target_this:02d}"
    # 已过 → 下月
    year = d.year + (d.month // 12)
    month = (d.month % 12) + 1
    max_day = monthrange(year, month)[1]
    return f"{year:04d}-{month:02d}-{min(target_day, max_day):02d}"


def calculate_next_run_conn(
        conn: sqlite3.Connection, plan: dict,
        from_date: str | None = None) -> str | None:
    """连接感知版本：在 BEGIN IMMEDIATE 事务内复用传入连接。

    口径与 ``calculate_next_run`` 完全一致（遇非交易日顺延到下一个有净值
    数据的交易日；from_date 缺省取 max(next_run, today)，跳过停机期间错过的
    期数）。
    """
    if from_date is None:
        today = datetime.now(config.TIMEZONE).strftime("%Y-%m-%d")
        from_date = max(plan.get("next_run") or today, today)
    fund_code = plan["fund_code"]
    cadence = plan["cadence"]

    if cadence == "daily":
        d = datetime.strptime(from_date, "%Y-%m-%d").date() + timedelta(days=1)
        return _next_trading_day_conn(conn, fund_code, d.isoformat())

    if cadence in ("week", "biweek"):
        dow = plan.get("day_of_week")
        if dow is None:
            return None
        next_date = _next_weekday(from_date, dow)
        if cadence == "biweek":
            next_date = _biweek_reanchor(next_date, dow, plan.get("last_run"))
        return _next_trading_day_conn(conn, fund_code, next_date)

    if cadence == "month":
        dom = plan.get("day_of_month")
        if dom is None:
            return None
        next_date = _next_month_day(from_date, dom)
        return _next_trading_day_conn(conn, fund_code, next_date)

    return None


def calculate_next_run(plan: dict, from_date: str | None = None) -> str | None:
    """计算定投计划的下次执行日期（web 路径，自开只读连接）。

    遇非交易日顺延到下一个有净值数据的交易日。
    from_date 缺省时取 max(next_run, today)，跳过停机期间错过的期数。
    口径与 ``calculate_next_run_conn`` 完全一致，但走非连接感知的
    ``_next_trading_day``，保持与现有 mock 测试兼容；连接感知版本
    ``calculate_next_run_conn`` 仅供 ``approve_proposal`` 的 ``BEGIN
    IMMEDIATE`` 事务内复用。
    """
    if from_date is None:
        today = datetime.now(config.TIMEZONE).strftime("%Y-%m-%d")
        from_date = max(plan.get("next_run") or today, today)
    fund_code = plan["fund_code"]
    cadence = plan["cadence"]

    if cadence == "daily":
        d = datetime.strptime(from_date, "%Y-%m-%d").date() + timedelta(days=1)
        return _next_trading_day(fund_code, d.isoformat())

    if cadence in ("week", "biweek"):
        dow = plan.get("day_of_week")
        if dow is None:
            return None
        next_date = _next_weekday(from_date, dow)
        if cadence == "biweek":
            next_date = _biweek_reanchor(next_date, dow, plan.get("last_run"))
        return _next_trading_day(fund_code, next_date)

    if cadence == "month":
        dom = plan.get("day_of_month")
        if dom is None:
            return None
        next_date = _next_month_day(from_date, dom)
        return _next_trading_day(fund_code, next_date)

    return None


def plan_row_digest(row: dict | sqlite3.Row) -> str:
    """对定投计划行的**配置字段**做规范 SHA-256 摘要（F5 版本前置条件）。

    与 ``transaction_row_digest`` 的口径差异是刻意的：``next_run`` /
    ``last_run`` / ``last_tx_id`` 是调度器簿记字段，每次定投执行都会推进；
    若入摘要，对启用中的计划，任何待审 update/toggle/delete 都会在下一次
    执行后失配，功能不可用。配置摘要保证「人改配置（含启停）→ 失配冲突；
    调度器自推进 → 不失配」。
    """
    if isinstance(row, sqlite3.Row):
        row = dict(row)
    payload = {
        "fund_code": row.get("fund_code") or "",
        "amount": round(float(row.get("amount") or 0.0), 4),
        "cadence": row.get("cadence") or "",
        "day_of_week": row.get("day_of_week"),
        "day_of_month": row.get("day_of_month"),
        "channel": row.get("channel") or "",
        "note": row.get("note") or "",
        "enabled": 1 if row.get("enabled") else 0,
        "fee_mode": row.get("fee_mode") or DEFAULT_FEE_MODE,
    }
    canonical = json.dumps(
        payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def execute_plan(plan: dict, manual: bool = False, *,
                 audit: dict[str, Any] | None = None) -> dict[str, Any]:
    """执行一次定投计划。

    创建一笔买入交易（nav=NULL，等 T+1 回填），
    更新计划的 last_run / last_tx_id。流水与簿记在同一写事务内原子提交，
    任一步失败整体回滚，不会留下「已买入但未推进」的中间态。
    手动执行（manual=True）时不更新 next_run。

    幂等保护：加锁后重新拉取 plan，检查 last_run == today 则跳过，
    防止定时+手动或双击导致重复买入交易。

    ``audit`` 传入 ``{"ip": ..., "username": ...}`` 时，执行事实审计
    （``auto_invest_execute``，detail 带 plan_id/tx_id）与流水/簿记同事务
    提交，避免「已买入但审计缺失」让历史补记防重失效；不传则不写审计
    （由调用方自行记录，兼容旧行为）。

    返回执行结果 dict。
    """
    with _execute_lock:
        fresh = db.get_auto_invest_plan(plan["id"])
        if not fresh:
            raise ValueError(f"定投计划 {plan['id']} 不存在")

        now = datetime.now(config.TIMEZONE)
        today = now.strftime("%Y-%m-%d")

        if fresh.get("last_run") == today:
            return {
                "ok": False,
                "skipped": True,
                "reason": "今日已执行",
                "tx_id": fresh.get("last_tx_id"),
                "fund_code": fresh["fund_code"],
                "amount": fresh["amount"],
                "date": today,
            }

        fund_code = fresh["fund_code"]
        amount = fresh["amount"]
        channel = fresh.get("channel", "")
        note = fresh.get("note", "定投")
        is_after_three = now.hour >= config.T1_CUTOFF_HOUR

        # 可投性校验：暂停申购/封闭期、超限购额度、低于购买起点
        purchasable, reason_code, detail = _check_purchasable(fund_code, amount)
        warnings: list[str] = []
        if not purchasable:
            if manual:
                warnings.append(reason_code)  # 手动执行放行，仅告警
            else:
                return {
                    "ok": False,
                    "skipped": True,
                    "skip_code": reason_code,
                    "reason": reason_code,
                    "detail": detail,
                    "fund_code": fund_code,
                    "amount": amount,
                    "date": today,
                }

        fee_mode = fresh.get("fee_mode") or DEFAULT_FEE_MODE
        if fee_mode == "free":
            # 免手续费（定投卡券）：不抓费率，锁定 fee=0 供净值回填跳过重算。
            fee = 0.0
            fee_locked = True
        else:
            fee = fetch_fund.calc_purchase_fee(fund_code, amount).fee
            fee_locked = False

        tx = Transaction(
            fund_code=fund_code,
            action=ACTION_BUY,
            date=today,
            amount=amount,
            shares=None,
            nav=None,
            fee=fee,
            fee_locked=fee_locked,
            channel=channel,
            note=note,
            is_t1=is_after_three,
        )
        update_fields: dict[str, Any] = {"last_run": today}
        if not manual:
            fresh["last_run"] = today
            # 先算 next_run（自开只读连接，不占写锁），再进写事务。
            update_fields["next_run"] = calculate_next_run(fresh)

        # 买入流水 + 计划簿记 + 执行审计单事务原子提交：若先落流水再更新计划，
        # 中途失败（写锁超时/磁盘错误/崩溃）会留下 next_run<=today 且
        # last_run!=today 的中间态，调度器下次会再次选中该计划重复买入；
        # 手动 500 后重试同理。审计同事务确保「已买入必有执行事实」，
        # 历史补记防重（_executed_plan_trade_exists）不会因审计缺失而放行。
        tx.normalize()
        with db.get_connection(write=True) as conn:
            tx_id = db.insert_transaction(conn, tx)
            update_fields["last_tx_id"] = tx_id
            db.update_auto_invest_plan_conn(conn, plan["id"], **update_fields)
            if audit is not None:
                db.log_audit(
                    "auto_invest_execute", ip=audit.get("ip"),
                    username=audit.get("username"),
                    detail={"plan_id": plan["id"], "fund_code": fund_code,
                            "amount": amount, "tx_id": tx_id},
                    conn=conn)
        analysis.clear_analysis_cache()

        return {
            "ok": True,
            "tx_id": tx_id,
            "fund_code": fund_code,
            "amount": amount,
            "fee": fee,
            "fee_locked": fee_locked,
            "date": today,
            "after_three": is_after_three,
            "warnings": warnings,
        }


def run_all_due() -> list[dict[str, Any]]:
    """检查并执行所有到期的定投计划。

    QDII 基金在美股休市日（即使是中国工作日）跳过执行，不建仓、不更新
    next_run，次日 09:00 自动重试（天然顺延）。所有基金遇周末亦跳过。
    手动执行（/execute 端点）不受此限制。

    返回执行结果列表。
    """
    today = datetime.now(config.TIMEZONE).strftime("%Y-%m-%d")
    today_d = datetime.now(config.TIMEZONE).date()
    plans = db.get_due_auto_invest_plans(today)
    results: list[dict[str, Any]] = []
    for p in plans:
        try:
            # 可投性校验：周末或（QDII 且美股休市）→ 跳过，不建仓不更新 next_run
            if today_d.weekday() >= 5:
                results.append({
                    "plan_id": p["id"], "fund_code": p["fund_code"],
                    "status": "holiday", "reason": "周末",
                    "date": today,
                })
                logger.info("[auto_invest] plan#%d %s 周末跳过", p["id"], p["fund_code"])
                continue
            if not db.is_trading_day(today):  # 国内法定节假日/调休
                results.append({
                    "plan_id": p["id"], "fund_code": p["fund_code"],
                    "status": "holiday", "reason": "非交易日",
                    "date": today,
                })
                logger.info("[auto_invest] plan#%d %s 非交易日跳过", p["id"], p["fund_code"])
                continue
            if _is_qdii_fund(p["fund_code"]) and not is_us_trading_day(today_d):
                results.append({
                    "plan_id": p["id"], "fund_code": p["fund_code"],
                    "status": "holiday", "reason": "美股休市",
                    "date": today,
                })
                logger.info("[auto_invest] plan#%d %s 美股休市跳过", p["id"], p["fund_code"])
                continue
            result = execute_plan(p, manual=False,
                                  audit={"ip": None, "username": None})
            result["plan_id"] = p["id"]
            if result.get("skipped"):
                skip_code = result.get("skip_code")
                result["status"] = skip_code or "skipped"
                if skip_code:
                    logger.info(
                        "[auto_invest] plan#%d %s 不可申购跳过(%s), 详情 %s",
                        p["id"], p["fund_code"], skip_code, result.get("detail"),
                    )
                else:
                    logger.info("[auto_invest] plan#%d %s 今日已执行, 跳过",
                                p["id"], p["fund_code"])
            else:
                result["status"] = "success"
                logger.info("[auto_invest] 执行定投 plan#%d %s 金额 %.2f",
                            p["id"], p["fund_code"], p["amount"])
        except Exception as exc:
            logger.exception("[auto_invest] 定投执行失败 plan#%d", p["id"])
            result = {
                "plan_id": p["id"],
                "fund_code": p["fund_code"],
                "status": "error",
                "error": str(exc),
            }
        results.append(result)
    return results
