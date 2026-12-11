# ZFundPilot 数据库设计文档

数据库：SQLite，文件路径 `data/fund.db`（由 `config.DB_PATH` 指定）。

连接管理：`db.get_connection()` 上下文管理器，每次请求独立连接，`row_factory = sqlite3.Row`，自动 commit/rollback/close。启用 `PRAGMA busy_timeout = 5000`（每连接，写入等待而非立即报 `database is locked`）与 `PRAGMA journal_mode = WAL`（`init_db()` 设置，读写并发且崩溃更安全）。

---

## 表结构总览

| 表 | 用途 | 主键 |
|---|---|---|---|
| `funds` | 基金基础信息 | `fund_code` |
| `transactions` | 交易流水（买入/卖出/分红/再投资） | `id` (自增) |
| `nav_history` | 基金净值历史 | `id` (自增)，`UNIQUE(fund_code, date)` |
| `audit_log` | 审计日志（敏感操作记录） | `id` (自增) |
| `auto_invest_plans` | 定投计划 | `id` (自增) |
| `watchlist` | 自选关注列表 | `fund_code` |
| `ai_usage` | AI token 用量记录 | `id` (自增) |
| `preferences` | 偏好设置 key-value | `key` |
| `dividend_alerts` | 提醒列表（分红 + 止盈止损） | `id` (自增) |
| `tp_sl_alert_states` | 止盈止损状态机 | `(fund_code, alert_type)` |
| `index_history` | 指数历史收盘价（基准对比，持久化缓存） | `id` (自增)，`UNIQUE(code, date)` |
| `index_valuation` | 宽基指数估值缓存（PE/PB/百分位/温度 + 原始月度序列） | `index_code` |
| `trade_calendar` | A 股交易日历（法定节假日/调休，定投可投性校验） | `date` |
| `portfolio_snapshots` | 组合每日快照（投入/市值/收益，曲线缓存） | `id` (自增)，`UNIQUE(date)` |
| `watchlist_tombstones` | 自选删除墓碑（保留前值与单调 revision，供恢复） | `fund_code` |
| `agent_tokens` | Agent token 元数据（仅摘要/前缀/scope/过期/撤销） | `id` (自增)，`UNIQUE(token_hash)` |
| `agent_operations` | Agent 写操作幂等记录（同主体同键只执行一次） | `id` (自增)，`UNIQUE(principal_type, principal_id, key_hash)` |
| `refresh_jobs` | 任务化数据刷新（进度、结果、归属与有效期） | `id` (自增) |
| `operation_proposals` | 账本操作提案（状态机、创建者、参数/摘要、审批与执行结果） | `id` (自增) |
| `notifications` | 统一站内提醒中心（业务引用 + 展示态，去重/已读/忽略） | `id` (自增)，`UNIQUE(dedupe_key)` |

---

## 1. funds — 基金基础信息

一只基金一条记录。首次录入交易时自动创建，也可通过 `fetch_fund_meta()` 补全名称/类型/板块。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `fund_code` | TEXT | PRIMARY KEY | 基金代码（如 `005827`） |
| `fund_name` | TEXT | DEFAULT '' | 基金名称 |
| `fund_type` | TEXT | DEFAULT '其它' | 基金类型（混合型/指数型/QDII/债券型/股票型/其它） |
| `sector` | TEXT | DEFAULT '' | 板块（如 科技/消费/医药） |
| `tracking_index` | TEXT | DEFAULT '' | 跟踪指数关键词（指数型基金用于实时估值，如 沪深300/半导体材料设备） |
| `dividend_method` | TEXT | DEFAULT 'cash' | 分红方式：`cash` / `reinvest`（FundDetail 页可设置） |
| `purchase_status` | TEXT | DEFAULT '' | 申购状态（开放申购/限大额/暂停申购/场内交易/封闭期/认购期，由 `fetch_fund.refresh_purchase_status` 每日刷新） |
| `daily_limit` | REAL | DEFAULT 0 | 日累计限定金额（0 = 无限额，限大额基金的实际日购上限） |
| `min_purchase` | REAL | DEFAULT 0 | 购买起点（最低申购金额） |
| `risk_level` | TEXT | DEFAULT '' | 风险等级（低风险/中低风险/中风险/中高风险/高风险，由 `fetch_fund.refresh_risk_levels` 在定时净值更新/手动刷新/启动补全时写入，供持仓/纵览/收益/体检页展示） |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |
| `updated_at` | TEXT | DEFAULT datetime('now','localtime') | 更新时间 |

**基金类型**（`config.FUND_TYPES`）：混合型、指数型、QDII、债券型、股票型、其它

**权益类判定**（`config.EQUITY_LIKE_TYPES`）：混合型、指数型、股票型、QDII（债券型不算权益）

---

## 2. transactions — 交易流水

所有买入/卖出/分红/再投资记录。持仓不单独存表，由 `analysis.calculate_positions()` 从流水汇总计算。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `fund_code` | TEXT | NOT NULL | 基金代码 |
| `action` | TEXT | NOT NULL | 交易方向：`buy` / `sell` / `dividend` / `reinvest` |
| `date` | TEXT | NOT NULL | 交易日期（YYYY-MM-DD） |
| `amount` | REAL | 可空 | 成交金额（正数）。**含手续费** |
| `shares` | REAL | 可空 | 成交份额（正数） |
| `nav` | REAL | 可空 | 成交净值 |
| `fee` | REAL | DEFAULT 0 | 手续费 |
| `channel` | TEXT | DEFAULT '' | 购买渠道（支付宝/理财通/天天基金等） |
| `note` | TEXT | DEFAULT '' | 备注 |
| `is_t1` | INTEGER | DEFAULT 0 | T+1 待确认标记（1=T+1，净值用 date+1 回填） |
| `fee_locked` | INTEGER | NOT NULL DEFAULT 0 | 手续费已锁定（1=免收或显式指定 `fee`）。净值回填/重算时跳过手续费，防止免收的 0 被公开费率覆盖 |
| `conversion_id` | TEXT | DEFAULT '' | 基金转换链接 ID（同一转换的卖出/买入两腿共享） |
| `source` | TEXT | DEFAULT '' | 来源标识：`agent` = Agent 可信单笔直记；空串 = 网页/CSV/提案审批 |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |

### 金额与手续费约定

> **`amount` 包含手续费**，这是全系统最核心的约定。

| 操作 | 公式 | 说明 |
|---|---|---|
| 买入 | `amount = shares × nav + fee` | 用户支付的总额（份额价值 + 手续费） |
| 卖出 | `amount = shares × nav - fee` | 用户收到的净额（份额价值 - 手续费） |
| 分红 | `amount = 到账金额` | 无手续费 |
| 再投资 | `amount = shares × nav` | 无手续费 |

`Transaction.normalize()` 方法根据已知两个字段补全第三个，精度：shares→2位小数，nav→4位小数，amount→2位小数。

### T+1 待确认交易

- `is_t1` 列标记 T+1 交易（1=T+1），`auto_invest.py` 在 15:00 后创建交易时自动设置
- **买入 T+1**：`amount` 已知，`shares` 和 `nav` 待净值确认（15:00 后净值公布）
- **卖出 T+1**：`shares` 已知，`fee` 和 `amount` 待净值确认（卖出手续费依赖卖出净值）
- `amount`/`shares`/`nav` 允许为 NULL，支持待确认状态
- 净值更新后 `_backfill_transaction_navs()` 自动回填缺失 nav 的交易（跳过分红）

### 索引

| 索引名 | 字段 | 用途 |
|---|---|---|
| `idx_tx_code` | `fund_code` | 按基金代码查询交易 |
| `idx_tx_date` | `date` | 按日期范围筛选 |

---

## 3. nav_history — 基金净值历史

每只基金每个交易日一条净值记录。由 `fetch_fund.update_fund_nav()` 从 AkShare/天天基金拉取。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `fund_code` | TEXT | NOT NULL | 基金代码 |
| `date` | TEXT | NOT NULL | 净值日期（YYYY-MM-DD） |
| `nav` | REAL | NOT NULL | 单位净值 |
| `accumulated_nav` | REAL | 可空 | 累计净值 |
| `source` | TEXT | DEFAULT 'akshare' | 数据来源（akshare / eastmoney） |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |

**唯一约束**：`UNIQUE(fund_code, date)` — 同一基金同一日期只有一条记录，重复拉取时 upsert 覆盖。

### 索引

| 索引名 | 字段 | 用途 |
|---|---|---|
| `idx_nav_code_date` | `(fund_code, date)` | 按基金+日期查询净值 |

---

## 4. audit_log — 审计日志

敏感操作记录，用于安全审计和设置页面查看。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `ts` | TEXT | NOT NULL | 操作时间（UTC ISO 8601） |
| `ip` | TEXT |  | 客户端 IP |
| `username` | TEXT |  | 操作用户名 |
| `action` | TEXT | NOT NULL | 操作类型（如 add_transaction / login_success / auto_invest_execute） |
| `detail` | TEXT |  | 操作详情（JSON 字符串） |

索引：`idx_audit_ts` on `ts DESC`。

---

## 5. auto_invest_plans — 定投计划

定投计划的配置和执行状态。调度器每天 09:00 检查到期计划并执行。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `fund_code` | TEXT | NOT NULL | 基金代码 |
| `amount` | REAL | NOT NULL | 每次定投金额 |
| `cadence` | TEXT | NOT NULL | 频率：`daily` / `week` / `biweek` / `month` |
| `day_of_week` | INTEGER |  | 周定投日（0=周一 .. 6=周日） |
| `day_of_month` | INTEGER |  | 月定投日（1-31） |
| `channel` | TEXT | DEFAULT '' | 交易渠道 |
| `note` | TEXT | DEFAULT '定投' | 备注 |
| `fee_mode` | TEXT | NOT NULL DEFAULT 'auto' | 手续费策略：`auto` = 按公开申购费率计算；`free` = 免手续费（定投卡券），执行时 `fee=0` 并给流水打 `fee_locked=1` |
| `enabled` | INTEGER | DEFAULT 1 | 是否启用（1=启用，0=停用） |
| `next_run` | TEXT |  | 下次执行日期（YYYY-MM-DD） |
| `last_run` | TEXT |  | 上次执行日期（YYYY-MM-DD） |
| `last_tx_id` | INTEGER |  | 上次执行生成的交易 ID（关联 transactions.id） |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |
| `updated_at` | TEXT | DEFAULT datetime('now','localtime') | 更新时间 |

---

## 6. watchlist — 自选关注列表

追踪未持有的基金。通过 `POST /api/watchlist` 添加时自动获取基金 meta 并 upsert 到 `funds` 表。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `fund_code` | TEXT | PRIMARY KEY | 基金代码 |
| `note` | TEXT | DEFAULT '' | 用户备注 |
| `group_name` | TEXT | DEFAULT '' | 分组名称（v0.15.0 起支持分组管理） |
| `added_at` | TEXT | DEFAULT datetime('now','localtime') | 加入时间 |

查询时 LEFT JOIN `funds` 表获取基金名称/类型/板块。

---

## 7. ai_usage — AI token 用量记录

每次 AI 对话的 token 消耗记录。用于用量统计和趋势展示。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `created_at` | TEXT | NOT NULL DEFAULT datetime('now','localtime') | 创建时间（本地时间） |
| `model` | TEXT | DEFAULT '' | 模型 ID（如 glm-4-plus） |
| `prompt_tokens` | INTEGER | DEFAULT 0 | 输入 token 数 |
| `completion_tokens` | INTEGER | DEFAULT 0 | 输出 token 数 |
| `total_tokens` | INTEGER | DEFAULT 0 | 总 token 数 |
| `turns` | INTEGER | DEFAULT 0 | 对话轮数 |

> 注：`created_at` 存的是本地时间（`datetime('now','localtime')`），前端展示时按 UTC 解析转本地时区。

---

## 8. preferences — 偏好设置

通用 key-value 存储，用于持久化用户偏好。各模块通过 `db.upsert_preference(key, value)` / `db.get_preference(key)` 读写。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `key` | TEXT | PRIMARY KEY | 偏好键名 |
| `value` | TEXT | NOT NULL DEFAULT '' | 偏好值（JSON 字符串或纯文本） |

### 已知 key 列表

| key | 值格式 | 说明 |
|---|---|---|
| `channels` | JSON 数组字符串 | 购买渠道顺序（如 `["支付宝","理财通",...]`） |
| `channel_colors` | JSON 对象字符串 | 渠道颜色映射（如 `{"支付宝":"#3b82f6",...}`） |
| `color_theme` | 纯文本 | 涨跌颜色主题：`international` / `china` |
| `nav_auto_update` | 纯文本 | 定时更新开关：`true` / `false` |
| `type_keywords_custom` | JSON 数组字符串 | 自定义类型关键词映射 |
| `sector_keywords_custom` | JSON 数组字符串 | 自定义板块关键词映射 |
| `dividend_auto_check` | 纯文本 | 分红自动检测开关：`true` / `false` |
| `dividend_check_last_attempt` | 纯文本 | 分红检测「今日已尝试」日期（`YYYY-MM-DD`）：启动引导据此跳过重跑，防止任务原生崩溃（SIGSEGV）引发「启动→执行→崩溃→重启」无限循环拖垮整站 |
| `t1_nav_fix_done` | 纯文本 | T+1 净值历史修复是否已完成：`1`/`0`（启动时一次性执行） |
| `tp_sl_enabled` | 纯文本 | 止盈止损总开关：`true` / `false`（默认 `false`） |
| `tp_sl_take_profit` | 纯文本 | 止盈阈值（数值字符串，如 `0.20` = 20%） |
| `tp_sl_stop_loss` | 纯文本 | 止损阈值（数值字符串，如 `-0.15` = -15%） |
| `tp_sl_take_profit_enabled` | 纯文本 | 止盈独立开关：`true` / `false`（默认 `true`） |
| `tp_sl_stop_loss_enabled` | 纯文本 | 止损独立开关：`true` / `false`（默认 `true`） |
| `tp_sl_reset_ratio` | 纯文本 | 止盈止损复位比例（默认 `0.80`，触发后收益率回落至 `threshold × ratio` 以下才重新 armed） |

---

## 9. dividend_alerts — 提醒列表

分红 + 止盈止损共用，通过 `alert_type` 区分。分红提醒由分红定时检测（每天 09:30）写入，止盈止损提醒由净值更新完成后的 `_run_tp_sl_check()` 写入。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 自增主键 |
| `fund_code` | TEXT | NOT NULL | 基金代码 |
| `fund_name` | TEXT | DEFAULT '' | 基金名称（tp_sl 写入时冗余） |
| `record_date` | TEXT | | 分红登记日（仅分红用） |
| `ex_date` | TEXT | | 除息日（仅分红用） |
| `per_share` | REAL | | 每份分红金额（仅分红用） |
| `pay_date` | TEXT | | 派息日（仅分红用） |
| `held_shares` | REAL | | 持有份额（仅分红用） |
| `estimated_amount` | REAL | | 预计分红金额（仅分红用） |
| `dividend_method` | TEXT | DEFAULT 'cash' | 分红方式：`cash` / `reinvest`（仅分红用） |
| `channel` | TEXT | DEFAULT '' | 购买渠道（仅分红用；同一基金多渠道各一条提醒，空串 = 无渠道/旧数据无法判定） |
| `alert_type` | TEXT | DEFAULT 'dividend' | 提醒类型：`dividend` / `take_profit` / `stop_loss` |
| `triggered_return` | REAL | | 触发时的收益率（仅 tp_sl 用） |
| `threshold` | REAL | | 触发时的目标阈值（仅 tp_sl 用） |
| `status` | TEXT | DEFAULT 'pending' | 状态：`pending` / `confirmed` / `ignored` |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |
| `resolved_at` | TEXT | | 处理时间（确认/忽略） |
| `tx_id` | INTEGER | | 关联交易 ID（分红确认入账时写入） |

索引：`idx_alert_status` on `status`，`idx_alert_code_ex` on `(fund_code, ex_date)`，`idx_alert_type_status` on `(alert_type, status)`。

唯一约束：`UNIQUE(fund_code, ex_date, alert_type, channel)`——同一基金同一除息日按渠道各一条分红提醒（tp_sl 行 `ex_date` 为 NULL，SQLite 视 NULL 互异，不受影响）。

**兼容性**：`alert_type`/`triggered_return`/`threshold` 由 `_migrate_tp_sl()` 补充，旧数据 `alert_type` 默认为 `'dividend'` 无需回填；`channel` 与 4 列唯一约束由 `_migrate_dividend_alerts_channel()` 补充，旧库升级后对**单渠道持仓**的分红提醒自动回填渠道，多渠道/无法判定的保留空串（下次扫描按渠道重建，见下方幽灵清理）。

**无效提醒自动清理**：`fetch_dividend.check_dividends()` 抓取数据时同步收集 `(基金, 除息日, 渠道)` 集合与已抓取基金集合，调用 `_cleanup_stale_alerts()` 校验现有 pending 分红提醒是否仍有效。分红日期先经 `_date_only()` 归一为补零的 `YYYY-MM-DD`，`NaN`/`NaT`/`pd.NA` 等缺失权益登记日回退除息日，非法除息日跳过；T+1 买入/卖出生效日优先按 `trade_calendar` 找下一交易日（含法定节假日/调休），日历缺失或超范围时回退跳过周末。源数据不存在该 `(基金, 除息日, 渠道)`，或按买入/卖出/再投资流水回放后**权益登记日开始时该渠道无持仓**（买入前分红、登记日当天申购、T+1 未确认等；登记日当天赎回仍视为享有），均自动标记为 `ignored`（`resolved_at` 设为当前时间）。T+1 卖出同样按确认日判断：登记日前一天 15:00 后的 T+1 卖出等价于登记日当天赎回，仍享有分红；登记日前一天 15:00 前卖出则扣减份额。旧库无渠道（`''`）的提醒在多渠道抓取结果中天然不匹配，会被清理后按渠道重建。仅校验成功抓取的基金（`fetched_funds`，含空表；抓取失败不计入），避免网络错误误清有效提醒。「源确认无分红」（空表 / No tables found）路径仅在 48h 时效（`_STALE_FALLBACK_MAX_AGE`）内回退 stale 缓存，缓存老化即视为真正空——幽灵在源修正后约 2 天内自愈（无上限回退曾使坏缓存永生、幽灵永久残留）；真正的网络失败路径保留无上限回退，由 90 天 TTL 兜底。清理数量存入 `fetch_dividend._last_cleanup_count` 供 `POST /api/dividends/scan` 和 `scheduler._run_dividend_check` 读取。

**相关函数**（db.py）：
- `add_dividend_alert(alert: dict) -> int`: 新增分红提醒（`channel` 缺省为空串），返回 id
- `get_dividend_alerts(status: str | None) -> list[dict]`: 获取分红提醒列表（仅 `alert_type='dividend'`），`status` 过滤 pending/confirmed/ignored
- `get_pending_alert_count(alert_type: str | None) -> int`: 返回 pending 状态的提醒数量
- `update_dividend_alert(alert_id: int, **fields)`: 更新提醒字段（status/resolved_at/tx_id）
- `delete_dividend_alert(alert_id: int) -> bool`: 物理删除分红提醒，`WHERE alert_type='dividend' OR alert_type IS NULL` 确保不影响 tp_sl 提醒
- `dividend_alert_exists(fund_code: str, ex_date: str, channel: str = "") -> bool`: 检查某基金某除息日**某渠道**的提醒是否已存在（任意状态；不传渠道仅匹配空渠道旧数据），用于去重

---

## 10. tp_sl_alert_states — 止盈止损状态机

记录每只基金每个方向（止盈/止损）的 armed 状态，用于避免重复提醒。触发后 `armed=0`（disarmed），收益率回落到 `threshold × reset_ratio` 以下后恢复 `armed=1`。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `fund_code` | TEXT | NOT NULL | 基金代码 |
| `alert_type` | TEXT | NOT NULL | 方向：`take_profit` / `stop_loss` |
| `last_alert_id` | INTEGER | | 最近一次生成的提醒 ID（关联 dividend_alerts.id） |
| `last_triggered_return` | REAL | | 最近一次触发时的收益率 |
| `handled_at` | TEXT | | 最近一次触发时间 |
| `armed` | INTEGER | DEFAULT 1 | 是否可再次触发：1=armed / 0=disarmed |
| `updated_at` | TEXT | DEFAULT datetime('now','localtime') | 更新时间 |

**主键**：`PRIMARY KEY (fund_code, alert_type)` — 同一基金同一方向只有一条状态记录。

---

## 11. index_history — 指数历史收盘价

存储基准指数（沪深300/上证指数/创业板指）的历史日收盘价，作为 `fetch_index_history()` 的 L2 持久化缓存。在线拉取后自动写入，离线时从 DB 返回已有数据。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PK AUTOINCREMENT | 自增主键 |
| `code` | TEXT | NOT NULL | 指数代码（如 `000300` 沪深300） |
| `date` | TEXT | NOT NULL | 日期 `YYYY-MM-DD` |
| `close` | REAL | NOT NULL | 收盘价 |
| `source` | TEXT | DEFAULT 'sina' | 数据来源 |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |

**唯一约束**：`UNIQUE(code, date)` — 同一指数同一日期只有一条记录，upsert 更新。

**索引**：`idx_index_code_date ON index_history(code, date)`

**相关函数**（db.py）：
- `upsert_index_history(code, points)`: 批量写入，`ON CONFLICT(code, date) DO UPDATE`
- `get_index_history(code, start_date?, end_date?)`: 按区间查询（date ASC）
- `get_index_latest_date(code)`: 返回某指数 DB 中最新日期

**三级缓存**（`fetch_estimate.fetch_index_history`）：
1. L1 内存缓存（`_index_hist_cache`，1h TTL）→ 命中即返回
2. L2 SQLite（`index_history` 表）→ DB 最新日期 < today 时触发 L3
3. L3 新浪在线（`ak.index_zh_daily_sina`，旧版 `stock_zh_index_daily`，经 `ak_compat` 兼容）→ 成功后持久化到 L2，失败时从 L2 返回

**scheduler 集成**：`_update_benchmark_indices()` 在净值更新后调用，遍历 `config.BENCHMARK_INDICES` 逐只拉取并持久化。

---

## 12. index_valuation — 宽基指数估值缓存

缓存宽基指数 PE/PB 历史序列与自算百分位（韭圈儿日频为主、乐咕月频兜底），供 `/api/valuation/*` 只读接口使用（TTL 24h，失败时保留旧值并标 `stale`）。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `index_code` | TEXT | PRIMARY KEY | 指数代码（如 `000300`） |
| `index_name` | TEXT | DEFAULT '' | 指数名称 |
| `pe` | REAL | | 最新 PE(TTM) |
| `pe_percentile` | REAL | | PE 百分位（0–100，按 `window` 自算） |
| `pb` | REAL | | 最新 PB |
| `pb_percentile` | REAL | | PB 百分位（0–100） |
| `window` | TEXT | DEFAULT '10y' | 百分位窗口：`10y` / `all`（历史不足 10 年时回退 `all`） |
| `window_months` | INTEGER | DEFAULT 0 | 窗口覆盖月数 |
| `temperature` | TEXT | DEFAULT 'unknown' | 估值温度：`low` / `fair` / `high` / `unknown`（按 PE 百分位 <30 / 30–70 / >70） |
| `history_months` | INTEGER | DEFAULT 0 | 可用历史总月数 |
| `data_date` | TEXT | DEFAULT '' | 上游数据最新日期 `YYYY-MM-DD` |
| `source` | TEXT | DEFAULT 'legulegu' | 数据源标识：`jiucaishuo`（韭圈儿，主源，日频）/ `legulegu`（乐咕，备用源，月频） |
| `payload` | TEXT | DEFAULT '[]' | 原始序列 JSON（`[{date, pe, pb}, ...]`，主源日频 / 备源月频），用于历史曲线与滚动百分位 |
| `updated_at` | TEXT | DEFAULT '' | 最近成功拉取时间（ISO） |

**相关函数**（db.py）：
- `upsert_index_valuation(...)`: 按 `index_code` 覆盖写入
- `get_index_valuations()`: 全量读取（列表接口）
- `get_index_valuation(index_code)`: 单只读取（历史接口，`valuation.get_history` 使用）

**刷新策略**（`valuation.py`）：`TTL_HOURS=24` 内直接读缓存；`refresh=true` 强制拉取。数据源为 `FallbackValuationProvider`：韭圈儿为主（`POST pre.jiucaishuo.com/v4/open-ai/index-data`，纯 JSON，单请求返回单只指数日频 PE/PB/ROE 历史，2008 年起），失败自动回退乐咕（月频），`source` 如实落库；两类源共用单 worker 串行 + 请求最小间隔 1.5s + 3 次退避重试（4s/8s）。mini_racer(V8) 非线程安全，`ak_compat._ensure_v8_serialized()` 在引擎层给全部 V8 使用方加类级进程锁（init/eval/call），且全部 V8 调用点（乐咕/交易日历/净值兜底/排名/分红）另嵌套 `ak_compat.serialized()` 整段调用持锁含上下文销毁，防止跨数据源并发创建/销毁段错误；旧版 akshare（≤1.18.x，如曾钉住的 1.18.82；现已升级 1.20.61 与 CI 一致）乐咕请求不带超时，`_ensure_requests_timeout()` 给未显式指定 timeout 的 requests 调用注入默认 (10s, 30s)，防止上游挂起时串行队列永远卡死（兜底保留，跨版本生效）；列表接口有界等待 10s（`LIST_REFRESH_TIMEOUT`）先返回已完成项，超时项转后台继续抓取并逐只落库，响应带 `refreshing` 供前端轮询补全（连续 3 次轮询失败即暂停轮询、显示错误与重试，不再刷屏）。上游失败时保留旧值标 `stale`，无旧值则单只 `ok=false` 降级（`message` 带失败原因），不抛 500；单只失败后 5 分钟冷却期内不自动重提（手动刷新与展开单只历史除外），防止上游不可达时轮询反复重提、页面永远「刷新中」；连续失败 ≥6 次（跨指数累计）触发全站熔断，全局静默 1 小时不再自动抓取（实测乐咕会对服务器 IP 整站 504，仅靠单只冷却仍会每 5 分钟重提一整轮、可能让频控封禁续期），手动刷新/展开历史可穿透，任一成功立即恢复。

**备份**：不进入备份 ZIP（可重建缓存，见 `backup_service.EXCLUDED_TABLES`）；恢复备份不清空本表。

---

## 13. trade_calendar — A 股交易日历

存储 A 股交易日历（`ak.calendar_trade_date_hist_sina`，旧版 `tool_trade_date_hist_sina`，经 `ak_compat` 兼容；含法定节假日 + 调休），供定投可投性校验（`auto_invest.run_all_due` / `_next_trading_day` 判断某日是否可定投）。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `date` | TEXT | PRIMARY KEY | 交易日 `YYYY-MM-DD` |
| `created_at` | TEXT | DEFAULT datetime('now','localtime') | 创建时间 |

**相关函数**（db.py）：
- `upsert_trade_calendar(dates)`: 批量写入（`INSERT OR IGNORE`），失效内存缓存
- `is_trading_day(date_str)`: 判断某日是否交易日。覆盖范围内以日历为准（非交易日 → False）；表为空或日期超出覆盖范围（跨年未更新）→ 退化周末判断（fail-open）

**获取**（`fetch_fund.fetch_trade_calendar` / `refresh_trade_calendar`）：24h 内存缓存 + stale-if-error，scheduler 净值更新后 + 定投执行前刷新并持久化。

**scheduler 集成**：`_refresh_trade_calendar()` 在净值更新后 + 定投执行前调用。

---

## 14. operation_proposals — 账本操作提案

Agent 默认只能提交**待审批提案**。网页管理员在「待确认提案」页面批准后，服务端在同一 SQLite 事务内复核实例认证、写总开关、创建者 token/scope 与业务规则，写入交易/计划或推进提醒与计划簿记，并记录审计。支持的操作类型以 `proposal_service.ALLOWED_OPERATIONS` 为准（当前清单见 `docs/AGENT_API.md` §5.23）。

例外是**可信单笔直记（F0）**：持有 `transactions:create` 的 token 可在单笔/每日额度内直接写入 `transactions`（仅 `buy` / `sell`），写入行 `source='agent'`；预检不通过时若同时具备 `transactions:propose`，则降级为待审批提案。详见 `docs/AGENT_API.md` §5.24。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 提案编号（对 Agent 暴露为 `proposal_id`） |
| `principal_type` | TEXT | NOT NULL | 创建者类型，当前固定 `agent_token` |
| `principal_id` | TEXT | NOT NULL | 创建者 token id；访问按此隔离 |
| `token_prefix` | TEXT | DEFAULT '' | 创建时 token 前缀，仅用于审计展示 |
| `operation_type` | TEXT | NOT NULL | 白名单操作类型（以 `proposal_service.ALLOWED_OPERATIONS` 为准，清单见 `docs/AGENT_API.md` §5.23） |
| `status` | TEXT | NOT NULL | 状态机：`pending` / `succeeded` / `failed` / `conflict` / `rejected` / `cancelled` / `expired` |
| `params_json` | TEXT | NOT NULL | 规范化后的入参（白名单字段），审批时按此复核 |
| `params_digest` | TEXT | NOT NULL | 入参 SHA-256，用于幂等键“同键同参”判定 |
| `summary_json` | TEXT | DEFAULT NULL | 面向网页展示的摘要（基金名/方向/金额/警告等） |
| `risk_level` | TEXT | DEFAULT 'medium' | 风险等级，仅作展示与后续分级依据 |
| `created_at` | TEXT | NOT NULL | 创建时间（ISO 8601，带时区） |
| `expires_at` | TEXT | NOT NULL | 过期时间，默认创建后 7 天 |
| `reviewed_by` | TEXT | DEFAULT NULL | 网页审批人标识 |
| `reviewed_at` | TEXT | DEFAULT NULL | 审批时间 |
| `rejection_reason` | TEXT | DEFAULT NULL | 拒绝原因（可选，≤500 字符） |
| `execution_result_json` | TEXT | DEFAULT NULL | 执行结果或失败原因（含 `tx_id`） |
| `audit_id` | INTEGER | DEFAULT NULL | 创建/审批关联的审计行 id |
| `completed_at` | TEXT | DEFAULT NULL | 进入终态的时间 |

**状态机**：

- `pending → succeeded`：管理员批准且执行成功，交易与两条审计同事务提交。
- `pending → failed`：创建者 token 已撤销/过期/失去 scope，执行前被拒。
- `pending → conflict`：审批时基金或参数已不合法（如基金被删除、卖出缺份额）。
- `pending → rejected` / `cancelled`：管理员拒绝 / 创建者主动取消，不写账本。
- `pending → expired`：超过 `expires_at`，由启动清理与查询时惰性标记。
- 环境级阻断（`auth_disabled`、`write_disabled`）返回 **403** 且**保持 `pending`**，修复后可重试。

**相关函数**（db.py / proposal_service.py）：
- `insert_proposal` / `get_proposal` / `list_proposals` / `count_pending_proposals` / `update_proposal_status`
- `proposal_service.create_proposal`：校验 scope/写开关/基金已收录/参数白名单，写 `operation_proposals` 与 `proposal_created` 审计；幂等记录复用 `agent_operations`（`operation="create_proposal"`）。
- `proposal_service.approve_proposal`：`BEGIN IMMEDIATE` + 状态复读，保证并发只成功一次；成功写 `proposal_approved` + `add_transaction` 两条审计。
- 每个 token 最多 20 条 `pending`；超限 `409 too_many_pending`。
- 提案**不进入**备份 ZIP；恢复备份时清空本表，避免旧提案指向已替换的账本数据。

---

## 15. Agent 与后台任务表

### agent_tokens

Agent 访问令牌元数据。服务端只存 SHA-256 摘要，明文仅在签发时返回一次。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | token id |
| `name` | TEXT | NOT NULL | 名称（1–64 字符） |
| `token_hash` | TEXT | NOT NULL UNIQUE | 明文 SHA-256 |
| `token_prefix` | TEXT | DEFAULT '' | 12 字符前缀，仅用于审计/展示 |
| `scopes` | TEXT | DEFAULT '' | 空格分隔的 scope 列表 |
| `created_at` | TEXT | NOT NULL | 签发时间 |
| `expires_at` | TEXT | DEFAULT NULL | 过期时间；`NULL` 表示不过期 |
| `last_used_at` | TEXT | DEFAULT NULL | 最近一次成功鉴权时间 |
| `revoked_at` | TEXT | DEFAULT NULL | 撤销时间 |

### agent_operations

写操作幂等记录，网页与 Agent 共用。保留 90 天。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 记录 id |
| `principal_type` / `principal_id` | TEXT | NOT NULL | 调用主体 |
| `key_hash` | TEXT | NOT NULL | `Idempotency-Key` 的 SHA-256 |
| `operation` | TEXT | NOT NULL | 操作名（如 `create_proposal`、自选写、刷新） |
| `params_digest` | TEXT | NOT NULL | 参数摘要（同键异参判定） |
| `status` | TEXT | NOT NULL | 执行状态 |
| `result_json` | TEXT | DEFAULT NULL | 可重放结果 |
| `audit_id` | INTEGER | DEFAULT NULL | 关联审计行 |
| `created_at` / `expires_at` | TEXT | NOT NULL / NULL | 创建与过期时间 |

### refresh_jobs

任务化数据刷新。仅更新净值/元数据，不回填交易净值、不执行定投。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 任务 id |
| `principal_type` / `principal_id` | TEXT | NOT NULL | 创建者（仅创建者可读） |
| `job_type` | TEXT | DEFAULT 'data_refresh' | 任务类型 |
| `params_digest` | TEXT | NOT NULL | 规范化参数摘要 |
| `status` | TEXT | NOT NULL | `queued` / `running` / `succeeded` / `failed` / `interrupted` |
| `total` / `done` | INTEGER | DEFAULT 0 | 总数与完成数 |
| `current` / `phase` | TEXT | DEFAULT '' | 当前基金与阶段标签 |
| `result_json` / `error` | TEXT | DEFAULT NULL | 结果与错误 |
| `created_at` / `updated_at` | TEXT | NOT NULL | 时间戳 |
| `expires_at` | TEXT | DEFAULT NULL | 有效期（结果可查询 7 天） |

### watchlist_tombstones

自选删除墓碑，保留删除前值与单调 revision，供网页恢复。`fund_code` 为主键。

### portfolio_snapshots

组合每日快照：`date`（唯一）、`total_cost`、`total_value`、`total_profit`、`total_return`、`created_at`，用于组合曲线与缓存。

---

## 16. notifications — 统一站内提醒中心

P3 Phase 2 新增。只存**业务引用与展示态**，业务状态仍在原表（`dividend_alerts`/`refresh_jobs` 等）；标题全部稳定 `title_code` + `title_params`（i18n 纪律，禁后端自由中文）。

| 字段 | 类型 | 约束 | 说明 |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | 通知 id |
| `source_type` | TEXT | NOT NULL | 事件源：`dividend`/`tpsl`/`auto_invest`/`job`/`nav_update`/`data_health` |
| `source_id` | TEXT | NOT NULL DEFAULT '' | 业务引用（alert_id/plan_id/job_id/日期键） |
| `dedupe_key` | TEXT | NOT NULL UNIQUE | 去重键（同事件不重发），如 `dividend:{fund}:{ex_date}:{channel}`、`data:health:{date}` |
| `title_code` | TEXT | NOT NULL | 标题稳定 code（前端 `notificationLabels.ts` 双语映射） |
| `title_params` | TEXT | NOT NULL DEFAULT '{}' | 标题插值参数（JSON） |
| `status` | TEXT | NOT NULL DEFAULT 'unread' | 展示态：`unread`/`read`/`dismissed` |
| `created_at` | TEXT | NOT NULL | 创建时间（ISO 8601，带时区） |
| `read_at` | TEXT | DEFAULT NULL | 首次已读时间 |

**写入安全约束（硬性）**：所有写入经 `notification_service.notify` 的 best-effort 包装——独立 try/except + warning、独立连接/事务（绝不与业务写同事务）、绝不上抛；通知失败不影响分红落库/定投执行/净值更新/提案审批。

**事件源与去重键**：
- 分红：scheduler 扫描与 `/api/dividends/scan` 落库成功后，`dividend:{fund}:{ex_date}:{channel}`
- 止盈止损：`_run_tp_sl_check` 产生 pending alert 时，`tpsl:{alert_id}`
- 定投：三类 `skip_code`（suspended/limit_exceeded/below_minimum）与 error 逐计划发，`auto_invest:{plan_id}:{date}:{skip_code|error}`；整任务异常 `auto_invest:task:{date}:error`；holiday 正常休市不发
- 任务：Agent 刷新/回测落 failed `job:failed:{job_id}`；启动 interrupted **仅 running** `job:interrupted:{job_id}`
- 净值更新：scheduler 每日失败聚合 `nav_update:failed:{date}`（网页手动刷新失败不发，即时可见）
- 数据健康：净值更新后评估，stale/missing/pending_t1 任一 >0 每日一条聚合 `data:health:{date}`

**状态联动**（best-effort）：业务 confirmed → read；ignored/源删除 → dismissed；业务回退 pending → unread（dismissed 不回退）。幽灵清理标 ignored 同路径联动。

**生命周期**：dismissed 且创建超 30 天由 `daily_maintenance` 清理（`purge_dismissed_notifications`）；read 永久保留。

**备份**：不进入备份 ZIP（瞬态 UI 状态，`backup_service.EXCLUDED_TABLES`）；恢复备份时清空本表（随 `agent_operations`/`refresh_jobs`/`operation_proposals`），避免旧通知指向已替换数据。

**API**（网页登录鉴权，不进 Agent scope；read/dismiss 不写审计）：`GET /api/notifications`（status/source_type 白名单 422，limit 1–1000 默认 50，offset）、`GET /api/notifications/count?status=unread`、`POST /api/notifications/read`、`POST /api/notifications/dismiss`（ids ≤500 或 all 二选一）。

---

## Python 数据模型（models.py）

数据库表通过 Python dataclass 映射，不使用 ORM。

### Fund

对应 `funds` 表。字段：`fund_code`、`fund_name`、`fund_type`、`sector`。

### Transaction

对应 `transactions` 表。核心方法：

- `normalize()`: 根据已知字段补全 amount/shares/nav，按 action 处理手续费
- `is_valid()`: 校验交易合法性（方向合法、必要字段非空）

`source` 字段标记来源：`agent` 表示由 Agent 可信直记写入，空串表示网页/CSV/提案审批等其它路径；该字段不参与任何收益计算。

### Position

**不对应数据库表**，由 `analysis.calculate_positions()` 从 transactions 流水汇总计算。

关键字段：
- `held_shares`: 当前持有份额
- `total_cost`: 当前持仓成本（移动加权平均，卖出时结转）
- `avg_cost_nav`: 持仓均价 = total_cost / held_shares
- `market_value`: 当前市值 = held_shares × latest_nav
- `unrealized_pnl`: 浮动盈亏 = market_value - total_cost
- `realized_pnl`: 已实现盈亏（历次卖出累计）
- `total_pnl`: 总盈亏 = 浮动 + 已实现（property）
- `weight`: 占组合比例
- `is_open`: 是否仍有持仓（含 T+1 待确认）（property）

### PortfolioSummary

**不对应数据库表**，由 `analysis.calculate_summary()` 从 positions 汇总。

关键字段：
- `total_cost` / `total_value` / `unrealized_pnl` / `realized_pnl` / `total_pnl` / `total_return`
- `total_buy` / `total_sell` / `total_dividend`: 累计买入/卖出/分红金额
- `holding_count`: 当前持仓基金数
- `max_single_weight` / `max_single_name`: 最大单基金占比及名称
- `as_of_date`: 最新净值日期
- `daily_pnl` / `daily_return`: 今日收益
- `week_pnl` / `week_return`: 本周收益
- `month_pnl` / `month_return`: 本月收益
- `year_pnl` / `year_return`: 今年收益

### 其他模型

| 模型 | 定义位置 | 说明 |
|---|---|---|
| `NavPoint` | models.py | 一条净值记录（fund_code/date/nav/accumulated_nav/source） |
| `FetchResult` | fetch_fund.py | 净值抓取结果（fund_code/ok/written/message/latest_date/latest_nav） |
| `FundMeta` | fetch_fund.py | 基金元信息（fund_code/fund_name/fund_type/sector/tracking_index） |
| `FeeLot` | fetch_fund.py | 赎回费 FIFO 明细（lot_date/shares/fee_rate/fee） |
| `CalcFeeResponse` | fetch_fund.py | 费率计算结果（fee/fee_rate/lots） |
| `RiskReport` | risk.py | 风险报告（max_drawdown/volatility/hhi/flags 等） |
| `RiskFlag` | risk.py | 风险提示条目（level/code/params/title/detail） |
| `HealthReport` | health.py | 组合体检报告（overall_score/tier/dimensions/stable_weight + risk_report + advice + summary） |
| `HealthDimension` | health.py | 四维评分（name/score/status/metrics） |
| `Advice` | rebalance.py | 结构优化建议（code/params/category/text） |
| `BacktestResult` | backtest.py | 回测结果（含曲线 + 每期明细） |
| `AutoInvestPlan` | auto_invest.py | 定投计划（fund_code/amount/cadence/next_run 等） |

---

## 数据库迁移

`db.init_db()` 在应用启动时调用（幂等），包含以下迁移：

1. **建表**：所有 `CREATE TABLE IF NOT EXISTS`（含 `audit_log`、`auto_invest_plans`、`watchlist`、`dividend_alerts`、`index_history`）
2. **`_migrate_add_columns()`**: 为旧表补充新增列（`channel`、`is_t1`，回填 `note LIKE '%T+1确认%'` 的旧交易标记为 `is_t1=1`）
3. **`_migrate_relax_transactions_schema()`**: 重建 transactions 表，移除 `CHECK(action IN ('buy','sell'))` 约束和 `NOT NULL` 约束，支持 dividend/reinvest 和待确认交易
4. **`_migrate_legacy_holdings()`**: 旧版 `holdings` 表数据迁移为一条买入流水
5. **`_migrate_tp_sl()`**: 为 `dividend_alerts` 补充 `alert_type`/`triggered_return`/`threshold` 列，新建 `tp_sl_alert_states` 表
6. **`_migrate_dividend_alerts_unique()`**: 清理重复分红提醒并补 `UNIQUE(fund_code, ex_date, alert_type)`（已含 4 列新约束时跳过）
7. **`_migrate_dividend_alerts_channel()`**: 为 `dividend_alerts` 补 `channel` 列，唯一约束升级为 `UNIQUE(fund_code, ex_date, alert_type, channel)`；按当前单渠道持仓回填旧提醒渠道（多渠道保留空串）
8. **`_migrate_auto_invest_plans_check()`**: 为 `auto_invest_plans` 补 `CHECK(amount > 0)`
9. **`_migrate_nav_history_check()`**: 为 `nav_history` 补 `CHECK(nav > 0)`
10. **`_migrate_add_indexes()`**: 补充缺失索引、删除冗余索引
11. **`_migrate_add_conversion_id()`**: 为 `transactions` 补 `conversion_id`（基金转换链接 ID）
12. **`_migrate_add_purchase_status()`**: 为 `funds` 补申购状态字段
13. **`_migrate_add_risk_level()`**: 为 `funds` 补 `risk_level`
14. **`_migrate_add_transaction_source()`**: 为 `transactions` 补 `source`（可信直记写 `agent`，其余空串）
15. **`_migrate_add_fee_fields()`**: 为 `transactions` 补 `fee_locked`、为 `auto_invest_plans` 补 `fee_mode`（均走 ALTER；必须排在上面的表重建迁移之后，否则重建会丢列）
16. **`_migrate_watchlist_revision()`**: 为 `watchlist` 补 `revision` 并回填版本 1

> `index_history` 表通过 `init_db()` 中的 `CREATE TABLE IF NOT EXISTS` 创建，无需单独迁移函数（新表，无历史数据兼容问题）。`notifications` 表同理（P3 Phase 2 新表）。

---

## 数据流

```
用户录入交易 → transactions 表
                    ↓
        analysis.calculate_positions()
                    ↓
              Position 列表
                    ↓
        analysis.calculate_summary()
                    ↓
           PortfolioSummary

fetch_fund.update_fund_nav() → nav_history 表
                                    ↓
                          _backfill_transaction_navs()
                                    ↓
                          回填 transactions.nav
```
