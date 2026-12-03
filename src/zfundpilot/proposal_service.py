"""账本操作提案服务（Agent 提案 + 网页确认 + 服务端执行）。

E 阶段先开放 ``add_transaction`` 一种操作：Agent 只能创建待审批提案，管理员在
网页确认后由服务端在同一 SQLite 事务内完成状态迁移、业务写入与审计；Agent
token 永远拿不到直接写账本或通用执行入口。

状态机::

    pending ──approve──> succeeded
       │  │  │
       │  │  └─reject──> rejected
       │  └────cancel──> cancelled
       └───────expire──> expired
   审批失败: pending ──> failed | conflict

- 提案默认 7 天过期；过期后不可审批。
- 创建使用 Idempotency-Key，同键同参返回原提案，同键异参返回 409。
- 审批使用 ``BEGIN IMMEDIATE`` + 状态复读，保证并发下只成功一次。
- 执行前重新校验实例认证、写开关、创建者 token 与业务规则；执行不联网。
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from . import agent_tokens, analysis, auto_invest, config, db, fetch_fund, notification_service
from .models import Transaction
from .transaction_service import (
    _DIGEST_RE,
    ACTION_LABELS,
    AMOUNT_TOLERANCE,
    CONTRACT_VERSION,
    DATE_RE,
    FUND_CODE_RE,
    _duplicate_in_ledger,
    _duplicate_pending_proposal,
    _number,
    _parse_pending_rows,
    _pending_proposal_rows,
    _same_number,
    build_conversion_legs,
    transaction_row_digest,
    validate_add_conversion_params,
    validate_add_transaction_params,
    validate_delete_conversion_params,
    validate_delete_transaction_params,
    validate_idempotency_key,
    validate_update_transaction_params,
)
from .transaction_service import (
    TransactionValidationError as ProposalValidationError,
)
from .transaction_service import (
    clean_text as _clean_text,
)

OPERATION_ADD_TRANSACTION = "add_transaction"
OPERATION_UPDATE_TRANSACTION = "update_transaction"
OPERATION_DELETE_TRANSACTION = "delete_transaction"
OPERATION_ADD_CONVERSION = "add_conversion"
OPERATION_DELETE_CONVERSION = "delete_conversion"
OPERATION_BATCH_IMPORT = "batch_import"
# F5：定投计划维护。计划操作永不写 transactions 表，也不触发调度器执行；
# 启停必须走显式 toggle_plan（不得藏在 create/update 的普通参数中）。
OPERATION_CREATE_PLAN = "create_plan"
OPERATION_UPDATE_PLAN = "update_plan"
OPERATION_TOGGLE_PLAN = "toggle_plan"
OPERATION_DELETE_PLAN = "delete_plan"
PLAN_OPERATIONS = frozenset({
    OPERATION_CREATE_PLAN,
    OPERATION_UPDATE_PLAN,
    OPERATION_TOGGLE_PLAN,
    OPERATION_DELETE_PLAN,
})
# F6.1：提醒处理。只推进提醒状态机（pending → confirmed/ignored），
# 不写 transactions 表，也不支持 pending 回滚（人工走网页更正）。
OPERATION_RESOLVE_ALERT = "resolve_alert"
# F6.2：交易回填。只补 nav/shares/amount/fee 四字段；分红行（nav 为每份分红
# 金额而非净值）直接拒绝。仅接受显式 tx_ids，不做「回填全部」。
OPERATION_BACKFILL_TRANSACTION_NAVS = "backfill_transaction_navs"
# F6.3：定投手动执行。生成一笔买入流水并推进计划簿记（last_run/last_tx_id），
# 不重算 next_run、不触发调度器；创建期快照费率/is_t1，审批零联网。
OPERATION_EXECUTE_PLAN = "execute_plan"
ALLOWED_OPERATIONS = frozenset({
    OPERATION_ADD_TRANSACTION,
    OPERATION_UPDATE_TRANSACTION,
    OPERATION_DELETE_TRANSACTION,
    OPERATION_ADD_CONVERSION,
    OPERATION_DELETE_CONVERSION,
    OPERATION_BATCH_IMPORT,
    *PLAN_OPERATIONS,
    OPERATION_RESOLVE_ALERT,
    OPERATION_BACKFILL_TRANSACTION_NAVS,
    OPERATION_EXECUTE_PLAN,
})
OPERATION_LABELS = {
    OPERATION_ADD_TRANSACTION: "新增交易",
    OPERATION_UPDATE_TRANSACTION: "修改交易",
    OPERATION_DELETE_TRANSACTION: "删除交易",
    OPERATION_ADD_CONVERSION: "基金转换",
    OPERATION_DELETE_CONVERSION: "删除转换",
    OPERATION_BATCH_IMPORT: "批量导入",
    OPERATION_CREATE_PLAN: "创建定投",
    OPERATION_UPDATE_PLAN: "修改定投",
    OPERATION_TOGGLE_PLAN: "启停定投",
    OPERATION_DELETE_PLAN: "删除定投",
    OPERATION_RESOLVE_ALERT: "处理提醒",
    OPERATION_BACKFILL_TRANSACTION_NAVS: "回填净值",
    OPERATION_EXECUTE_PLAN: "手动执行定投",
}

# 计划展示标签（summary_json 与既有中文标题口径一致）。
CADENCE_LABELS = {
    "daily": "每日",
    "week": "每周",
    "biweek": "每两周",
    "month": "每月",
}
_WEEKDAY_CHARS = "一二三四五六日"  # day_of_week 0=周一
# 计划级手续费策略展示标签（与 auto_invest.FEE_MODES 对应）。
FEE_MODE_LABELS = {
    "auto": "自动费率",
    "free": "免手续费",
}
PLAN_CONFIG_FIELDS = (
    "fund_code", "amount", "cadence", "day_of_week", "day_of_month",
    "channel", "note", "fee_mode",
)

PROPOSAL_TTL_DAYS = 7
PROPOSAL_PURGE_DAYS = 30
MAX_PENDING_PER_OWNER = 20
REASON_MAX_LEN = 500
MAX_BATCH_ITEMS = 50

STATUS_PENDING = "pending"
STATUS_SUCCEEDED = "succeeded"
STATUS_FAILED = "failed"
STATUS_CONFLICT = "conflict"
STATUS_REJECTED = "rejected"
STATUS_CANCELLED = "cancelled"
STATUS_EXPIRED = "expired"

TERMINAL_STATUSES = frozenset({
    STATUS_SUCCEEDED, STATUS_FAILED, STATUS_CONFLICT,
    STATUS_REJECTED, STATUS_CANCELLED, STATUS_EXPIRED,
})

# 提案 scope 与操作类型的对应关系：服务端同时校验，不接受任意操作。
# 账本提案复用 transactions:propose（提议，非执行），不扩大 F0 直记 scope；
# 定投计划提案使用独立的 plans:propose（F5），与账本授权可分离签发。
OPERATION_SCOPE = {
    OPERATION_ADD_TRANSACTION: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_UPDATE_TRANSACTION: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_DELETE_TRANSACTION: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_ADD_CONVERSION: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_DELETE_CONVERSION: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_BATCH_IMPORT: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_CREATE_PLAN: agent_tokens.SCOPE_PLANS_PROPOSE,
    OPERATION_UPDATE_PLAN: agent_tokens.SCOPE_PLANS_PROPOSE,
    OPERATION_TOGGLE_PLAN: agent_tokens.SCOPE_PLANS_PROPOSE,
    OPERATION_DELETE_PLAN: agent_tokens.SCOPE_PLANS_PROPOSE,
    OPERATION_RESOLVE_ALERT: agent_tokens.SCOPE_ALERTS_PROPOSE,
    # F6.2 回填与 F6.3 手动执行都写账本，复用 transactions:propose。
    OPERATION_BACKFILL_TRANSACTION_NAVS: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
    OPERATION_EXECUTE_PLAN: agent_tokens.SCOPE_TRANSACTIONS_PROPOSE,
}


@dataclass(frozen=True)
class Principal:
    """提案主体：当前仅 Agent token 可创建提案。"""

    kind: str
    id: str
    display: str

    def __post_init__(self) -> None:
        if self.kind != "agent_token":
            raise ValueError(f"提案主体类型不受支持：{self.kind}")
        if not self.id:
            raise ValueError("提案主体缺少 id")


@dataclass(frozen=True)
class ProposalResult:
    http_status: int
    code: str
    message: str
    data: dict = field(default_factory=dict)
    replayed: bool = False

    @property
    def ok(self) -> bool:
        return self.http_status < 400


def _now() -> datetime:
    return datetime.now(config.TIMEZONE)


def _expired(expires_at: str | None, now: datetime) -> bool:
    if not expires_at:
        return False
    try:
        return datetime.fromisoformat(expires_at) <= now
    except (TypeError, ValueError):
        return True


def _key_hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _canonical(payload: dict) -> str:
    return json.dumps(
        payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


# ---------------------------------------------------------------------------
# 输入校验与规范化（交易参数校验统一由 transaction_service 提供）
# ---------------------------------------------------------------------------
def validate_proposal_id(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ProposalValidationError("proposal_id", "proposal_id 必须是正整数")
    return value


def _digest(operation_type: str, params: dict) -> str:
    canonical = _canonical({
        "contract": CONTRACT_VERSION,
        "operation_type": operation_type,
        "params": params,
    })
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _build_summary(fund_name: str, operation_type: str,
                   params: dict,
                   extra_warnings: list[str] | None = None,
                   *, before: dict | sqlite3.Row | None = None,
                   fund_names: dict[str, str] | None = None,
                   plan_context: dict | None = None,
                   backfill_items: list[dict] | None = None,
                   execute_plan_context: dict | None = None) -> dict[str, Any]:
    warnings: list[str] = list(extra_warnings or [])
    if operation_type == OPERATION_ADD_TRANSACTION:
        action = params["action"]
        if params.get("nav") is None:
            warnings.append("成交净值尚未确定，市值与收益可能暂时缺失")
        if params.get("is_t1"):
            warnings.append("T+1 确认：份额可能尚未到账，需后续核对")
        if params.get("action") == "sell":
            warnings.append("请核对卖出份额是否超过该渠道可用份额")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"{ACTION_LABELS.get(action, action)} {params['fund_code']}",
            "fund_code": params["fund_code"],
            "fund_name": fund_name,
            "action": action,
            "action_label": ACTION_LABELS.get(action, action),
            "date": params["date"],
            "amount": params.get("amount"),
            "shares": params.get("shares"),
            "nav": params.get("nav"),
            "fee": params.get("fee"),
            "channel": params.get("channel", ""),
            "is_t1": params.get("is_t1", False),
            "note": params.get("note", ""),
            "warnings": warnings,
        }
    if operation_type == OPERATION_UPDATE_TRANSACTION:
        action = params["action"]
        before_fields = _row_snapshot(before) if before is not None else {}
        after_fields = {
            "fund_code": params["fund_code"], "action": params["action"],
            "date": params["date"], "amount": params.get("amount"),
            "shares": params.get("shares"), "nav": params.get("nav"),
            "fee": params.get("fee"), "channel": params.get("channel", ""),
            "is_t1": params.get("is_t1", False), "note": params.get("note", ""),
        }
        changed = sorted(
            k for k in after_fields
            if _norm_field(after_fields[k]) != _norm_field(before_fields.get(k)))
        if params.get("nav") is None:
            warnings.append("成交净值尚未确定，市值与收益可能暂时缺失")
        if params.get("is_t1"):
            warnings.append("T+1 确认：份额可能尚未到账，需后续核对")
        if params.get("action") == "sell":
            warnings.append("请核对卖出份额是否超过该渠道可用份额")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"修改 {ACTION_LABELS.get(action, action)} {params['fund_code']}",
            "tx_id": params["tx_id"],
            "fund_code": params["fund_code"],
            "fund_name": fund_name,
            "action": action,
            "action_label": ACTION_LABELS.get(action, action),
            # 顶层字段填修改后值，使现有详情区直接展示新值；before 单列差异。
            "date": params["date"],
            "amount": params.get("amount"),
            "shares": params.get("shares"),
            "nav": params.get("nav"),
            "fee": params.get("fee"),
            "channel": params.get("channel", ""),
            "is_t1": params.get("is_t1", False),
            "note": params.get("note", ""),
            "before": before_fields,
            "after": after_fields,
            "changed_fields": changed,
            "warnings": warnings,
        }
    if operation_type == OPERATION_DELETE_TRANSACTION:
        before_fields = _row_snapshot(before) if before is not None else {}
        action = before_fields.get("action", "")
        fund_code = before_fields.get("fund_code", "")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"删除 {ACTION_LABELS.get(action, action)} {fund_code}",
            "tx_id": params["tx_id"],
            "fund_code": fund_code,
            "fund_name": fund_name,
            "action": action,
            "action_label": ACTION_LABELS.get(action, action),
            # 顶层字段填目标行当前值，使现有详情区展示将被删除的行。
            "date": before_fields.get("date", ""),
            "amount": before_fields.get("amount"),
            "shares": before_fields.get("shares"),
            "nav": before_fields.get("nav"),
            "fee": before_fields.get("fee"),
            "channel": before_fields.get("channel", ""),
            "is_t1": before_fields.get("is_t1", False),
            "note": before_fields.get("note", ""),
            "before": before_fields,
            "reason": params.get("reason", ""),
            "warnings": warnings,
        }
    if operation_type == OPERATION_ADD_CONVERSION:
        if params.get("from_nav") is None or params.get("to_nav") is None:
            warnings.append("成交净值尚未确定，市值与收益可能暂时缺失")
        if params.get("is_t1"):
            warnings.append("T+1 确认：转入份额可能尚未到账，需后续核对")
        warnings.append("请核对转出份额是否超过该渠道可用份额")
        from_tx, to_tx = build_conversion_legs(params)
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"转换 {params['from_code']} → {params['to_code']}",
            "fund_code": params["from_code"],
            "fund_name": fund_name,
            "action": "conversion",
            "action_label": "转换",
            "date": params["date"],
            "amount": None,
            "shares": from_tx.shares,
            "nav": from_tx.nav,
            "fee": from_tx.fee,
            "channel": params.get("channel", ""),
            "is_t1": params.get("is_t1", False),
            "note": params.get("note", ""),
            "conversion": {
                "from": {
                    "fund_code": from_tx.fund_code,
                    "action": from_tx.action, "action_label": "卖出",
                    "shares": from_tx.shares,
                    "nav": from_tx.nav,
                    "fee": from_tx.fee,
                },
                "to": {
                    "fund_code": to_tx.fund_code,
                    "action": to_tx.action, "action_label": "买入",
                    "amount": to_tx.amount,
                    "shares": to_tx.shares,
                    "nav": to_tx.nav,
                    "fee": to_tx.fee,
                },
            },
            "warnings": warnings,
        }
    if operation_type == OPERATION_DELETE_CONVERSION:
        before_pair = before if isinstance(before, dict) else {}
        from_snap = before_pair.get("from", {}) or {}
        to_snap = before_pair.get("to", {}) or {}
        from_code = from_snap.get("fund_code", "")
        to_code = to_snap.get("fund_code", "")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"删除转换 {from_code} → {to_code}",
            "fund_code": from_code,
            "fund_name": fund_name,
            "action": "conversion",
            "action_label": "转换",
            "date": from_snap.get("date", ""),
            "amount": None,
            "shares": from_snap.get("shares"),
            "nav": from_snap.get("nav"),
            "fee": from_snap.get("fee"),
            "channel": from_snap.get("channel", ""),
            "is_t1": from_snap.get("is_t1", False),
            "note": from_snap.get("note", ""),
            "conversion_id": params.get("conversion_id", ""),
            "reason": params.get("reason", ""),
            "conversion": {
                "from": from_snap,
                "to": to_snap,
            },
            "before": before_pair,
            "warnings": warnings,
        }
    if operation_type == OPERATION_BATCH_IMPORT:
        items = params.get("transactions") or []
        names = fund_names or {}
        actions: dict[str, int] = {}
        funds: dict[str, str] = {}
        amount_total = 0.0
        dates: list[str] = []
        for item in items:
            action = item.get("action", "")
            actions[action] = actions.get(action, 0) + 1
            code = item.get("fund_code", "")
            if code and code not in funds:
                funds[code] = names.get(code) or code
            amount = item.get("amount")
            if amount is not None:
                amount_total += float(amount)
            if item.get("date"):
                dates.append(item["date"])
        if any(item.get("nav") is None for item in items):
            warnings.append("部分条目成交净值尚未确定，市值与收益可能暂时缺失")
        if any(item.get("is_t1") for item in items):
            warnings.append("部分条目为 T+1 确认：份额可能尚未到账，需后续核对")
        if any(item.get("action") == "sell" for item in items):
            warnings.append("请核对各卖出条目的份额是否超过对应渠道最终可用份额")
        ignored = params.get("ignored_fields") or []
        if ignored:
            warnings.append(
                "已忽略不支持的批量字段：" + "、".join(ignored)
                + "（永不执行清空或联网拉取）")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"批量导入 {len(items)} 条交易",
            "count": len(items),
            "actions": actions,
            "funds": [{"fund_code": code, "fund_name": name}
                      for code, name in funds.items()],
            "date_range": {
                "from": min(dates) if dates else "",
                "to": max(dates) if dates else "",
            },
            "amount_total": amount_total,
            "note": params.get("note", ""),
            "items": [_batch_item_view(item, names) for item in items],
            "warnings": warnings,
        }
    if operation_type == OPERATION_CREATE_PLAN:
        schedule = _plan_schedule_label(
            params["cadence"], params.get("day_of_week"),
            params.get("day_of_month"))
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"创建定投计划 {params['fund_code']}（默认停用）",
            "fund_code": params["fund_code"],
            "fund_name": fund_name,
            "amount": params.get("amount"),
            "cadence": params["cadence"],
            "cadence_label": CADENCE_LABELS.get(
                params["cadence"], params["cadence"]),
            "schedule": schedule,
            "day_of_week": params.get("day_of_week"),
            "day_of_month": params.get("day_of_month"),
            "channel": params.get("channel", ""),
            "note": params.get("note", ""),
            "fee_mode": params.get("fee_mode", auto_invest.DEFAULT_FEE_MODE),
            "fee_mode_label": FEE_MODE_LABELS.get(
                params.get("fee_mode", auto_invest.DEFAULT_FEE_MODE), ""),
            "enabled": False,
            "next_run": (plan_context or {}).get("next_run"),
            "scheduler_hint": (
                "计划创建后为停用状态，调度器不会执行；"
                "启用需另行提交 toggle_plan 提案"),
            "warnings": warnings,
        }
    if operation_type == OPERATION_UPDATE_PLAN:
        before_fields = _plan_snapshot(before) if before is not None else {}
        merged = _merge_plan_patch(before_fields, params)
        next_preview = (plan_context or {}).get("next_run")
        after_fields = {
            **{key: merged.get(key) for key in PLAN_CONFIG_FIELDS},
            "cadence_label": CADENCE_LABELS.get(merged.get("cadence") or "", ""),
            "fee_mode_label": FEE_MODE_LABELS.get(
                merged.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE, ""),
            "enabled": bool(before_fields.get("enabled")),
            "next_run": next_preview,
            "last_run": before_fields.get("last_run"),
        }
        changed = sorted(
            key for key in PLAN_CONFIG_FIELDS
            if _norm_field(before_fields.get(key))
            != _norm_field(merged.get(key)))
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"修改定投计划 #{params['plan_id']}",
            "plan_id": params["plan_id"],
            "fund_code": merged.get("fund_code") or "",
            "fund_name": fund_name,
            "amount": merged.get("amount"),
            "cadence": merged.get("cadence"),
            "cadence_label": CADENCE_LABELS.get(
                merged.get("cadence") or "", merged.get("cadence") or ""),
            "schedule": _plan_schedule_label(
                merged.get("cadence") or "", merged.get("day_of_week"),
                merged.get("day_of_month")),
            "day_of_week": merged.get("day_of_week"),
            "day_of_month": merged.get("day_of_month"),
            "channel": merged.get("channel") or "",
            "note": merged.get("note") or "",
            "fee_mode": merged.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE,
            "fee_mode_label": FEE_MODE_LABELS.get(
                merged.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE, ""),
            "enabled": bool(before_fields.get("enabled")),
            "next_run": next_preview,
            "before": before_fields,
            "after": after_fields,
            "changed_fields": changed,
            "scheduler_hint": (
                "计划启用中：批准后下次执行日期将按新配置重算"
                if before_fields.get("enabled")
                else "计划停用中：调度器不受影响"),
            "warnings": warnings,
        }
    if operation_type == OPERATION_TOGGLE_PLAN:
        before_fields = _plan_snapshot(before) if before is not None else {}
        target_enabled = bool(params["enable"])
        next_run = before_fields.get("next_run")
        due_now = bool((plan_context or {}).get("backfill_due"))
        if target_enabled and due_now:
            scheduler_hint = "启用后调度器将尽快补投一期（与网页启停行为一致）"
        elif target_enabled and next_run:
            scheduler_hint = f"启用后下次执行 {next_run}"
        elif target_enabled:
            scheduler_hint = "启用后调度器将按频率重新排期"
        else:
            scheduler_hint = "停用后调度器不再执行该计划"
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": (
                f"{'启用' if target_enabled else '停用'}定投计划 "
                f"#{params['plan_id']}"),
            "plan_id": params["plan_id"],
            "fund_code": before_fields.get("fund_code", ""),
            "fund_name": fund_name,
            "amount": before_fields.get("amount"),
            "cadence": before_fields.get("cadence", ""),
            "cadence_label": before_fields.get("cadence_label", ""),
            "schedule": _plan_schedule_label(
                before_fields.get("cadence", ""),
                before_fields.get("day_of_week"),
                before_fields.get("day_of_month")),
            "channel": before_fields.get("channel", ""),
            "note": before_fields.get("note", ""),
            "fee_mode": before_fields.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE,
            "fee_mode_label": before_fields.get("fee_mode_label", ""),
            "enabled_before": bool(before_fields.get("enabled")),
            "enabled_after": target_enabled,
            "next_run": next_run,
            "scheduler_hint": scheduler_hint,
            "warnings": warnings,
        }
    if operation_type == OPERATION_DELETE_PLAN:
        before_fields = _plan_snapshot(before) if before is not None else {}
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"删除定投计划 #{params['plan_id']}",
            "plan_id": params["plan_id"],
            "fund_code": before_fields.get("fund_code", ""),
            "fund_name": fund_name,
            "amount": before_fields.get("amount"),
            "cadence": before_fields.get("cadence", ""),
            "cadence_label": before_fields.get("cadence_label", ""),
            "schedule": _plan_schedule_label(
                before_fields.get("cadence", ""),
                before_fields.get("day_of_week"),
                before_fields.get("day_of_month")),
            "channel": before_fields.get("channel", ""),
            "note": before_fields.get("note", ""),
            "fee_mode": before_fields.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE,
            "fee_mode_label": before_fields.get("fee_mode_label", ""),
            "enabled": bool(before_fields.get("enabled")),
            "next_run": before_fields.get("next_run"),
            "last_run": before_fields.get("last_run"),
            "scheduler_hint": (
                "删除后调度器不再执行该计划；历史交易不受影响"),
            "before": before_fields,
            "warnings": warnings,
        }
    if operation_type == OPERATION_RESOLVE_ALERT:
        before_fields = _alert_snapshot(before) if before is not None else {}
        alert_type = params["alert_type"]
        alert_label = {
            "dividend": "分红提醒",
            "take_profit": "止盈提醒",
            "stop_loss": "止损提醒",
        }.get(alert_type, alert_type)
        target_status = params["status"]
        if alert_type == "dividend" and target_status == "confirmed" and (
                params.get("tx_id") is None):
            warnings.append(
                "未关联分红流水：仅把提醒标记为已处理，不写入或匹配交易")
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"处理{alert_label} #{params['alert_id']}",
            "alert_id": params["alert_id"],
            "alert_type": alert_type,
            "alert_type_label": alert_label,
            "fund_code": before_fields.get("fund_code", ""),
            "fund_name": fund_name,
            "before_status": before_fields.get("status"),
            "after_status": target_status,
            "linked_tx_id": params.get("tx_id"),
            "record_date": before_fields.get("record_date"),
            "ex_date": before_fields.get("ex_date"),
            "pay_date": before_fields.get("pay_date"),
            "per_share": before_fields.get("per_share"),
            "held_shares": before_fields.get("held_shares"),
            "estimated_amount": before_fields.get("estimated_amount"),
            "dividend_method": before_fields.get("dividend_method"),
            "triggered_return": before_fields.get("triggered_return"),
            "threshold": before_fields.get("threshold"),
            "warnings": warnings,
        }
    if operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
        items = backfill_items or []
        fee_sources: dict[str, int] = {}
        for it in items:
            src = it.get("fee_source") or ""
            fee_sources[src] = fee_sources.get(src, 0) + 1
        if any(it.get("before", {}).get("fee") is None for it in items):
            warnings.append("部分交易原先缺少手续费，已按本地/抓取费率补全")
        if any(it.get("nav_date") != it.get("date") for it in items):
            warnings.append("部分为 T+1 确认：采用 T+1 日净值而非成交当日净值")
        funds: dict[str, str] = {}
        for it in items:
            code = it.get("fund_code", "")
            if code and code not in funds:
                funds[code] = it.get("fund_name") or code
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"回填净值 {len(items)} 条",
            "count": len(items),
            "funds": [{"fund_code": code, "fund_name": name}
                      for code, name in funds.items()],
            "fee_sources": fee_sources,
            "items": items,
            "warnings": warnings,
        }
    if operation_type == OPERATION_EXECUTE_PLAN:
        ctx = execute_plan_context or {}
        before_fields = ctx.get("plan_before") or {}
        trade_date = ctx.get("trade_date") or params.get("trade_date") or ""
        last_run_before = before_fields.get("last_run")
        last_run_after = max(last_run_before or "", trade_date)
        warnings.extend(ctx.get("warnings") or [])
        fee_source = ctx.get("fee_source") or ""
        return {
            "operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "title": f"手动执行定投计划 #{params['plan_id']}",
            "plan_id": params["plan_id"],
            "fund_code": ctx.get("fund_code", ""),
            "fund_name": fund_name,
            "action": "buy",
            "action_label": ACTION_LABELS.get("buy", "买入"),
            "amount": ctx.get("amount"),
            "cadence": ctx.get("cadence", ""),
            "cadence_label": CADENCE_LABELS.get(
                ctx.get("cadence", ""), ctx.get("cadence", "")),
            "schedule": _plan_schedule_label(
                ctx.get("cadence", ""), ctx.get("day_of_week"),
                ctx.get("day_of_month")),
            "trade_date": trade_date,
            "date": trade_date,
            "is_t1": bool(ctx.get("is_t1")),
            "fee": ctx.get("fee"),
            "fee_locked": bool(ctx.get("fee_locked")),
            "fee_source": fee_source,
            "fee_source_label": {
                "fetched": "抓取费率", "explicit": "显式提供",
                "plan_free": "计划免手续费",
            }.get(fee_source, fee_source),
            "channel": ctx.get("channel", ""),
            "note": ctx.get("note", ""),
            "enabled": bool(before_fields.get("enabled")),
            "next_run": before_fields.get("next_run"),
            "last_run": last_run_after or None,
            "before": before_fields,
            "after": {
                **before_fields,
                "last_run": last_run_after or None,
                "last_tx_id": "（审批后写入）",
            },
            "warnings": warnings,
        }
    # 兜底：不应到达
    return {"operation_type": operation_type,
            "operation_label": OPERATION_LABELS.get(operation_type, operation_type),
            "warnings": warnings}


def _batch_item_view(item: dict, fund_names: dict[str, str]) -> dict[str, Any]:
    """把批量条目渲染为展示字典（供提案详情逐条展示）。"""
    action = item.get("action", "")
    code = item.get("fund_code", "")
    return {
        "fund_code": code,
        "fund_name": fund_names.get(code, ""),
        "action": action,
        "action_label": ACTION_LABELS.get(action, action),
        "date": item.get("date", ""),
        "amount": item.get("amount"),
        "shares": item.get("shares"),
        "nav": item.get("nav"),
        "fee": item.get("fee"),
        "channel": item.get("channel", ""),
        "note": item.get("note", ""),
        "is_t1": item.get("is_t1", False),
    }


def _batch_internal_duplicate(transactions: list[dict]) -> tuple[int, int] | None:
    """检测批量条目间的重复：同基金+渠道+日期+方向且金额或份额相近。

    返回首个重复对的 ``(index, other_index)``；无重复返回 ``None``。
    """
    for i, left in enumerate(transactions):
        for j in range(i + 1, len(transactions)):
            right = transactions[j]
            if (left.get("fund_code") != right.get("fund_code")
                    or (left.get("channel") or "") != (right.get("channel") or "")
                    or left.get("date") != right.get("date")
                    or left.get("action") != right.get("action")):
                continue
            if (_same_number(left.get("amount"), right.get("amount"))
                    or _same_number(left.get("shares"), right.get("shares"))):
                return i, j
    return None


def _norm_field(value: Any) -> Any:
    """摘要比较用规范化：None 保持，数值 round(4)，其余原样。"""
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return round(float(value), 4)
    return value


def _row_snapshot(row: dict | sqlite3.Row | Transaction | None) -> dict[str, Any]:
    """从交易行生成展示用快照（与 transaction_row_digest 覆盖字段一致）。"""
    if row is None:
        return {}
    if isinstance(row, Transaction):
        row = {
            "fund_code": row.fund_code, "action": row.action, "date": row.date,
            "amount": row.amount, "shares": row.shares, "nav": row.nav,
            "fee": row.fee, "channel": row.channel, "note": row.note,
            "is_t1": row.is_t1,
        }
    elif not isinstance(row, dict):
        row = {k: row[k] for k in row.keys()}
    return {
        "fund_code": row.get("fund_code", ""),
        "action": row.get("action", ""),
        "date": row.get("date", ""),
        "amount": row.get("amount"),
        "shares": row.get("shares"),
        "nav": row.get("nav"),
        "fee": row.get("fee") or 0.0,
        "channel": row.get("channel") or "",
        "note": row.get("note") or "",
        "is_t1": bool(row.get("is_t1", False)),
    }


ALERT_TYPES = frozenset({"dividend", "take_profit", "stop_loss"})
# 提醒摘要覆盖「可变更业务字段」：任何状态推进或 tx 关联都会改变摘要，
# 供 resolve_alert 的 expected_digest 做版本前置（防并发覆盖）。
ALERT_DIGEST_FIELDS = (
    "status", "resolved_at", "tx_id",
    "record_date", "ex_date", "per_share", "pay_date", "held_shares",
    "estimated_amount", "dividend_method", "triggered_return", "threshold",
)
ALERT_DISPLAY_FIELDS = (
    "id", "alert_type", "fund_code", "fund_name", "status",
    "record_date", "ex_date", "pay_date", "per_share", "held_shares",
    "estimated_amount", "dividend_method", "triggered_return", "threshold",
    "resolved_at", "tx_id",
)


def alert_row_digest(row: sqlite3.Row | dict) -> str:
    """对提醒行的业务字段做规范 SHA-256（F6.1 版本前置）。

    分红与止盈止损同表（``dividend_alerts``）；``alert_type`` 为 NULL 的旧行
    按 ``dividend`` 归一，与 ``list_alerts`` 输出口径一致。
    """
    data = dict(row) if isinstance(row, sqlite3.Row) else row
    payload: dict[str, Any] = {
        "id": int(data.get("id") or 0),
        "alert_type": data.get("alert_type") or "dividend",
        "fund_code": data.get("fund_code") or "",
    }
    for name in ALERT_DIGEST_FIELDS:
        payload[name] = _norm_field(data.get(name))
    return hashlib.sha256(_canonical(payload).encode("utf-8")).hexdigest()


def _alert_snapshot(row: sqlite3.Row | dict) -> dict[str, Any]:
    """提醒展示快照（只含可读字段，不含内部 token/审计信息）。"""
    data = dict(row) if isinstance(row, sqlite3.Row) else row
    snapshot = {field: data.get(field) for field in ALERT_DISPLAY_FIELDS}
    snapshot["alert_type"] = data.get("alert_type") or "dividend"
    return snapshot


def fund_name_in_conn(conn: sqlite3.Connection, fund_code: str) -> str | None:
    row = conn.execute(
        "SELECT fund_name FROM funds WHERE fund_code=?", (fund_code,)
    ).fetchone()
    if row is None:
        return None
    return row["fund_name"] or fund_code


def proposal_row_to_dict(row: sqlite3.Row, now: datetime) -> dict[str, Any]:
    status = row["status"]
    if status == STATUS_PENDING and _expired(row["expires_at"], now):
        status = STATUS_EXPIRED
    try:
        summary = json.loads(row["summary_json"] or "{}")
    except ValueError:
        summary = {}
    try:
        params = json.loads(row["params_json"] or "{}")
    except ValueError:
        params = {}
    try:
        execution = (json.loads(row["execution_result_json"])
                     if row["execution_result_json"] else None)
    except ValueError:
        execution = None
    return {
        "proposal_id": row["id"],
        "operation_type": row["operation_type"],
        "operation_label": OPERATION_LABELS.get(
            row["operation_type"], row["operation_type"]),
        "status": status,
        "risk_level": row["risk_level"] or "medium",
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
        "reviewed_by": row["reviewed_by"],
        "reviewed_at": row["reviewed_at"],
        "rejection_reason": row["rejection_reason"] or "",
        "execution_result": execution,
        "audit_id": row["audit_id"],
        "completed_at": row["completed_at"],
        "summary": summary,
        "params": params,
        "can_cancel": status == STATUS_PENDING,
        "can_approve": status == STATUS_PENDING,
    }


# ---------------------------------------------------------------------------
# 审计与幂等
# ---------------------------------------------------------------------------
def _audit(conn: sqlite3.Connection, principal: Principal | None,
           ip: str | None, action: str, detail: dict,
           reviewer: str | None = None) -> int | None:
    return db.log_audit(
        action, ip=ip,
        username=reviewer or (principal.display if principal else None),
        detail={**detail, "token_id": principal.id if principal else None},
        conn=conn,
    )


def _replay_create(conn: sqlite3.Connection, principal: Principal,
                   key_hash: str, operation_type: str, digest: str,
                   ip: str | None) -> ProposalResult | None:
    op = db.get_operation(conn, principal.kind, principal.id, key_hash)
    if op is None:
        return None
    mismatch = (
        op["params_digest"] != digest
        or op["operation"] != "create_proposal"
    )
    if mismatch or _expired(op["expires_at"], _now()):
        code = ("idempotency_expired"
                if _expired(op["expires_at"], _now())
                else "idempotency_conflict")
        message = (
            "幂等键已过期，不能用同一键重试；请使用新的 Idempotency-Key"
            if code == "idempotency_expired" else
            "同一 Idempotency-Key 已用于不同参数或不同操作")
        _audit(conn, principal, ip, "proposal_create_rejected", {
            "reason": code, "operation_type": operation_type,
            "operation_id": op["id"]})
        return ProposalResult(409, code, message, {"operation_id": op["id"]})

    try:
        payload = json.loads(op["result_json"] or "{}")
    except ValueError:
        payload = {}
    proposal_id = payload.get("proposal_id")
    row = db.get_proposal(conn, int(proposal_id)) if proposal_id else None
    if row is None:
        return ProposalResult(
            409, "idempotency_conflict",
            "原提案已不存在，请使用新的 Idempotency-Key",
            {"operation_id": op["id"]})
    return ProposalResult(
        200, "replayed", "提案已创建（幂等重放）",
        proposal_row_to_dict(row, _now()), replayed=True)


def _expire_stale(now: datetime) -> None:
    """惰性清理过期 pending 提案；独立短事务，避免嵌套写锁。"""
    db.expire_pending_proposals(now.isoformat())


def proposal_digest(clean: dict) -> str:
    """提案路径的参数摘要；降级去重与 create_proposal 共用。"""
    return _digest(OPERATION_ADD_TRANSACTION, clean)


def create_pending_proposal_conn(
    conn: sqlite3.Connection, principal: Principal, *,
    clean: dict, digest: str, now: datetime, ip: str | None,
    operation_type: str = OPERATION_ADD_TRANSACTION,
    fund_code: str | None = None,
    before: dict | sqlite3.Row | None = None,
    origin: str = "", reason: str = "",
    extra_warnings: list[str] | None = None,
    backfill_items: list[dict] | None = None,
    backfill_error: ProposalResult | None = None,
    execute_plan_context: dict | None = None,
    execute_plan_error: ProposalResult | None = None,
) -> ProposalResult:
    """在调用方事务内创建待审提案；不写幂等记录。

    供 ``create_proposal``、可信直记降级路径与 F1 update/delete 共用，确保基金
    收录、pending 上限、摘要与审计语义一致。``operation_type`` 决定摘要与审计
    内容；``fund_code`` 缺省取 ``clean["fund_code"]``（delete 由调用方从目标行
    传入）；``before`` 为 update/delete 的目标行快照，用于展示前后差异；
    ``origin``/``reason`` 仅追加到 ``proposal_created`` 审计，复用既有 action。

    回填的 ``backfill_items``（创建期预计算快照）与 ``backfill_error`` 必须由
    调用方在**写事务之外**算好传入：本函数只复读目标行做摘要复核，绝不在此
    触发费率抓取等网络操作。
    """
    resolved_fund_code = fund_code or clean.get("fund_code")
    batch_fund_names: dict[str, str] = {}
    plan_context: dict[str, Any] = {}
    if operation_type == OPERATION_BATCH_IMPORT:
        # 批量：逐条校验基金已收录 + 批内重复硬拒绝；与账本/待审提案重复仅 warning。
        transactions = clean.get("transactions") or []
        for idx, item in enumerate(transactions):
            code = item.get("fund_code")
            name = fund_name_in_conn(conn, code) if code else None
            if name is None:
                _audit(conn, principal, ip, "proposal_create_rejected", {
                    "reason": "fund_not_registered",
                    "operation_type": operation_type,
                    "index": idx, "fund_code": code})
                return ProposalResult(
                    409, "fund_not_registered",
                    "基金尚未收录，请先在网页添加或刷新基金信息后再提案",
                    {"index": idx, "fund_code": code})
            batch_fund_names[code] = name
        duplicate = _batch_internal_duplicate(transactions)
        if duplicate is not None:
            first, other = duplicate
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": "batch_internal_duplicate",
                "operation_type": operation_type,
                "index": first, "other_index": other})
            return ProposalResult(
                409, "batch_internal_duplicate",
                "批量条目中存在重复交易，请检查后再提交",
                {"index": first, "other_index": other})
        parsed_pending = _parse_pending_rows(
            _pending_proposal_rows(conn, now))
        ledger_dups: list[int] = []
        pending_dups: list[int] = []
        for idx, item in enumerate(transactions):
            if _duplicate_in_ledger(conn, item) is not None:
                ledger_dups.append(idx)
            if _duplicate_pending_proposal(
                    conn, item, now, principal, parsed=parsed_pending) is not None:
                pending_dups.append(idx)
        extra = list(extra_warnings or [])
        if ledger_dups:
            extra.append(
                "第 " + "、".join(str(i) for i in ledger_dups)
                + " 条与账本已有流水疑似重复，请核对")
        if pending_dups:
            extra.append(
                "第 " + "、".join(str(i) for i in pending_dups)
                + " 条与待审提案疑似重复，请核对")
        extra_warnings = extra
        resolved_fund_code = (
            transactions[0].get("fund_code") if transactions else None)
        fund_name = batch_fund_names.get(resolved_fund_code, "")
    elif operation_type == OPERATION_DELETE_TRANSACTION:
        # 删除不强制目标基金仍在 funds 表（历史流水可能来自已移除基金）。
        fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                     or resolved_fund_code or "")
    elif operation_type in PLAN_OPERATIONS:
        extra = list(extra_warnings or [])
        if operation_type == OPERATION_CREATE_PLAN:
            fund_name = fund_name_in_conn(conn, resolved_fund_code)
            if fund_name is None:
                _audit(conn, principal, ip, "proposal_create_rejected", {
                    "reason": "fund_not_registered",
                    "operation_type": operation_type,
                    "fund_code": resolved_fund_code})
                return ProposalResult(
                    409, "fund_not_registered",
                    "基金尚未收录，请先在网页添加或刷新基金信息后再提案",
                    {"fund_code": resolved_fund_code})
            duplicate = conn.execute(
                "SELECT id FROM auto_invest_plans WHERE fund_code=? "
                "AND cadence=? AND COALESCE(channel,'')=? "
                "AND ROUND(amount,4)=ROUND(?,4) ORDER BY id LIMIT 1",
                (clean["fund_code"], clean["cadence"],
                 clean.get("channel", ""), clean["amount"])).fetchone()
            if duplicate is not None:
                extra.append(
                    f"已存在相同配置的定投计划 #{duplicate['id']}，"
                    "请确认是否重复创建")
            pending_dup = conn.execute(
                "SELECT 1 FROM operation_proposals WHERE operation_type=? "
                "AND status='pending' AND params_digest=? LIMIT 1",
                (OPERATION_CREATE_PLAN, digest)).fetchone()
            if pending_dup is not None:
                extra.append(
                    "已存在相同配置的待审创建提案，审批时可能互相冲突")
            plan_context["next_run"] = auto_invest.calculate_next_run_conn(
                conn, {
                    "fund_code": clean["fund_code"],
                    "cadence": clean["cadence"],
                    "day_of_week": clean.get("day_of_week"),
                    "day_of_month": clean.get("day_of_month"),
                    "next_run": None, "last_run": None,
                })
        else:
            # 计划行可能引用已被移除的基金：展示尽力取名称，不阻断操作。
            fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                         or resolved_fund_code or "")
            before_data = _plan_snapshot(before) if before is not None else {}
            plan_id = clean.get("plan_id")
            rows = conn.execute(
                "SELECT id, params_json FROM operation_proposals "
                "WHERE status='pending' AND operation_type IN (?,?,?,?)",
                tuple(PLAN_OPERATIONS)).fetchall()
            related = 0
            for other in rows:
                try:
                    other_params = json.loads(other["params_json"] or "{}")
                except ValueError:
                    continue
                if other_params.get("plan_id") == plan_id:
                    related += 1
            if related:
                extra.append(
                    f"该计划已有 {related} 个待审提案，建议先处理再提交新提案")
            if operation_type == OPERATION_UPDATE_PLAN:
                merged = _merge_plan_patch(before_data, clean)
                # 仅用于展示预览；缺基金/频率时跳过（不应发生，防御）。
                if merged.get("fund_code") and merged.get("cadence"):
                    plan_context["next_run"] = (
                        auto_invest.calculate_next_run_conn(
                            conn, {
                                **merged,
                                "next_run": before_data.get("next_run"),
                                "last_run": before_data.get("last_run"),
                            }))
            elif operation_type == OPERATION_TOGGLE_PLAN:
                today = datetime.now(config.TIMEZONE).strftime("%Y-%m-%d")
                plan_context["backfill_due"] = bool(
                    clean["enable"] and before_data.get("next_run")
                    and before_data["next_run"] <= today)
        extra_warnings = extra
    elif operation_type == OPERATION_RESOLVE_ALERT:
        # 提醒可能引用已从 funds 表移除的基金：展示尽力取名称，不阻断处理。
        fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                     or resolved_fund_code or "")
        extra = list(extra_warnings or [])
        related = conn.execute(
            "SELECT COUNT(*) FROM operation_proposals "
            "WHERE status='pending' AND operation_type=?",
            (OPERATION_RESOLVE_ALERT,)).fetchone()[0]
        if related:
            extra.append(
                f"当前有 {related} 个待审提醒处理提案，建议先处理再提交新提案")
        extra_warnings = extra
    elif operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
        # 快照已在写事务之外算好（_prepare_backfill_items 可能联网抓费率）。
        # 这里只做纯 DB 复读：确认预计算到进入写事务之间目标行未发生变化。
        if backfill_error is not None:
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": backfill_error.code, "operation_type": operation_type,
                "issues": backfill_error.data.get("issues")})
            return backfill_error
        if backfill_items is None:
            raise ProposalValidationError(
                "params", "回填提案缺少创建期预计算快照（内部错误）")
        conflict = _verify_backfill_targets(conn, clean.get("items") or [])
        if conflict is not None:
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": conflict.code, "operation_type": operation_type,
                "issues": conflict.data.get("issues")})
            return conflict
        resolved_fund_code = backfill_items[0]["fund_code"] if backfill_items else None
        fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                     if resolved_fund_code else None) or resolved_fund_code or ""
    elif operation_type == OPERATION_EXECUTE_PLAN:
        # 费率/is_t1 快照已在写事务之外算好（费率抓取可能联网）。这里只做
        # 纯 DB 复读：计划配置（digest）、当日/历史幂等、可投性是否漂移。
        if execute_plan_error is not None:
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": execute_plan_error.code,
                "operation_type": operation_type,
                "plan_id": clean.get("plan_id")})
            return execute_plan_error
        if execute_plan_context is None:
            raise ProposalValidationError(
                "params", "定投执行提案缺少创建期预计算快照（内部错误）")
        conflict = _verify_execute_plan_target(
            conn, clean, execute_plan_context, now)
        if conflict is not None:
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": conflict.code, "operation_type": operation_type,
                "plan_id": clean.get("plan_id")})
            return conflict
        resolved_fund_code = execute_plan_context["fund_code"]
        # 计划可能引用已从 funds 移除的基金：展示尽力取名称，不阻断执行
        # （与网页手动执行 / 调度器口径一致）。
        fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                     or resolved_fund_code or "")
    else:
        fund_name = (fund_name_in_conn(conn, resolved_fund_code)
                     if resolved_fund_code else None)
        if fund_name is None:
            _audit(conn, principal, ip, "proposal_create_rejected", {
                "reason": "fund_not_registered",
                "operation_type": operation_type,
                "fund_code": resolved_fund_code})
            return ProposalResult(
                409, "fund_not_registered",
                "基金尚未收录，请先在网页添加或刷新基金信息后再提案",
                {"fund_code": resolved_fund_code})

    pending = int(conn.execute(
        "SELECT COUNT(*) FROM operation_proposals "
        "WHERE principal_type=? AND principal_id=? AND status='pending'",
        (principal.kind, principal.id)).fetchone()[0])
    if pending >= MAX_PENDING_PER_OWNER:
        _audit(conn, principal, ip, "proposal_create_rejected", {
            "reason": "too_many_pending",
            "operation_type": operation_type})
        return ProposalResult(
            409, "too_many_pending",
            f"待处理提案过多（上限 {MAX_PENDING_PER_OWNER}），请先处理或取消",
            {"pending": pending, "limit": MAX_PENDING_PER_OWNER})

    summary = _build_summary(
        fund_name, operation_type, clean, extra_warnings, before=before,
        fund_names=batch_fund_names, plan_context=plan_context,
        backfill_items=backfill_items,
        execute_plan_context=execute_plan_context)
    params_json = json.dumps(clean, ensure_ascii=False, sort_keys=True)
    summary_json = json.dumps(summary, ensure_ascii=False, sort_keys=True)
    expires_at = (now + timedelta(days=PROPOSAL_TTL_DAYS)).isoformat()

    proposal_id = db.insert_proposal(
        conn,
        principal_type=principal.kind, principal_id=principal.id,
        token_prefix=principal.display.split(":", 1)[-1]
        if ":" in principal.display else "",
        operation_type=operation_type, status=STATUS_PENDING,
        params_json=params_json, params_digest=digest,
        summary_json=summary_json, risk_level="medium",
        created_at=now.isoformat(), expires_at=expires_at,
    )
    audit_detail: dict[str, Any] = {
        "proposal_id": proposal_id,
        "operation_type": operation_type,
        "fund_code": resolved_fund_code,
    }
    if operation_type == OPERATION_ADD_TRANSACTION:
        audit_detail["action"] = clean.get("action")
        audit_detail["amount"] = clean.get("amount")
        audit_detail["shares"] = clean.get("shares")
    elif operation_type == OPERATION_BATCH_IMPORT:
        audit_detail["count"] = len(clean.get("transactions") or [])
        audit_detail.pop("fund_code", None)
    elif operation_type in PLAN_OPERATIONS:
        if clean.get("plan_id") is not None:
            audit_detail["plan_id"] = clean.get("plan_id")
        if operation_type == OPERATION_CREATE_PLAN:
            audit_detail["amount"] = clean.get("amount")
            audit_detail["cadence"] = clean.get("cadence")
    elif operation_type == OPERATION_RESOLVE_ALERT:
        audit_detail["alert_id"] = clean.get("alert_id")
        audit_detail["alert_type"] = clean.get("alert_type")
        audit_detail["status"] = clean.get("status")
        if clean.get("tx_id") is not None:
            audit_detail["tx_id"] = clean.get("tx_id")
    elif operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
        audit_detail["count"] = len(backfill_items or [])
        audit_detail.pop("fund_code", None)
    elif operation_type == OPERATION_EXECUTE_PLAN:
        audit_detail["plan_id"] = clean.get("plan_id")
        for key in ("amount", "trade_date", "is_t1", "fee", "fee_source"):
            if execute_plan_context and key in execute_plan_context:
                audit_detail[key] = execute_plan_context.get(key)
        audit_detail.pop("fund_code", None)
    else:
        audit_detail["tx_id"] = clean.get("tx_id")
    if origin:
        audit_detail["origin"] = origin
    if reason:
        audit_detail["reason"] = reason
    audit_id = _audit(
        conn, principal, ip, "proposal_created", audit_detail)
    db.update_proposal(conn, proposal_id, audit_id=audit_id)
    row = db.get_proposal(conn, proposal_id)
    return ProposalResult(
        201, "created", "提案已创建，等待网页管理员确认",
        proposal_row_to_dict(row, now))


# ---------------------------------------------------------------------------
# 创建 / 查询 / 取消（Agent）
# ---------------------------------------------------------------------------
class BatchValidationError(ProposalValidationError):
    """批量导入参数校验失败；携带首条出错条目的索引与逐条问题。

    ``index`` 为出错条目在 ``transactions`` 数组中的下标；``item_issues``
    为该条目的字段级问题列表（与单条 ``add_transaction`` 校验一致）。
    """

    def __init__(self, index: int, item_issues: list[dict],
                 message: str = "") -> None:
        self.index = index
        self.item_issues = item_issues
        super().__init__(
            f"transactions[{index}]", message or "批量条目校验失败")


def validate_batch_import_params(params: object) -> dict[str, Any]:
    """校验 ``batch_import`` 参数：结构 + 逐条 ``add_transaction`` 校验。

    返回 ``{"transactions": [clean, ...], "note": str}``。``clear_existing``
    等不接受字段在调用方忽略并 warning（此处不报错）；``fund_name`` 不接受，
    每条必须 ``fund_code``（由 ``validate_add_transaction_params`` 保证）。

    任一条条目校验失败 → 抛 ``BatchValidationError``（首条出错条目）。
    """
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    # 顶层仅接受 transactions/note；clear_existing/fetch_meta 识别后忽略，
    # 其余字段视为笔误直接拒绝，避免拼写错误被静默吞掉。``ignored_fields``
    # 是服务端回写的忽略清单，审批期重新校验时必须放行。
    unknown = set(params) - {"transactions", "note", "clear_existing",
                             "fetch_meta", "ignored_fields"}
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    transactions = params.get("transactions")
    if not isinstance(transactions, list):
        raise ProposalValidationError(
            "transactions", "transactions 必须是数组")
    if not transactions:
        raise ProposalValidationError(
            "transactions", "transactions 不能为空")
    if len(transactions) > MAX_BATCH_ITEMS:
        raise ProposalValidationError(
            "transactions",
            f"批量条目数超过 {MAX_BATCH_ITEMS} 上限")
    note = _clean_text(params.get("note"), "note", REASON_MAX_LEN)
    cleaned: list[dict[str, Any]] = []
    for idx, item in enumerate(transactions):
        try:
            clean = validate_add_transaction_params(item)
        except ProposalValidationError as exc:
            raise BatchValidationError(
                idx, [{"field": exc.field, "code": "invalid_item",
                       "message": exc.message}],
                f"第 {idx} 条交易校验失败：{exc.message}") from exc
        if "dividend_alert_id" in clean:
            # 批量不支持分红提醒原子关联（见设计 §0/Q6），提示改用单条提案。
            raise BatchValidationError(
                idx, [{"field": "dividend_alert_id",
                       "code": "unsupported_in_batch",
                       "message": "批量导入不支持关联分红提醒，请改用单条分红提案"}],
                f"第 {idx} 条不支持 dividend_alert_id")
        cleaned.append(clean)
    result: dict[str, Any] = {"transactions": cleaned, "note": note}
    # 永不接受的字段：忽略并记录为 warning，不因笔误整体失败。
    ignore_keys = {"clear_existing", "fetch_meta"}
    carried = params.get("ignored_fields")
    if carried is not None:
        # 审批期重新校验会复读创建时回写的忽略清单；外部若直接传入，
        # 必须是字符串数组，否则 set() 遇到不可哈希元素会抛未捕获 TypeError。
        if (not isinstance(carried, list)
                or not all(isinstance(v, str) for v in carried)):
            raise ProposalValidationError(
                "ignored_fields", "ignored_fields 必须是字符串数组")
    carried_keys = set(carried) if isinstance(carried, list) else set()
    ignored = sorted((set(params) & ignore_keys) | (carried_keys & ignore_keys))
    if ignored:
        result["ignored_fields"] = ignored
    return result


# ---------------------------------------------------------------------------
# F5：定投计划参数校验
# ---------------------------------------------------------------------------
# 计划操作永不接受的字段：启停必须显式走 toggle_plan；调度器簿记由服务端
# 维护。显式拒绝避免外部把状态藏进普通参数（roadmap 硬约束）。
PLAN_FORBIDDEN_FIELDS = {
    "enabled": "启停必须提交独立的 toggle_plan 提案，不能藏在其他操作参数中",
    "next_run": "next_run 由服务端/调度器维护，不接受外部指定",
    "last_run": "last_run 由调度器维护，不接受外部指定",
    "last_tx_id": "last_tx_id 由调度器维护，不接受外部指定",
}


def _reject_plan_forbidden_fields(params: dict) -> None:
    for key, message in PLAN_FORBIDDEN_FIELDS.items():
        if key in params:
            raise ProposalValidationError(key, message)


def _validate_plan_ref(params: dict) -> tuple[int, str]:
    """校验并返回 (plan_id, expected_digest)；计划版 update/toggle/delete 共用。"""
    plan_id = params.get("plan_id")
    if isinstance(plan_id, bool) or not isinstance(plan_id, int) or plan_id <= 0:
        raise ProposalValidationError("plan_id", "plan_id 必须是正整数")
    expected_digest = params.get("expected_digest")
    if not isinstance(expected_digest, str) or not _DIGEST_RE.fullmatch(
            expected_digest.strip().lower()):
        raise ProposalValidationError(
            "expected_digest",
            "expected_digest 必须是 64 位十六进制"
            "（取自 list_auto_invest_plans 返回的 row_digest）")
    return plan_id, expected_digest.strip().lower()


def _validate_plan_day(field: str, value: object,
                       low: int, high: int, hint: str = "") -> None:
    """day_of_week/day_of_month 校验；None 表示不适用（或显式清除）。"""
    if value is None:
        return
    if (isinstance(value, bool) or not isinstance(value, int)
            or not low <= value <= high):
        raise ProposalValidationError(field, f"{field} 范围 {low}-{high}{hint}")


def _validate_plan_config(config: dict) -> None:
    """校验一份**完整**计划配置（create 原样；update 为当前行 ∪ patch）。

    与网页 ``AutoInvestPlanCreate`` 交叉规则一致并更严格：非对应频率的
    day 字段必须为 None（update 可用显式 null 清除），避免残留字段歧义。
    """
    fund_code = config.get("fund_code")
    if not isinstance(fund_code, str) or not FUND_CODE_RE.fullmatch(
            fund_code.strip()):
        raise ProposalValidationError("fund_code", "基金代码必须是 6 位数字")
    amount = _number(config.get("amount"), "amount")
    if amount is None or amount <= 0:
        raise ProposalValidationError("amount", "定投金额必须大于 0")
    cadence = config.get("cadence")
    if cadence not in auto_invest.CADENCES:
        raise ProposalValidationError(
            "cadence", f"频率仅支持 {' / '.join(auto_invest.CADENCES)}")
    _validate_plan_day("day_of_week", config.get("day_of_week"), 0, 6,
                       "（0=周一）")
    _validate_plan_day("day_of_month", config.get("day_of_month"), 1, 31)
    dow = config.get("day_of_week")
    dom = config.get("day_of_month")
    if cadence in ("week", "biweek"):
        if dow is None:
            raise ProposalValidationError(
                "day_of_week",
                "week/biweek 频率需指定 day_of_week（0-6，0=周一）")
        if dom is not None:
            raise ProposalValidationError(
                "day_of_month",
                "week/biweek 频率不支持 day_of_month，请显式置为 null")
    elif cadence == "month":
        if dom is None:
            raise ProposalValidationError(
                "day_of_month", "month 频率需指定 day_of_month（1-31）")
        if dow is not None:
            raise ProposalValidationError(
                "day_of_week",
                "month 频率不支持 day_of_week，请显式置为 null")
    else:  # daily
        if dow is not None:
            raise ProposalValidationError(
                "day_of_week",
                "daily 频率不支持 day_of_week，请显式置为 null")
        if dom is not None:
            raise ProposalValidationError(
                "day_of_month",
                "daily 频率不支持 day_of_month，请显式置为 null")
    fee_mode = config.get("fee_mode", auto_invest.DEFAULT_FEE_MODE)
    if fee_mode not in auto_invest.FEE_MODES:
        raise ProposalValidationError(
            "fee_mode",
            f"fee_mode 仅支持 {' / '.join(auto_invest.FEE_MODES)}")


def _plan_config_from_params(params: dict) -> dict[str, Any]:
    """提取计划配置字段；缺省 None 交由 ``_validate_plan_config`` 判定。"""
    return {
        "fund_code": params.get("fund_code"),
        "amount": params.get("amount"),
        "cadence": params.get("cadence"),
        "day_of_week": params.get("day_of_week"),
        "day_of_month": params.get("day_of_month"),
        "channel": params.get("channel", ""),
        "note": params.get("note", "定投"),
        "fee_mode": params.get("fee_mode", auto_invest.DEFAULT_FEE_MODE),
    }


def validate_create_plan_params(params: object) -> dict[str, Any]:
    """校验 ``create_plan``：完整计划配置；新计划强制停用（不接受 enabled）。"""
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    _reject_plan_forbidden_fields(params)
    unknown = set(params) - set(PLAN_CONFIG_FIELDS)
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    config = _plan_config_from_params(params)
    _validate_plan_config(config)
    return {
        "fund_code": config["fund_code"].strip(),
        "amount": round(float(config["amount"]), 4),
        "cadence": config["cadence"],
        "day_of_week": config["day_of_week"],
        "day_of_month": config["day_of_month"],
        "channel": _clean_text(config["channel"], "channel", REASON_MAX_LEN),
        "note": _clean_text(config["note"], "note", REASON_MAX_LEN),
        "fee_mode": config["fee_mode"],
    }


def validate_update_plan_params(params: object) -> dict[str, Any]:
    """校验 ``update_plan``：部分字段 patch + 版本前置；不含启停字段。

    patch 中显式 null 表示清除 day 字段；合并后的完整配置必须满足
    ``_validate_plan_config``（由调用方在读取当前行后执行）。
    """
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    _reject_plan_forbidden_fields(params)
    allowed = {"plan_id", "expected_digest", *PLAN_CONFIG_FIELDS}
    unknown = set(params) - allowed
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    plan_id, expected_digest = _validate_plan_ref(params)
    patch: dict[str, Any] = {}
    if "fund_code" in params:
        value = params["fund_code"]
        if not isinstance(value, str) or not FUND_CODE_RE.fullmatch(
                value.strip()):
            raise ProposalValidationError("fund_code", "基金代码必须是 6 位数字")
        patch["fund_code"] = value.strip()
    if "amount" in params:
        amount = _number(params["amount"], "amount")
        if amount is None or amount <= 0:
            raise ProposalValidationError("amount", "定投金额必须大于 0")
        patch["amount"] = round(float(amount), 4)
    if "cadence" in params:
        if params["cadence"] not in auto_invest.CADENCES:
            raise ProposalValidationError(
                "cadence", f"频率仅支持 {' / '.join(auto_invest.CADENCES)}")
        patch["cadence"] = params["cadence"]
    if "day_of_week" in params:
        _validate_plan_day("day_of_week", params["day_of_week"], 0, 6,
                           "（0=周一）")
        patch["day_of_week"] = params["day_of_week"]
    if "day_of_month" in params:
        _validate_plan_day("day_of_month", params["day_of_month"], 1, 31)
        patch["day_of_month"] = params["day_of_month"]
    if "channel" in params:
        patch["channel"] = _clean_text(
            params["channel"], "channel", REASON_MAX_LEN)
    if "note" in params:
        patch["note"] = _clean_text(params["note"], "note", REASON_MAX_LEN)
    if "fee_mode" in params:
        if params["fee_mode"] not in auto_invest.FEE_MODES:
            raise ProposalValidationError(
                "fee_mode",
                f"fee_mode 仅支持 {' / '.join(auto_invest.FEE_MODES)}")
        patch["fee_mode"] = params["fee_mode"]
    if not patch:
        raise ProposalValidationError("params", "至少需要一个可修改字段")
    return {"plan_id": plan_id, "expected_digest": expected_digest, **patch}


def validate_toggle_plan_params(params: object) -> dict[str, Any]:
    """校验 ``toggle_plan``：显式 enable 布尔 + 版本前置。"""
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    allowed = {"plan_id", "expected_digest", "enable"}
    unknown = set(params) - allowed
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    plan_id, expected_digest = _validate_plan_ref(params)
    if "enable" not in params:
        raise ProposalValidationError(
            "enable", "enable 必填（true=启用，false=停用）")
    enable = params["enable"]
    if not isinstance(enable, bool):
        raise ProposalValidationError("enable", "enable 必须是布尔值")
    return {"plan_id": plan_id, "expected_digest": expected_digest,
            "enable": enable}


def validate_delete_plan_params(params: object) -> dict[str, Any]:
    """校验 ``delete_plan``：版本前置即可（不删历史交易）。"""
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    allowed = {"plan_id", "expected_digest"}
    unknown = set(params) - allowed
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    plan_id, expected_digest = _validate_plan_ref(params)
    return {"plan_id": plan_id, "expected_digest": expected_digest}


def validate_resolve_alert_params(params: object) -> dict[str, Any]:
    """校验 ``resolve_alert``：提醒类型/ID/目标状态 + 版本前置 + 可选 tx_id。

    只允许 ``pending -> confirmed|ignored`` 单向推进，不支持回滚到 pending。
    ``tx_id`` 仅用于把**已存在**的分红/再投资流水关联到分红提醒；止盈止损
    提醒不接受 tx_id。
    """
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    allowed = {"alert_type", "alert_id", "expected_digest", "status", "tx_id"}
    unknown = set(params) - allowed
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    alert_type = params.get("alert_type")
    if alert_type not in ALERT_TYPES:
        raise ProposalValidationError(
            "alert_type", f"alert_type 仅支持 {' / '.join(sorted(ALERT_TYPES))}")
    alert_id = params.get("alert_id")
    if isinstance(alert_id, bool) or not isinstance(alert_id, int) or alert_id <= 0:
        raise ProposalValidationError("alert_id", "alert_id 必须是正整数")
    expected_digest = params.get("expected_digest")
    if not isinstance(expected_digest, str) or not _DIGEST_RE.fullmatch(
            expected_digest.strip().lower()):
        raise ProposalValidationError(
            "expected_digest",
            "expected_digest 必须是 64 位十六进制"
            "（取自 list_alerts 返回的 row_digest）")
    status = params.get("status")
    if status not in ("confirmed", "ignored"):
        raise ProposalValidationError(
            "status", "status 仅支持 confirmed / ignored"
            "（不支持回滚为 pending，误处理请走网页更正）")
    tx_id = params.get("tx_id")
    if tx_id is not None:
        if isinstance(tx_id, bool) or not isinstance(tx_id, int) or tx_id <= 0:
            raise ProposalValidationError("tx_id", "tx_id 必须是正整数")
        if alert_type != "dividend" or status != "confirmed":
            raise ProposalValidationError(
                "tx_id", "tx_id 仅支持分红提醒且 status=confirmed 时关联")
    return {
        "alert_type": alert_type,
        "alert_id": alert_id,
        "expected_digest": expected_digest.strip().lower(),
        "status": status,
        "tx_id": tx_id,
    }


def validate_backfill_transaction_navs_params(
        params: object) -> dict[str, Any]:
    """校验 ``backfill_transaction_navs``：显式 tx_ids + 逐行版本前置 + 可选 fee。

    只接受「显式 tx_ids」语义（D2），不做「回填全部」。``items[].fee`` 仅在
    创建期费率未知时由 Agent 显式提供；顶层未知字段硬拒。
    """
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    unknown = set(params) - {"items"}
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    items = params.get("items")
    if not isinstance(items, list):
        raise ProposalValidationError("items", "items 必须是数组")
    if not items:
        raise ProposalValidationError("items", "items 不能为空")
    if len(items) > MAX_BATCH_ITEMS:
        raise ProposalValidationError(
            "items", f"回填条目数超过 {MAX_BATCH_ITEMS} 上限")
    cleaned: list[dict[str, Any]] = []
    seen: set[int] = set()
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            raise ProposalValidationError(
                "items", f"第 {idx} 条必须是对象")
        unknown_item = set(item) - {"tx_id", "expected_digest", "fee"}
        if unknown_item:
            raise ProposalValidationError(
                "items",
                f"第 {idx} 条包含不支持的参数："
                f"{', '.join(sorted(unknown_item))}")
        tx_id = item.get("tx_id")
        if isinstance(tx_id, bool) or not isinstance(tx_id, int) or tx_id <= 0:
            raise ProposalValidationError(
                "items", f"第 {idx} 条的 tx_id 必须是正整数")
        if tx_id in seen:
            raise ProposalValidationError(
                "items", f"第 {idx} 条的 tx_id={tx_id} 与批内重复")
        seen.add(tx_id)
        expected_digest = item.get("expected_digest")
        if not isinstance(expected_digest, str) or not _DIGEST_RE.fullmatch(
                expected_digest.strip().lower()):
            raise ProposalValidationError(
                "items",
                f"第 {idx} 条的 expected_digest 必须是 64 位十六进制"
                "（取自 get_transaction 返回的 row_digest）")
        clean_item: dict[str, Any] = {
            "tx_id": tx_id,
            "expected_digest": expected_digest.strip().lower(),
        }
        fee = _number(item.get("fee"), "fee") if "fee" in item else None
        if "fee" in item and fee is None:
            raise ProposalValidationError(
                "items", f"第 {idx} 条的 fee 不能为空（如需清除请用网页改单）")
        if fee is not None:
            clean_item["fee"] = fee
        cleaned.append(clean_item)
    return {"items": cleaned}


# 定投手动执行拒绝的字段：金额/渠道/备注一律取自计划快照，T+1 与调度器
# 簿记由服务端维护，避免 Agent 覆盖账本语义或伪造状态。
EXECUTE_PLAN_FORBIDDEN_FIELDS = {
    "amount": "执行金额取自计划快照，不接受外部指定",
    "fund_code": "基金代码取自计划快照，不接受外部指定",
    "channel": "渠道取自计划快照，不接受外部指定",
    "note": "备注取自计划快照，不接受外部指定",
    "is_t1": "is_t1 由创建时点与交易日自动判定",
    "enabled": "启停必须提交独立的 toggle_plan 提案",
    "next_run": "next_run 由服务端/调度器维护，不接受外部指定",
    "last_run": "last_run 由服务端/调度器维护，不接受外部指定",
    "last_tx_id": "last_tx_id 由服务端/调度器维护，不接受外部指定",
}
# 允许补记的历史窗口（天）。与 F6 设计稿一致：today-7 <= trade_date <= today。
EXECUTE_PLAN_MAX_BACKFILL_DAYS = 7


def validate_execute_plan_params(
        params: object, *, now: datetime | None = None) -> dict[str, Any]:
    """校验 ``execute_plan``：计划引用 + 版本前置 + 交易日 + 可选 fee。

    ``trade_date`` 缺省取创建当天（上海时区）；只允许最近 7 天内且不得未来。
    金额/渠道/备注/T+1 标记一律由服务端从计划与创建时点推导，硬拒外部覆盖。
    """
    if not isinstance(params, dict):
        raise ProposalValidationError("params", "params 必须是对象")
    for key, message in EXECUTE_PLAN_FORBIDDEN_FIELDS.items():
        if key in params:
            raise ProposalValidationError(key, message)
    allowed = {"plan_id", "expected_digest", "trade_date", "fee"}
    unknown = set(params) - allowed
    if unknown:
        raise ProposalValidationError(
            "params", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    plan_id, expected_digest = _validate_plan_ref(params)
    # 只有创建期（显式传入 now）才做「最近 7 天」窗口校验。审批期参数已固化，
    # 若按审批时刻重新校验窗口，创建于窗口边缘的合法提案会在等待审批后失效。
    if now is not None:
        today = now.strftime("%Y-%m-%d")
        raw_date = params.get("trade_date", today)
    else:
        raw_date = params.get("trade_date")
        if raw_date is None:
            raise ProposalValidationError(
                "trade_date", "trade_date 缺失（提案参数不完整）")
    if not isinstance(raw_date, str) or not DATE_RE.fullmatch(
            raw_date.strip()):
        raise ProposalValidationError(
            "trade_date", "trade_date 必须是 YYYY-MM-DD 格式")
    trade_date = raw_date.strip()
    try:
        parsed = datetime.strptime(trade_date, "%Y-%m-%d").date()
    except ValueError as exc:
        raise ProposalValidationError(
            "trade_date", "trade_date 不是合法日期") from exc
    if now is not None:
        today_date = now.date()
        earliest = today_date - timedelta(days=EXECUTE_PLAN_MAX_BACKFILL_DAYS)
        if parsed > today_date:
            raise ProposalValidationError(
                "trade_date", "trade_date 不能晚于今天")
        if parsed < earliest:
            raise ProposalValidationError(
                "trade_date",
                f"trade_date 最早为 {earliest.isoformat()}"
                f"（仅允许补记最近 {EXECUTE_PLAN_MAX_BACKFILL_DAYS} 天）")
    fee = _number(params.get("fee"), "fee") if "fee" in params else None
    # 仅创建期拒绝显式 null；审批期的 params_json 固化后总带 fee 键（可能是
    # None，表示创建时由服务端抓取并写入 summary 快照）。
    if now is not None and "fee" in params and fee is None:
        raise ProposalValidationError(
            "fee", "fee 不能为空（如需由服务端计算请省略该字段）")
    return {
        "plan_id": plan_id,
        "expected_digest": expected_digest,
        "trade_date": trade_date,
        "fee": fee,
    }


def _merge_plan_patch(row: dict | sqlite3.Row, clean: dict) -> dict[str, Any]:
    """把 update patch 合并到当前行配置；patch 显式 null 表示清除该字段。"""
    base = dict(row) if isinstance(row, sqlite3.Row) else row
    return {
        key: clean[key] if key in clean else base.get(key)
        for key in PLAN_CONFIG_FIELDS
    }


def _plan_snapshot(row: dict | sqlite3.Row) -> dict[str, Any]:
    """从计划行生成展示快照（配置字段 + 调度器状态，用于前后对比）。"""
    data = dict(row) if isinstance(row, sqlite3.Row) else row
    fee_mode = data.get("fee_mode") or auto_invest.DEFAULT_FEE_MODE
    return {
        "fund_code": data.get("fund_code") or "",
        "amount": data.get("amount"),
        "cadence": data.get("cadence") or "",
        "cadence_label": CADENCE_LABELS.get(data.get("cadence") or "", ""),
        "day_of_week": data.get("day_of_week"),
        "day_of_month": data.get("day_of_month"),
        "channel": data.get("channel") or "",
        "note": data.get("note") or "",
        "fee_mode": fee_mode,
        "fee_mode_label": FEE_MODE_LABELS.get(fee_mode, fee_mode),
        "enabled": bool(data.get("enabled")),
        "next_run": data.get("next_run"),
        "last_run": data.get("last_run"),
    }


def _plan_schedule_label(
        cadence: str, day_of_week: int | None,
        day_of_month: int | None) -> str:
    """人类可读的排期标签：每日 / 每周四 / 每两周的周四 / 每月15日。"""
    if cadence == "week" and day_of_week is not None:
        return f"每周{_WEEKDAY_CHARS[day_of_week]}"
    if cadence == "biweek" and day_of_week is not None:
        return f"每两周的周{_WEEKDAY_CHARS[day_of_week]}"
    if cadence == "month" and day_of_month is not None:
        return f"每月{day_of_month}日"
    return CADENCE_LABELS.get(cadence, cadence)


def _resolve_plan_row(
        conn: sqlite3.Connection, clean: dict,
) -> tuple[sqlite3.Row | None, ProposalResult | None]:
    """定位 update/toggle/delete 的目标计划并校验版本；返回 (row, error)。"""
    plan_id = int(clean["plan_id"])
    row = db.get_auto_invest_plan_conn(conn, plan_id)
    if row is None:
        return None, ProposalResult(
            404, "target_not_found", f"未找到定投计划 {plan_id}",
            {"plan_id": plan_id})
    if auto_invest.plan_row_digest(row) != clean["expected_digest"]:
        return None, ProposalResult(
            409, "target_changed",
            "目标定投计划已被修改，请通过 list_auto_invest_plans 重新读取"
            "row_digest 后再提案",
            {"plan_id": plan_id})
    return row, None


def _validate_alert_tx_link(
        conn: sqlite3.Connection, alert: sqlite3.Row,
        tx_id: int) -> ProposalResult | None:
    """校验分红提醒关联的流水：存在、分红/再投资、同基金、未被占用。"""
    tx = db.get_transaction_conn(conn, tx_id)
    if tx is None:
        return ProposalResult(
            409, "tx_not_found", f"未找到要关联的交易 {tx_id}",
            {"alert_id": alert["id"], "tx_id": tx_id})
    if tx["action"] not in ("dividend", "reinvest"):
        return ProposalResult(
            409, "tx_mismatch",
            "关联流水必须是分红或红利再投资交易",
            {"alert_id": alert["id"], "tx_id": tx_id, "action": tx["action"]})
    if (tx["fund_code"] or "").strip() != (alert["fund_code"] or "").strip():
        return ProposalResult(
            409, "tx_mismatch", "关联流水与提醒的基金不一致",
            {"alert_id": alert["id"], "tx_id": tx_id})
    linked = conn.execute(
        "SELECT id FROM dividend_alerts WHERE tx_id=? AND id<>? LIMIT 1",
        (tx_id, alert["id"])).fetchone()
    if linked is not None:
        return ProposalResult(
            409, "tx_already_linked",
            f"该流水已关联提醒 #{linked['id']}，不能重复关联",
            {"alert_id": alert["id"], "tx_id": tx_id,
             "linked_alert_id": linked["id"]})
    return None


# ---------------------------------------------------------------------------
# F6.2：交易回填（写事务外预计算 + 审批零联网）
# ---------------------------------------------------------------------------
_BACKFILL_FEE_SOURCE_LABELS = {
    "existing": "沿用原手续费",
    "locked": "沿用已锁定手续费",
    "fetched": "按本地/抓取费率计算",
    "explicit": "Agent 显式提供",
    "needs_fee": "创建时抓取费率或显式提供 fee",
}


def _backfill_nav_date(tx: Transaction) -> str:
    """回填应采用的净值日期：T+1 用次日，其余用成交当日。"""
    if tx.is_t1:
        d = datetime.strptime(tx.date, "%Y-%m-%d")
        return (d + timedelta(days=1)).strftime("%Y-%m-%d")
    return tx.date


def _backfill_fee(tx: Transaction) -> tuple[float, str, str | None, str]:
    """回填时的费率快照；返回 (fee, fee_source, reason, message)。

    口径与网页/调度器离线回填一致（``if not tx.fee: 抓取``）：已有非零手续费
    沿用；为 0/NULL 时按方向抓取（买入按金额、卖出按份额）。费率未知
    （``fee_unknown``）、净值待确认（``pending_nav``）或卖出无买入记录
    （``no_buy_record``）时返回 ``fee_unknown``——后两者都无法可靠计算持有期
    费率，要求 Agent 显式给 ``fee``，避免静默回填错误的 0。
    分红/再投资不涉及手续费，沿用 0。只读计算、不产生任何写操作；费率缺失时
    可能联网抓取费率（带内存缓存），故本函数必须在写事务之外调用。
    """
    if tx.fee_locked:
        # 手续费已锁定（计划免收 / 显式 fee）：不得重算，否则免收的 0 会被
        # 公开费率覆盖。
        return tx.fee, "locked", None, ""
    if tx.fee:
        return tx.fee, "existing", None, ""
    if tx.action == "buy":
        if not tx.amount:
            return 0.0, "", "fee_unknown", "缺少申购金额，无法计算买入手续费"
        res = fetch_fund.calc_purchase_fee(tx.fund_code, float(tx.amount))
        if res.code == "fee_unknown":
            return 0.0, "", "fee_unknown", (
                f"{tx.fund_code} 申购费率未知，无法计算手续费；"
                "请显式提供 fee 后再提案")
        return res.fee, "fetched", None, ""
    if tx.action == "sell" and tx.shares:
        res = fetch_fund.calc_redemption_fee(
            tx.fund_code, tx.date, float(tx.shares))
        if res.code == "no_buy_record":
            return 0.0, "", "fee_unknown", (
                f"{tx.fund_code} 无买入记录，无法按持有期计算赎回费；"
                "请显式提供 fee 后再提案")
        if res.code in ("fee_unknown", "pending_nav"):
            return 0.0, "", "fee_unknown", (
                f"{tx.fund_code} 赎回费率/确认净值未知，无法计算手续费；"
                "请显式提供 fee 后再提案")
        return res.fee, "fetched", None, ""
    # 再投资等其他方向不涉及手续费，沿用 0。
    return 0.0, "existing", None, ""


def _preview_backfill_row(conn: sqlite3.Connection, row: sqlite3.Row,
                          explicit_fee: float | None, *,
                          fetch_fee: bool = True,
                          ) -> tuple[dict | None, str | None, str]:
    """离线预览某行回填后的 nav/shares/amount/fee 快照（不写库）。

    返回 ``(snapshot, reason, message)``：``reason`` 为 None 表示可回填，
    ``snapshot`` 含 ``tx_id/fund_code/date/nav_date/before/after/fee_source``。

    ``fetch_fee=False`` 供 ``precheck_backfill`` 使用：**完全不联网**，只查本地
    净值；缺失手续费的行标记 ``fee_source="needs_fee"`` + ``fee_pending=True``，
    由创建提案时再抓取（或由 Agent 显式给 ``fee``）。``before``/``after`` 仅
    覆盖回填的四字段（nav/shares/amount/fee）。
    """
    tx = Transaction.from_row(row)
    nav_date = _backfill_nav_date(tx)
    before = {
        "nav": _norm_field(tx.nav), "shares": _norm_field(tx.shares),
        "amount": _norm_field(tx.amount), "fee": _norm_field(tx.fee),
    }
    nav_row = db.get_nav_on_or_after_conn(conn, tx.fund_code, nav_date)
    if nav_row is None:
        return None, "nav_unavailable", (
            f"本地净值表缺少 {tx.fund_code} 在 {nav_date} 当天或之后的净值")
    tx.nav = float(nav_row["nav"])
    fee_source: str
    fee_pending = False
    if explicit_fee is not None:
        tx.fee = float(explicit_fee)
        fee_source = "explicit"
    elif tx.fee_locked:
        fee_source = "locked"
    elif tx.fee:
        fee_source = "existing"
    elif fetch_fee:
        fee, fee_source, reason, message = _backfill_fee(tx)
        if reason is not None:
            return None, reason, message
        tx.fee = fee
    elif tx.action == "buy":
        if not tx.amount:
            return None, "fee_unknown", (
                "缺少申购金额，无法计算买入手续费；请显式提供 fee 后再提案")
        fee_source = "needs_fee"
        fee_pending = True
    elif tx.action == "sell" and tx.shares:
        fee_source = "needs_fee"
        fee_pending = True
    else:
        # 分红/再投资等无手续费方向，与 ``_backfill_fee`` 口径一致。
        fee_source = "existing"
    after = {
        "nav": _norm_field(tx.nav), "shares": _norm_field(tx.shares),
        "amount": _norm_field(tx.amount), "fee": _norm_field(tx.fee),
    }
    if not fee_pending:
        tx.normalize()
        if not tx.is_valid():
            return None, "invalid_row", "回填后交易信息仍不完整，无法回填"
        after = {
            "nav": _norm_field(tx.nav), "shares": _norm_field(tx.shares),
            "amount": _norm_field(tx.amount), "fee": _norm_field(tx.fee),
        }
    snapshot = {
        "tx_id": tx.id, "fund_code": tx.fund_code, "date": tx.date,
        "nav_date": nav_date, "before": before, "after": after,
        "fee_source": fee_source,
        "fee_source_label": _BACKFILL_FEE_SOURCE_LABELS.get(fee_source, ""),
        "fee_pending": fee_pending,
    }
    return snapshot, None, ""


# 回填整批拒绝时对外 code 的优先级：结构/存在性问题优先于数据可用性问题。
_BACKFILL_REJECT_PRIORITY = (
    "target_not_found", "dividend_not_backfillable", "nav_present",
    "target_changed", "nav_unavailable", "fee_unknown", "invalid_row",
)


def _backfill_reject(problems: list[dict]) -> ProposalResult:
    """把回填预计算的行级问题汇总为整批拒绝结果（含逐行 ``issues``）。

    分红行（``dividend_not_backfillable``）语义上是参数非法，返回 422；
    其余为并发/数据冲突，返回 409。对外 ``code`` 取优先级最高的问题。
    """
    ranked = sorted(
        problems,
        key=lambda p: _BACKFILL_REJECT_PRIORITY.index(p["reason"])
        if p["reason"] in _BACKFILL_REJECT_PRIORITY else len(
            _BACKFILL_REJECT_PRIORITY))
    first = ranked[0]
    http_status = 422 if first["reason"] == "dividend_not_backfillable" else 409
    if len(ranked) > 1:
        message = (f"第 {first['index'] + 1} 行不可回填：{first['message']}"
                   f"（共 {len(ranked)} 行存在问题）")
    else:
        message = f"第 {first['index'] + 1} 行不可回填：{first['message']}"
    return ProposalResult(
        http_status, first["reason"], message, {"issues": ranked})


def _check_backfill_target(
        conn: sqlite3.Connection, index: int, item: dict,
) -> tuple[sqlite3.Row | None, dict | None]:
    """校验单行回填目标；返回 ``(row, problem)``。

    只做数据库读取与摘要比对，不联网、不写库。``problem`` 非 None 时
    ``row`` 为 None，结构为 ``{index, tx_id, reason, message}``。
    """
    tx_id = int(item["tx_id"])
    row = db.get_transaction_conn(conn, tx_id)
    if row is None:
        return None, {
            "index": index, "tx_id": tx_id, "reason": "target_not_found",
            "message": f"未找到交易 {tx_id}"}
    if row["action"] == "dividend":
        return None, {
            "index": index, "tx_id": tx_id,
            "reason": "dividend_not_backfillable",
            "message": "分红交易的 nav 是每份分红金额而非基金净值，"
                       "不能按净值回填（请走网页改单）"}
    if row["nav"] is not None:
        return None, {
            "index": index, "tx_id": tx_id, "reason": "nav_present",
            "message": f"交易 {tx_id} 已有净值，无需回填"}
    if transaction_row_digest(row) != item["expected_digest"]:
        return None, {
            "index": index, "tx_id": tx_id, "reason": "target_changed",
            "message": f"交易 {tx_id} 已被修改，请通过 get_transaction "
                       "重新读取 row_digest 后再提案"}
    return row, None


def _prepare_backfill_items(conn: sqlite3.Connection,
                            items: list[dict]) -> tuple[list[dict],
                                                        ProposalResult | None]:
    """逐行校验并预计算回填快照；任一行不可执行则整批拒绝。

    **必须在 ``write=True`` 事务之外调用**：``_backfill_fee`` 可能触发费率
    抓取（联网），且 ``calc_redemption_fee`` 会自开连接读库，放在
    ``BEGIN IMMEDIATE`` 写事务内会长时间持锁。调用方可传入只读连接，
    拿到快照后再进写事务；写事务内应调用 ``_verify_backfill_targets`` 复读。

    返回 ``(prepared, error)``：``prepared`` 每条为 ``_preview_backfill_row``
    的快照（另带 ``index``），``error`` 非 None 时整批不创建。
    """
    problems: list[dict] = []
    prepared: list[dict] = []
    for idx, item in enumerate(items):
        row, problem = _check_backfill_target(conn, idx, item)
        if problem is not None:
            problems.append(problem)
            continue
        snapshot, reason, message = _preview_backfill_row(
            conn, row, item.get("fee"))
        if reason is not None:
            problems.append({
                "index": idx, "tx_id": int(item["tx_id"]),
                "reason": reason, "message": message})
            continue
        snapshot["index"] = idx
        prepared.append(snapshot)
    if problems:
        return [], _backfill_reject(problems)
    return prepared, None


def _verify_backfill_targets(conn: sqlite3.Connection,
                             items: list[dict]) -> ProposalResult | None:
    """在写事务内复读回填目标，确认 ``nav IS NULL`` 且摘要未变。

    只读校验、不联网；预计算与写事务之间若有并发修改，整批拒绝（与审批期
    版本前置一致），避免把过期快照写进提案。
    """
    problems: list[dict] = []
    for idx, item in enumerate(items):
        _, problem = _check_backfill_target(conn, idx, item)
        if problem is not None:
            problems.append(problem)
    if problems:
        return _backfill_reject(problems)
    return None


def _execute_plan_purchasable_message(reason: str) -> str:
    return {
        "suspended": "基金当前暂停申购/处于封闭期，不能执行定投",
        "limit_exceeded": "计划金额超过基金单日限购额度，不能执行定投",
        "below_minimum": "计划金额低于基金购买起点，不能执行定投",
    }.get(reason, "基金当前不可申购，不能执行定投")


def _executed_plan_trade_exists(
        conn: sqlite3.Connection, plan_id: int, trade_date: str) -> bool:
    """检查同一计划、同一交易日是否已有**任何来源**的成功执行。

    ``last_run == trade_date`` 只能拦截「今天」的重复执行；补记历史日期时
    ``last_run`` 取 ``max(现有, trade_date)``，不会回退成历史日期，因此需要
    额外查执行事实。覆盖三类来源：

    1. 成功的 execute_plan 提案（提案保留 30 天，覆盖 7 天补记窗口）；
    2. 调度器批量执行审计：``auto_invest_execute`` 的 ``detail.items`` 逐计划
       记录，仅 ``status="success"`` 且 plan_id/date 匹配才算（skip/error/
       holiday 不产生流水）；
    3. 网页手动执行审计：``detail.plan_id`` 匹配，detail 无 trade_date，
       执行日取审计 ts 的日期（网页执行恒在当天）；提案审批审计另带
       ``trade_date``，优先用它。

    选审计而非按 transactions 金额/备注匹配：审计按计划精确归因，不会误伤
    用户同日同基金的手动买入；调度器/网页/提案三条路径都写该审计，且审计
    保留期可配（30–3650 天，下限 30 天仍远大于 7 天补记窗口）。审批在同一
    ``BEGIN IMMEDIATE`` 事务内串行执行，能可靠看到前一笔已提交的执行记录。
    """
    rows = conn.execute(
        "SELECT params_json FROM operation_proposals "
        "WHERE operation_type=? AND status=?",
        (OPERATION_EXECUTE_PLAN, STATUS_SUCCEEDED)).fetchall()
    for other in rows:
        try:
            other_params = json.loads(other["params_json"] or "{}")
        except ValueError:
            continue
        if (other_params.get("plan_id") == plan_id
                and other_params.get("trade_date") == trade_date):
            return True
    audit_rows = conn.execute(
        "SELECT ts, detail FROM audit_log WHERE action=?",
        ("auto_invest_execute",)).fetchall()
    for audit in audit_rows:
        try:
            detail = json.loads(audit["detail"] or "{}")
        except ValueError:
            continue
        if not isinstance(detail, dict):
            continue
        # 网页手动 / 提案审批：detail 直接带 plan_id。
        if detail.get("plan_id") == plan_id:
            executed_date = detail.get("trade_date") or (audit["ts"] or "")[:10]
            if executed_date == trade_date:
                return True
        # 调度器批量：detail.items 逐计划记录，只认成功项。
        items = detail.get("items")
        if isinstance(items, list):
            for item in items:
                if (isinstance(item, dict)
                        and item.get("status") == "success"
                        and item.get("plan_id") == plan_id
                        and item.get("date") == trade_date):
                    return True
    return False


def _check_execute_plan_target(
        conn: sqlite3.Connection, clean: dict, now: datetime,
) -> tuple[dict | None, ProposalResult | None]:
    """校验定投执行目标：存在、digest、当日/历史幂等、可投性。

    只做数据库读取，不联网、不写库。返回 ``(context, error)``；``context``
    含目标行与创建当天日期。
    """
    plan_id = int(clean["plan_id"])
    row = db.get_auto_invest_plan_conn(conn, plan_id)
    if row is None:
        return None, ProposalResult(
            404, "target_not_found", f"未找到定投计划 {plan_id}",
            {"plan_id": plan_id})
    if auto_invest.plan_row_digest(row) != clean["expected_digest"]:
        return None, ProposalResult(
            409, "target_changed",
            "目标定投计划已被修改，请通过 list_auto_invest_plans 重新读取"
            " row_digest 后再提案", {"plan_id": plan_id})
    trade_date = clean["trade_date"]
    today = now.strftime("%Y-%m-%d")
    last_run = row["last_run"] or ""
    if last_run == trade_date:
        return None, ProposalResult(
            409, "already_executed",
            "该计划在目标交易日已执行，无需重复提案",
            {"plan_id": plan_id, "trade_date": trade_date,
             "tx_id": row["last_tx_id"]})
    if trade_date != today and _executed_plan_trade_exists(
            conn, plan_id, trade_date):
        return None, ProposalResult(
            409, "already_executed",
            "该计划在目标交易日已有成功执行记录，请勿重复补记",
            {"plan_id": plan_id, "trade_date": trade_date})
    purchasable, reason, detail = auto_invest._check_purchasable_conn(
        conn, row["fund_code"], float(row["amount"] or 0))
    if not purchasable:
        return None, ProposalResult(
            409, reason, _execute_plan_purchasable_message(reason),
            {"plan_id": plan_id, "reason": reason, **detail})
    return {"row": row, "today": today}, None


def _prepare_execute_plan(
        conn: sqlite3.Connection, clean: dict, now: datetime,
) -> tuple[dict | None, ProposalResult | None]:
    """预计算定投执行快照；**必须在写事务之外调用**（费率抓取可能联网）。

    返回 ``(snapshot, error)``。快照包含计划前值、金额、交易日、T+1 标记、
    费率与来源、展示警告；审批期只复读校验并写这份快照，不重算漂移值。
    """
    context, error = _check_execute_plan_target(conn, clean, now)
    if error is not None:
        return None, error
    assert context is not None
    row = context["row"]
    today = context["today"]
    trade_date = clean["trade_date"]
    amount = float(row["amount"] or 0)
    is_t1 = trade_date == today and now.hour >= config.T1_CUTOFF_HOUR

    fee = clean.get("fee")
    fee_locked = False
    if fee is not None:
        # 显式 fee（含 0）是调用方的确定值：锁定，防止净值回填重算覆盖
        # （Agent 一次性免收 = fee=0 的关键保护）。
        fee = float(fee)
        fee_source = "explicit"
        fee_locked = True
    elif (row["fee_mode"] or auto_invest.DEFAULT_FEE_MODE) == "free":
        # 计划级免手续费（定投卡券）：不抓费率，锁定 0。
        fee = 0.0
        fee_source = "plan_free"
        fee_locked = True
    else:
        fee_result = fetch_fund.calc_purchase_fee(row["fund_code"], amount)
        # calc_purchase_fee 在费率未知时返回 fee=0 + code="fee_unknown"；
        # 不能把 0 当成已知费率静默写入（与 F6.2 回填口径一致）。
        if fee_result.code == "fee_unknown":
            return None, ProposalResult(
                409, "fee_unknown",
                "无法获取申购费率，请显式提供 fee 后重试",
                {"plan_id": int(clean["plan_id"]),
                 "fund_code": row["fund_code"], "trade_date": trade_date})
        fee = float(fee_result.fee or 0)
        fee_source = "fetched"

    warnings: list[str] = []
    if trade_date != today:
        warnings.append(
            "补记历史交易日：只新增一笔买入流水，不会重算 next_run；"
            "可能与调度器的当期执行并存")
    if not row["enabled"]:
        warnings.append("计划当前停用，本次为人工确认后的手动执行")
    if is_t1:
        warnings.append("T+1 确认：15:00 后提交，份额按次日净值确认")
    # 以 A 股交易日历为准（含法定节假日/调休；日历缺失时 fail-open 退化为
    # 周末判断），非交易日不硬阻断，只提示净值确认可能顺延。
    if not db.is_trading_day_conn(conn, trade_date):
        warnings.append(
            "目标交易日不是 A 股交易日（周末/节假日），"
            "净值确认可能顺延到之后首个净值日")

    snapshot = {
        "plan_id": int(clean["plan_id"]),
        "fund_code": row["fund_code"],
        "amount": amount,
        "cadence": row["cadence"],
        "day_of_week": row["day_of_week"],
        "day_of_month": row["day_of_month"],
        "channel": row["channel"] or "",
        "note": row["note"] or "",
        "trade_date": trade_date,
        "is_t1": is_t1,
        "fee": fee,
        "fee_locked": fee_locked,
        "fee_source": fee_source,
        "plan_before": _plan_snapshot(row),
        "warnings": warnings,
    }
    return snapshot, None


def _verify_execute_plan_target(
        conn: sqlite3.Connection, clean: dict, snapshot: dict, now: datetime,
) -> ProposalResult | None:
    """在写事务内复读定投执行目标，确认预计算后计划/可投性未变化。"""
    context, error = _check_execute_plan_target(conn, clean, now)
    if error is not None:
        return error
    assert context is not None
    row = context["row"]
    # 计划配置（含金额/渠道/备注/启停）由 digest 覆盖；这里额外复核预计算
    # 与写事务之间没有跨日/可投性漂移。
    if snapshot.get("trade_date") != clean["trade_date"]:
        return ProposalResult(
            409, "target_changed", "提案交易日已变化，请重新提案",
            {"plan_id": int(clean["plan_id"])})
    if row["fund_code"] != snapshot.get("fund_code"):
        return ProposalResult(
            409, "target_changed", "目标计划基金已变化，请重新提案",
            {"plan_id": int(clean["plan_id"])})
    return None


# 回填预检（只读盘点）最大返回条目数；与提案 batch 上限一致。
MAX_PRECHECK_BACKFILL_ITEMS = MAX_BATCH_ITEMS


def _candidate_backfill_rows(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """取全部回填候选行：nav IS NULL 且非分红的前 ``MAX_PRECHECK_BACKFILL_ITEMS`` 行。

    显式 ``tx_ids`` 的逐行取数由 ``precheck_backfill`` 自行完成，
    不存在的 id 也要输出 ``target_not_found`` 盘点项。
    """
    return conn.execute(
        "SELECT * FROM transactions WHERE nav IS NULL AND action<>'dividend' "
        "ORDER BY date ASC, id ASC LIMIT ?",
        (MAX_PRECHECK_BACKFILL_ITEMS,)).fetchall()


def _backfill_item_view(conn: sqlite3.Connection, row: sqlite3.Row,
                        explicit_fee: float | None) -> tuple[dict, str | None,
                                                             str]:
    """渲染回填候选行的盘点视图；返回 ``(item, reason, message)``。

    ``reason`` 非 None 表示该行当前不可回填；``row_digest`` 供 Agent 直接
    构造提案的 ``expected_digest``。
    """
    tx_id = row["id"]
    action = row["action"]
    fund_code = row["fund_code"]
    base: dict[str, Any] = {
        "tx_id": tx_id, "fund_code": fund_code,
        "fund_name": fund_name_in_conn(conn, fund_code) or fund_code,
        "action": action, "date": row["date"],
        "is_t1": bool(row["is_t1"]),
        "row_digest": transaction_row_digest(row),
        "before": {
            "nav": _norm_field(row["nav"]), "shares": _norm_field(row["shares"]),
            "amount": _norm_field(row["amount"]), "fee": _norm_field(row["fee"]),
        },
    }
    if action == "dividend":
        base.update(
            backfillable=False, reason="dividend_not_backfillable",
            message="分红交易的 nav 是每份分红金额而非基金净值，不能按净值回填")
        return base, "dividend_not_backfillable", base["message"]
    if row["nav"] is not None:
        base.update(backfillable=False, reason="nav_present",
                    message="已有净值，无需回填")
        return base, "nav_present", base["message"]
    snapshot, reason, message = _preview_backfill_row(
        conn, row, explicit_fee, fetch_fee=False)
    if reason is not None:
        base.update(backfillable=False, reason=reason, message=message)
        return base, reason, message
    base.update(
        backfillable=True, reason=None, message="",
        nav_date=snapshot["nav_date"], after=snapshot["after"],
        fee_source=snapshot["fee_source"],
        fee_source_label=snapshot["fee_source_label"],
        fee_pending=snapshot["fee_pending"])
    return base, None, ""


def precheck_backfill(input_data: object) -> dict[str, Any]:
    """只读盘点可回填净值的候选行；不写账本、不创建提案、**完全不联网**。

    只查本地 ``nav_history``；缺失手续费的行标记 ``fee_source="needs_fee"`` +
    ``fee_pending=true``，由创建提案时再抓取（或由 Agent 显式给 ``fee``），
    因此预检本身绝不触发费率抓取。接受 ``{"tx_ids"?: [int, ...]}``：省略
    ``tx_ids`` 时返回全部 nav IS NULL 的非分红行（上限
    ``MAX_PRECHECK_BACKFILL_ITEMS``）；给定 ``tx_ids`` 时按给定顺序逐行报告
    （含不可回填原因；不存在的 id 输出 ``reason="target_not_found"``）。
    每行返回 ``row_digest``、净值可用性与回填后的
    ``after`` 快照，供 Agent 直接构造提案。
    """
    if not isinstance(input_data, dict):
        raise ProposalValidationError("input", "input 必须是对象")
    unknown = set(input_data) - {"tx_ids"}
    if unknown:
        raise ProposalValidationError(
            "input", f"包含不支持的参数：{', '.join(sorted(unknown))}")
    tx_ids_raw = input_data.get("tx_ids")
    tx_ids: list[int] | None = None
    if tx_ids_raw is not None:
        if not isinstance(tx_ids_raw, list) or not tx_ids_raw:
            raise ProposalValidationError("tx_ids", "tx_ids 必须是非空数组")
        if len(tx_ids_raw) > MAX_PRECHECK_BACKFILL_ITEMS:
            raise ProposalValidationError(
                "tx_ids", f"tx_ids 数量超过 {MAX_PRECHECK_BACKFILL_ITEMS} 上限")
        cleaned: list[int] = []
        for value in tx_ids_raw:
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ProposalValidationError(
                    "tx_ids", "tx_ids 必须是正整数数组")
            cleaned.append(value)
        if len(set(cleaned)) != len(cleaned):
            raise ProposalValidationError("tx_ids", "tx_ids 批内不能重复")
        tx_ids = cleaned

    with db.get_connection() as conn:
        if tx_ids is not None:
            candidates: list[tuple[int, sqlite3.Row | None]] = [
                (tx_id, db.get_transaction_conn(conn, tx_id))
                for tx_id in tx_ids]
        else:
            candidates = [(row["id"], row)
                          for row in _candidate_backfill_rows(conn)]
        items: list[dict[str, Any]] = []
        ready = 0
        for tx_id, row in candidates:
            if row is None:
                # 显式请求但不存在的 id 也要逐行报告，不能被静默丢弃。
                items.append({
                    "tx_id": tx_id, "backfillable": False,
                    "reason": "target_not_found",
                    "message": f"未找到交易 {tx_id}"})
                continue
            item, reason, _ = _backfill_item_view(conn, row, None)
            if reason is None:
                ready += 1
            items.append(item)
    return {
        "total": len(items), "ready": ready,
        "unavailable": len(items) - ready, "items": items,
    }


def _validate_proposal_params(
        operation_type: str, params: object, *,
        now: datetime | None = None) -> dict:
    """按操作类型分派参数校验；返回规范化后的参数字典。

    ``now`` 仅用于 ``execute_plan`` 解析缺省交易日；审批期参数已固化，无需再传。
    """
    if operation_type == OPERATION_ADD_TRANSACTION:
        return validate_add_transaction_params(params)
    if operation_type == OPERATION_UPDATE_TRANSACTION:
        return validate_update_transaction_params(params)
    if operation_type == OPERATION_DELETE_TRANSACTION:
        return validate_delete_transaction_params(params)
    if operation_type == OPERATION_ADD_CONVERSION:
        return validate_add_conversion_params(params)
    if operation_type == OPERATION_DELETE_CONVERSION:
        return validate_delete_conversion_params(params)
    if operation_type == OPERATION_BATCH_IMPORT:
        return validate_batch_import_params(params)
    if operation_type == OPERATION_CREATE_PLAN:
        return validate_create_plan_params(params)
    if operation_type == OPERATION_UPDATE_PLAN:
        return validate_update_plan_params(params)
    if operation_type == OPERATION_TOGGLE_PLAN:
        return validate_toggle_plan_params(params)
    if operation_type == OPERATION_DELETE_PLAN:
        return validate_delete_plan_params(params)
    if operation_type == OPERATION_RESOLVE_ALERT:
        return validate_resolve_alert_params(params)
    if operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
        return validate_backfill_transaction_navs_params(params)
    if operation_type == OPERATION_EXECUTE_PLAN:
        return validate_execute_plan_params(params, now=now)
    raise ProposalValidationError(
        "operation_type", f"操作类型不受支持：{operation_type}")


def _resolve_target_row(
    conn: sqlite3.Connection, clean: dict, operation_type: str,
) -> tuple[sqlite3.Row | None, ProposalResult | None]:
    """定位 update/delete 的目标行并校验版本与转换腿；返回 (row, error)。"""
    del operation_type  # 目标定位规则对 update/delete 相同
    tx_id = int(clean["tx_id"])
    row = conn.execute(
        "SELECT * FROM transactions WHERE id=?", (tx_id,)).fetchone()
    if row is None:
        return None, ProposalResult(
            404, "target_not_found", f"未找到交易 {tx_id}",
            {"tx_id": tx_id})
    if transaction_row_digest(row) != clean["expected_digest"]:
        return None, ProposalResult(
            409, "target_changed",
            "目标交易已被修改，请通过 get_transaction 重新读取后再提案",
            {"tx_id": tx_id})
    if (row["conversion_id"] or "").strip():
        # §7：转换双腿必须成对处理，F1 不接受单腿修改/删除。
        return None, ProposalResult(
            409, "conversion_leg_isolated",
            "该交易属于基金转换腿，暂不支持单独修改/删除",
            {"tx_id": tx_id, "conversion_id": row["conversion_id"]})
    return row, None


def _resolve_conversion_pair(
        conn: sqlite3.Connection, clean: dict,
) -> tuple[tuple[sqlite3.Row, sqlite3.Row] | None, ProposalResult | None]:
    """定位 delete_conversion 的两腿并校验版本；返回 ((from_row, to_row), error)。

    要求 conversion_id 恰好关联 2 条流水且分别为 sell/buy 标准对，否则
    ``conversion_leg_mismatch``；任一腿 digest 不匹配 ``target_changed``
    （区分 ``leg: from/to``）。
    """
    cid = clean["conversion_id"]
    rows = db.get_conversion_pair_conn(conn, cid)
    if len(rows) != 2:
        return None, ProposalResult(
            404, "conversion_not_found",
            "未找到该转换对，或已非成对存在", {"conversion_id": cid})
    from_row = next((r for r in rows if r["action"] == "sell"), None)
    to_row = next((r for r in rows if r["action"] == "buy"), None)
    if from_row is None or to_row is None:
        return None, ProposalResult(
            409, "conversion_leg_mismatch",
            "该 conversion_id 关联的两条流水非标准转换对（缺卖出腿或买入腿）",
            {"conversion_id": cid})
    if transaction_row_digest(from_row) != clean["expected_from_digest"]:
        return None, ProposalResult(
            409, "target_changed",
            "转出腿已被修改，请通过 get_transaction 重新读取后再提案",
            {"conversion_id": cid, "leg": "from"})
    if transaction_row_digest(to_row) != clean["expected_to_digest"]:
        return None, ProposalResult(
            409, "target_changed",
            "转入腿已被修改，请通过 get_transaction 重新读取后再提案",
            {"conversion_id": cid, "leg": "to"})
    return (from_row, to_row), None


def create_proposal(principal: Principal, *, operation_type: object,
                    params: object, idempotency_key: object,
                    ip: str | None = None) -> ProposalResult:
    """创建待审批提案；不写账本，只做校验、摘要与持久化。"""
    if not isinstance(operation_type, str) or (
            operation_type not in ALLOWED_OPERATIONS):
        raise ProposalValidationError(
            "operation_type",
            f"操作类型不受支持，当前仅支持：{', '.join(sorted(ALLOWED_OPERATIONS))}")
    now = _now()
    clean = _validate_proposal_params(operation_type, params, now=now)
    key_hash = _key_hash(validate_idempotency_key(idempotency_key))
    digest = _digest(operation_type, clean)
    _expire_stale(now)

    # 回填的净值/费率预计算放在写事务之外：费率缺失时 ``calc_*_fee`` 会联网抓取，
    # 且卖出费率计算还会自开连接读库；若在 ``BEGIN IMMEDIATE`` 内执行，会把
    # RESERVED 写锁持有到网络请求结束，阻塞其他写操作甚至触发 database_busy。
    # 这里用只读连接一次性算好快照，写事务内只做复读 + digest 复核。
    backfill_items: list[dict] | None = None
    backfill_error: ProposalResult | None = None
    if operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
        with db.get_connection() as pre_conn:
            backfill_items, backfill_error = _prepare_backfill_items(
                pre_conn, clean.get("items") or [])

    # 定投执行同样在写事务之外预计算：费率缺失时 ``calc_purchase_fee`` 会联网
    # 抓取；写事务内只复读计划/可投性并做 digest 复核。
    execute_plan_context: dict | None = None
    execute_plan_error: ProposalResult | None = None
    if operation_type == OPERATION_EXECUTE_PLAN:
        with db.get_connection() as pre_conn:
            execute_plan_context, execute_plan_error = _prepare_execute_plan(
                pre_conn, clean, now)

    with db.get_connection(write=True) as conn:
        replay = _replay_create(
            conn, principal, key_hash, operation_type, digest, ip)
        if replay is not None:
            return replay

        before: dict | None = None
        fund_code = clean.get("fund_code")
        if operation_type in (
                OPERATION_UPDATE_TRANSACTION, OPERATION_DELETE_TRANSACTION):
            row, error = _resolve_target_row(conn, clean, operation_type)
            if error is not None:
                return error
            before = _row_snapshot(row)
            if operation_type == OPERATION_DELETE_TRANSACTION:
                fund_code = row["fund_code"]
        elif operation_type == OPERATION_ADD_CONVERSION:
            fund_code = clean["from_code"]
            # 创建期校验转出+转入基金均已收录，保证审批路径不联网。
            if fund_name_in_conn(conn, clean["to_code"]) is None:
                _audit(conn, principal, ip, "proposal_create_rejected", {
                    "reason": "fund_not_registered",
                    "operation_type": operation_type,
                    "fund_code": clean["to_code"]})
                return ProposalResult(
                    409, "fund_not_registered",
                    "基金尚未收录，请先在网页添加或刷新基金信息后再提案",
                    {"fund_code": clean["to_code"]})
        elif operation_type == OPERATION_DELETE_CONVERSION:
            pair, error = _resolve_conversion_pair(conn, clean)
            if error is not None:
                return error
            from_row, to_row = pair
            fund_code = from_row["fund_code"]
            before = {"from": _row_snapshot(from_row),
                      "to": _row_snapshot(to_row)}
        elif operation_type in PLAN_OPERATIONS:
            if operation_type == OPERATION_CREATE_PLAN:
                fund_code = clean["fund_code"]
            else:
                row, error = _resolve_plan_row(conn, clean)
                if error is not None:
                    return error
                before = _plan_snapshot(row)
                fund_code = clean.get("fund_code") or row["fund_code"]
                if operation_type == OPERATION_UPDATE_PLAN:
                    if ("fund_code" in clean
                            and fund_name_in_conn(
                                conn, clean["fund_code"]) is None):
                        _audit(conn, principal, ip,
                               "proposal_create_rejected", {
                                   "reason": "fund_not_registered",
                                   "operation_type": operation_type,
                                   "fund_code": clean["fund_code"],
                                   "plan_id": clean["plan_id"]})
                        return ProposalResult(
                            409, "fund_not_registered",
                            "基金尚未收录，请先在网页添加或刷新基金信息后再提案",
                            {"fund_code": clean["fund_code"],
                             "plan_id": clean["plan_id"]})
                    # 合并后整体校验：patch 与当前行必须构成合法完整配置。
                    _validate_plan_config(_merge_plan_patch(row, clean))
                elif operation_type == OPERATION_TOGGLE_PLAN:
                    if clean["enable"] == bool(row["enabled"]):
                        raise ProposalValidationError(
                            "enable", "计划已处于该状态，无需启停（请核对 "
                            "row_digest 是否为最新）")
        elif operation_type == OPERATION_RESOLVE_ALERT:
            alert = db.get_dividend_alert_conn(conn, int(clean["alert_id"]))
            if alert is None:
                return ProposalResult(
                    404, "target_not_found", "未找到该提醒，可能已被删除",
                    {"alert_id": clean["alert_id"]})
            actual_type = alert["alert_type"] or "dividend"
            if actual_type != clean["alert_type"]:
                raise ProposalValidationError(
                    "alert_type",
                    f"提醒类型不匹配：该提醒实际为 {actual_type}")
            if (alert["status"] or "pending") != "pending":
                return ProposalResult(
                    409, "not_pending", "该提醒已处理，无需重复提案",
                    {"alert_id": alert["id"], "status": alert["status"]})
            if alert_row_digest(alert) != clean["expected_digest"]:
                return ProposalResult(
                    409, "target_changed",
                    "提醒内容已变化，请通过 list_alerts 重新读取 "
                    "row_digest 后再提案",
                    {"alert_id": alert["id"]})
            tx_id = clean.get("tx_id")
            if tx_id is not None:
                error = _validate_alert_tx_link(conn, alert, tx_id)
                if error is not None:
                    return error
            before = _alert_snapshot(alert)
            fund_code = alert["fund_code"]

        created = create_pending_proposal_conn(
            conn, principal, clean=clean, digest=digest, now=now, ip=ip,
            operation_type=operation_type, fund_code=fund_code, before=before,
            backfill_items=backfill_items, backfill_error=backfill_error,
            execute_plan_context=execute_plan_context,
            execute_plan_error=execute_plan_error)
        if not created.ok:
            return created
        proposal_id = int(created.data["proposal_id"])
        audit_id = created.data.get("audit_id")
        db.insert_operation(
            conn, principal_type=principal.kind, principal_id=principal.id,
            key_hash=key_hash, operation="create_proposal",
            params_digest=digest, status=STATUS_PENDING,
            result_json=json.dumps(
                {"proposal_id": proposal_id}, ensure_ascii=False),
            audit_id=audit_id, created_at=now.isoformat(),
            expires_at=(now + timedelta(days=90)).isoformat(),
        )
        return created


def get_proposal(principal: Principal, proposal_id: object) -> ProposalResult:
    """按归属读取提案；他人提案返回 404，不泄漏存在性。"""
    pid = validate_proposal_id(proposal_id)
    with db.get_connection() as conn:
        row = db.get_proposal_for_owner(
            conn, pid, principal.kind, principal.id)
    if row is None:
        return ProposalResult(404, "not_found", "未找到提案", {"proposal_id": pid})
    return ProposalResult(200, "ok", "提案详情", proposal_row_to_dict(row, _now()))


def list_own_proposals(principal: Principal, *, status: str | None = None,
                       limit: int = 50, offset: int = 0) -> ProposalResult:
    """Agent 查看自己创建的提案列表。"""
    _validate_status_filter(status)
    now = _now()
    _expire_stale(now)
    with db.get_connection() as conn:
        total = int(conn.execute(
            "SELECT COUNT(*) FROM operation_proposals WHERE principal_type=? "
            "AND principal_id=?" + (" AND status=?" if status else ""),
            ((principal.kind, principal.id, status) if status
             else (principal.kind, principal.id))).fetchone()[0])
        rows = conn.execute(
            "SELECT * FROM operation_proposals WHERE principal_type=? "
            "AND principal_id=?" + (" AND status=?" if status else "")
            + " ORDER BY id DESC LIMIT ? OFFSET ?",
            ((principal.kind, principal.id, status) if status
             else (principal.kind, principal.id)) + (limit, offset),
        ).fetchall()
    items = [proposal_row_to_dict(row, now) for row in rows]
    return ProposalResult(200, "ok", "提案列表", {
        "count": len(items), "total": total, "items": items,
        "pagination": {"limit": limit, "offset": offset, "total": total},
    })


def cancel_proposal(principal: Principal, proposal_id: object,
                    ip: str | None = None) -> ProposalResult:
    """Agent 取消自己尚未审批的提案；已处理或过期不可取消。"""
    pid = validate_proposal_id(proposal_id)
    now = _now()
    with db.get_connection(write=True) as conn:
        row = db.get_proposal_for_owner(
            conn, pid, principal.kind, principal.id)
        if row is None:
            return ProposalResult(
                404, "not_found", "未找到提案", {"proposal_id": pid})
        if row["status"] != STATUS_PENDING:
            return ProposalResult(
                409, "not_pending", "提案已处理，不能取消",
                {"proposal_id": pid, "status": row["status"]})
        if _expired(row["expires_at"], now):
            db.update_proposal(
                conn, pid, status=STATUS_EXPIRED,
                completed_at=now.isoformat())
            _audit(conn, principal, ip, "proposal_expired", {
                "proposal_id": pid})
            return ProposalResult(
                409, "expired", "提案已过期，不能取消", {"proposal_id": pid})

        audit_id = _audit(conn, principal, ip, "proposal_cancelled", {
            "proposal_id": pid, "operation_type": row["operation_type"]})
        db.update_proposal(
            conn, pid, status=STATUS_CANCELLED, completed_at=now.isoformat(),
            audit_id=audit_id)
        updated = db.get_proposal(conn, pid)
    return ProposalResult(
        200, "cancelled", "提案已取消", proposal_row_to_dict(updated, now))


VALID_STATUSES = frozenset({
    STATUS_PENDING, STATUS_SUCCEEDED, STATUS_FAILED, STATUS_CONFLICT,
    STATUS_REJECTED, STATUS_CANCELLED, STATUS_EXPIRED,
})


def _validate_status_filter(status: str | None) -> None:
    if status is not None and status not in VALID_STATUSES:
        raise ProposalValidationError(
            "status", f"status 必须是：{', '.join(sorted(VALID_STATUSES))}")


# ---------------------------------------------------------------------------
# 网页管理：列表 / 详情 / 批准 / 拒绝
# ---------------------------------------------------------------------------
def list_proposals(*, status: str | None = None, limit: int = 50,
                   offset: int = 0) -> ProposalResult:
    """管理员查看全部提案；返回待处理数量供导航角标使用。"""
    _validate_status_filter(status)
    now = _now()
    _expire_stale(now)
    with db.get_connection() as conn:
        total = db.count_proposals(conn, status)
        pending = db.count_proposals(conn, STATUS_PENDING)
        rows = db.list_proposals(
            conn, status=status, limit=limit, offset=offset)
    items = [proposal_row_to_dict(row, now) for row in rows]
    return ProposalResult(200, "ok", "提案列表", {
        "count": len(items), "total": total, "pending_count": pending,
        "items": items,
        "pagination": {"limit": limit, "offset": offset, "total": total},
    })


def get_proposal_admin(proposal_id: object) -> ProposalResult:
    pid = validate_proposal_id(proposal_id)
    with db.get_connection() as conn:
        row = db.get_proposal(conn, pid)
    if row is None:
        return ProposalResult(404, "not_found", "未找到提案", {"proposal_id": pid})
    return ProposalResult(200, "ok", "提案详情", proposal_row_to_dict(row, _now()))


def token_error(token_row: sqlite3.Row | None, now: datetime) -> str:
    """复核创建者 token；返回稳定错误码，空串表示仍有效。"""
    if token_row is None:
        return "token_missing"
    if token_row["revoked_at"]:
        return "token_revoked"
    expires_at = token_row["expires_at"]
    if expires_at:
        try:
            if datetime.fromisoformat(expires_at) <= now:
                return "token_expired"
        except (TypeError, ValueError):
            return "token_invalid"
    return ""


def _mark_failure(conn: sqlite3.Connection, row: sqlite3.Row, reviewer: str,
                  now: datetime, ip: str | None, *, status: str, reason: str,
                  message: str, http_status: int = 409,
                  extra: dict | None = None) -> ProposalResult:
    execution: dict[str, Any] = {
        "ok": False, "reason": reason, "message": message}
    if extra:
        execution.update(extra)
    audit_detail: dict[str, Any] = {
        "proposal_id": row["id"], "operation_type": row["operation_type"],
        "reason": reason}
    if extra:
        for key in ("index", "other_index", "executed_before_failure"):
            if key in extra:
                audit_detail[key] = extra[key]
    audit_id = _audit(conn, None, ip, f"proposal_{status}", audit_detail,
                      reviewer=reviewer)
    db.update_proposal(
        conn, row["id"], status=status, reviewed_by=reviewer,
        reviewed_at=now.isoformat(),
        execution_result_json=json.dumps(execution, ensure_ascii=False),
        audit_id=audit_id, completed_at=now.isoformat())
    updated = db.get_proposal(conn, row["id"])
    data = proposal_row_to_dict(updated, now)
    if extra:
        data.update(extra)
    return ProposalResult(
        http_status, reason, message, data)


def _net_shares_conn(
    conn: sqlite3.Connection, fund_code: str, channel: str,
    *, exclude_tx_id: int | None = None,
) -> float:
    """同基金同渠道的累计净份额（buy/reinvest 加、sell 减），可排除目标行。"""
    rows = conn.execute(
        "SELECT id, action, shares FROM transactions "
        "WHERE fund_code=? AND COALESCE(channel,'')=?",
        (fund_code, channel or ""),
    ).fetchall()
    total = 0.0
    for r in rows:
        if exclude_tx_id is not None and int(r["id"]) == exclude_tx_id:
            continue
        shares = float(r["shares"] or 0.0)
        if r["action"] in ("buy", "reinvest"):
            total += shares
        elif r["action"] == "sell":
            total -= shares
    return total


def _share_contribution(action: str, shares: float | None) -> float:
    value = float(shares or 0.0)
    if action in ("buy", "reinvest"):
        return value
    if action == "sell":
        return -value
    return 0.0


def _share_conflict_after_change(
    conn: sqlite3.Connection, *, old_fund: str, old_channel: str,
    new_fund: str, new_channel: str, new_action: str,
    new_shares: float | None, tx_id: int,
) -> bool:
    """判断修改/删除后是否导致任一侧累计卖出超过累计买入。

    与直记预检 ``_available_shares`` 同口径（按基金+渠道累计，不区分日期）。
    update 改基金/渠道时双侧校验；delete 视为新侧贡献为 0。
    """
    tol = 1e-6
    old_base = _net_shares_conn(
        conn, old_fund, old_channel, exclude_tx_id=tx_id)
    if (old_fund, old_channel or "") == (new_fund, new_channel or ""):
        return old_base + _share_contribution(new_action, new_shares) < -tol
    old_after = old_base  # 目标行从旧侧移除
    new_base = _net_shares_conn(
        conn, new_fund, new_channel, exclude_tx_id=tx_id)
    new_after = new_base + _share_contribution(new_action, new_shares)
    return old_after < -tol or new_after < -tol


def _exec_add_transaction(conn: sqlite3.Connection, row: sqlite3.Row,
                          clean: dict, pid: int, reviewer: str,
                          now: datetime, ip: str | None):
    """执行 add_transaction；返回 (execution, audit_id) 或失败 ProposalResult。"""
    fund_name = fund_name_in_conn(conn, clean["fund_code"])
    if fund_name is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="fund_missing",
            message="基金已不在当前账本中，请先在网页添加后再提案")

    tx = Transaction(
        fund_code=clean["fund_code"], action=clean["action"],
        date=clean["date"], amount=clean.get("amount"),
        shares=clean.get("shares"), nav=clean.get("nav"),
        fee=clean.get("fee") or 0.0, channel=clean.get("channel", ""),
        note=clean.get("note", ""), is_t1=bool(clean.get("is_t1")),
    )
    tx.normalize()
    if not tx.is_valid():
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="invalid_params", message="交易信息不完整，不能执行")
    # F2：dividend_alert_id 关联分红提醒（仅 dividend/reinvest）。
    # 先校验提醒状态，再写流水，避免失败时把流水留在已提交事务中。
    alert_id = clean.get("dividend_alert_id")
    alert = None
    if alert_id is not None:
        alert = db.get_dividend_alert_conn(conn, int(alert_id))
        if alert is None:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="dividend_alert_not_found",
                message="关联的分红提醒已不存在，请重新提案")
        if (alert["status"] or "") != "pending":
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="dividend_alert_resolved",
                message="关联的分红提醒已处理（confirmed/ignored），请重新提案")
        if (alert["alert_type"] or "dividend") != "dividend":
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="dividend_alert_type_mismatch",
                message="该提醒不是分红类型，不能关联分红/再投资流水")
        if (alert["fund_code"] or "") != tx.fund_code:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="dividend_alert_fund_mismatch",
                message="分红提醒的基金与流水基金不一致")

    tx_id = db.insert_transaction(conn, tx)

    if alert is not None:
        db.update_dividend_alert_conn(
            conn, int(alert_id), status="confirmed",
            tx_id=tx_id, resolved_at=now.isoformat())
        db.log_audit(
            "dividend_alert_confirm", ip=ip, username=reviewer,
            detail={"alert_id": int(alert_id), "tx_id": tx_id,
                    "proposal_id": pid},
            conn=conn,
        )

    db.log_audit(
        "add_transaction", ip=ip, username=reviewer,
        detail={"tx_id": tx_id, "fund_code": tx.fund_code,
                "action": tx.action, "date": tx.date,
                "amount": tx.amount, "shares": tx.shares,
                "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "tx_id": tx_id, "fund_code": tx.fund_code,
        "action": tx.action, "date": tx.date, "amount": tx.amount,
        "shares": tx.shares, "nav": tx.nav, "fee": tx.fee,
        "channel": tx.channel,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "tx_id": tx_id, "fund_code": tx.fund_code,
        "action": tx.action}, reviewer=reviewer)
    return execution, audit_id


def _exec_batch_import(conn: sqlite3.Connection, row: sqlite3.Row,
                       clean: dict, pid: int, reviewer: str,
                       now: datetime, ip: str | None):
    """执行批量导入：先整体校验，全部通过后再逐条写入（无半完成）。

    任何一条校验失败（基金被删、参数失效、卖出导致最终余额为负）都在写入
    前返回，因此无需依赖事务回滚即可保证「全部成功或全部不做」。份额按
    「基金+渠道」最终累计余额口径校验，批内按数组顺序累加。
    """
    transactions = clean.get("transactions") or []
    prepared: list[Transaction] = []
    share_deltas: dict[tuple[str, str], float] = {}
    for idx, item in enumerate(transactions):
        fund_name = fund_name_in_conn(conn, item["fund_code"])
        if fund_name is None:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="fund_missing",
                message="基金已不在当前账本中，请先在网页添加后再提交",
                extra={"index": idx, "fund_code": item["fund_code"],
                       "executed_before_failure": 0})
        tx = Transaction(
            fund_code=item["fund_code"], action=item["action"],
            date=item["date"], amount=item.get("amount"),
            shares=item.get("shares"), nav=item.get("nav"),
            fee=item.get("fee") or 0.0, channel=item.get("channel", ""),
            note=item.get("note", ""), is_t1=bool(item.get("is_t1")),
        )
        tx.normalize()
        if not tx.is_valid():
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="invalid_params",
                message="批量中某条交易信息不完整，不能执行",
                extra={"index": idx, "executed_before_failure": 0})
        key = (tx.fund_code, tx.channel or "")
        base = _net_shares_conn(conn, tx.fund_code, tx.channel)
        running = share_deltas.get(key, 0.0)
        contribution = _share_contribution(tx.action, tx.shares)
        if base + running + contribution < -AMOUNT_TOLERANCE:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="insufficient_shares_after_change",
                message="批量中某条卖出超过该渠道最终可用份额，请核对",
                extra={"index": idx, "fund_code": tx.fund_code,
                       "channel": tx.channel,
                       "available": base + running,
                       "executed_before_failure": 0})
        share_deltas[key] = running + contribution
        prepared.append(tx)

    tx_ids: list[int] = []
    for idx, tx in enumerate(prepared):
        tx_id = db.insert_transaction(conn, tx)
        tx_ids.append(tx_id)
        db.log_audit(
            "add_transaction", ip=ip, username=reviewer,
            detail={"tx_id": tx_id, "fund_code": tx.fund_code,
                    "action": tx.action, "date": tx.date,
                    "amount": tx.amount, "shares": tx.shares,
                    "proposal_id": pid, "batch_index": idx},
            conn=conn,
        )
    execution = {"ok": True, "tx_ids": tx_ids, "count": len(tx_ids)}
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "count": len(tx_ids), "tx_ids": tx_ids}, reviewer=reviewer)
    return execution, audit_id


def _plan_target_or_failure(
        conn: sqlite3.Connection, proposal_row: sqlite3.Row, clean: dict,
        reviewer: str, now: datetime, ip: str | None, *, action: str):
    """审批期复读计划行并校验配置摘要；返回 (row, failure)。

    ``action`` 用于失败文案（修改/启停/删除）。计划已被删除或配置/启停
    已变（摘要失配）时返回 conflict，不覆盖他人的改动。
    """
    plan_id = int(clean["plan_id"])
    target = db.get_auto_invest_plan_conn(conn, plan_id)
    if target is None:
        return None, _mark_failure(
            conn, proposal_row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_deleted",
            message=f"目标定投计划已被删除，无需再{action}",
            extra={"plan_id": plan_id})
    if auto_invest.plan_row_digest(target) != clean["expected_digest"]:
        return None, _mark_failure(
            conn, proposal_row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_changed",
            message="目标定投计划已被修改，请重新读取 row_digest 后再提案",
            extra={"plan_id": plan_id})
    return target, None


def _exec_create_plan(conn: sqlite3.Connection, row: sqlite3.Row,
                      clean: dict, pid: int, reviewer: str,
                      now: datetime, ip: str | None):
    """执行 create_plan：强制 enabled=0，next_run 按执行时点计算。

    F5 永不写 transactions 表，也不触发调度器执行；新计划必须由管理员另行
    批准 toggle_plan 才会被调度器捡起。
    """
    fund_name = fund_name_in_conn(conn, clean["fund_code"])
    if fund_name is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="fund_missing",
            message="基金已不在当前账本中，请先在网页添加后再提案")
    plan_config = {
        "fund_code": clean["fund_code"], "amount": clean["amount"],
        "cadence": clean["cadence"],
        "day_of_week": clean.get("day_of_week"),
        "day_of_month": clean.get("day_of_month"),
    }
    next_run = auto_invest.calculate_next_run_conn(
        conn, {**plan_config, "next_run": None, "last_run": None})
    plan_id = db.add_auto_invest_plan_conn(
        conn, fund_code=clean["fund_code"], amount=clean["amount"],
        cadence=clean["cadence"], day_of_week=clean.get("day_of_week"),
        day_of_month=clean.get("day_of_month"),
        channel=clean.get("channel", ""), note=clean.get("note", "定投"),
        next_run=next_run, enabled=0,
        fee_mode=clean.get("fee_mode", auto_invest.DEFAULT_FEE_MODE))
    db.log_audit(
        "auto_invest_plan_create", ip=ip, username=reviewer,
        detail={"plan_id": plan_id, "fund_code": clean["fund_code"],
                "cadence": clean["cadence"], "amount": clean["amount"],
                "fee_mode": clean.get("fee_mode", auto_invest.DEFAULT_FEE_MODE),
                "enabled": 0, "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "plan_id": plan_id, "enabled": False,
        "fund_code": clean["fund_code"], "amount": clean["amount"],
        "cadence": clean["cadence"], "next_run": next_run,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "plan_id": plan_id}, reviewer=reviewer)
    return execution, audit_id


def _exec_update_plan(conn: sqlite3.Connection, row: sqlite3.Row,
                      clean: dict, pid: int, reviewer: str,
                      now: datetime, ip: str | None):
    """执行 update_plan：复读目标、校验摘要，写 patch 后重算 next_run。"""
    target, failure = _plan_target_or_failure(
        conn, row, clean, reviewer, now, ip, action="修改")
    if failure is not None:
        return failure
    if ("fund_code" in clean
            and fund_name_in_conn(conn, clean["fund_code"]) is None):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="fund_missing",
            message="基金已不在当前账本中，请先在网页添加后再提案",
            extra={"plan_id": int(clean["plan_id"])})
    try:
        merged = _merge_plan_patch(target, clean)
        _validate_plan_config(merged)
    except ProposalValidationError as exc:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="invalid_params", message=exc.message,
            extra={"plan_id": int(clean["plan_id"]), "field": exc.field})
    before = _plan_snapshot(target)
    next_run = auto_invest.calculate_next_run_conn(
        conn, {
            **merged,
            "next_run": before.get("next_run"),
            "last_run": before.get("last_run"),
        })
    db.update_auto_invest_plan_conn(
        conn, int(clean["plan_id"]),
        **{key: merged[key] for key in PLAN_CONFIG_FIELDS},
        next_run=next_run)
    after = _plan_snapshot({
        **merged, "enabled": target["enabled"], "next_run": next_run,
        "last_run": before.get("last_run"),
    })
    db.log_audit(
        "auto_invest_plan_update", ip=ip, username=reviewer,
        detail={"plan_id": int(clean["plan_id"]), "before": before,
                "after": after, "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "plan_id": int(clean["plan_id"]),
        "before": before, "after": after,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "plan_id": int(clean["plan_id"])}, reviewer=reviewer)
    return execution, audit_id


def _exec_toggle_plan(conn: sqlite3.Connection, row: sqlite3.Row,
                      clean: dict, pid: int, reviewer: str,
                      now: datetime, ip: str | None):
    """执行 toggle_plan：只翻转 enabled，不重算 next_run（网页一致）。

    启用后若 next_run 已过期，调度器会尽快补投一期；执行结果附带 warning
    提示，避免管理员在审批后被补投意外。
    """
    target, failure = _plan_target_or_failure(
        conn, row, clean, reviewer, now, ip, action="启停")
    if failure is not None:
        return failure
    plan_id = int(clean["plan_id"])
    enable = bool(clean["enable"])
    if enable == bool(target["enabled"]):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="invalid_params",
            message="计划已处于目标状态，请重新读取 row_digest 后再提案",
            extra={"plan_id": plan_id})
    db.update_auto_invest_plan_conn(
        conn, plan_id, enabled=1 if enable else 0)
    today = now.strftime("%Y-%m-%d")
    warnings: list[str] = []
    if enable and target["next_run"] and target["next_run"] <= today:
        warnings.append(
            "next_run 已到期，调度器将尽快补投一期（与网页启停行为一致）")
    db.log_audit(
        "auto_invest_plan_toggle", ip=ip, username=reviewer,
        detail={"plan_id": plan_id, "enabled": 1 if enable else 0,
                "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "plan_id": plan_id, "enabled": enable,
        "next_run": target["next_run"], "warnings": warnings,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "plan_id": plan_id, "enabled": enable}, reviewer=reviewer)
    return execution, audit_id


def _exec_delete_plan(conn: sqlite3.Connection, row: sqlite3.Row,
                      clean: dict, pid: int, reviewer: str,
                      now: datetime, ip: str | None):
    """执行 delete_plan：只删计划行，历史交易与调度器簿记不动。"""
    target, failure = _plan_target_or_failure(
        conn, row, clean, reviewer, now, ip, action="删除")
    if failure is not None:
        return failure
    plan_id = int(clean["plan_id"])
    before = _plan_snapshot(target)
    db.delete_auto_invest_plan_conn(conn, plan_id)
    db.log_audit(
        "auto_invest_plan_delete", ip=ip, username=reviewer,
        detail={"plan_id": plan_id, "before": before, "proposal_id": pid},
        conn=conn,
    )
    execution = {"ok": True, "plan_id": plan_id, "before": before}
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "plan_id": plan_id}, reviewer=reviewer)
    return execution, audit_id


def _exec_resolve_alert(conn: sqlite3.Connection, row: sqlite3.Row,
                        clean: dict, pid: int, reviewer: str,
                        now: datetime, ip: str | None):
    """执行 resolve_alert：只推进提醒状态机，不写账本。"""
    alert_id = int(clean["alert_id"])
    target = db.get_dividend_alert_conn(conn, alert_id)
    if target is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_deleted", message="目标提醒已被删除，无需再处理",
            extra={"alert_id": alert_id})
    actual_type = target["alert_type"] or "dividend"
    if actual_type != clean["alert_type"]:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="alert_type_changed",
            message="提醒类型已变化，请重新读取后再提案",
            extra={"alert_id": alert_id})
    # 先判状态：任何状态推进都会改变摘要，若先比摘要只会得到笼统的
    # target_changed，反而丢失「已处理」这一更可操作的提示。
    if (target["status"] or "pending") != "pending":
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="not_pending", message="提醒已处理，不能重复审批",
            extra={"alert_id": alert_id, "status": target["status"]})
    if alert_row_digest(target) != clean["expected_digest"]:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_changed",
            message="提醒已被处理或修改，请重新读取 row_digest 后再提案",
            extra={"alert_id": alert_id})

    tx_id = clean.get("tx_id")
    if tx_id is not None:
        error = _validate_alert_tx_link(conn, target, int(tx_id))
        if error is not None:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason=error.code, message=error.message,
                extra={"alert_id": alert_id, "tx_id": int(tx_id)})

    before = _alert_snapshot(target)
    status = clean["status"]
    resolved_at = now.isoformat()
    db.update_dividend_alert_conn(
        conn, alert_id, status=status, resolved_at=resolved_at, tx_id=tx_id)
    # 审计事件与网页对齐：分红归 dividend_alert_update，止盈止损归
    # tp_sl_alert_update；detail 带 proposal_id 区分来源。
    web_action = (
        "dividend_alert_update" if actual_type == "dividend"
        else "tp_sl_alert_update")
    db.log_audit(
        web_action, ip=ip, username=reviewer,
        detail={"id": alert_id, "status": status, "tx_id": tx_id,
                "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "alert_id": alert_id, "alert_type": actual_type,
        "before_status": before.get("status"), "status": status,
        "resolved_at": resolved_at, "tx_id": tx_id,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "alert_id": alert_id, "alert_type": actual_type,
        "status": status}, reviewer=reviewer)
    return execution, audit_id


def _exec_backfill_transaction_navs(conn: sqlite3.Connection, row: sqlite3.Row,
                                    clean: dict, pid: int, reviewer: str,
                                    now: datetime, ip: str | None):
    """执行回填：逐行复读 nav IS NULL + digest 匹配，全对才整批写快照值。

    快照值取自 ``summary_json``（创建期离线预计算并固化），审批期不联网、
    不重算漂移值。任一行失配/被删除/已被回填 → 整批 ``conflict``，无部分写入。
    """
    items = clean.get("items") or []
    try:
        summary = json.loads(row["summary_json"] or "{}")
    except ValueError:
        summary = {}
    snapshot_map = {it.get("tx_id"): it for it in summary.get("items", [])}
    updates: list[tuple] = []
    details: list[dict] = []
    for idx, item in enumerate(items):
        tx_id = int(item["tx_id"])
        target = db.get_transaction_conn(conn, tx_id)
        if target is None:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="target_deleted",
                message=f"目标交易 {tx_id} 已被删除，无法回填",
                extra={"index": idx, "tx_id": tx_id,
                       "executed_before_failure": 0})
        if target["nav"] is not None:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="partially_updated",
                message=f"交易 {tx_id} 已被其他路径回填，整批取消",
                extra={"index": idx, "tx_id": tx_id,
                       "executed_before_failure": 0})
        if transaction_row_digest(target) != item["expected_digest"]:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="target_changed",
                message=f"目标交易 {tx_id} 已被修改，请重新提案",
                extra={"index": idx, "tx_id": tx_id,
                       "executed_before_failure": 0})
        snap = snapshot_map.get(tx_id)
        if snap is None or "after" not in snap:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="proposal_corrupt",
                message=f"交易 {tx_id} 的回填快照缺失，无法执行",
                extra={"index": idx, "tx_id": tx_id,
                       "executed_before_failure": 0})
        after = snap["after"]
        updates.append((after.get("nav"), after.get("shares"),
                        after.get("amount"), after.get("fee"), tx_id))
        details.append({"tx_id": tx_id, "before": snap.get("before"),
                        "after": after})
    conn.executemany(
        "UPDATE transactions SET nav=?, shares=?, amount=?, fee=? WHERE id=?",
        updates)
    tx_ids = [u[4] for u in updates]
    # 审计事件与网页/调度器对齐（nav_backfill），detail 另带 proposal_id 区分来源。
    db.log_audit(
        "nav_backfill", ip=ip, username=reviewer,
        detail={"count": len(tx_ids), "tx_ids": tx_ids, "items": details,
                "proposal_id": pid},
        conn=conn,
    )
    execution = {"ok": True, "count": len(tx_ids), "tx_ids": tx_ids,
                 "items": details}
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "count": len(tx_ids), "tx_ids": tx_ids}, reviewer=reviewer)
    return execution, audit_id


def _exec_execute_plan(conn: sqlite3.Connection, row: sqlite3.Row,
                       clean: dict, pid: int, reviewer: str,
                       now: datetime, ip: str | None):
    """执行定投手动执行：写一笔买入流水 + 推进 last_run/last_tx_id。

    零联网：金额/渠道/备注取计划当前值（digest 已保证与创建期一致），
    ``fee``/``is_t1`` 取 ``summary_json`` 快照。不重算 ``next_run``，也不触发
    调度器；今天依赖 ``last_run == trade_date`` 防重，历史日期另查执行事实
    （成功提案 + 调度器/网页执行审计）。
    """
    plan_id = int(clean["plan_id"])
    target = db.get_auto_invest_plan_conn(conn, plan_id)
    if target is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_deleted",
            message=f"定投计划 {plan_id} 已被删除，无法执行",
            extra={"plan_id": plan_id})
    if auto_invest.plan_row_digest(target) != clean["expected_digest"]:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_changed",
            message="目标定投计划已被修改，请重新提案",
            extra={"plan_id": plan_id})
    trade_date = clean["trade_date"]
    today = now.strftime("%Y-%m-%d")
    if (target["last_run"] or "") == trade_date:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="already_executed",
            message="该计划在目标交易日已执行，无需重复审批",
            extra={"plan_id": plan_id, "trade_date": trade_date,
                   "tx_id": target["last_tx_id"]})
    if trade_date != today and _executed_plan_trade_exists(
            conn, plan_id, trade_date):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="already_executed",
            message="该计划在目标交易日已有成功执行，请勿重复补记",
            extra={"plan_id": plan_id, "trade_date": trade_date})
    purchasable, reason, detail = auto_invest._check_purchasable_conn(
        conn, target["fund_code"], float(target["amount"] or 0))
    if not purchasable:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="purchasable_changed",
            message=_execute_plan_purchasable_message(reason),
            extra={"plan_id": plan_id, "purchasable_reason": reason,
                   **detail})

    try:
        summary = json.loads(row["summary_json"] or "{}")
    except ValueError:
        summary = {}
    if (summary.get("plan_id") != plan_id
            or summary.get("trade_date") != trade_date):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="proposal_corrupt",
            message="提案快照与参数不一致，无法执行",
            extra={"plan_id": plan_id, "trade_date": trade_date})
    amount = float(target["amount"] or 0)
    snap_amount = summary.get("amount")
    if (amount <= 0 or not isinstance(snap_amount, (int, float))
            or isinstance(snap_amount, bool)
            or abs(float(snap_amount) - amount) > AMOUNT_TOLERANCE):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="proposal_corrupt",
            message="提案金额快照缺失或与计划不一致，无法执行",
            extra={"plan_id": plan_id})
    fee = summary.get("fee")
    if (not isinstance(fee, (int, float)) or isinstance(fee, bool)
            or not float(fee) >= 0):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="proposal_corrupt",
            message="提案手续费快照缺失，无法执行",
            extra={"plan_id": plan_id})
    is_t1 = bool(summary.get("is_t1"))
    fee_locked = bool(summary.get("fee_locked"))
    channel = target["channel"] or ""
    note = target["note"] or ""
    tx = Transaction(
        fund_code=target["fund_code"], action="buy", date=trade_date,
        amount=amount, shares=None, nav=None, fee=float(fee),
        fee_locked=fee_locked,
        channel=channel, note=note, is_t1=is_t1,
    )
    tx.normalize()
    tx_id = db.insert_transaction(conn, tx)
    last_run = max(target["last_run"] or "", trade_date)
    db.update_auto_invest_plan_conn(
        conn, plan_id, last_run=last_run, last_tx_id=tx_id)
    # 审计事件与网页/调度器对齐（auto_invest_execute），detail 另带 proposal_id。
    db.log_audit(
        "auto_invest_execute", ip=ip, username=reviewer,
        detail={"plan_id": plan_id, "fund_code": target["fund_code"],
                "amount": amount, "tx_id": tx_id, "trade_date": trade_date,
                "is_t1": is_t1, "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "tx_id": tx_id, "plan_id": plan_id,
        "fund_code": target["fund_code"], "amount": amount,
        "fee": float(fee), "date": trade_date, "trade_date": trade_date,
        "is_t1": is_t1, "last_run": last_run,
        "next_run": target["next_run"],
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "plan_id": plan_id, "tx_id": tx_id}, reviewer=reviewer)
    return execution, audit_id


def _exec_update_transaction(conn: sqlite3.Connection, row: sqlite3.Row,
                             clean: dict, pid: int, reviewer: str,
                             now: datetime, ip: str | None):
    """执行 update_transaction：事务内复读目标行、校验版本/转换腿/份额后更新。"""
    tx_id = int(clean["tx_id"])
    target = db.get_transaction_conn(conn, tx_id)
    if target is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_deleted", message="目标交易已被删除，无需再修改")
    if transaction_row_digest(target) != clean["expected_digest"]:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_changed",
            message="目标交易已被修改，请重新读取后再提案")
    if (target["conversion_id"] or "").strip():
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="conversion_leg_isolated",
            message="该交易属于基金转换腿，暂不支持单独修改")
    fund_name = fund_name_in_conn(conn, clean["fund_code"])
    if fund_name is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="fund_missing",
            message="基金已不在当前账本中，请先在网页添加后再提案")

    tx = Transaction(
        id=tx_id,
        fund_code=clean["fund_code"], action=clean["action"],
        date=clean["date"], amount=clean.get("amount"),
        shares=clean.get("shares"), nav=clean.get("nav"),
        fee=clean.get("fee") or 0.0, channel=clean.get("channel", ""),
        note=clean.get("note", ""), is_t1=bool(clean.get("is_t1")),
        conversion_id="",
    )
    tx.normalize()
    if not tx.is_valid():
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="invalid_params", message="交易信息不完整，不能执行")

    if _share_conflict_after_change(
        conn,
        old_fund=target["fund_code"], old_channel=target["channel"] or "",
        new_fund=tx.fund_code, new_channel=tx.channel or "",
        new_action=tx.action, new_shares=tx.shares, tx_id=tx_id,
    ):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="insufficient_shares_after_change",
            message="修改后同基金同渠道累计卖出将超过买入，已拒绝")

    before = _row_snapshot(target)
    db.update_transaction_conn(conn, tx)
    db.log_audit(
        "update_transaction", ip=ip, username=reviewer,
        detail={"tx_id": tx_id, "before": before,
                "after": _row_snapshot(tx), "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "tx_id": tx_id, "before": before,
        "after": _row_snapshot(tx),
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "tx_id": tx_id}, reviewer=reviewer)
    return execution, audit_id


def _exec_delete_transaction(conn: sqlite3.Connection, row: sqlite3.Row,
                             clean: dict, pid: int, reviewer: str,
                             now: datetime, ip: str | None):
    """执行 delete_transaction：事务内复读、校验版本/转换腿/份额后删除。"""
    tx_id = int(clean["tx_id"])
    target = db.get_transaction_conn(conn, tx_id)
    if target is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_deleted", message="目标交易已被删除，无需再删除")
    if transaction_row_digest(target) != clean["expected_digest"]:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="target_changed",
            message="目标交易已被修改，请重新读取后再提案")
    if (target["conversion_id"] or "").strip():
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="conversion_leg_isolated",
            message="该交易属于基金转换腿，暂不支持单独删除")

    if _share_conflict_after_change(
        conn,
        old_fund=target["fund_code"], old_channel=target["channel"] or "",
        new_fund=target["fund_code"], new_channel=target["channel"] or "",
        new_action="", new_shares=None, tx_id=tx_id,
        # 删除等价：旧侧排除目标行后，若已超卖则拒绝。
    ):
        # 仅当删除的是买入/再投资时可能触发；删除卖出不会。
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="insufficient_shares_after_change",
            message="删除后同基金同渠道累计卖出将超过买入，已拒绝")

    before = _row_snapshot(target)
    db.delete_transaction_conn(conn, tx_id)
    db.log_audit(
        "delete_transaction", ip=ip, username=reviewer,
        detail={"tx_id": tx_id, "before": before, "proposal_id": pid},
        conn=conn,
    )
    execution = {"ok": True, "tx_id": tx_id, "before": before}
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "tx_id": tx_id}, reviewer=reviewer)
    return execution, audit_id


def _conversion_share_warnings(
        conn: sqlite3.Connection, from_tx: Transaction) -> list[str]:
    """转换转出份额超过该渠道可用份额时返回 warning；不阻断（§6.2）。"""
    warnings: list[str] = []
    available = _net_shares_conn(
        conn, from_tx.fund_code, from_tx.channel or "")
    if float(from_tx.shares or 0.0) > available + 1e-6:
        warnings.append("转出份额可能超过该渠道可用份额，请核对持仓")
    return warnings


def _exec_add_conversion(conn: sqlite3.Connection, row: sqlite3.Row,
                         clean: dict, pid: int, reviewer: str,
                         now: datetime, ip: str | None):
    """执行 add_conversion：复核基金收录与腿完整性后成对写入。

    审批路径不联网抓净值；缺失净值留空由既有回填流程后续补齐。
    份额不足仅 warning 不阻断（转换常用于补录历史/迁移持仓）。
    """
    from_name = fund_name_in_conn(conn, clean["from_code"])
    to_name = fund_name_in_conn(conn, clean["to_code"])
    if from_name is None or to_name is None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="fund_missing",
            message="转出或转入基金已不在账本中，请先在网页添加后再提案")

    from_tx, to_tx = build_conversion_legs(clean)
    if not from_tx.is_valid() or (
            not clean.get("is_t1") and not to_tx.is_valid()):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="invalid_params", message="转换信息不完整，不能执行")

    warnings = _conversion_share_warnings(conn, from_tx)
    from_id, to_id = db.add_conversion_conn(conn, from_tx, to_tx)
    db.log_audit(
        "add_conversion", ip=ip, username=reviewer,
        detail={"from_id": from_id, "to_id": to_id,
                "from_code": from_tx.fund_code, "to_code": to_tx.fund_code,
                "date": from_tx.date, "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "from_id": from_id, "to_id": to_id,
        "from": _row_snapshot(from_tx), "to": _row_snapshot(to_tx),
        "warnings": warnings,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "from_id": from_id, "to_id": to_id}, reviewer=reviewer)
    return execution, audit_id


def _exec_delete_conversion(conn: sqlite3.Connection, row: sqlite3.Row,
                            clean: dict, pid: int, reviewer: str,
                            now: datetime, ip: str | None):
    """执行 delete_conversion：事务内复读两腿、校验版本后成对删除。

    份额连带仅校验买入腿（to）删除是否致转入基金后续超卖；卖出腿（from）
    删除释放份额，恒放行。
    """
    pair, error = _resolve_conversion_pair(conn, clean)
    if error is not None:
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason=error.code, message=error.message)

    from_row, to_row = pair
    if _share_conflict_after_change(
        conn,
        old_fund=to_row["fund_code"], old_channel=to_row["channel"] or "",
        new_fund=to_row["fund_code"], new_channel=to_row["channel"] or "",
        new_action="", new_shares=None, tx_id=int(to_row["id"]),
    ):
        return _mark_failure(
            conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
            reason="insufficient_shares_after_change",
            message="删除后转入基金同渠道累计卖出将超过买入，已拒绝")

    before = {"from": _row_snapshot(from_row), "to": _row_snapshot(to_row)}
    db.delete_conversion_pair_conn(conn, clean["conversion_id"])
    db.log_audit(
        "delete_conversion", ip=ip, username=reviewer,
        detail={"conversion_id": clean["conversion_id"],
                "from_id": int(from_row["id"]), "to_id": int(to_row["id"]),
                "proposal_id": pid},
        conn=conn,
    )
    execution = {
        "ok": True, "conversion_id": clean["conversion_id"],
        "from_id": int(from_row["id"]), "to_id": int(to_row["id"]),
        "before": before,
    }
    audit_id = _audit(conn, None, ip, "proposal_approved", {
        "proposal_id": pid, "operation_type": row["operation_type"],
        "conversion_id": clean["conversion_id"]}, reviewer=reviewer)
    return execution, audit_id


def approve_proposal(proposal_id: object, *, reviewer: str,
                     ip: str | None = None) -> ProposalResult:
    """管理员批准并立即执行；状态迁移、业务写入与审计在同一事务内完成。"""
    pid = validate_proposal_id(proposal_id)
    now = _now()
    _expire_stale(now)
    with db.get_connection(write=True) as conn:
        row = db.get_proposal(conn, pid)
        if row is None:
            return ProposalResult(
                404, "not_found", "未找到提案", {"proposal_id": pid})
        if row["status"] != STATUS_PENDING:
            if row["status"] == STATUS_EXPIRED:
                return ProposalResult(
                    409, "expired", "提案已过期，请重新提案",
                    {"proposal_id": pid, "status": row["status"]})
            return ProposalResult(
                409, "not_pending", "提案已处理，不能重复审批",
                {"proposal_id": pid, "status": row["status"]})
        if _expired(row["expires_at"], now):
            db.update_proposal(
                conn, pid, status=STATUS_EXPIRED,
                completed_at=now.isoformat())
            _audit(conn, None, ip, "proposal_expired", {
                "proposal_id": pid}, reviewer=reviewer)
            return ProposalResult(
                409, "expired", "提案已过期，请重新提案", {"proposal_id": pid})
        if not config.AUTH_ENABLED:
            return ProposalResult(
                403, "auth_disabled",
                "未启用管理员认证，不能执行提案", {"proposal_id": pid})
        # 事务内复核 DB 权威值：多 worker 下其他进程关闭总闸后立即生效。
        if not db.agent_write_enabled_conn(conn):
            return ProposalResult(
                403, "write_disabled",
                "Agent 写能力未启用，不能执行提案", {"proposal_id": pid})

        try:
            token_id = int(row["principal_id"])
        except (TypeError, ValueError):
            token_row = None
        else:
            token_row = db.get_agent_token_conn(conn, token_id)
        token_err = token_error(token_row, now)
        if token_err:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_FAILED,
                reason=token_err,
                message="创建提案的 Agent token 已失效，请重新提案")
        scopes = frozenset((token_row["scopes"] or "").split())
        required = OPERATION_SCOPE.get(row["operation_type"])
        if required is None or required not in scopes:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_FAILED,
                reason="scope_revoked",
                message="创建提案的 Agent token 已失去对应权限，请重新提案")

        try:
            clean = _validate_proposal_params(
                row["operation_type"], json.loads(row["params_json"] or "{}"))
        except BatchValidationError as exc:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="invalid_params",
                message=exc.message,
                extra={"index": exc.index, "issues": exc.item_issues})
        except (ProposalValidationError, ValueError) as exc:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_CONFLICT,
                reason="invalid_params",
                message=getattr(exc, "message", "提案参数已不合法"))

        operation_type = row["operation_type"]
        if operation_type == OPERATION_ADD_TRANSACTION:
            outcome = _exec_add_transaction(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_UPDATE_TRANSACTION:
            outcome = _exec_update_transaction(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_DELETE_TRANSACTION:
            outcome = _exec_delete_transaction(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_ADD_CONVERSION:
            outcome = _exec_add_conversion(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_DELETE_CONVERSION:
            outcome = _exec_delete_conversion(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_BATCH_IMPORT:
            outcome = _exec_batch_import(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_CREATE_PLAN:
            outcome = _exec_create_plan(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_UPDATE_PLAN:
            outcome = _exec_update_plan(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_TOGGLE_PLAN:
            outcome = _exec_toggle_plan(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_DELETE_PLAN:
            outcome = _exec_delete_plan(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_RESOLVE_ALERT:
            outcome = _exec_resolve_alert(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS:
            outcome = _exec_backfill_transaction_navs(
                conn, row, clean, pid, reviewer, now, ip)
        elif operation_type == OPERATION_EXECUTE_PLAN:
            outcome = _exec_execute_plan(
                conn, row, clean, pid, reviewer, now, ip)
        else:
            return _mark_failure(
                conn, row, reviewer, now, ip, status=STATUS_FAILED,
                reason="unsupported_operation",
                message="提案操作类型不受支持")
        if isinstance(outcome, ProposalResult):
            return outcome
        execution, audit_id = outcome
        db.update_proposal(
            conn, pid, status=STATUS_SUCCEEDED, reviewed_by=reviewer,
            reviewed_at=now.isoformat(),
            execution_result_json=json.dumps(execution, ensure_ascii=False),
            audit_id=audit_id, completed_at=now.isoformat())
        updated = db.get_proposal(conn, pid)

    # 通知中心状态联动（best-effort、独立事务，业务提交后）：resolve_alert
    # 按目标状态推进展示态；分红/再投资分录关联提醒视为 confirmed。
    if operation_type == OPERATION_RESOLVE_ALERT:
        notification_service.sync_alert_status(
            clean.get("alert_id"), clean.get("status"))
    elif operation_type == OPERATION_ADD_TRANSACTION and clean.get("dividend_alert_id"):
        notification_service.sync_alert_status(clean["dividend_alert_id"], "confirmed")

    analysis.clear_analysis_cache()
    message = ("提案已批准，提醒状态已更新"
               if operation_type == OPERATION_RESOLVE_ALERT
               else "提案已批准，净值已回填"
               if operation_type == OPERATION_BACKFILL_TRANSACTION_NAVS
               else "提案已批准，定投已执行"
               if operation_type == OPERATION_EXECUTE_PLAN
               else "提案已批准并写入账本")
    return ProposalResult(
        200, "succeeded", message,
        proposal_row_to_dict(updated, now))


def reject_proposal(proposal_id: object, *, reviewer: str, reason: str = "",
                    ip: str | None = None) -> ProposalResult:
    """管理员拒绝提案；不写账本，只记录决定与原因。"""
    pid = validate_proposal_id(proposal_id)
    clean_reason = _clean_text(reason, "reason", REASON_MAX_LEN)
    now = _now()
    _expire_stale(now)
    with db.get_connection(write=True) as conn:
        row = db.get_proposal(conn, pid)
        if row is None:
            return ProposalResult(
                404, "not_found", "未找到提案", {"proposal_id": pid})
        if row["status"] != STATUS_PENDING:
            if row["status"] == STATUS_EXPIRED:
                return ProposalResult(
                    409, "expired", "提案已过期，不能拒绝",
                    {"proposal_id": pid, "status": row["status"]})
            return ProposalResult(
                409, "not_pending", "提案已处理，不能重复审批",
                {"proposal_id": pid, "status": row["status"]})
        if _expired(row["expires_at"], now):
            db.update_proposal(
                conn, pid, status=STATUS_EXPIRED,
                completed_at=now.isoformat())
            _audit(conn, None, ip, "proposal_expired", {
                "proposal_id": pid}, reviewer=reviewer)
            return ProposalResult(
                409, "expired", "提案已过期，不能拒绝", {"proposal_id": pid})
        audit_id = _audit(conn, None, ip, "proposal_rejected", {
            "proposal_id": pid, "operation_type": row["operation_type"],
            "reason": clean_reason}, reviewer=reviewer)
        db.update_proposal(
            conn, pid, status=STATUS_REJECTED, reviewed_by=reviewer,
            reviewed_at=now.isoformat(), rejection_reason=clean_reason,
            audit_id=audit_id, completed_at=now.isoformat())
        updated = db.get_proposal(conn, pid)
    return ProposalResult(
        200, "rejected", "提案已拒绝", proposal_row_to_dict(updated, now))


def mark_stale_on_startup() -> int:
    """应用启动时：过期 pending 提案，并清理较久的已结束记录。"""
    now = _now()
    expired = db.expire_pending_proposals(now.isoformat())
    db.purge_proposals(
        (now - timedelta(days=PROPOSAL_PURGE_DAYS)).isoformat())
    return expired


def count_pending() -> int:
    """待处理提案数量（供网页导航角标使用）。"""
    now = _now()
    _expire_stale(now)
    with db.get_connection() as conn:
        return db.count_proposals(conn, STATUS_PENDING)
