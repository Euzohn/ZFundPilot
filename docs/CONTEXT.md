# ZFundPilot 项目上下文（供 AI Agent 使用）

> 每次新对话开始时，Agent 应先读取此文件了解项目全貌。

---

## 一、项目概述

**ZFundPilot** — 个人基金分析与风险管理系统。

Web 应用，支持本地开发和服务器部署（Docker）。核心流程：管理基金持仓 → 自动更新净值 → 计算收益与风险 → 提供结构优化建议。不是交易系统，不做自动买卖，不连接券商。

主要能力：

- **持仓与交易管理** — 买卖/分红/再投资流水录入，CSV 批量导入，截图 AI 解析自动识别基金与金额
- **净值自动更新** — 定时任务拉取净值（天天基金纯 Python 优先、AkShare fallback），实时估值（东财估值 + 指数/ETF 兜底）
- **收益分析** — 累计收益曲线 + 基准对比（沪深300/上证/创业板/CPI/M2）、日/周/月盈亏日历、**XIRR 年化收益率**（组合与单基金，现金流含买卖/分红/再投资，终端值取当前市值作假设变现）、浮动收益率排序（可切换累计/年化）
- **组合体检** — 四维诊断评分（配置/风险/流动性/收益，每维 0-100）+ 综合定级（优秀→危险）+ 风险提示 + 结构优化建议，一个 API 返回全量
- **定投** — 计划自动执行（日/周/双周/月，A 股交易日历顺延含法定节假日/调休，QDII 跳美股休市，申购状态可投性校验暂停/限购/低于起点自动跳过）+ 策略回测（DCA vs 一次性投入，XIRR 对比）
- **基金筛选与对比** — 全市场池多条件筛选 + 指标增强 Top 30、多维度同框对比 + 相关性矩阵、自选关注列表
- **AI 投顾** — OpenAI 兼容 API 对话 + 联网搜索，视觉模型截图解析（持仓截图→基金识别→建议导入）
- **止盈止损提醒** — 按基金设定阈值，到达触发提醒（分红/止盈/止损三类，状态机防重复）
- **数据导入导出** — CSV 导入/导出 + 全量备份 ZIP

> ⚠️ Agent 在本地开发时不要正式运行或测试，仅做代码编写和类型检查。服务器端部署通过 Docker 完成。

- **仓库**: `git@github.com:Euzohn/ZFundPilot.git`，分支 `main`
- **版本**: `0.32.1`（待发布，最新标签 `v0.32.0`）
- **License**: MIT

---

## 二、技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 18 + Vite + TypeScript + Tailwind CSS + shadcn/ui + Recharts |
| 后端 | FastAPI + SQLite + Pandas + AkShare |
| 定时任务 | APScheduler（BackgroundScheduler，进程内） |
| 部署 | Docker（多阶段构建：node 前端构建 → python 运行时）+ docker-compose |
| 服务器 | 单容器 `restart: always`，`data/` 卷挂载 |

---

## 三、项目结构

```
ZFundPilot/
├── src/zfundpilot/          # Python 后端
│   ├── __init__.py          # __version__ = "0.32.1"
│   ├── api.py               # FastAPI 路由（所有 /api/* 端点）
│   ├── ak_compat.py         # akshare 跨版本改名兼容层（优先新名、回退旧名）＋进程级 V8 串行化（类级锁 init/eval/call＋serialized() 整段调用全生命周期锁含销毁；mini_racer 非线程安全，并发会段错误）
│   ├── config.py            # 全局配置、环境变量、认证管理
│   ├── db.py                # SQLite 操作层（连接管理 + CRUD + 迁移）
│   ├── models.py            # 数据结构（Fund/Transaction/Position/PortfolioSummary）
│   ├── fetch_fund.py        # 基金净值获取（天天基金纯 Python 优先，AkShare fallback）+ 重仓股/排名/档案/行业配置/申购状态/交易日历
│   ├── fetch_estimate.py   # 基金实时估值（东财估值 + 指数/ETF 兜底）+ 指数历史收盘价持久化
│   ├── fetch_macro.py     # 宏观财富水位数据（CPI 链乘价格水平 + M2 存量，三级缓存，复用 index_history 表）
│   ├── fetch_dividend.py  # 基金分红检测（AkShare 分红送配 + 90 天窗口 + 权益登记日持仓回放 + 交易去重 + 无效提醒自动清理）
│   ├── compare.py           # 基金对比（收益率/风险/相关性多维度计算）
│   ├── fund_filter.py       # 基金筛选器（全市场池加载 + 多条件筛选 + 指标增强 Top 30 + index_tag 宽基/行业/主题分类）+ resolve_fund_code 名称→代码解析 + verify_fund_code 校验
│   ├── sparkline.py         # 选基列表迷你走势（近 250 交易日归一化净值，只读 DB，单只失败降级空序列）
│   ├── valuation.py         # 指数估值（12 个宽基 PE/PB 长历史 + 日期窗口百分位 + 温度；韭圈儿为主+乐咕兜底，TTL 24h/stale-if-error/单只降级）
│   ├── analysis.py          # 收益计算（持仓汇总 + 收益曲线 + 缓存）+ reconcile_holdings 截图持仓对账 + 行业穿透聚合 + 单基金 XIRR
│   ├── returns.py            # XIRR 年化收益率（二分法 + 现金流构建，供 analysis/backtest 共用）
│   ├── health.py             # 组合体检四维评分（配置/风险/流动性/收益）+ 综合体检报告，供 api/ai 共用
│   ├── risk.py              # 风险分析（回撤/波动率/集中度/HHI，部分被 health.py 复用）
│   ├── rebalance.py         # 再平衡建议（四段可解释行动清单：evidence/positions/simulation/risks）
│   ├── backtest.py          # 定投策略回测（DCA + 一次性投入对比 + XIRR）
│   ├── auto_invest.py       # 定投计划自动执行（4 种频率 + 交易日顺延 + QDII 跳美股休市 + 申购状态/法定节假日可投性校验）
│   ├── us_calendar.py       # 美股（NYSE）算法日历（纯计算休市日，零联网依赖，供定投跳过 QDII 休市）
│   ├── crypto.py            # 敏感字段加密（Fernet，AI API key 等落盘加密）
│   ├── backup_service.py    # 备份格式 v2（manifest + JSONL + SHA-256）、预检与事务化恢复
│   ├── agent_tokens.py      # Agent token 签发/校验/scope（仅存 SHA-256 摘要，独立于网页登录）
│   ├── watchlist_service.py # 自选受控写入（幂等/revision/墓碑/业务审计同事务）
│   ├── refresh_service.py   # 任务化刷新 + 只读定投回测（refresh_jobs；不做交易回填/计划执行）
│   ├── proposal_service.py  # 账本提案状态机（Agent 提案 + 网页审批 + 执行/审计同事务；add/update/delete 交易、转换成对写入/整对删除、分红提醒原子关联）
│   ├── transaction_service.py # 可信单笔直记（transactions:create，限额/预检/降级/幂等）+ 行内容哈希与 update/delete 校验 + 转换参数校验/两腿构造 + CSV/截图预检与对账预检（只读）
│   ├── mcp_server.py        # 可选 MCP stdio 适配层（仅 HTTP 客户端，复用鉴权/scope/限流）
│   ├── nav_update_state.py  # 净值更新共享状态+锁+阶段(phase)字段（api.py/scheduler.py 共用，避免循环导入）
│   ├── notification_service.py # 统一站内提醒中心（P3 Phase 2）：best-effort 写入编排（独立事务/不上抛），6 类事件源 + 状态联动 + 数据健康每日评估
│   ├── scheduler.py         # APScheduler 定时净值更新 + 定投执行 + 分红检测 + 止盈止损检查 + 基准指数/宏观水位持久化
│   ├── ai.py                # AI 投顾（OpenAI 兼容 API + 联网搜索）+ 视觉模型截图解析（parse_screenshot + resolve_fund_code 名称→代码后处理；截图仅收 PNG/JPEG/WebP、40MP 上限）
│   └── data_io.py           # CSV 导入/导出（全量备份由 backup_service.py 提供）
├── frontend/src/            # React 前端
│   ├── App.tsx              # 路由（/ → Home 独立页，其余在 Layout 内）
│   ├── pages/               # 17 个页面
│   │   ├── Home.tsx         # 首页（响应式蓝图控制台：核心盈亏/快捷入口/数据健康，中英双语）
│   │   ├── Overview.tsx     # 组合总览
│   │   ├── Transactions.tsx # 交易管理（录入/流水/CSV/定投计划/截图导入）
│   │   ├── Proposals.tsx    # 待确认提案（Agent 提案审批 + 详情 + 侧边栏角标）
│   │   ├── NavUpdate.tsx    # 净值更新
│   │   ├── Positions.tsx    # 持仓明细（列表 + 网格双视图，网格为 Bento 大卡 + 仓位占比条；列表视图支持自定义列）
│   │   ├── Returns.tsx      # 收益分析（曲线/基准对比/排名/日历/止盈止损提醒）
│   │   ├── Risk.tsx         # 组合体检（四维评分 banner + 维度卡片 + 风险指标/提示/建议）
│   │   ├── FundCompare.tsx     # 基金对比（多维度同框对比 + 相关性矩阵）
│   │   ├── Screener.tsx       # 基金筛选（全市场筛选 + 指标排序 + 加自选/对比）
│   │   ├── Valuation.tsx      # 指数估值（宽基 PE/PB 百分位 + 温度 + 历史曲线 + 跟踪基金）
│   │   ├── Watchlist.tsx      # 自选关注列表（追踪未持有基金，已持有的标「持仓中」badge，列头可排序）
│   │   ├── Backtest.tsx       # 定投回测（DCA vs 一次性投入 + 累计曲线 + 每期明细）
│   │   ├── AIChat.tsx       # AI 投顾对话
│   │   ├── FundDetail.tsx   # 基金详情（净值走势 + 持仓卡片 + 排名 + 档案 + 顶栏：对比/自选/买入/卖出/定投快捷入口）
│   │   ├── Settings.tsx     # 设置（账户/Agent 接入/AI/偏好/止盈止损提醒）
│   │   └── Login.tsx        # 登录
│   ├── components/          # Layout + Logo 系列 + PnLCalendar + TpSlAlertsPanel + ScreenshotImportPanel + NotificationBell（通知中心 Popover+未读徽章）+ 业务组件（MetricCard/SortHeader/PageHeader/ConfirmDialog/TransactionDetailDialog/EmptyState/LoadingState/ThemeToggle/LanguageToggle）+ UI 组件（shadcn dialog/tooltip/popover 等）
│   ├── i18n/                # LanguageContext（Provider + useLang hook + getCurrentLang）+ zh.ts + en.ts
│   ├── api/                 # client.ts + types.ts
│   ├── hooks/               # useCountUp（animejs 数字动画，formatter 用 ref 存储避免 effect 重跑）+ useTabParam（Tab 状态同步 ?tab= URL 参数）
│   └── lib/                 # auth/channels/channelColors/colorTheme/format（按 lang 切换 ¥/$）/actionLabels/rangeLabels/useApi/backendLabels/taxonomyLabels/notificationLabels
├── desktop/                 # Electron 桌面壳（macOS arm64）
│   ├── main.cjs             # 单实例/固定端口/sidecar 监督/托盘/下载/外链/更新检查/日志
│   ├── package.json         # Electron 45 + electron-builder 26；版本号随 Release 同步
│   └── build/               # hardened runtime entitlements（allow-jit 等）
├── packaging/               # PyInstaller sidecar（launcher.py + zfundpilot.spec）
├── scripts/                 # build-sidecar-macos.sh / smoke-sidecar.sh / build-dmg-macos.sh
├── data/                    # SQLite 数据库 + auth.json + ai_config.json（gitignore）
├── Dockerfile               # 多阶段构建
├── docker-compose.yml       # 单服务 + data 卷
├── update.sh                # 部署脚本（git reset --hard origin/main + 智能构建，.env 和 override 不受影响）
├── pyproject.toml           # Python 依赖 + ruff/pytest 配置
├── CHANGELOG.md             # 版本变更记录
├── README.md / README_EN.md # 项目说明（中/英）
├── NOTICE.md                # 数据来源与合规声明（License MIT 补充）
├── DEPLOY.md                # 部署文档
├── .env.example             # 环境变量示例
├── .github/workflows/       # GitHub Actions CI/CD
│   ├── ci.yml               #   ruff → pytest (3.11/3.12 并行) → tsc → build
│   └── desktop-macos.yml    #   macos-15 arm64 桌面壳/sidecar/DMG 构建与冒烟
├── tests/                   # Pytest 测试套件
│   ├── conftest.py          #   共享 fixtures（make_plan/make_tx_row/PatchAutoInvest）
│   └── test_*.py            #   数百个测试用例
└── docs/CONTEXT.md              # 本文件（不追踪）
```

---

## 四、数据模型

### 数据库表（SQLite）

| 表 | 说明 |
|---|---|---|
| `funds` | 基金基础信息（code/name/type/sector/tracking_index/dividend_method/purchase_status/risk_level） |
| `transactions` | 交易流水（buy/sell/dividend/reinvest） |
| `nav_history` | 基金净值历史（fund_code + date + nav） |
| `watchlist` | 自选关注列表（fund_code + note + added_at，关联 funds 表） |
| `ai_usage` | AI token 用量记录 |
| `preferences` | 偏好设置 key-value（channels/channel_colors/color_theme/nav_auto_update/dividend_auto_check/tp_sl_*） |
| `audit_log` | 审计日志（ts/ip/username/action/detail），记录敏感操作 |
| `dividend_alerts` | 提醒列表（分红 + 止盈止损，`alert_type` 区分 `dividend`/`take_profit`/`stop_loss`，`triggered_return`/`threshold` 仅 tp_sl 用） |
| `tp_sl_alert_states` | 止盈止损状态机（fund_code + alert_type → armed/last_triggered_return/handled_at），控制重复提醒 |
| `index_history` | 指数历史收盘价（沪深300/上证/创业板，持久化缓存，`UNIQUE(code, date)`） |
| `index_valuation` | 宽基指数估值缓存（PE/PB/百分位/温度/窗口 + 原始月度序列 JSON，TTL 24h，`index_code` 主键） |
| `trade_calendar` | A 股交易日历（`date` 主键，法定节假日/调休，供定投可投性校验） |
| `portfolio_snapshots` | 组合每日快照（市值/投入/收益，用于曲线与缓存） |
| `auto_invest_plans` | 定投计划（频率/金额/渠道/手续费策略/状态/下次执行） |
| `watchlist_tombstones` | 自选删除墓碑（保留前值与单调 revision，供网页恢复） |
| `agent_tokens` | Agent token 元数据（仅 SHA-256 摘要 + 前缀 + scope + 过期/撤销） |
| `agent_operations` | Agent 写操作幂等记录（principal + key_hash + 参数摘要 + 结果，90 天） |
| `refresh_jobs` | 任务化作业（`job_type`：`data_refresh`/`dca_backtest`；queued/running/succeeded/failed/interrupted） |
| `operation_proposals` | 账本操作提案（待审批/状态机/创建者/参数摘要/审批与执行结果） |
| `notifications` | 统一站内提醒中心（业务引用+展示态 unread/read/dismissed，UNIQUE(dedupe_key)，不进备份、恢复清空） |

### 核心模型（models.py）

- **Fund**: `fund_code`/`fund_name`/`fund_type`/`sector`/`tracking_index`/`dividend_method`
  - `purchase_status`/`daily_limit`/`min_purchase`: 申购状态三字段（由 `fetch_fund.refresh_purchase_status` 每日刷新，供定投可投性校验）
  - `risk_level`: 风险等级（低风险/中低风险/中风险/中高风险/高风险，由 `fetch_fund.refresh_risk_levels` 每日刷新，供持仓/纵览/收益/体检页展示）
- **Transaction**: `fund_code`/`action`/`date`/`amount`/`shares`/`nav`/`fee`/`channel`/`note`
  - `fee_locked`: 手续费已锁定（免收 / 显式指定 `fee`）。净值回填与 T+1 重算跳过手续费，防止免收的 0 被公开费率覆盖；不纳入交易 `row_digest`
  - `normalize()`: amount/shares/nav 给出任意两个补全第三个，按 action 处理手续费
  - **P&L 约定**: `amount` **含手续费**（买入 = 付的总额，卖出 = 收的净额）
  - 买入: `amount = shares × nav + fee`
  - 卖出: `amount = shares × nav - fee`
  - 分红/再投资: 无手续费
- **Position**: 由 transactions 汇总计算（移动加权平均成本法）
  - `pending_buy_cost`: 待确认买入金额（T+1 份额未知时，金额计入此字段而非 `total_cost`，不参与市值/盈亏/收益率计算，仅用于 `is_open` 判断）
  - `is_open`: `held_shares > 1e-6 or total_cost > 1e-6 or pending_buy_cost > 1e-6`（含 T+1 待确认）
  - `risk_level`: 从 Fund 表继承的风险等级（`_build_positions_from_transactions` 构造时传入，`/api/positions` 自动透传）
- **PortfolioSummary**: 组合层面汇总（含 daily/week/month/year P&L）

### T+1 交易处理

- **买入 T+1**: amount 已知，shares 待净值确认（`shares = (amount - fee) / nav`）
- **卖出 T+1**: shares 已知，fee + amount 待净值确认（`amount = shares × nav - fee`）
- `effectiveNavDate`: 15:00 前用当日净值，15:00 后用次日净值
- `backfill_transaction_navs()`: 净值更新后自动回填缺失 nav 的交易（跳过分红）
  - T+1 交易（`is_t1=1`）用 `date+1` 查净值，普通交易用 `date`
  - 回填时若 `fee` 为空且未锁定（`fee_locked=0`），自动拉取：买入调 `calc_purchase_fee`，卖出调 `calc_redemption_fee`
  - `_is_t1_transaction()` 检测 `tx.is_t1` 字段，`_t1_nav_date()` 返回次日日期
- `recalculate_t1_transactions()`: 一次性修复历史 T+1 交易的错误净值回填
  - 启动时自动执行（通过 `preferences` 表 key=`t1_nav_fix_done` 标记完成）
  - 检测条件：`is_t1=1` + nav 来自交易当日（错误）→ 用次日净值重算
  - 返回修复详情列表（tx_id/fund_code/old_nav/new_nav/old_shares/new_shares/old_fee/new_fee）
  - 修复结果写入 `audit_log`（action=`t1_nav_fix`，detail 含修复列表）+ stdout 打印

---

## 五、后端关键模块

### api.py — FastAPI 路由

- 版本: `FastAPI(title="ZFundPilot API", version="0.32.1")`
- 认证: HMAC 签名 token 认证，`auth_middleware` 拦截 `/api/*`（`/api/auth/login` 和 `/api/auth/status` 除外）。登录速率限制（5 次失败/5 分钟 → 锁定 15 分钟），密码使用 bcrypt 哈希（兼容旧 SHA-256，登录后自动升级）
- 审计日志: `audit_log` 表记录敏感操作（登录/改密/增删改交易/CSV 导入/AI 配置/定时任务/T+1 修复）。`GET /api/audit` 支持 `limit`(1–1000)/`offset` 分页与 `action`/`username`/`from`/`to` 精确筛选（`from`/`to` 接受纯日期或 ISO 时间串，纯日期按整天包含式处理，`from` 晚于 `to` 返回 422）；默认 `limit=100` 行为不变。设置页「操作日志」提供动作/用户/日期筛选，前端 detail 可展开查看格式化 JSON
- Agent token 临期提示: 设置页令牌列表在 `expires_at` 未来 7 天内显示「即将过期」徽章（前端本地判断，不影响后端鉴权与过期语义）
- 启动: `@app.lifespan` → `db.init_db()` + T+1 历史修复（一次性）+ `scheduler.init_scheduler()`；把遗留刷新任务标为 `interrupted`，并把过期提案标为 `expired`。`ZFUNDPILOT_DISABLE_SCHEDULER=1` 时跳过调度器（桌面/CI 冒烟用）
- 关闭: lifespan 退出 → `scheduler.shutdown_scheduler()`
- 静态文件: 生产模式挂载 `frontend/dist/` 到 `/`；`_SpaStaticFiles` 对未命中且接受 HTML 的导航请求回退 `index.html`（History 路由直接打开/刷新），`/api/*` 与缺失 JS/CSS 不进入回退。首屏主题/涨跌配色预置脚本为 `frontend/public/theme-init.js`（Vite 构建复制进 `dist/`），`index.html` 不再含内联脚本——CSP `script-src 'self'` 的前提
- 安全响应头: `security_headers_middleware`（CORS 内侧、鉴权外侧，401/403/429 也带全套头）为 API 与 SPA 加 CSP（`default-src 'self'`/`script-src 'self'`/`frame-ancestors 'none'` 等）、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy: no-referrer`、`Permissions-Policy`；`/api/*` 强制 `Cache-Control: no-store`，静态资源与 SPA 文档保留正常缓存。HSTS 仅在 HTTPS 下发；反向代理终止 TLS 时仅当直连方命中 `ZFUNDPILOT_TRUSTED_PROXIES` 才采信 `X-Forwarded-Proto`（防直连伪造）。`/docs`、`/redoc`、`/docs/oauth2-redirect` 豁免 CSP（Swagger UI/ReDoc 依赖 jsdelivr、Google Fonts 与内联启动脚本），其余安全头照发
- 桌面模式: `ZFUNDPILOT_DESKTOP_TOKEN` 存在时所有 `/api/*`（OPTIONS 除外）必须带 `X-Desktop-Token`，阻断 localhost CSRF/DNS-rebinding；`/api/auth/desktop-probe` 例外——无认证可达，只返回 `X-Desktop-Challenge` 的 HMAC proof（不接收也不泄露令牌，带 `Cache-Control: no-store`，因此桌面令牌必须保持高熵），就绪检测与残留实例探测都不再发送明文令牌（后者靠无令牌 401 `desktop_token_required` 识别）；`/api/agent/tools/*` 例外，改由独立 Agent token（`agent_auth_middleware` + scope）鉴权，便于 MCP 等客户端直连桌面实例。Electron 由 `session.webRequest` 自动注入。`ZFUNDPILOT_FRONTEND_DIST` 可覆盖静态目录；冻结模式默认 `sys._MEIPASS/frontend/dist`
- i18n 序列化: `/api/risk` flags 和 `/api/rebalance` advice 输出 `code`+`params`，前端 `backendLabels.ts` 按 code 翻译
- 自选列表: `POST/GET/DELETE /api/watchlist`，加入时自动获取基金 meta 并 upsert 到 `funds` 表；写操作下沉到 `watchlist_service`，网页与 Agent 共用幂等/revision/审计
- Agent 接入: `/api/agent/tokens` 管理 token；`/api/agent/tools/*` 只读工具 + 受控写（自选、刷新任务、回测任务、账本提案、可信单笔直记），独立中间件鉴权 + scope + 限流
- 任务化回测: `POST /api/agent/tools/backtest/dca` 创建 `job_type="dca_backtest"` 的只读任务（202 + `job_id`，必带 `Idempotency-Key`），复用 `refresh_jobs`/`agent_operations`；后台按基金逐个执行以推进 `progress`，并发上限 2（进程内，满额 429 `backtest_busy` + `Retry-After`）；`GET /api/agent/tools/refresh/{job_id}` 以 `data:refresh` 或 `funds:read` 进入后按 `job_type` 精确复核 scope（未知类型 403，归属先行 404）；审计 `dca_backtest_started/succeeded/failed/busy/rejected`。网页 `/api/backtest/dca` 仍为同步 200
- Agent 响应模型: 成功响应统一信封（`schema_version`/`tool`/`request_id`/`generated_at`/`currency`/`data`），`data` 按**查询/写入/提案/作业**四类解析——查询类无 `ok`/`code`/`replayed`，写入类必有 `ok`/`code`/`message`/`replayed`，提案类带 `proposal_id`/`status`/`expires_at`/`summary`（approval 成功为 `succeeded`），作业类带 `job_id`/`job_type`/`status`/`progress`/`result`。直记 `execution_mode` 只有 `direct`/`proposal`，拒绝走非 2xx 错误码；契约版本见 `docs/AGENT_API.md` §4
- 账本/定投计划/提醒处理提案: Agent `POST/GET/DELETE /api/agent/tools/proposals*` 只能创建/查看/取消自己的待审批提案；提案工具采用**多域授权**（`transactions:propose`、`plans:propose` 或 `alerts:propose` 任一进入、`create` 按 `operation_type` 精确复核、`capabilities` 任一命中即列出）。账本类支持 `add_transaction`/`update_transaction`/`delete_transaction`/`add_conversion`/`delete_conversion`/`batch_import`/`backfill_transaction_navs`/`execute_plan` 八种 operation_type。修改/删除/整对删除携带 `expected_digest`（行内容 SHA-256，取自 `GET /api/agent/tools/transactions/{tx_id}` 的 `row_digest`）作版本前置：单笔用 `expected_digest`，整对删除用两腿的 `expected_from_digest`/`expected_to_digest`；转换腿单腿修改/删除拒绝，转换写入成对共享 `conversion_id`；`add_transaction` 的 `dividend`/`reinvest` 可带 `dividend_alert_id`，审批时同事务确认提醒并回填 `tx_id`；`batch_import` 单提案追加 1–50 条（每条必须 `fund_code`，不接受 `fund_name`/`dividend_alert_id`，`clear_existing`/`fetch_meta` 忽略并 warning），创建期硬拒绝字段错误/未收录/批内重复，审批期先整体校验（基金仍在、参数合法、按基金+渠道最终累计余额批内累加后非负）再逐条写入，任一条失败整批回滚并标 `conflict`；份额连带在执行期阻断（转换转出份额不足仅 warning）。`backfill_transaction_navs`（F6.2）为 `nav` 仍 `NULL` 的已存在交易补净值及连带重算的份额/金额/手续费，支持显式 `tx_ids` 批量（1–50 条、批内去重、**不做「回填全部」**），逐行带 `expected_digest`（取自 `row_digest`）作版本前置；分红行语义上不可按净值回填（分红 `nav` 是每份分红金额）整批 `422 dividend_not_backfillable`，`nav IS NULL` 不满足 `409 nav_present`，缺摘要 `409 target_changed`、无本地可用净值 `409 nav_unavailable`、费率/确认净值未知 `409 fee_unknown`（可显式给 `fee`）。创建期**离线**预计算 nav（本地 `nav_history`，T+1 取次日净值，缺当天取之后首个净值日）与 fee（已锁定 `locked` 沿用；已有非零沿用 `existing`，否则买入按金额/卖出按份额算 `fetched`，与网页离线回填口径一致；Agent 显式提供记 `explicit`）并快照进 `summary_json`，**审批零联网、不重算漂移值**；任一行不可执行整批拒绝、不建悬空提案。审批单事务逐行复读（`nav IS NULL`+digest），全对才整批写快照值，任一行已回填/已改/已删 → 整批 `conflict`（`partially_updated`/`target_changed`/`target_deleted`/`proposal_corrupt`）无部分写入；审计 `nav_backfill` 与网页/调度器对齐（`detail` 另带 `proposal_id`）；只补 nav/shares/amount/fee 四字段，不触碰 `date/action/fund_code/channel/note/is_t1`。新增只读工具 `precheck_backfill`（`POST /api/agent/tools/precheck/backfill`，复用 `transactions:propose`、受写总闸与 10 次/分钟限流约束）：省略 `tx_ids` 盘点全部 nav-NULL 非分红行（上限 50），给定则按序逐行报告，每行返回 `row_digest`、净值/费率可用性与回填后 `after` 快照供 Agent 直接构造提案。`execute_plan`（F6.3）为一条已存在计划手动生成一笔买入流水并推进 `last_run`/`last_tx_id`：须带计划 `row_digest`，`amount`/`channel`/`note`/`is_t1` 及 `enabled`/`next_run`/`last_run`/`last_tx_id` 一律硬拒；创建期在写事务外判定可投性并确定手续费（显式 `fee` 优先；计划 `fee_mode=free` 则不抓费率、记 0 并锁定；否则抓取公开费率，未知 `409 fee_unknown`，不静默写 0），显式 `fee`（含 0）与免收计划都给流水打 `fee_locked=1`，`trade_date` 缺省今天、仅允许最近 7 天补记；审批零联网、按快照写 `buy`（`shares/nav` 待回填），**不重算 `next_run`、不触发调度器**，网页/调度器既有行为不变。今天靠 `last_run == trade_date` 防重，历史日期另查同一计划+交易日的已成功提案；可投性严格阻断（`suspended`/`limit_exceeded`/`below_minimum`），停用计划仍可手动执行（warning）、非交易日仅 warning；审批成功记 `auto_invest_execute`（带 `proposal_id`）。定投计划类（`plans:propose`，与账本域对称、独立签发）支持 `create_plan`/`update_plan`/`toggle_plan`/`delete_plan`（`create_plan`/`update_plan` 可传计划级手续费策略 `fee_mode`：`auto`/`free`）：**计划操作永不写 transactions 表、不触发调度器执行**，新计划强制停用、启停必须走独立 `toggle_plan`（不重算 `next_run`，与网页启停一致；启用而 `next_run` 过期时提示将补投一期）；`update`/`toggle`/`delete` 用 `expected_digest`（计划配置摘要，覆盖 `fund_code/amount/cadence/day_of_week/day_of_month/channel/note/fee_mode/enabled`，排除 `next_run`/`last_run`/`last_tx_id` 等调度器簿记）作版本前置，目标计划不存在 `404 target_not_found`、失配 `409 target_changed`；`list_auto_invest_plans` 每项新增 `row_digest`；审计事件与网页对齐（`auto_invest_plan_create`/`update`/`toggle`/`delete`，带 `plan_id`+`proposal_id`）。网页 `GET /api/proposals/count`、`GET /api/proposals`、`GET /api/proposals/{id}`、`POST /api/proposals/{id}/approve|reject` 仅限网页登录，批准时同事务复核并写入账本/计划。提醒处理类（`alerts:propose`，F6.1）支持 `resolve_alert`：把 `pending` 提醒推进为 `confirmed`/`ignored`（不回滚 `pending`），分红确认可关联已有分红/再投资流水；**只推进提醒状态、不写 transactions 表**，用 `row_digest` 作版本前置（`404 target_not_found`/`409 not_pending`/`409 target_changed`），关联流水校验失败 `409 tx_not_found`/`tx_mismatch`/`tx_already_linked`；审计 `dividend_alert_update`/`tp_sl_alert_update` 带 `proposal_id`
- 可信单笔直记: Agent `POST /api/agent/tools/transactions`（scope `transactions:create`，仅 buy/sell）在限额内直接写入账本，预检异常时按 `transactions:propose` 降级为待审提案或稳定报错；逻辑下沉到 `transaction_service`，与提案共用参数校验
- 预检（只读）: Agent `POST /api/agent/tools/precheck/transactions`（CSV 文本或条目数组，≤200 条，逐条基金识别/字段校验/重复检测，返回 `valid`/`invalid`/`duplicate` 与 `proposal_ready`；`fund_code`/`fund_name` 均只查账本已收录基金，离线可用；命中他人待审提案只判重复、不返回其 ID）与 `POST /api/agent/tools/precheck/reconciliation`（≤100 条持仓，先做基金识别+`shares` 校验，合法条目复用 `analysis.reconcile_holdings` 生成差额与建议交易；`maybe_sold` 仅提示、`proposal_ready=false`）；两者 scope `transactions:propose`、受写总闸约束、限流 10 次/分钟，不写账本、不联网、不创建提案，成功时写计数审计
- 截图导入: `POST /api/ai/parse-screenshot`（multipart 上传截图 → 视觉模型解析 → 返回结构化数据，不落库）+ `POST /api/ai/reconcile`（持仓对账 → 生成差额调整交易建议）+ `GET/PUT /api/settings/vision`（视觉模型配置）+ `POST /api/ai/vision-test`（测试视觉模型）。批量保存复用 `POST /api/csv/import`
- 数据备份: `GET /api/export/zip` 导出格式 v2（`manifest.json` + 12 张表 JSONL，含净值历史与 SHA-256）；`POST /api/backup/preflight` 只读预检，`POST /api/backup/restore` 需 `RESTORE` 确认后先备份当前数据再事务化整体恢复，失败回滚。审计日志、AI 密钥、Agent token、Agent 幂等记录、任务（刷新/回测）、提案、指数估值缓存（可重建）与站内通知（瞬态 UI 状态）不进入普通备份；恢复时清空 `agent_operations`、`refresh_jobs`、`operation_proposals`、`notifications`，避免旧记录指向已替换的数据
- 统一站内提醒中心（P3 Phase 2）: `GET /api/notifications`（`status`/`source_type` 白名单校验非法 422，`limit` 1–1000 默认 50 / `offset` ≥0）、`GET /api/notifications/count?status=unread`（未读徽章）、`POST /api/notifications/read` / `POST /api/notifications/dismiss`（ids ≤500 或 all 二选一）。网页登录鉴权，首期不进 Agent scope；read/dismiss 是 UI 展示态**不写审计**（D8）。写入全部经 `notification_service` best-effort 包装（独立事务、不上抛），6 类事件源：分红/止盈止损/定投跳过与失败/任务 failed 与启动 interrupted（仅 running）/scheduler 净值失败聚合/数据健康每日评估（`data:health:{date}`）。业务 confirmed→read、ignored/删除→dismissed、pending→unread 联动；dismissed 30 天清理（daily_maintenance）；前端 Layout Bell 徽章 + NotificationBell Popover（分组/跳转/失效降级），`zfund:notifications-changed` 事件刷新
- 基准对比: `GET /api/portfolio/benchmark?indices=000300,000001,399006`，返回基准累计收益率（`close / close_at_start - 1`），按组合曲线日期 ffill 对齐。`BENCHMARK_INDICES` 白名单控制可选指数

### config.py — 全局配置

- 路径: `ZFUNDPILOT_HOME` 环境变量 → 源码模式项目根 / PyInstaller 冻结模式用户数据目录（macOS `~/Library/Application Support/ZFundPilot`，Windows `%APPDATA%\ZFundPilot`）→ `data/` 目录
- 认证: `auth.json` 存储 `{username, password_hash, secret}`；`ZFUNDPILOT_USERNAME`/`ZFUNDPILOT_PASSWORD` 仅首次迁移；密码哈希为 bcrypt（兼容旧 SHA-256）；`ZFUNDPILOT_TRUSTED_PROXIES` 控制代理信任网段
- 首次设置密码: `POST /api/auth/setup`（仅 `AUTH_ENABLED=false` 且请求来自回环地址时可调用；远程/容器请用 `ZFUNDPILOT_PASSWORD` 初始化）写 `auth.json` 并切换运行时认证；设置页无密码时仍显示「账户与安全」「Agent 接入」，设置后前端自动登录
- AI: `ai_config.json` 存储 `{base_url, api_key, model, web_search, custom_prompt, vision_base_url, vision_api_key, vision_model}`，其中 `api_key` 和 `vision_api_key` 加密存储（见 `crypto.py`）
- AI `base_url` 校验：仅允许 http/https；明文 http 仅允许回环地址（`localhost`/`127.0.0.0/8`/`::1`，用于本地 Ollama/vLLM），远程端点必须使用 https，避免 API Key 明文传输；始终拒绝 link-local（云元数据 `169.254.x.x`/`fe80::/10`）与 `.internal`/`.localhost` 域名
- 定时: `ZFUNDPILOT_NAV_CRON` 环境变量（默认 `0 21 * * 1-5`）
- 数据权限: `config.secure_path(path, mode)` 为单个文件/目录尽力 chmod（POSIX，失败只 warning），`config.secure_data_permissions()` 在模块导入时把 `data/` 收紧为 0700、其内文件为 0600（跳过内部符号链接，Windows 保持 ACL）；`_atomic_write`、首次建库（`db.get_connection`）、备份目录均复用 `secure_path`

### crypto.py — 敏感字段加密

- Fernet 对称加密（AES-128-CBC + HMAC-SHA256），用于配置文件中敏感字段（如 AI API key）的加密存储
- 主密钥独立存于 `data/secret.key`（首启自动生成，32 字节随机，文件权限 0o600），与 `auth.json` 的 `AUTH_SECRET` 解耦
- 加密格式: `enc:<base64-token>`，无前缀的旧版明文自动兼容（加载时原样返回，下次保存时自动加密）
- `config._load_ai_config()` / `_save_ai_config()` 自动调用 `crypto.decrypt()` / `crypto.encrypt()`，运行时内存中 `AI_API_KEY` 为明文
- 加密边界：主密钥与密文同处 `data/`，能防“单个配置文件被直接读取/被单独备份”，但不防“整个 `data/` 目录被读取”；生产环境应限制目录权限并确保主机可信
- 主密钥丢失/变更时 `decrypt()` 返回空串并记录 WARNING；`_save_ai_config()` 收到空 Key 时保留磁盘上的旧密文，避免静默覆盖
- `crypto.is_encrypted()` 判断字段是否已是 `enc:` 密文，保存时跳过二次加密

### backtest.py — 定投策略回测

- `run_dca_backtest(fund_codes, start, end, amount, cadence, include_lumpsum, nav_provider=None)`: 对每只基金模拟定投 + 一次性投入；`nav_provider` 缺省为网页入口（自动补数并写净值库），Agent 入口传 `readonly_nav_rows`（只读，不写库）
- 定投频率：月（首期不早于请求起日，其后每月 1 号）/ 双周（每 14 天）/ 周（每 7 天），扣款日遇非交易日跳到下一个有净值的交易日；多个计划期落到同一净值日时只执行第一期，其余计入 `skipped_periods`
- 申购费使用每只基金一次费率快照（`_purchase_fee_from_rates`），赎回费 FIFO 按持有期匹配费率档；费率未知时 `fee_ok=false` 并写入 `caveats`
- 指标：XIRR 年化（`returns.xirr` 二分法）、最大回撤（复用 `risk.calculate_max_drawdown`）、夏普比率（无风险利率 3%）；期末估值、赎回费持有天数与 XIRR 终值统一使用最后一个可用净值日
- 净值数据不足、部分覆盖与费率未知通过 `status`/`code`/`message`/`caveats` 显式返回，不输出看似有效的零收益指标
- `sample_points(points, max_points)`: 等距抽样曲线并保留首尾（去重后不超过上限），HTTP 同步端点与任务执行期共用
- `BacktestResult` dataclass 含曲线（`curve`）、每期明细（`periods_detail`）与数据来源/区间字段
- 任务化入口在 `refresh_service.start_backtest()`：校验/幂等/并发闸后写入 `refresh_jobs`，后台 `_run_backtest_job()` 按基金逐个调用 `run_dca_backtest(nav_provider=readonly_nav_rows)` 并在任务执行期用 `sample_points` 抽样，结果写入 `result_json`

### auto_invest.py — 定投计划自动执行

- 数据库 `auto_invest_plans` 表存储定投计划（基金/金额/频率/定投日/启用状态/下次执行日）
- 4 种频率：`daily`（每个交易日）/ `week`（每周）/ `biweek`（每双周）/ `month`（每月）
- `plan_row_digest(row)`: 计划**配置字段**规范 SHA-256 摘要（F5 版本前置）。覆盖 `fund_code/amount/cadence/day_of_week/day_of_month/channel/note/fee_mode/enabled`（`amount` 取 `round(_,4)`、`enabled` 归一为 0/1）；**排除** `next_run`/`last_run`/`last_tx_id` 调度器簿记，避免活跃计划每次执行后摘要失配。作为 `update_plan`/`toggle_plan`/`delete_plan` 提案的 `expected_digest`。`calculate_next_run_conn` 为连接感知版本（在 `approve_proposal` 事务内复用传入连接）。
- `calculate_next_run(plan)`: 根据频率计算下次执行日，遇非交易日顺延到最近的交易日（有净值数据时用净值数据推断；将来日期用 A 股交易日历跳过周末/法定节假日/调休，QDII 额外跳过美股休市日 `us_calendar.is_us_market_holiday`）。`from_date` 缺省时取 `max(next_run, today)`，跳过停机期间错过的期数
- `execute_plan(plan, manual)`: 创建一笔买入交易（`nav=NULL`，等回填），更新 `last_run`/`last_tx_id`。按计划 `fee_mode` 决定手续费：`auto` 通过 `fetch_fund.calc_purchase_fee` 计算；`free`（定投卡券）不抓费率、`fee=0` 且给流水打 `fee_locked=1`，净值回填不会把免收改回公开费率。手动执行（`manual=True`）不更新 `next_run`。15:00 前不加 T+1 标记（用当天净值），15:00 后加 `T+1确认` 标记（用次日净值）
  - **幂等保护**：`_execute_lock` 加锁后重新 `db.get_auto_invest_plan` 拉取最新 plan，若 `last_run == today` 则直接返回 `{ok: False, skipped: True}`，防止定时 + 手动或双击导致重复买入交易。返回 skipped 时不写入新交易
  - **申购状态可投性校验**：`_check_purchasable(fund_code, amount)` 在 `calc_purchase_fee` 前执行 gate——`purchase_status` 为「暂停申购」/「封闭期」→ skip `suspended`；`daily_limit > 0` 且 `amount > daily_limit` → skip `limit_exceeded`；`min_purchase > 0` 且 `amount < min_purchase` → skip `below_minimum`。被跳过的计划不更新 `next_run`（次日自动重试）。手动执行（`manual=True`）不跳过，仅在返回值 `warnings` 数组中告警。基金不在库或状态未知时放行，避免误伤
- `run_all_due()`: 被 `scheduler.py` 每天 09:00 调用，检查所有 `enabled=1` 且 `next_run <= today` 的计划，逐个执行；skipped 的状态标记为 `skip_code`（`suspended`/`limit_exceeded`/`below_minimum`）或 `skipped`（今日已执行）。**休市 gate**：执行前检查今日可投性——周末、国内法定节假日/调休（`db.is_trading_day`）、或 QDII + 美股休市 → 跳过（不建仓、不更新 next_run，下一交易日自动重试顺延），结果标记 `status="holiday"`。手动执行不受此限制
- **QDII 美股休市跳过**：QDII 基金（`fund_type == "QDII"`）在美股休市日通常暂停申购，即使是中国工作日也不可定投。`_next_trading_day` 和 `run_all_due` 均用 `us_calendar` 校验美股开市（QDII 在休市日仍发持平净值，不能凭净值存在与否判断）
- **国内法定节假日跳过**：A 股交易日历（`trade_calendar` 表，`calendar_trade_date_hist_sina`（旧版 `tool_trade_date_hist_sina`）含法定节假日 + 调休）由 `fetch_fund.refresh_trade_calendar` 每日刷新。`_next_trading_day` 和 `run_all_due` 均用 `db.is_trading_day` 排除节假日（国庆/春节等）。日历为空或超覆盖范围（跨年未更新）时退化周末判断，NAV 回填机制兜底
- API: 6 个端点 `POST/GET/PUT/DELETE /api/auto-invest/plans` + `/toggle` + `/execute`

### fetch_fund.py — 净值获取

- `fetch_nav_history(fund_code)`: 天天基金 `pingzhongdata` 优先（requests+正则+json 纯 Python，不经 V8、线程安全），AkShare（`ak.fund_open_fund_info_em`）fallback（整段调用持 `ak_compat.serialized()` 全生命周期锁）
- `update_fund_nav(fund_code)`: 获取 + 写入 DB
- `update_all_holdings_nav(codes, progress)`: 批量更新，0.3s 间隔限流
- `fetch_fund_meta(fund_code)`: 获取基金名称/类型/板块
- `fetch_fund_holdings(fund_code)`: 重仓股 + 资产配置（AkShare `fund_portfolio_hold_em`，1h 缓存，取最新季度前 10）
- `fetch_fund_industry_allocation(fund_code)`: 行业配置（AkShare `fund_portfolio_industry_allocation_em`，证监会 ~19 类，当年无数据回退上一年，1h 缓存，覆盖全持仓）。基金穿透聚合数据源
- `fetch_fund_ranking(fund_code)`: 同类排名百分位走势（AkShare `fund_open_fund_info_em(indicator="同类排名百分比")`，1h 缓存）
- `fetch_fund_profile(fund_code)`: 基金档案（天天基金 `pingzhongdata` 的 `Data_currentFundManager` + `Data_fluctuationScale`，1h 缓存；另加 1 次 ~3 KB 的持有人结构请求）
- `fetch_holder_structure(fund_code)`: 最新一期机构/个人/内部持有比例 + 总份额（天天基金 F10 `FundArchivesDatas.aspx?type=cyrjg`，约 2–6 KB，半年报/年报更新；6h 成功缓存 / 30min 失败缓存；失败返回 `None` 不抛异常）
- 缓存均带 `clear_*_cache()` 清空函数（含 `clear_holder_cache()`）；费率 `fetch_fund_fee_rates` 另有 HTML 解析（`fundf10.eastmoney.com/jjfl_<code>.html`）
- `fetch_purchase_status(fund_codes)`: 批量获取基金申购状态（`ak.fund_purchase_em` 全市场表本地过滤，24h 内存缓存 + stale-if-error）。返回 `{code: {status, daily_limit, min_purchase}}`，表中不存在的基金不出现在结果里（调用方按「未知」放行）
- `refresh_purchase_status(fund_codes)`: 拉取申购状态并写回 `funds` 表 3 个字段，返回更新数量。scheduler 净值更新后 + 定投执行前（清缓存强制刷新）调用
- `fetch_trade_calendar()`: 获取 A 股交易日历（akshare `calendar_trade_date_hist_sina`，旧版 `tool_trade_date_hist_sina`；含法定节假日 + 调休），24h 内存缓存 + stale-if-error，返回 `"YYYY-MM-DD"` 集合
- `refresh_trade_calendar()`: 拉取日历并持久化到 `trade_calendar` 表，返回天数。scheduler 净值更新后 + 定投执行前调用
- `fetch_risk_level(fund_code)`: 轻量抓取单只基金风险等级（`fund.eastmoney.com/{code}.html` HTML 正则，仅 1 个请求，从 `fetch_fund_profile` 抽出复用），返回 `""` 表示未获取到
- `refresh_risk_levels(fund_codes)`: 批量抓取风险等级并写回 `funds.risk_level`，返回更新数量（空值不写回）。scheduler 净值更新后 + 手动刷新 + 启动补全时调用。6 线程并发抓取（`ThreadPoolExecutor`，与 compare/fund_filter 一致）+ 随机抖动；DB 写入主线程串行

### fund_filter.py — 基金筛选

- `load_fund_universe(force_refresh=False)`: 天天基金 `fundcode_search.js` 全市场基金池，自动分类类型/板块。**stale-while-revalidate**——有缓存就先返回（TTL 24h），过期只触发后台单线程刷新（`_UNIVERSE_REFRESH_LOCK`/`_UNIVERSE_REFRESHING` 防重复提交，`config._atomic_write` 原子落盘避免半个 JSON），只有首次无缓存或显式 `force_refresh=True` 才同步抓取（空/损坏缓存等同无缓存），交互请求不再被外部站点阻塞
- `filter_funds(types, sectors, keyword, limit, offset, with_metrics)`: 按条件筛选
- `with_metrics=True` 时调 `enrich_page_metrics()`（`_ENRICH_GATE` 2 并发闸门，与 Agent `screen_funds` 共用）：额度已满立即抛 `EnrichmentBusy`，**网页路径降级返回基础列表**（不排队、不挂 60s 超时，重新筛选会再试）；否则用 `_EXECUTOR`（6 线程池）对 Top 30 并发跑 `_enrich_snapshot()`（复用 `compare.py` 的 `_get_cached_nav()`/`_get_fund_archive()`/`_calculate_period_return()`/`_calculate_max_drawdown()`/`_calculate_volatility()`/`_calculate_sharpe()`），只把已完成快照写回，超时项不写回。`_enrich_with_metrics()` 仅剩测试引用（旧路径），生产不用
- `FundFilterItem`: `code`/`name`/`type`/`sector`（基础）+ `scale`/`manager`/`inception_date`（档案）+ `institution_ratio`/`individual_ratio`/`internal_ratio`/`holder_report_date`（持有结构）+ `returns`/`risk`（指标）+ `index_tag`（指数分类）
- 指标增强（Top 30，6 线程）同时补充持有结构（`fetch_holder_structure` 单只约 2–6 KB，失败不阻断其他字段）；选基页展示「机构占比」列（可排序，悬停显示报告期）
- `index_tag`：`fetch_fund._classify_index(name, type)` 按名称关键词把指数型基金归入 `broad`（宽基）/ `sector`（行业）/ `theme`（主题），非指数型或无法判断为 `""`。匹配顺序主题→行业→宽基（「中证500信息技术」等窄基归行业）；QDII 需名称含指数/ETF/联接/LOF 才视为指数产品；债券指数与「混合/股票且无指数信号」的 LOF 误判主动基金不打标。仅用名称关键词，无新数据源

### sparkline.py — 选基迷你走势

- `GET /api/funds/sparklines?codes=...`（≤50 只，逗号分隔）：每只返回近 250 交易日归一化净值序列（首值=1）+ `start`/`end` 日期；只读 DB（`db.get_nav_history_tail`），不触发在线拉取；单只缺失/异常降级为空序列，不阻塞整页
- 路由必须先于 `/api/funds/{code}` 注册，否则被通配路由吞掉
- 前端 `Screener.tsx` 每行 `MiniSparkline`（recharts，涨绿跌红）+ 宽基/行业/主题徽章（`taxonomyLabels.translateIndexTag`）

### valuation.py — 指数估值

- 数据源：乐咕乐股（`ak.stock_index_pe_lg` / `ak.stock_index_pb_lg`），月度长历史（约 260 点，2005 年至今），**仅 12 个宽基**（registry 顺序即 UI 顺序）；上游不提供百分位
- `percentile(values, current)`：当前值在样本中的百分位；`rolling_percentiles(points, field, years)` 按**日期窗口**逐点滚动（非固定点数），保证历史曲线末点与列表当前百分位一致；`select_window` 默认近 10 年，历史不足 10 年回退 `all` 并在 UI 标注
- `classify_temperature(pe_pct)`：PE(TTM) 百分位 `<30` → `low`、`30–70` → `fair`、`>70` → `high`，`None` → `unknown`；PB 百分位并列展示
- `IndexValuation`：`code`/`name`/`pe`/`pe_percentile`/`pb`/`pb_percentile`/`window`/`window_months`/`temperature`/`history_months`/`data_date`/`source`/`stale`/`ok`/`message`
- `list_valuations(refresh=False)`：批量估值；`TTL_HOURS=24` 内读 `index_valuation` 缓存，`refresh=true` 强制拉取。乐咕经 akshare 用 PyMiniRacer(V8) 解 JS token，**V8 非线程安全**（并发会 SIGTRAP），进程级由 `ak_compat._ensure_v8_serialized()` 类级锁串行 init/eval/call，且全部 V8 调用点（乐咕/交易日历/净值兜底/排名/分红）另嵌套 `serialized()` 整段调用持锁含上下文销毁（akshare 1.20.x 起交易日历等也走 V8，仅串行估值不够）；乐咕抓取另走**单 worker 串行队列** + 请求最小间隔 1.5s + 3 次退避重试（4s/8s）；旧版 akshare（≤1.18.x）乐咕请求不带超时，`_ensure_requests_timeout()` 给未显式传 timeout 的 requests 调用注入默认 (10s, 30s)，防止上游挂起时队列永远卡死；列表接口有界等待 10s（`LIST_REFRESH_TIMEOUT`）先返回已完成项，超时项转后台继续抓取并逐只落库（响应 `refreshing=true`，前端每 3s 轮询补全；连续 3 次轮询失败即暂停并显示错误+重试；响应另带 `progress` 进度快照：total/remaining/current/failed，前端横幅显示「进度 x/12 · 当前：xxx」与失败只数）；失败时保留旧值标 `stale`（`stale-if-error`），无旧值则单只 `ok=false` 降级（`message` 带失败原因，`_last_errors` 记录），不抛 500；单只失败后 5 分钟冷却期内不自动重提（`_FAILURE_COOLDOWN`/`_last_failed_at`，手动刷新与展开历史除外），防止上游不可达时轮询反复重提导致页面永远「刷新中」；另有全站熔断：连续失败 ≥6 次（跨指数累计，如上游封禁服务器 IP 整站 504）全局静默 1 小时不再自动抓取（`_BREAKER_THRESHOLD`/`_BREAKER_COOLDOWN`），避免每 5 分钟一轮的重提让频控封禁续期，手动刷新/展开历史可穿透、任一成功立即合闸
- `get_history(code, window=None)`：返回 `index` + `points[]`（`date`/`pe`/`pb`/`pe_percentile`/`pb_percentile`）；未知代码返回 `None` → API 404
- `tracking_funds(meta, limit=20)`：从全市场基金池按名称关键词匹配跟踪基金（`IndexMeta.exclude` 防子串误判，如「中证100」排除「中证1000」）
- API：`GET /api/valuation/indices`、`GET /api/valuation/indices/{code}/history`、`GET /api/valuation/indices/{code}/funds`
- 边界：行业/主题指数无免费 PE+PB 历史源（中证源仅近 20 日 PE 快照），本期只做宽基；数据仅供参考，非投资建议

### fetch_estimate.py — 实时估值

- 主数据源：AkShare `fund_value_estimation_em()`。**2026-02 起东财旧统一估值接口停止返回数据**（行业性下线实时估值），新版 akshare（≥1.20）改抓东财仍公开的静态估值页，仅覆盖 LOF/ETF联接/QDII（实测 786 只、约 2s，30s 缓存）；主动权益基金暂无公开估值源，空表属正常情况
- 天天基金 fundgz API（单只 JSONP）：替补源，上游已下线（返回 404 页），保留为尽力而为，服务恢复可自动继续工作
- 指数估值兜底：东财估值不可用时，对指数型基金用跟踪指数/ETF 实时涨跌估算
  - `fetch_index_quotes(keywords)`: 批量获取指数/ETF 实时涨跌幅，两级匹配（指数实时 → ETF 实时，仅按需）
  - `estimate_from_index(fund_code, tracking_index, prev_nav, prev_date)`: 用指数涨跌构建 FundEstimate
  - 数据源：`index_zh_spot_sina`（旧版 `stock_zh_index_spot_sina`，A 股 562）+ `index_global_spot_em`（全球 56）+ `index_hk_spot_em`（旧版 `stock_hk_index_spot_em`，港股 359）+ `fund_etf_spot_em`（ETF 1566，行业/主题代理）；旧名经 `ak_compat` 兼容
  - 指数缓存 30s，ETF 缓存 60s（拉取较慢）
- `fetch_estimate(fund_code)`: 获取单只基金估值（`gsz`/`gszzl`/`gztime`），30s 内存缓存
- `fetch_estimates(fund_codes)`: 批量获取，30s 批量缓存
- `FundEstimate` 是 `@dataclass`，`fetch_estimates` 返回的 list 元素是缓存（`_batch_cache`/`_fundgz_cache`）中的共享引用。**调用方不得原地改写字段**（会污染缓存，30s 内其他请求看到被篡改值）。api.py 的 `_index_fallback` 和 `get_estimates` DB-override 分支均用 `dataclasses.replace` 生成新对象写回 list，不触碰缓存对象
- `stale-if-error`: API 失败时优先返回过期缓存而非空列表，避免短暂网络波动导致前端显示断档
- `gztime` 从估值列名提取日期（如 `2024-07-30-估算数据-估算值` → `2024-07-30 15:00`），而非用 `datetime.now()`，避免跨日数据时间戳错误
- 估算失效检测：`jzrq == gztime[:10]` 时标记 `ok=False`（真实净值已公布）
- API: `GET /api/estimate`（批量 + 组合汇总，含指数兜底）+ `GET /api/funds/{code}/estimate`（单只，含指数兜底）
- `fetch_index_history(symbol, start_date, end_date)`: 获取指数历史收盘价（新浪源 `index_zh_daily_sina`，旧版 `stock_zh_index_daily`，经 `ak_compat` 兼容），三级缓存（L1 内存 1h → L2 SQLite `index_history` 表 → L3 新浪在线）。在线拉取后自动持久化到 DB，离线时从 DB 返回已有数据。`_to_sina_symbol()` 转换代码格式（000300→sh000300），用于基准对比。`BENCHMARK_INDICES` 定义在 `config.py` 共享

### fetch_macro.py — 宏观财富水位线

- 数据源：`ak.macro_china_cpi()`（国家统计局月度 CPI，全国-当月为同比指数 base 100=上年同月）+ `ak.macro_china_money_supply_em()`（东方财富月度 M2 存量亿元；新版 akshare 由 `macro_china_money_supply` 更名而来，`_fetch_m2_df` 运行时兼容新旧两名），2008-01 起
- CPI 价格水平重建：全国-当月不可直接累计，链乘「全国-环比增长」(MoM) 重建 2008-01=100 定基价格水平。`_build_cpi_level()` 先按日期升序排序（AkShare 返回降序）再链乘，确保水平值与月份一一对应
- M2 存量：`货币和准货币(M2)-数量(亿元)` 直接取用，累计增速 = M2_latest/M2_baseline - 1
- `_parse_cn_month("2026年07月份")` → `"2026-07-31"`（月末），用 `calendar.monthrange` 处理闰年
- 三级缓存（L1 内存 1h → L2 SQLite `index_history` 表 → L3 AkShare 在线），复用指数历史表（code="CPI"/"M2"，`source="macro"`）。`upsert_index_history` 新增 `source` 参数（默认 "sina"，宏观传 "macro"）
- 月度数据 45 天新鲜度窗口（`_MACRO_FRESH_DAYS=45`，含发布滞后），`_macro_is_fresh()` 判断是否需在线拉取
- `fetch_macro_baseline(code, start_date, end_date)`: 核心函数——提前 60 天取数窗口，选建仓日前最后一个月末作基期（`baseline_pts[-1]`，无则退化首个月末），使水位线在建仓日精确为 0。返回 `(hist, baseline_close)`，无数据返回 None
- API 端点：`/api/portfolio/benchmark` 扩展白名单 `COMPARABLE_CODES = BENCHMARK_INDICES | MACRO_INDICES`，宏观代码走 `fetch_macro.fetch_macro_baseline` 分支，指数代码走 `fetch_estimate.fetch_index_history`
- 调度器月度刷新（`scheduler._update_benchmark_indices` 新增 MACRO_INDICES 循环）
- AI 上下文：`build_portfolio_context()` 新增「通胀与财富水位」段（累计通胀 + 实际收益 + M2 扩张 + 社会财富排位升降），`fetch_macro` 延迟导入避免循环依赖

### analysis.py — 收益计算

- `calculate_positions()`: 从 transactions 汇总持仓（待确认买入金额计入 `pending_buy_cost`，不参与市值/盈亏/收益率计算）。按 (基金, 渠道) 分组交易构建现金流，调 `returns.xirr` 计算每只持仓的 `annualized_return`（已清仓不加终端值）
- `calculate_summary()`: 组合层面汇总（`total_cost` 不含 `pending_buy_cost`，`realized_pnl` 含已清仓历史）。从全量交易流水构建组合级 XIRR 现金流，设 `summary.annualized_return`；不要求当前仍有市值，已清仓组合也可计算历史年化
- `calculate_fund_xirr(fund_code)`: 单基金 XIRR（跨渠道合并交易流水 + 开仓终端市值），供 API `/api/funds/{code}/xirr` 调用。`db.get_transactions(fund_code=...)` 取该基金全量交易、`calculate_positions()` 取开仓市值，复用 `_build_xirr_cashflows` + `xirr`
- `build_portfolio_curve()`: 组合收益曲线（待确认买入用 `pending_value_delta` 占位市值，避免虚假亏损）
- `build_channel_daily_pnl()`: 按渠道拆分的每日收益（堆叠柱状图）
- `aggregate_industry_exposure(positions=None)`: 跨基金聚合真实行业敞口（基金穿透），遍历持仓基金取官方行业配置，按基金市值 × 行业占比加权求和，穿透/未穿透分离
- 内存 TTL 缓存（60s），8 个写入端点自动清除缓存

### returns.py — XIRR 年化收益率

- `xirr(cashflows)`: 二分法求解年化内部收益率（从 `backtest._xirr` 提出改 public），搜索范围 [‑0.999, 10.0]，200 次迭代，无解返回 None
- `_build_xirr_cashflows(transactions, terminal_value, terminal_date)`: 从交易流水构建 XIRR 现金流——BUY=流出(负)、SELL=流入(正)、DIVIDEND=流入(正)、REINVEST=跳过(现金中性)、terminal_value>0 时追加终端值。供 `analysis`（持仓/组合/单基金 XIRR）和 `backtest` 共用

### health.py — 组合体检四维评分

- `calculate_liquidity(positions)`: 返回 `(stable_weight, volatile_weight)`。stable=债券型（T+1~T+3 快赎回缓冲），volatile=权益类+其他。阈值见 `config.HealthThresholds`
- `_score_allocation/_score_risk/_score_liquidity/_score_return`: 四维 0-100 评分规则引擎。配置(集中度+结构)、风险(回撤+波动)、流动性(债券占比+分散度)、收益(年化 XIRR vs CPI)。数据不足降级：回撤/波动 None→70 中性，年化 None→50 中性
- `_tier(score)`: 定级 excellent(≥80)/good(≥60)/fair(≥40)/attention(≥20)/danger(<20)
- `build_health_report()`: 一站式——复用 `analysis.calculate_summary`+`risk.build_risk_report`+`rebalance.generate_advice`，叠加流动性 + CPI 通胀(网络失败降级)，空组合直接返回 danger 0 分。供 `api.py` `/api/portfolio/health` 和 `ai.py` 上下文共用
- `HealthReport.to_dict()` 的 `advice` 项携带四段可解释结构（`evidence`/`positions`/`simulation`/`risks`，P3 Phase 1）；`generate_advice(positions, report, data_status=summary.data_status)` 传入数据状态以在 risks 段追加延迟/缺失 caveat。网页与 Agent `get_portfolio_health` 共用同一序列化，加性扩展不改旧字段

### scheduler.py — 定时任务

- APScheduler `BackgroundScheduler`，时区来自 `config.TIMEZONE`（环境变量 `ZFUNDPILOT_TIMEZONE`，默认 `Asia/Shanghai`）
- 默认 cron: `0 21 * * 1-5`（工作日 21:00）
- `max_instances=1` + `coalesce=True` + `misfire_grace_time=3600`
- 开关状态存 `preferences` 表 key=`nav_auto_update`，默认启用
- `_bootstrap_check`: 启动时检测今日 cron 是否已过，若已过则立即补跑
- `auto_invest` 任务：每天 09:00 检查到期定投计划并执行（`auto_invest.run_all_due`），写审计日志
- `_run_auto_invest` 加 `threading.Lock` 防止 bootstrap/cron/API 三入口并发重复执行
- `_bootstrap_auto_invest`: 启动时若已过 09:00 且今日未执行过，立即补跑
- `_convert_dow()`: 标准 cron day_of_week 数值（0=周日, 1=周一）→ APScheduler 编号（0=周一, 6=周日），`re.sub(r'(?<!/)\d+', lambda m: str((int(m.group(0))-1)%7), dow)`。`(?<!/)` 跳过 `/` 后的步进值（如 `*/2` 中的 `2` 不被转换）。只在 day_of_week 为纯数字（无字母缩写）时执行转换
- `config.TIMEZONE`: 所有 `datetime.now()` 调用使用此时区，不依赖系统时区
- **止盈止损检查**：嵌入 `_run_nav_update()` 末尾，净值更新完成后自动执行 `_run_tp_sl_check()`。扫描所有持仓 `return_rate`，≥ 止盈阈值或 ≤ 止损阈值时生成提醒。状态机：触发后 `disarmed`，收益率回落到 `threshold × reset_ratio` 以下后重新 `armed`（避免部分止盈后重复提醒）。配置存 `preferences` 表（`tp_sl_enabled`/`tp_sl_take_profit`/`tp_sl_stop_loss`/`tp_sl_take_profit_enabled`/`tp_sl_stop_loss_enabled`/`tp_sl_reset_ratio`），默认关闭。`tp_sl_alert_states` 表记录每只基金每个方向的 armed 状态。复用 `dividend_alerts` 表（`alert_type` 区分 `dividend`/`take_profit`/`stop_loss`）
- **通知中心写入点**（P3 Phase 2，全部 best-effort）：分红落库后（`_run_dividend_check`）、止盈止损触发（`_run_tp_sl_check`）、定投结果三类 skip_code/error（`_run_auto_invest`，holiday 不发）、净值更新结束后失败聚合 + 数据健康每日评估（`_run_nav_update` 尾部）；`daily_maintenance`（10:30）追加 dismissed 通知 30 天清理（`purge_notifications_daily`）
- API: `GET /api/scheduler/status` + `PUT /api/scheduler/toggle` + `PUT /api/scheduler/cron`；`GET/PUT /api/alerts/config`（止盈止损配置）；`GET /api/alerts` + `GET /api/alerts/count`（统一提醒列表/计数，支持 `?type=tp_sl`）；`PUT /api/alerts/{id}`（更新状态：confirmed/ignored/pending，pending 时清空 resolved_at）
- **净值更新共享锁**：`_run_nav_update()` 与 `api.py` 的手动触发共用 `nav_update_lock`/`nav_update_state`（定义在 `nav_update_state.py`，避免循环导入）。定时与手动两路更新互斥，且共享进度/结果状态供前端显示。`running=True` 在锁内同步设置，`finally` 复位也加锁，进程启动（前）后无 TOCTOU 竞态。`phase` 字段在尾部任务（回填/止盈止损/基准指数/元数据刷新）期间实时上报当前阶段，供前端在净值抓取完成后显示「刷新风险等级…」等标签而非停在 100% 静默等待
- **基准指数持久化**：`_update_benchmark_indices()` 在净值更新后调用，遍历 `config.BENCHMARK_INDICES`（沪深300/上证指数/创业板指）逐只拉取并持久化到 `index_history` 表，确保离线时基准对比数据可用。DB 已有最新数据时跳过
- **申购状态刷新**：`_refresh_purchase_status()` 在净值更新后 + 定投执行前调用，拉取 `ak.fund_purchase_em` 全市场申购状态表，过滤库内基金写回 `funds` 表（`purchase_status`/`daily_limit`/`min_purchase`）。定投执行前 `clear_purchase_status_cache()` 强制刷新确保数据新鲜
- **交易日历刷新**：`_refresh_trade_calendar()` 在净值更新后 + 定投执行前调用，拉取 `calendar_trade_date_hist_sina`（旧版 `tool_trade_date_hist_sina`）持久化到 `trade_calendar` 表，供 `db.is_trading_day` 判断法定节假日
- **风险等级刷新**：`_refresh_risk_levels()` 逐只轻量抓取库内基金风险等级（每只仅 1 个 HTML 请求）写回 `funds.risk_level`，供持仓/纵览/收益/体检页展示
- **基金元数据刷新（共享）**：`refresh_fund_metadata()` = `_refresh_purchase_status()` + `_refresh_trade_calendar()` + `_refresh_risk_levels()` 三项。定时净值更新后（`_run_nav_update`）与手动刷新（`api.update_nav`）共用，刷新后清 `analysis` 缓存，确保两路行为一致、接口立即返回新值
- **风险等级启动补全**：`_bootstrap_risk_levels()` 在调度器启动时补抓 `risk_level` 为空的基金（部署后无需等到 21:00 定时任务即可展示），仅处理空值避免每次重启全量抓取
- **分红检测任务**：每天 09:30 执行 `_run_dividend_check()`（`dividend_check` cron job），扫描持仓基金的未记录分红事件，新发现的存入 `dividend_alerts` 表。开关存 `preferences` 表 key=`dividend_auto_check`，默认启用。`_bootstrap_dividend_check()` 启动时若已过 09:30 且今日未执行过，立即补跑
- **分红资格口径**：`check_dividends()` 不再把基金最近 90 天的全部分红直接套到当前持仓，而是按 `(基金, 渠道)` 回放买入/卖出/再投资流水，计算**权益登记日开始时**的持有份额；登记日前未持有、登记日当天申购、登记日前一天 15:00 后的 T+1 买入均不生成提醒（T+1 卖出同样按确认日判断，登记日当天或前一日 15:00 后赎回仍享有）。同一基金多渠道分别判断，提醒金额使用登记日历史份额而非当前份额；最近 90 天有交易或当前仍持有的渠道均纳入扫描，避免区间内卖出后漏报。分红日期单元格经 `_date_only()` 统一为补零的 `YYYY-MM-DD`，`NaN`/`NaT`/`pd.NA` 等缺失权益登记日回退除息日，非法除息日跳过；T+1 生效日优先按 `trade_calendar` 找下一交易日（含法定节假日/调休），日历缺失或超范围时回退跳过周末
- **无效分红提醒自动清理**：`check_dividends()` 抓取数据时同步收集 `fetched_ex_dates`/`fetched_funds`（`fetched_funds.add(code)` 在空响应检查之前执行，确保 AkShare 返回空 DataFrame 的基金如 QDII 其提醒也被清理），调用 `_cleanup_stale_alerts()` 校验现有 pending 提醒是否仍存在于源数据中，**且权益登记日该渠道确有持仓**；任一条件不满足则自动标记为 `ignored`。「源确认无分红」（空表 / No tables found）抓取路径仅在 48h 时效（`_STALE_FALLBACK_MAX_AGE`）内回退 stale 缓存，缓存老化视为真正空放行清理——幽灵在源修正后约 2 天内自愈（无上限回退曾使幽灵永久残留，如 019172 假 2026-11-30 分红）；真正网络失败路径保留无上限回退。TTL 兜底：pending 超 90 天（`_LOOKBACK_DAYS`）自动 ignore，防 fetch 持续失败的基金提醒永久残留。SQLite `created_at` 是朴素无时区字符串，与 aware `cutoff` 比较前补 `config.TIMEZONE`。清理数量存入 `fetch_dividend._last_cleanup_count`，`POST /api/dividends/scan` 响应含 `cleaned` 字段，scheduler 日志/审计也含清理计数

---

## 六、前端关键约定

### 路由（App.tsx）

- 使用 `BrowserRouter`（History 路由），地址不带 `#`；生产环境由 FastAPI 的 SPA 静态回退保证子路径直接打开/刷新可用。启动时把旧 HashRouter 链接（`#/overview?tab=...`）经 `history.replaceState` 归一化为 `/overview?tab=...`，仅接受站内单斜杠路径，协议相对地址与普通锚点不处理
- `/` → `<Home />`（独立全屏页，不在 Layout 内，无侧边栏）
- `/overview`、`/transactions`、`/nav`、`/positions`、`/returns`、`/risk`、`/compare`、`/screener`、`/valuation`、`/watchlist`、`/backtest`、`/ai`、`/settings` → 在 `<Layout />` 内（含侧边栏）
- 页面内 Tab 状态同步到 `?tab=` 查询参数（`useTabParam` hook，`replace` 写入，白名单校验），刷新/分享/前进后退可恢复 Tab

### 首页（Home.tsx）

- Brutalist 战术终端风格：深色 `#0A0A0A` 底 + `#EAEAEA` 文字 + `#FF2A2A` 红色强调
- CRT 扫描线 overlay、磷光 text-shadow、monospace 主导
- 战术瞄准镜 SVG logo（四角括号 + 十字准星 + 中心圆 + Z 路径）
- 中英双语切换（右上角按钮，localStorage 持久化 `zfund_lang`）
- 实时时钟（每秒更新）
- 系统状态条（市场开/闭、NAV 更新日期、仓位集中度）
- 无 header，品牌信息在底部 footer

### 涨跌颜色主题

- CSS 变量在 `index.css` 定义 11 级 gain/loss 色阶
- `.color-theme-cn` class 切换：国际（绿涨红跌）/ 国内 A 股（红涨绿跌）
- `tailwind.config.js` 中 gain/loss 用 `var(--gain-*)` / `var(--loss-*)`
- `lib/colorTheme.ts` 管理 localStorage + 服务端同步
- 在 `Layout.tsx` 和 `Home.tsx` 的 `<html>` class 上应用

### 弹窗与移动端

- `components/ui/dialog.tsx` / `alert-dialog.tsx` 统一 `max-h-[90dvh]` + `overflow-y-auto` + `w-[calc(100%-1.5rem)]`；长表单弹窗（如定投新建/编辑）在 `DialogContent` 上用 `overflow-hidden`，内部内容区 `max-h-[calc(90dvh-11rem)] overflow-y-auto`，让标题与底部按钮常驻
- 页面高度用 `dvh` 而非 `vh`（如 AIChat `100dvh`），`index.html` viewport 带 `interactive-widget=resizes-content`，避免移动端软键盘遮挡输入区；AIChat 外层用 `.ai-chat-shell` 精确扣减移动顶栏、页面内边距与安全区，不要再用固定 `9rem`/`8rem`（会多扣出大片底部空白）
- 移动端 Tabs 用 `flex overflow-x-auto [&>button]:shrink-0` 横向滚动，不强行等分；纯图标 Tab 必须补 `aria-label`
- 指标卡金额用 `min-w-0` + `truncate`（`MetricCard` 已内置），多金额串用 `flex flex-wrap`

### Recharts 约定

- 混合 Area + Line 时用 `ComposedChart`（不是 `AreaChart`，否则 Line 不显示在 legend 中）
- 图例可点击切换显示/隐藏
- 图表外层包 `<div role="img" aria-label="...">` 提供文字替代；饼图补 `<Legend>`，触屏不能只依赖 hover tooltip

### 可访问性

- 表单 `Label` 必须配 `htmlFor`，控件配对应 `id`
- 纯图标按钮除 `title` 外补 `aria-label`
- 可点击表格行保留 `tabIndex`/`onKeyDown`，不再加 `role="button"`（避免与行内按钮语义冲突）；`SortHeader` 保持 `<th>` 的 `columnheader` 语义，仅用 `aria-sort`
- 筛选 chip 的 checkbox 用 `sr-only` 时，焦点环写在 `label` 上用 `focus-within`

### API 调用

- `api/client.ts`: 所有 API 调用集中在此，自动带 `Authorization: Bearer <token>`
- `api/types.ts`: 所有 TypeScript 类型定义
- `lib/useApi.ts`: `useApi(fetcher, deps)` 返回 `{ data, loading, error, reload }`

---

## 七、环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|---|
| `ZFUNDPILOT_HOME` | 项目根 | 数据目录位置 |
| `ZFUNDPILOT_USERNAME` | `admin` | 仅首次启动初始化用户名 |
| `ZFUNDPILOT_PASSWORD` | 空 | 仅首次启动初始化密码（留空则无认证），密码哈希用 bcrypt |
| `ZFUNDPILOT_SECRET` | 自动生成 | 仅首次启动初始化 token 签名密钥 |
| `ZFUNDPILOT_NAV_CRON` | `0 21 * * 1-5` | 净值定时更新 cron 表达式 |
| `ZFUNDPILOT_TIMEZONE` | `Asia/Shanghai` | 系统时区（IANA 名称），影响定时任务、交易日期、日志时间戳 |
| `ZFUNDPILOT_AGENT_WRITE_ENABLED` | 未设置（默认关闭，可在设置页开启） | Agent 写能力开关（双重语义）：显式 `0` = 紧急刹车强制关闭（设置页锁死）；`1` = 仅作数据库无记录时的首次启动默认值；日常开关走设置页 `agent_write_enabled` 偏好 |
| `ZFUNDPILOT_AGENT_TX_MAX_AMOUNT` | `500000` | 可信直记单笔金额上限（`transactions:create`） |
| `ZFUNDPILOT_AGENT_TX_DAILY_COUNT` | `10` | 可信直记每日笔数额度（含降级为提案） |
| `ZFUNDPILOT_AGENT_TX_DAILY_AMOUNT` | `1000000` | 可信直记每日直写金额额度（降级不累计） |
| `ZFUNDPILOT_TRUSTED_PROXIES` | 空 | 信任代理网段（CIDR 逗号分隔），仅在反代后配置 |
| `ZFUNDPILOT_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | 允许的前端源（逗号分隔），部署到非默认域名时需配置 |
| `CONTAINER_NAME` | `zfundpilot` | Docker 容器名称，多实例部署时需为每个实例设置不同名称 |
| `PUID` / `PGID` | `1000` / `1000` | 容器内运行 UID/GID（默认非 root `zfundpilot`），按宿主机 `data/` 目录属主覆盖；`0:0` 退回 root（仅排查用） |

---

## 八、开发与部署

### 本地开发

```bash
# 后端
PYTHONPATH=src uvicorn zfundpilot.api:app --reload --port 8000

# 前端
cd frontend && npm run dev   # Vite :5173，代理 /api/* 到 :8000
```

### Docker 部署

```bash
docker compose up -d --build   # 构建并启动
# 或使用部署脚本
./update.sh                    # git reset --hard origin/main + 智能构建
```

- `Dockerfile`: 多阶段（node 22 构建前端 → python 3.11-slim 运行），基础镜像取自 `public.ecr.aws/docker/library/...` 并固定到 digest（不受 Docker Hub `registry-mirrors` 加速，国内拉取见 `DEPLOY.md` §3.1），内置 `TZ=Asia/Shanghai` + `tzdata`，容器内以非 root 用户 `zfundpilot`（UID 1000）运行
- `docker-compose.yml`: 单服务 + `data/` 卷 + `restart: always`；`user: "${PUID:-1000}:${PGID:-1000}"` 可按宿主机数据目录属主覆盖（`PUID=0` 为排查逃生门）
- 端口映射通过 gitignored `docker-compose.override.yml` 设置
- 多实例部署：`container_name` 通过 `CONTAINER_NAME` 环境变量控制（写在 `.env` 里，`update.sh` 的 `git reset` 不覆盖 `.env`），详见 `DEPLOY.md` § 3.9

### 类型检查

```bash
cd frontend && npx tsc --noEmit   # 前端类型检查
```

---

## 九、Git 规范

### Commit 规范

- **Commit message 用中文**
- 前缀: `feat:` / `fix:` / `docs:` / `perf:` / `chore:`
- 格式: `feat: 简短描述`，空行后可选详细说明
- **禁止 amend 已推送的 commit**：发现遗漏时新建 fix commit，不要 `git commit --amend` 后 force push。amend 会改写历史，导致服务器 `git pull` 分叉失败
- 示例:
  ```
  feat: 添加净值定时自动更新功能

  - 新建 scheduler.py，使用 APScheduler BackgroundScheduler
  - 默认工作日 21:00 自动拉取所有持仓基金净值
  ```

### 推送前检查（敏感信息）

**每次 `git push` 前都要过一遍待推送内容，确认没有真实密钥、凭证、哈希或个人信息。** 公开仓库一旦推出去即视为泄漏（即使随后 force push 删除，也已被抓取/缓存）。

- 检查范围：`git diff origin/main..HEAD`（含未提交改动时先看 `git status -sb` 与 `git diff`）以及所有新文件；不要只看 `--stat`
- **禁止提交的真实值**（测试与文档里只能用明显的假值，如 `sk-test`、`zfag_test_token`、bcrypt 占位 `$2b$<cost>$<hash>`）：
  - AI / 视觉模型 API Key（`sk-...`）、Base URL 里的私有鉴权参数
  - Agent token（`zfag_...`）、桌面启动令牌 `ZFUNDPILOT_DESKTOP_TOKEN`、网页登录密码
  - 加密主密钥 / `data/secret.key`、`data/ai_config.json`、`data/*.db`、备份 ZIP、日志（含请求头与 Key）
  - 由真实数据产生的哈希：bcrypt 密码哈希（`$2a$/$2b$/$2y$`）、`row_digest` / 幂等键 / 提案摘要、审计里的真实用户数据
  - 真实账号信息（基金账号、身份证、银行卡、手机号、地址）
- 快速自检（命中后逐条确认是否为假值/示例值）：
  ```bash
  git diff origin/main..HEAD | grep -nE 'sk-[A-Za-z0-9_-]{16,}|zfag_[A-Za-z0-9]{8,}|\$2[aby]\$[0-9]{2}\$|BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY' && echo '⚠️ 命中敏感模式，请人工确认'
  git status --porcelain --untracked-files=all   # 新增/未跟踪文件逐个确认，防止 git add -f 绕过 .gitignore
  git check-ignore -v data/ai_config.json .env   # 确认敏感路径仍在忽略列表中
  ```
- 依赖 `.gitignore` 的覆盖：`data/`（含 `*.db`、`auth.json`、`ai_config.json`、备份 ZIP、日志与 `secret.key`）以及 `.env`、`tmp/`、`dist/`、`build/` 都已忽略；新增数据文件或配置样例时用占位符，不要提交真实值
- **万一误提交**：先轮换/吊销（换密码、重签 Agent token、换 AI Key），再清理历史；只回滚 commit 不等于止损
- 已知会命中正则的**合法假值**（确认不是真实数据即可放行）：`api._DUMMY_PASSWORD_HASH`（用户名枚举计时均衡用的随机 bcrypt 哈希）、`tests/test_crypto.py` 的 `sk-old-plaintext-key`（旧版明文兼容用例）、`tests/test_config.py` 的 `$2b$00$corrupted`（损坏哈希校验用例）、`zfag_whatever` / `zfag_xxxxxxxx`（测试与文档占位）。新增这类常量时要能说明来源，且不得由真实密码 / 真实 token / 真实用户数据派生。自检脚本 `scripts/check-secrets.sh` 内置同一份白名单，确认新的假值后可同步加入 `ALLOW`

### 文档更新规则

每次功能变更时，**同步更新**以下文档：

| 文档 | 更新时机 |
|---|---|
| `CHANGELOG.md` | 每次功能新增/修复/变更时，在当前版本段落添加条目 |
| `README.md` | 新功能、新环境变量、项目结构变化时 |
| `README_EN.md` | 与 README.md 同步更新英文版 |
| `DEPLOY.md` | 部署流程、环境变量、Docker 配置变化时 |
| `.env.example` | 新增环境变量时 |

### CHANGELOG 格式

参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)：

```markdown
## [版本号] - YYYY-MM-DD

### Added
- 新增功能描述

### Changed
- 变更内容

### Fixed
- 修复内容

### Performance
- 性能优化
```

### Release 流程

1. 确认所有改动已提交并推送
2. 更新版本号（共 6 处）:
   - `src/zfundpilot/__init__.py` → `__version__ = "x.y.z"`
   - `src/zfundpilot/api.py` → `FastAPI(version="x.y.z")`
   - `pyproject.toml` → `version = "x.y.z"`
   - `frontend/package.json` → `"version": "x.y.z"`（同步更新 `frontend/package-lock.json`）
   - `desktop/package.json` → `"version": "x.y.z"`（同步更新 `desktop/package-lock.json`；桌面客户端版本，DMG 文件名依赖它）
   - `docs/CONTEXT.md` → 主标题版本 + 项目树注释 + api.py 描述 + 工作状态区
3. 更新 `CHANGELOG.md`（`[Unreleased]` → `[x.y.z] - 日期`）
4. 更新 `README.md` / `README_EN.md`（功能列表、项目结构等）
5. 运行完整测试套件 + TypeScript 检查 + Vite build
6. 提交版本 bump 并推送
7. `git tag vx.y.z && git push origin vx.y.z`
8. GitHub Release（推送 tag 后 `Desktop macOS` workflow 会自动创建 draft 并上传 DMG；
   命令需兼容「draft 已存在」的情况）:
   - 标题: `vx.y.z` 或带描述性标题（如 `v0.5.0 — 首页改版 + 定时更新`）
   - 正文: 从 CHANGELOG.md 复制对应版本段落
   - 命令:
     ```bash
     cat > /tmp/zfundpilot-release-notes.md <<'EOF'
     ...CHANGELOG 中对应版本段落...
     EOF
     if gh release view vx.y.z >/dev/null 2>&1; then
       gh release edit vx.y.z --draft=false --title "vx.y.z — 简短描述" \
         --notes-file /tmp/zfundpilot-release-notes.md
     else
       gh release create vx.y.z --title "vx.y.z — 简短描述" \
         --notes-file /tmp/zfundpilot-release-notes.md
     fi
     rm -f /tmp/zfundpilot-release-notes.md
     ```
   - 注：`workflow_dispatch` 带 `release_tag` 时会在服务端用 `--target` 创建同名 tag，
     属显式手动操作；不要在未获允许时这样跑。
9. 积累到一定阶段（多个功能/修复）再发布新 release，不必每次提交都发

> **重要**：未经用户明确允许，不要主动创建 GitHub Release 或打 git tag，也不要主动更新版本号。版本号 bump、`git tag`、`gh release create` 均须等用户指示。

---

## 十、关键设计原则

### 不做

- 自动交易 / AI 预测涨跌 / 短期买卖信号

### 只做

- 数据驱动分析 / 风险管理 / 组合优化建议 / 长期结构判断

---

## 十一、数据源

- **AkShare** (`ak.fund_open_fund_info_em`): 主数据源，基金净值历史
- **AkShare** (`ak.fund_value_estimation_em`): 实时估值。东财旧统一估值接口已停止返回数据（2026-02 起行业性下线实时估值），新版 akshare 仅覆盖 LOF/ETF联接/QDII（约 786 只）；主动权益基金无公开估值源，指数型基金走指数/ETF 行情兜底
- **AkShare** (`ak.index_zh_spot_sina` / `ak.index_global_spot_em` / `ak.index_hk_spot_em`): 指数实时行情（A 股/全球/港股），指数基金估值兜底；旧名 `stock_zh_index_spot_sina`/`stock_hk_index_spot_em` 经 `ak_compat` 兼容
- **AkShare** (`ak.index_zh_daily_sina`): 指数历史日线（新浪源），基准对比用（沪深300/上证指数/创业板指）；旧名 `stock_zh_index_daily` 经 `ak_compat` 兼容
- **AkShare** (`ak.fund_etf_spot_em`): ETF 实时行情（1566 只），行业/主题指数基金估值代理
- **天天基金** (`fund.eastmoney.com/pingzhongdata`): fallback 数据源 + 基金档案（经理/规模）
- **天天基金** (`fund.eastmoney.com/{code}.html`): 风险等级抓取（HTML 解析）
- **天天基金** (`fundf10.eastmoney.com`): 费率抓取（HTML 解析）
- **AkShare** (`ak.fund_purchase_em`): 全市场基金申购状态（申购状态/日累计限定金额/购买起点，供定投可投性校验）
- **AkShare** (`ak.calendar_trade_date_hist_sina`): A 股交易日历（法定节假日 + 调休，供定投可投性校验）；旧名 `tool_trade_date_hist_sina` 经 `ak_compat` 兼容
- **乐咕乐股** (`ak.stock_index_pe_lg` / `ak.stock_index_pb_lg`): 宽基指数 PE/PB 月度长历史（12 个宽基，2005 年至今），供指数估值页；反爬脆弱（JS token + cookie/csrf，间歇失败），依赖本地缓存 + `stale-if-error` + 单只降级；无官方 API key、非东方财富系
- 其余均为东方财富旗下，无需额外 API key

---

## 十二、当前工作状态

### [0.32.0] - 2026-12-09

- fix: 分红日期与 T+1 follow-up——`_date_only()` 对 `2026/1/9` 等未补零日期输出规范 `2026-01-09`，避免字符串窗口比较失真；T+1 生效日优先查 `trade_calendar` 跳过法定节假日/调休，日历缺失/超范围回退跳过周末。补齐 `CONTEXT`/`DATABASE` 说明及 2 例回归
- fix: 分红提醒按权益登记日校验历史持仓——此前 `check_dividends()` 以当前持仓绑定基金最近 90 天全部分红，首次买入基金也会收到买入前历史分红且按当前份额虚算金额（实例：008163 于 12-11 首次买入，误报 10-13/11-05/12-04）。现按 `(基金, 渠道)` 回放买入/卖出/再投资流水计算权益登记日开始时份额，登记日当天申购与 T+1 未确认不享、当天赎回仍享有；扫描覆盖最近 90 天有交易或当前仍持有的渠道，已有 pending 登记日无持仓自动 ignored。新增 6 例回归（买入前、同日/T+1、历史份额、卖出后、同日赎回、渠道独立）
- feat: macOS Apple Silicon 桌面客户端（Electron + PyInstaller sidecar）——`desktop/` 单实例/固定 17653/sidecar 监督/托盘/下载/外链/更新检查/日志；`packaging/` one-folder 收集 akshare/py_mini_racer/curl_cffi，`--smoke-test` 自检 API+内嵌前端+V8/curl_cffi；后端冻结数据目录兜底、`ZFUNDPILOT_FRONTEND_DIST`、桌面启动令牌、`ZFUNDPILOT_DISABLE_SCHEDULER`；ad-hoc 签名 + hardened runtime（app 与 sidecar 均带 allow-jit）；DMG 由 hdiutil 生成；CI `desktop-macos.yml`（macos-15/Python 3.11/打包冒烟/draft release）。本地 sidecar 178MB、DMG 207MB，`api/static/native` 与打包 App 冒烟全绿，新增后端 11 例
- fix: 设置页无密码时仍显示账户与 Agent 页签，新增 `POST /api/auth/setup` 首设密码并自动登录（后端 5 例、前端 2 例）
- style: 首页桌面端单屏自适应（压缩 hero/快捷入口/数据健康间距与字号，剩余空间上下均分；1440×900、1280×800 实测无滚动，移动端保留滚动）
- fix: 桌面运行时加固（端口探测 1.5s 超时、sidecar 10 分钟崩溃滚动窗口、日志 5MB×2 轮转、macOS Template 托盘图标；Node 测试 6 例）
- fix: 基金筛选请求稳定性——基金池过期时先返回本地缓存并在后台单线程刷新（`_UNIVERSE_REFRESH_LOCK` 去重、`config._atomic_write` 原子落盘），网页指标增强改走 `enrich_page_metrics()` 的 2 并发闸门、额度已满立即降级为基础列表，前端用 `AbortController` 取消上一轮筛选并在断连时显示本地化文案；顺带修复 `test_index_classify` 对已失效 `_enrich_with_metrics` 的空补丁（该用例此前会真实联网），新增基金池缓存回归 3 例
- security: 截图上传输入边界加固（Pillow 10.4.0 → 13.0.0）——`_compress_image()` 只接受 PNG/JPEG/WebP 白名单格式、像素上限 40MP（模块加载时同步收紧 `Image.MAX_IMAGE_PIXELS`）、解压炸弹 warning 提升为异常，先 `verify()` 再解码，损坏/截断/非图片/超限一律在调用视觉模型前拒绝并返回明确文案；`pyproject.toml` 提为 `Pillow>=13.0.0`、`requirements.txt` 固定 `Pillow==13.0.0`，新增 4 例回归（WebP 放行、格式白名单、像素超限、损坏图片不调用上游）
- security: 运行时依赖安全升级——`python-multipart 0.0.22 → 0.0.34`、`cryptography 46.0.4 → 51.0.1`，`pyproject.toml` 最低版本同步；`pip-audit -r requirements.txt` 无已知漏洞，后端全量 1924 例通过
- security: 数据目录权限加固（POSIX）——启动时自动将 `data/` 收紧为 `0700`、其中文件收紧为 `0600`、`data/backups/` 为 `0700`；首次建库在 `get_connection()` 建连后立即收紧 db，WAL/SHM 继承该权限位（原 `init_db` 末尾对 WAL/SHM 的 chmod 因文件已被 SQLite 删除而失效，已移除）；Windows 保持 ACL，Docker 镜像内 `data/` 同步 `chmod 700`，新增 7 例回归（含符号链接不跟随、首启 WAL/SHM 0600、chmod 失败不中断启动）
- security: 桌面安全边界加固——端口探测与就绪检测不再发送 `X-Desktop-Token`：残留实例用无令牌探测（`/api/auth/status` 401 `desktop_token_required`）识别并沿用原报错，避免双后端共享数据目录；就绪检测改为 `/api/auth/desktop-probe` 的 challenge-response HMAC（只回 proof、`Cache-Control: no-store`、Electron 侧长度校验 + `timingSafeEqual`）；`will-navigate`/`will-redirect` 改严格 origin 比较（阻止 userinfo/端口前缀绕过）；新增桌面探测与同源回归（Node 8 例），后端全量 1930 例通过
- security: 浏览器安全响应头——新增 `security_headers_middleware` 为 API 与 SPA 统一加 CSP（`script-src 'self'` 等）、`X-Frame-Options: DENY`、`nosniff`、`Referrer-Policy: no-referrer`、`Permissions-Policy`；`/api/*` 强制 `no-store`，静态资源/SPA 不加。HSTS 仅 HTTPS 下发，反代场景只信任 `ZFUNDPILOT_TRUSTED_PROXIES` 来源的 `X-Forwarded-Proto`。`/docs`、`/redoc`、`/docs/oauth2-redirect` 豁免 CSP 以免 Swagger/ReDoc 白屏。首屏主题脚本外置为 `frontend/public/theme-init.js`（满足 `script-src 'self'`，index.html 不再有内联脚本）；新增后端 7 例安全头回归、前端「无内联脚本」断言，后端全量 1937 例、前端 colorTheme 15 例通过
- security: 构建供应链加固——`Dockerfile` 两个基础镜像（`node:22-slim`、`python:3.11-slim`）改从 `public.ecr.aws/docker/library/...` 拉取并固定到 digest（已核对 digest 与 tag 一致；该仓库不走 Docker Hub `registry-mirrors`，`DEPLOY.md` §3.1 补了国内拉取的三种办法），移除 pip `--trusted-host` 与第三方 npm registry（`npm ci` 本就按 lockfile 走 `registry.npmjs.org`，实测 lockfile 无 npmmirror 残留），apt/pip 保留 HTTPS 证书校验（Debian 包完整性仍由 `InRelease` 签名校验）；GitHub Actions 全部固定到 40 位 commit SHA（4 个 action 共 10 处，已与上游 v7 tag 逐个核对）、`ci.yml` 与 `desktop-macos.yml` 声明只读默认权限；新增 `.github/dependabot.yml` 周更（actions/docker/pip/frontend npm/desktop npm）与 `tests/test_supply_chain.py` 3 例回归（Dockerfile 忽略注释后无降级源且基础镜像带 digest、workflow 无浮动 `uses:` tag（跳过本地 action 与 `docker://`）、每个 workflow 顶层 `permissions` 为只读）。`desktop-macos.yml` 仍是单 job，发布步骤所在 job 保留 `contents: write`（job 级权限对全部 step 生效，与改动前等价），已在注释与 CHANGELOG 说明拆分方向
- fix: 构建依赖源可配置 + 缓存——上一版移除 pip/npm 镜像后，国内服务器直连官方源实测 pip 层 1774s（14–21 kB/s）、npm ci 101s；改为 `Dockerfile` 声明 `ARG PIP_INDEX_URL` / `ARG NPM_REGISTRY`（默认官方源，`docker-compose.yml` 以 build-arg 从 `.env` 透传，`DEPLOY.md` §3.1 给出手工 `--build-arg` 用法），pip/npm 层加 BuildKit cache mount（`/root/.cache/pip`、`/root/.npm`，不进镜像，失败重试不重下）。安全性不变：npm 换镜像仍按 lockfile `integrity` 逐包校验，pip 仍为版本固定 + TLS（要防镜像替换可另上 `--require-hashes`）；需要在 Docker 23+/compose v2 的 BuildKit 下构建
- security: 前端依赖漏洞修复——`npm audit --omit=dev` 从 6 个（2 moderate + 4 high）归零：`react-router-dom` 6.30.4 → 7.18.8（跨 v7；项目只用 `BrowserRouter`/`MemoryRouter`/`Routes`/`Route`/`Link`/`NavLink`/`Outlet`/`useNavigate`/`useParams`/`useSearchParams`/`useLocation` 这 11 个声明式 API，已核对 `react-router@7.18.7` 的 d.ts 全部保留，无 data router/SSR，代码零改动；实际触发面也窄——`navigate()` 入参均为静态路径或后端字段拼出的 `/fund/:code`、`/transactions?...`），`postcss` 8.5.16 → 8.5.35，`nanoid` 3.3.20 / `source-map-js` 1.3.0 / `postcss-selector-parser` 6.1.6 随锁文件升级；顺带 `@testing-library/react` 16.3.3、`autoprefixer` 10.7.1、`@radix-ui/react-alert-dialog` 1.2.5。前端 314 例（37 文件）、`tsc -b`、`build` 全通过。dev-only 的 `vite`/`vitest`/`tinypool` 等 6 个（含 2 critical）未动，属下一步 C 档
- chore: Dependabot 降噪——首次运行按每个 ecosystem「上限 5 个 PR」一次开出 11 个（pip 5 + frontend npm 5 + desktop 1，postcss 等被 limit 挤掉）；改为月度调度 + `groups`（minor/patch 合成一个 PR）+ `cooldown.default-days: 7` + limit 2–3，并忽略 `pandas`/`numpy`/`vite`/`vitest` 的 major；安全更新不受分组与 limit 影响，仍单独提
- chore: 后端依赖升级（合并 Dependabot #15/#17/#18/#19）——`akshare` 1.20.61 → 1.20.78（`pyproject.toml` 同步）、`numpy` 2.1.1 → 2.4.6、`uvicorn[standard]` 0.40.0 → 0.56.0、`httpx` 0.27.2 → 0.29.0；四个 PR 各自的后端 3.11/3.12 全量回归均绿，合并为一次提交避免同一文件串行冲突，合并后按 main CI 复验
- chore: 依赖维护（合并分组 PR #22/#23）——pandas 2.2.3 → 2.3.3、fastapi 0.139.0 → 0.166.0、bcrypt 5.0.0 → 5.1.0；前端 11 项 minor/patch（Radix 系列、fontsource、@testing-library/dom、@types/node 等），锁文件消重约 1000 行；分组 PR 的 CI 全绿。React 19（#24）与 @testing-library/jest-dom 8（#25）两个 major 仍挂着，需单独评估（React 19 会牵动 react-router 7/testing-library 兼容性）
- chore: 前端构建链升级（C 档）——vite 5.4.21 → 8.4.4（rolldown 打包）、vitest 2.1.9 → 5.1.2、@vitejs/plugin-react 4.7.0 → 6.3.1；Node 22.12+ 满足两者 engines，plugin-react 6 的 oxc/babel peer 均为 optional；dev-only 的 esbuild/tinypool/@vitest/mocker 等 6 个告警（含 2 critical）随之清除。`vite.config.ts` 仍是标准 `test.*` 配置与 `manualChunks` 对象写法，若 rolldown 不再支持该字段再改 `advancedChunks`。锁文件重新生成（414 包，resolved 均为 npmjs、integrity 完整），main CI 前端 job 已通过 tsc/314 例/build，`npm audit` 全树归零；rolldown 的 `manualChunks` 只接受函数（对象写法报 TS2769），`vite.config.ts` 已改为按模块路径正则归类的函数（vendor 分组名不变）。同一处把 alias 的 `path.resolve(__dirname, ...)` 换成 `new URL("./src", import.meta.url).pathname`，消掉 vite 8 的 `configLoader: 'native'` 告警（该 loader 不支持 `__dirname`）
- chore: `@testing-library/jest-dom` 6.10.0 → 8.0.0——v8 的 peer 为 `vitest >=5 <6`（现有 5.1.2）、`@testing-library/dom >=10 <11`（现有 10.4.2），engines Node ≥22；`src/test/setup.ts` 的 `/vitest` 入口保留，无 matcher 删除。Dependabot #25 因锁文件落后被关，改本地升级
- chore: React 19 迁移挂起（关闭 Dependabot #24 并在 dependabot.yml忽略 react/react-dom/@types 的 major）——该 PR 只升 `react-dom` 19.3.1 而 `react` 仍是 18.3.1，`react-dom@19` peer 要求 `react@^19.3.1`，装依赖即失败；`recharts` 2.x peer 仅到 React 18。将来迁移清单：`react`/`react-dom`/`@types/react`/`@types/react-dom` 对齐 19.3、`recharts` 2 → 3.11（+`react-is` peer）、图表 `Tooltip`/`Legend`/`activeDot` 视觉验收；本项目侧风险低（仅 `createRoot`，无 `ReactDOM.render`/`findDOMNode`/`react-dom/test-utils`/无参 `useRef()`，`forwardRef` 在 19 仍可用）
- chore: Dependabot 第二批 major（#26-#29）全部关闭并入 ignore——tailwindcss 4（新引擎/CSS-first 配置/PostCSS 拆包）、lucide-react 1.x（图标别名删除，33 文件约 77 个图标名）、sonner 2.x（toast API 变更，16 文件）、mcp <3.0.0（协议回归）；仓库开启 `delete_branch_on_merge`，并清掉已关闭 PR 的 6 个 dependabot 分支，远端仅剩 `main` 与 `feat/macos-arm64-desktop`
- chore: 第三批依赖维护——合入 lucide-react 0.400.0 → 0.577.0（#30 分组 PR，前端 tsc/314 例/build 绿，图标名未删）；tailwind-merge 3.x 只支持 Tailwind v4，与 animejs 5.x 一并关闭 major 自动升级并 ignore，留待各自迁移
- chore: Dependabot 策略收敛——pip / npm(frontend) / npm(desktop) 三处改为单条 `dependency-name: "*"` 忽略全部 semver-major（逐包名单改为打地鼠，新包一冒出来就漏），minor/patch 仍分组自动提、安全更新不受 ignore 约束；docker 仍只忽略 node/python major。同时关闭 jsdom 25→31、typescript 5.9→7.0、recharts 2.15→3.11（recharts 3 与 React 19 迁移绑定），远端分支只剩 main

### [0.31.0] - 2026-12-06

- changed: 前端路由从 Hash 模式切到 History 模式，地址由 `/#/overview` 改为 `/overview`；FastAPI 对未命中的 HTML 导航回退 `index.html`，直接打开/刷新子路径不再 404，`/api/*` 与缺失静态资源仍返回真实 404。新增生产挂载组合回归测试，无依赖变更
- style: 全站 UI/体验走查（P0–P2，前端 26 文件）——① 移动端：`Dialog`/`AlertDialog` 统一 `max-h-[90dvh]` + 滚动 + 小屏宽度，定投弹窗内容区独立滚动、按钮常驻；AIChat `100dvh` + viewport `interactive-widget=resizes-content`；Home 标题/logo、Returns 指标卡、Overview 指标卡、FundDetail 头部操作按钮响应式；Transactions/Settings/FundCompare 移动 Tabs 横向滚动；Screener 增加 50 条/页分页。② 暗色：`--destructive` 提亮至 `0 84% 60%`、前景 `0 0% 10%`，gain/loss 600/700 暗色提亮且 CN 配色交换语义。③ 错误态/交互：Risk 风险分布、FundDetail 交易/净值、Settings 止盈止损补 `ErrorState` + 重试；NotificationBell 失败可重试、小屏宽度收敛、`aria-label` 含未读数；NavUpdate 本地 `submitting` 防重复 + 失败行内可见；Proposals 刷新遮罩；AIChat 归档操作触屏常显、删除确认补说明。④ 可访问性：Screener chip `focus-within`、FundCompare 图标 Tab `aria-label`、图表 `role="img"` + `aria-label`、Overview 饼图 `Legend`、`SortHeader` 恢复 `columnheader`、移除表格行 `role="button"`、表单 `htmlFor`/`id`、图标按钮 `aria-label`。复查补充：NavUpdate「更新全部」按钮自启动请求返回起保持禁用，直到下一次状态轮询确认，堵住请求已返回、轮询未确认 `running` 的窗口内重复点击触发后端 409 并误报「启动失败」的路径；FundCompare 相关系数高饱和格文字改主题感知（亮色深字/暗色白字）。已知限制：Screener 的收益/回撤/规模等排序是前端对当前页数据排序（后端按代码分页），跨页不保证全局有序，属既有设计。前端全量 290→292、tsc/build 干净；CHANGELOG 已记。无依赖变更

- style: 弱化布局层次阴影——`.sidebar-glass` / `.page-header-glass`（亮/暗）去掉外投影，仅保留 1px `--border` 分隔线与内高光。此前桌面侧边栏右投影、吸顶标题栏下投影叠在正文上，形成左侧+顶部的暗边，让主内容区看起来凹陷；玻璃质感（半透明底 + `backdrop-filter`）保留。纯 CSS，无依赖变更

- style: 无障碍、响应式与首页视觉收尾（33 文件）——① 语义色/对比度：修正浅色 warning/info/success 文本 token，gain/loss 浅色使用高饱和深色、暗色使用高饱和亮色，9–10px 辅助文字提升至 11px；② 移动端：首次手机访问默认网格卡片（已保存视图优先）、交易流水移动卡片、Tabs/筛选换行不裁切、移动抽屉补主题/语言、首页恢复主题切换、移除首页局部涨跌色覆盖并恢复全站涨跌主题一致、`100dvh` + PWA 安全区；③ 可访问性：搜索/筛选补可访问名称，图标按钮补标签，空状态与辅助文字提亮，登录页改产品 Logo；④ 首页：浅色改为完整蓝图控制台（蓝色主轴/网格/背景水印/深色大字），主盈亏与快捷入口/数据健康分区，净值日期、持仓数与版本号各保留一处并移除重复展示，空分布显示明确空状态。新增首页缺省标签、首页主题入口、空分布、移动导航与持仓视图偏好回归测试，前端全量 300，tsc/build 通过；CHANGELOG、README 中英同步。无依赖变更

- fix: AIChat 输入区下方留白过大——外层高度从固定 `calc(100dvh-9rem)` / `md:calc(100dvh-8rem)` 改为 `.ai-chat-shell`，按 Layout 实际占位精确扣减（移动顶栏 `3.5rem` + 上下内边距 `1rem` + 安全区 `env()`，桌面 `3rem`）。此前比实际占用多扣约 `3.5rem`/`5rem`，实测移动/桌面分别空出约 50px/74px；现在输入区贴到内容区底部，仅保留页面内边距，消息区自动变高。无头 Chrome 实测输入区底部与内容区底部齐平。纯 CSS，无依赖变更

### [0.30.0] - 2026-12-04

- fix: 修复移动端吸顶标题栏与顶栏之间的空隙——移动端顶栏由 `fixed` 覆盖改为随布局流（根容器 `flex-col md:flex-row` + 顶栏 `h-14 shrink-0`，`<main>` 去掉 `pt-14`），`PageHeader` 与基金详情自定义头部吸顶偏移统一 `top-0`，`.sticky-below-header` 改为 `top: var(--page-header-height)`。根因：主滚动容器带 `padding-top: 3.5rem` 时吸顶元素实际停在 padding + top（Chrome 无头实测改前 112px、改后 0），内容于是从空隙透出。纯前端布局调整，无依赖变更

- style: 持仓明细页长表格高度按可视区自适应——`.table-sticky-scroll` 从固定 `min(65vh, 44rem)` 改为 `max(18rem, calc(100dvh - 3.5rem - var(--page-header-height) - 9rem))`（桌面不再减移动顶栏 3.5rem），长列表填满吸顶标题/卡片头之外的剩余高度，消除高分屏上「持仓列表」卡片下方大片空白；极小屏保留 18rem 下限，容器内滚动 + sticky 表头不变。纯 CSS，无依赖变更

- style: 前端交互与可访问性改进——① 移动抽屉改用 Radix Dialog（焦点陷阱 / 主滚动锁定 / Esc 与遮罩关闭 / 焦点还原）；② 新增 `PageSkeletons`，Overview/Positions/Transactions 首屏改用骨架屏（`role=status` + `aria-busy`）；③ `PageHeader` 新增 `subheader`，Settings/Positions/Transactions 的 Tabs 与 Positions 筛选栏随标题栏吸顶，长表格容器内滚动 + sticky 表头，Transactions 筛选工具栏二级吸顶。新增 3 例，前端全量 290，tsc/build 干净；无依赖变更

- style: 前端体验细节修复——① 路由切换重置 `Layout` 主滚动容器到顶部；② 新增 `AppToaster` 让 Toast 跟随 `.dark` 主题并移到底部右侧（`offset`/`mobileOffset` 16），避开移动端顶栏；③ 移动端吸顶标题栏压缩（`pt-3 pb-2`、副标题 `text-xs`）；④ 可点击表格行/卡片/展开行补 `focus-visible` 焦点环与键盘可达；⑤ 侧边栏品牌 `<h1>` 改 `<span>` 消除重复 h1。新增 `AppToaster.test.tsx` 与 `Layout.test.tsx` 2 例，前端全量 287，tsc/build 干净；无依赖变更

- style: 页面标题栏（`PageHeader`，图标 + 名称）改为吸顶——移动端固定在 `h-14` 顶栏下方（`top-14`）、桌面固定视口顶部（`md:top-0`），负外边距抵消 Layout 内容区 padding 实现满宽背景；`.page-header-glass` 提供磨砂 / 液态玻璃质感（半透明底色 + `backdrop-filter: blur(24px) saturate(180%)` + 顶部高光与柔和投影，`@supports` 不支持时退回接近不透明保证可读性）。基金详情页自定义头部（返回 + 基金名 + 标签）同步吸顶，内部 `PageHeader` 传 `sticky={false}`；侧边栏 `.sidebar-glass` 同步玻璃化（半透明卡片 + 渐变高光 + 内高光/投影；桌面并排布局背后无内容可模糊，主要体现为分层质感，移动抽屉浮于内容上可见毛玻璃）。新增 `PageHeader.test.tsx` 2 例，前端全量 285，tsc 干净；无依赖变更

- feat: 定投计划新增**计划级手续费策略** `fee_mode`（`auto` 按公开申购费率 / `free` 免手续费·定投卡券）——网页定投弹窗可选、计划卡片显示免手续费徽标；Agent `create_plan`/`update_plan` 支持 `fee_mode`，`list_auto_invest_plans` 返回该字段并纳入计划 `row_digest`（旧待审计划提案上线后一次性 `409 target_changed`）。`free` 计划执行（调度器/网页/`execute_plan`）`fee=0` 且不抓费率；`execute_plan` 显式 `fee`（含 0）与 `free` 计划均给流水打 `fee_locked=1`，`backfill_transaction_navs`/`recalculate_t1_transactions` 跳过锁定手续费，修复免收 0 被晚间净值回填改回公开费率的问题。新增列 `transactions.fee_locked`/`auto_invest_plans.fee_mode` 走独立 ALTER 并排在表重建迁移之后。新增后端 19 例、前端 3 例，全量 1875/283，ruff/tsc 干净；DATABASE/AGENT_API 中英/CONTEXT/README 中英同步。无依赖变更

- feat: 新增只读 Agent/MCP 工具 `get_fund_insights`（`GET /api/agent/tools/funds/{code}/insights`，复用 `funds:read`）与 `list_notifications`（`GET /api/agent/tools/notifications`，复用 `health:read`，P3 决策 D5 落地），工具总数 34→36（只读 27→29）。前者聚合网页基金详情三条读路径（持仓/排名/档案，各自 1h 缓存），分区独立降级、ranking_limit 限幅、无强制刷新、限流 20/min；后者只读通知列表（status/source_type 白名单过滤+分页），标记已读/忽略仍仅限网页。HTTP +3、MCP +2、契约 34→36，全量 1856、ruff 干净（前端零改动）；AGENT_API 中英 + README 中英同步。无依赖变更

- chore: Dockerfile apt 层换阿里云 Debian 源（`debian.sources` deb822 sed 替换）——npm/pip 有镜像唯独 apt 走 deb.debian.org，国内冷重建实测 1002 秒；换源后秒级。仅构建加速，运行时无变化；CHANGELOG/DEPLOY 同步

### [0.29.0] - 2026-11-29

- fix: 修复 DeepSeek Flash 联网搜索和首次测试连接。聊天使用 Chat Completions（`/chat/completions`），只为官方 `deepseek-flash` 启用 `deepseek_web_search`。使用官方 API 实测两轮联网均成功，历史助手消息只回传正文。设置页按后端测试结果显示联网能力，生成中断时保留已收到的正文并提示重试。

- feat: AI 对话按应用时区为本轮消息附加发送时间，适用于所有提供商。历史消息继续按原文发送。

- feat: 新增只读 Agent/MCP 工具 `get_index_valuation`（`GET /api/agent/tools/valuation`，复用 `funds:read`，不新增 scope）——宽基指数 PE/PB 百分位与温度，复用 `valuation.list_valuations()` 读缓存（TTL 24h），不暴露强制刷新参数（Agent 无法触发上游全量重抓）；可选 `code` 过滤单只（未知代码 404 not_found），单只降级 ok=false/stale 不拖垮整体。MCP 同步暴露（只读注解），工具总数 33→34（只读 26→27）。HTTP 测试 +2、MCP +1、能力契约 33→34，全量 1839、ruff 干净（前端零改动）；AGENT_API 中英 + README 中英同步。无依赖变更

- fix: 分红提醒两项——① 幽灵提醒永生：确认空（空表/No tables found）路径回退 stale 缓存无时效上限，坏数据入缓存后源修正为空仍永远回退坏缓存、清理永不触发（019172 摩根纳斯达克100 假 2026-11-30 分红，源分红页空表 + 不在 2026 全市场分红列表；点删除下次扫描又重建）。两条确认空路径加 `_STALE_FALLBACK_MAX_AGE=48h`：新鲜缓存仍回退（防瞬时误清，>每日扫描周期），老化视为真正空放行清理，幽灵源修正后约 2 天自愈；真正失败路径保留无上限回退（90 天 TTL 兜底）。② DividendCheckDialog「持有 {n}: 151.49」占位符泄露——holding 文案未 replace 直接渲染，改 .replace("{n}", …)。后端 +4 例（两路径×新鲜/老化 + 端到端自愈，test_fetch_dividend 60）、前端 +1 例，全量 1836/274，ruff/tsc 干净。无依赖变更

- fix: 残留 V8 路径包锁统一（v0.28.1 跟进）——逐函数体 inspect 验证后确认其余 V8 使用方仅乐咕估值兜底（`_lg_call`）与新浪交易日历（`fetch_trade_calendar`）两处（fetch_estimate/宏观/重仓/行业/申购均纯 Python）；两处原各持域锁（_V8_LOCK/_trade_cal_lock）本域内已整段串行，但跨锁域「创建+销毁」仍有理论竞态。实际 akshare 调用外嵌套 `ak_compat.serialized()`，全进程 V8 生命周期统一一把锁；限频/退避 sleep 留锁外。新增 test_v8_serialized_coverage 3 例（含跨域并发 max_entries==1），全量 1514。无依赖变更。另顺手修正 CONTEXT 估值树注释过时「乐咕源/月频」→韭圈儿为主+乐咕兜底

- change: 部署磁盘治理——`.dockerignore` 改排整个 `data/`（原仅 *.db/*.sqlite，备份 ZIP/密钥仍进构建上下文）+ `.env`/override/前端产物等；`update.sh` 更新后自动 `docker builder prune -f --keep-storage 2gb`（发版 bump 版本号致 npm 层必失效、旧缓存永不命中，服务器实测积 16.55GB；原脚本注释刻意不清 builder 缓存是积累根源）；DEPLOY.md 补磁盘维护说明 + pre_restore 安全备份无自动清理提示。无代码行为变化

### [0.28.1] - 2026-11-20

- fix: 选基页 mini_racer 并发段错误致整站崩溃循环（libmini_racer.so SIGSEGV，服务器 dmesg 实锤同一指令偏移/近空指针）——指标增强 6 线程并发 `fund_open_fund_info_em`，每次创建/销毁 V8 上下文；ak_compat 类级锁只盖 init/eval/call 未盖销毁，并发创建+销毁竞态。修复①净值抓取改纯 Python `_fetch_via_eastmoney` 优先（同源同数据不经 V8、线程安全），AkShare 兜底→选基/定时净值/对比/详情更新四路径不再触 V8；②新增 `ak_compat.serialized()` 全生命周期锁，整段调用持锁包裹净值兜底/同类排名/分红检测（含销毁；不 patch close/__del__ 防事件循环线程 GC 死锁）。新增 test_nav_native_safety 8 例，全量 1511。纯代码改动，重建镜像即可（无依赖变更）

### [0.28.0] - 2026-11-20

- feat: 统一站内提醒中心（P3 Phase 2，规划见 `tmp/p3-advice-and-alerts-plan.md` §5 与 `tmp/p3-phase2-implementation-plan.md`）——新建 `notifications` 聚合表（只存业务引用+展示态，UNIQUE(dedupe_key) 去重，标题 code+params）+ `notification_service.py` best-effort 编排层（独立 try/except、独立事务、绝不上抛，通知失败不影响主业务）。6 类事件源全接入：分红（scheduler/scan 共用落库点）、止盈止损、定投三类 skip_code+error（holiday 不发）、Agent 刷新/回测 failed + 启动 interrupted（仅 running）、scheduler 净值失败每日聚合、数据健康每日评估（stale/missing/pending_t1 任一 >0，`data:health:{date}`）。状态联动：confirmed→read、ignored/幽灵清理/删除→dismissed、pending→unread（网页/提案审批/幽灵清理三路径，业务提交后独立事务）。API 四端点（白名单 422、limit 1–1000、批量 ≤500、read/dismiss 不写审计 D8），首期不进 Agent scope（契约零变化）。dismissed 30 天清理；备份排除 + 恢复清空（manifest 12 表不变）。前端 Layout Bell 未读徽章（移动端顶栏+桌面侧栏，挂载/60s/`zfund:notifications-changed`+`zfund:proposals-changed` 事件刷新）+ NotificationBell Popover（按源分组/双语标题/跳转来源页/悬空引用「已失效」降级/单条已读/全部已读/单条忽略）；`notificationLabels.ts` 双语映射。小决策 Q1–Q4 用户确认：任一异常即发每日聚合/回测失败也发/轮询设置项首期不做/holiday 不发。新增后端 49 例（test_notifications 28 + test_notifications_api 21，含故障注入：通知写入抛异常/畸形输入时分红扫描/定投执行照常）+ 前端 15 例（notificationLabels 14 + Layout 徽章 1，前端共 52 例），全量 1503 例。文档同步 CHANGELOG/CONTEXT/DATABASE/README（中英）

### [0.27.2] - 2026-11-19

- feat: 组合体检可解释行动清单（P3 Phase 1，规划见 `tmp/p3-advice-and-alerts-plan.md`，服务器验收通过闭环）——`rebalance.Advice` 扩展四段（evidence 依据/positions 涉及持仓/simulation 模拟调整前后/risks 风险限制），全部稳定 code+params。simulation 为 what-if 纯函数演算（总市值不变、降阈值+比例再分配，6 类规则、7 项前后指标含体检配置分；持仓不足/缺目标类别返回 null），`equity_to_bond` 带 side 区分权益/债券侧。不新增端点：`HealthReport.to_dict()` 加性携带，网页 `/api/portfolio/health` 与 Agent `get_portfolio_health` 自动贯通（工具数/scope/旧字段不变）。前端体检页「结构优化建议」升级「行动清单」可展开卡片（四段+模拟表格中性方向箭头+规则文案插值+语言中性分隔符+aria-controls）；backendLabels 新增 metric/rule/risk 映射。审核修订 6 项：规则文案消歧（side）、英文界面去中文括号、方向箭头、前端测试补全、阈值整数百分比、a11y。新增后端 18 例（test_rebalance 26）+ 前端 12 例（共 37），全量 1454 例。文档同步 CHANGELOG/CONTEXT/AGENT_API（中英）/README（中英）
- docs: 贡献指南修正本地启动命令（外部 PR #8，Shark-Tail 首次贡献，已审核合并）——去掉多余 `PYTHONPATH`（editable 安装已覆盖），补 Windows PowerShell 写法；另补 main 分支保护与 CI 必需检查说明（方案 A：所有者直推自由，外部 PR 须 CI 3/3 绿）

### [0.27.1] - 2026-11-19

- fix: Windows 原生后端启动失败（外部贡献 PR #5，已审核合并 e4e1833）——Windows CPython 无 `time.tzset()`，config 导入即 `AttributeError`。`hasattr` 守卫（Linux/Docker 路径不变）+ Windows 专用 `tzdata`（`sys_platform == 'win32'`，Docker 依赖树不变）+ 子进程回归测试 2 例。审核流程：隔离 worktree 全量 1426 例 + ruff 通过 → 批准首次贡献者 CI（action_required）→ 3/3 绿后 squash 合并；合并后 main 全量 1436 例。已知限制：宿主时区≠应用时区时 SQLite localtime/日统计跨日错位，DEPLOY/README（中英）已补注
- fix: 「记为分红」预填渠道错误（根因 + 方案 1：按 (基金, 渠道) 拆分提醒）——整条链路无 channel：`DividendEvent`/`dividend_alerts` 表/`DividendAlert` 类型/`handleConfirm` URL 都没有渠道，前端只能落到默认 `channels[0]`；多渠道持仓时 `check_dividends` 用 `{fund_code: position}` 折叠还会导致份额/金额按最后一条持仓少算。修复：`DividendEvent.channel`；`check_dividends` 逐 (基金, 渠道) `dataclasses.replace` 生成事件；去重 `(tx.channel or "") == ev.channel`；`_cleanup_stale_alerts` 改按 `(code, ex_date, channel)` 判定；`dividend_alerts` 加 `channel` 列、UNIQUE 升级为 `(fund_code, ex_date, alert_type, channel)`（新迁移 `_migrate_dividend_alerts_channel`；旧迁移幂等检查改前缀匹配，防止在 4 列新表上重跑丢列）；单渠道旧提醒回填渠道、多渠道保留空串由下次扫描重建；scheduler/api 落库与 `/check` 响应带 channel；前端行内展示渠道、预填 URL 带 `channel=`。**行为变化**：升级后首次扫描，渠道无法对应的旧 pending 提醒会 ignored 后按渠道重建；旧版错误渠道补记的分红不再跨渠道抑制。新增 10 例（test_fetch_dividend 共 51 例，全量 1434 例）
- fix: 分红提醒红点保存后不消失——`DividendAlertCount` 只在挂载时拉一次（`Transactions.tsx`）。抽 `refreshDividendCount`（`useCallback`），挂载 / 弹窗关闭 / `handleFormDone` 三处刷新（覆盖记为分红、忽略、删除）
- fix: 打开分红弹窗的 Chrome `Blocked aria-hidden` 告警 + 跳转时序——Radix `DialogContent` 的 `hideOthers` effect 先于 FocusScope 移焦应用 aria-hidden，背景 autoFocus 输入框仍持有焦点即告警；打开前先 `document.activeElement.blur()`。「记为分红」跳转从同步 `navigate` 挪到 `onCloseAutoFocus`（已核实映射 FocusScope `onUnmountAutoFocus`，卸载后 `setTimeout(0)` 触发），预填不会在弹窗退场动画期间抢焦点
- security: 容器非 root 运行加固——`Dockerfile` 新建 `zfundpilot` 用户（UID 1000）并 `USER zfundpilot`（`/app/data` 镜像内 chown 归 zfundpilot，bind mount 场景靠宿主机 chown）；`docker-compose.yml` 加 `user: "${PUID:-1000}:${PGID:-1000}"`（`.env` 可覆盖，PUID=0 为临时回退逃生门）。已核实全部写路径在 `/app/data` 内（fund.db/auth.json/ai_config.json/secret.key/fund_universe.json/sector_map.json/backups/，原子写 mkstemp 同目录），无 `$HOME`/`~/.cache` 依赖。旧镜像 root 写出的数据文件属主是 root，升级需一次性 `chown -R 1000:1000 data`（先 down 再 chown 避免 SQLite WAL 竞态），多实例每个数据目录都要迁移；DEPLOY.md 增补升级步骤与权限报错排查（审核发现并修正：裸跑无卷时镜像内 data 属主、部署顺序、CHANGELOG 缺 [Unreleased] 段、多实例波及面）

### [0.27.0] - 2026-11-17

- change: 指数估值数据源从乐咕乐股切到 **韭圈儿为主 + 乐咕兜底**——乐咕服务器 IP 整站 504（频控封禁）且免费端点在收紧（同类项目 global_index 发现大量端点已要登录态）。韭圈儿 `POST pre.jiucaishuo.com/v4/open-ai/index-data`（`{"code":"000300.SH","start_time":"2008-01-01"}`）免鉴权 JSON，单请求返回单只指数每日 PE/PB/ROE 完整历史（2008 起 2640–4585 行），12/12 宽基覆盖（含乐咕/蛋卷缺的深证系 399330/399673/399324 与中证800/上证380），服务器与本地实测均 200 且无限流迹象；纯 JSON 无 V8/lxml 原生并发崩溃风险。`FallbackValuationProvider` 主源失败自动回退乐咕，`source` 字段如实记录（`jiucaishuo`/`legulegu`）。交叉验证：沪深300 PE 分位与蛋卷官方口径 65.4% vs 65.8%。`history_months`/`window_months` 改按日期跨度计算（原按点数，日频会显示成数千个月）。前端：估值页脚注改为「韭圈儿（主）+ 乐咕（备）」（原写死乐咕、口径也停留在月频）；5 个列头新增 ⓘ 悬停通俗解释（PE=回本年数、百分位=历史相对位置、PB=打折买资产、温度=分档标签，i18n 中英、点击不触发排序）。调研结论留档：蛋卷 `djapi/index_eva/dj` 一次请求 63 指数含官方百分位但仅覆盖 9/12 且无历史；中证官方 `index_value_csindex`（akshare 1.20.61 内置、OSS 静态文件、封禁风险≈0）有 PE/股息率但无 PB、仅近 20 日、仅 000xxx（10/12），均未接入。新增 16 例（test_valuation 共 90 例，全量 1424 例）
- fix: 分红段错误根因定位并修复（并发 → 串行）——单次 `fund_open_fund_info_em('分红送配详情')` exit=0、完整 `check_dividends()`（3 线程）exit=139；服务器含 V8 锁仍崩排除 V8 单一成因。读 akshare 1.20.61 源码实锤：该接口无条件先在 V8 eval 整份 pingzhongdata JS（fetch_dividend 不经 ak_compat，锁未安装），再用 `pd.read_html`（lxml）解析分红页——lxml 并发解析线程不安全。`_MAX_WORKERS=3→1` 串行化消除两条原生并发路径；新增并发追踪回归用例（改回 3 实测捕获失败，test_fetch_dividend 41 例，全量 1408 例）
- fix: 分红检测崩溃循环防护——分红检测启动即执行，抓取路径原生段错误（SIGSEGV/退出码 139，`try/except` 接不住）杀死进程；引导逻辑只看内存变量 `_last_dividend_run` → 每次重启立即重跑 → 无限崩溃循环、整站瘫痪（502/REFUSED）。`_run_dividend_check` 执行前先落盘 `dividend_check_last_attempt`（best-effort，失败仅告警不中断主任务），`_bootstrap_dividend_check` 查 DB「今日已尝试」即跳过，每日最多试一次。紧急止血：关 `dividend_auto_check` 开关即恢复全站。新增 4 例（test_scheduler 共 24 例，全量 1407 例）。段错误根因见上一条；服务器已临时关闭分红开关恢复全站，根治版（94007a5/c2af168）待部署
- chore: 彻底消除 CI/Docker akshare 版本漂移——pyproject 钉 `akshare==1.20.61`（此前 `>=1.12.0` 浮动：CI 装最新、3.10 上 pip 静默回退旧版，矩阵各 Python 实测不同 akshare）。1.20.61 要求 Python ≥3.11.5，支持基线提升至 3.11.5+（用户已确认）：requires-python/classifiers、CI 矩阵（3.11/3.12）、ruff target py311、DEPLOY 前置条件同步，与 Docker `python:3.11-slim` 一致；requirements.txt 加注 pin 须与 pyproject 同步
- fix: 估值抓取全站熔断——实测服务器 IP 被乐咕整站 504（本地住宅 IP 正常，判定为上游对服务器 IP 的频控/WAF 封禁）。单只 5 分钟冷却在整站失败时仍每 5 分钟重提一整轮，可能让封禁续期；现连续失败 ≥6 次全局静默 1 小时（`_BREAKER_THRESHOLD`/`_BREAKER_COOLDOWN`），手动刷新/展开历史可穿透，任一成功立即合闸。新增 5 例（test_valuation 共 74 例，全量 1403 例）。后续方向待用户决定：等封禁自然解除 / 乐咕走国内住宅代理（LEGULEGU_PROXY）/ 换备选源（funddb 已从 akshare 1.20.61 移除，danjuan 待评估）
- fix: 服务器估值页后端崩溃（ERR_CONNECTION_REFUSED 刷屏）——akshare 1.20.x 起交易日历/新浪指数日线等也走 py_mini_racer(V8)，估值 worker 与定时刷新任务并发即随机 SIGTRAP，仅串行估值不够。`ak_compat._ensure_v8_serialized()` 在引擎层给 MiniRacer 构造/eval/call 统一加进程级锁（import 即生效、幂等，一处覆盖全部 V8 使用方）。新增 3 例（test_ak_compat 共 7 例，全量 1398 例）；同款 pin 环境（3.11+1.20.61）乐咕/日历/新浪日线三路并发真实抓取冒烟通过。另：前端静默轮询连续 3 次失败即暂停并显示「无法连接后端服务」+ 重试，不再对挂掉的后端刷屏 160 轮
- chore: akshare pin 1.18.82 → 1.20.61（requirements.txt，与 CI 一致，用户已确认）：消除 CI/Docker 版本差（两轮服务器估值故障的漏测根源）；ak_compat 已覆盖改名接口，超时注入/失败冷却兜底保留。部署需重新构建镜像（pip 层重建）
- feat: 估值刷新进度可视化——列表响应新增 `progress`（`refresh_progress()` 快照：total/remaining/current/current_code/failed，`_current_code` 记录单 worker 正在抓取的指数，failed 按 `_last_failed_at` 统计）；前端刷新中横幅显示「进度 x/12 · 当前：xxx」+ 失败只数，请求间隙显示「等待下一次请求（限速间隔/重试退避）」。新增 3 例（test_valuation 共 69 例，全量 1395 例）
- fix: 上游不可达时估值页仍永远「刷新中」——失败不落缓存，此前每次请求（含前端轮询）都重提刚失败的指数，串行队列永远不空、refreshing 永远为 true。新增失败冷却 `_FAILURE_COOLDOWN=300s`（`_last_failed_at` 记录）：冷却期内不自动重提，队列排空后页面落定为降级态；手动刷新（refresh=true）与展开单只历史（get_history force=True）不受限制。前端轮询上限 80→160 轮（约 35 分钟）。新增 4 例（test_valuation 共 66 例，全量 1392 例）
- fix: 服务器侧指数估值页一直「刷新中」却永远无数据——requirements.txt 钉住的 akshare 1.18.82（Docker 部署版本）乐咕请求不带任何超时（本地/CI 的新版自带默认超时，故此前未暴露），服务器网络到乐咕挂起时请求永远阻塞、串行队列卡死。`valuation._ensure_requests_timeout()` 幂等注入默认超时 (10s, 30s)（仅对未显式传 timeout 的 requests 调用生效）；单只失败原因记入降级占位 `message`，前端「暂不可用」徽章悬停可见。已用服务器同款 1.18.82 真实验证（超时全部注入、沪深300 260 点抓取成功）。新增 4 例（test_valuation 共 62 例，全量 1388 例）。注意：CI 装最新 akshare 而 Docker 钉 1.18.82，版本不一致是本次漏测根源
- fix: 指数估值页拉不到数据 / 后端崩溃——乐咕经 akshare 用 PyMiniRacer(V8) 解 JS token，V8 非线程安全，原 6 线程并发会让进程 SIGTRAP；且上游对突发请求返回 429/504。改为单 worker 串行 + V8 锁 + 请求最小间隔 1.5s + 3 次退避重试（4s/8s）；列表接口有界等待 10s 先返回已完成项，超时项后台续跑并逐只落库，响应新增 `refreshing`；前端每 3s 静默轮询渐进补全（约 4 分钟上限），刷新中不误报「部分指数暂不可用」。新增串行/后台续跑/单飞去重/重试用例（6 例），全量测试 1384 例
- feat: 选基持有结构（机构/个人/内部持有比例）——新增 `fetch_fund.fetch_holder_structure()`（天天基金 F10 `cyrjg`，2–6 KB，6h 成功/30min 失败缓存），`FundProfile` 与 `FundFilterItem` 各加 4 字段；选基表新增「机构占比」列（可排序），基金详情展示机构/个人/内部比例与报告期；Agent `screen_funds` 快照同步。免费公开源无单只「持有人户数」，以持有比例替代，未纳入 PDF 户数。新增 `tests/test_holder_structure.py`（12 例）
- fix: 兼容 akshare 1.20.44+ 接口批量改名——新增 `ak_compat.resolve()/call()`（优先新名、回退旧名），覆盖指数日线/实时、港股指数、交易日历、A 股指数历史 5 组接口；修复 CI 安装最新 akshare 后旧属性缺失导致的测试失败。新增 `tests/test_ak_compat.py`（4 例）
- feat: 指数估值 P2——新增 `valuation.py`、`index_valuation` 缓存表与 3 个只读接口（`/api/valuation/indices`、`/indices/{code}/history`、`/indices/{code}/funds`），覆盖 12 个宽基；百分位按日期窗口自算（默认近 10 年，历史不足用全历史并标注），温度按 PE(TTM) 百分位 `<30`/`30–70`/`>70` 分档；乐咕源 TTL 24h + `stale-if-error` + 单只降级；前端新增 `/valuation` 独立页（排序、温度徽章、百分位条、历史曲线、跟踪基金、降级提示）与侧栏入口；新增 `tests/test_valuation.py`（69 例）。边界：只做宽基（行业/主题无免费 PE+PB 历史源），数据仅供参考
- feat: 选基可视化 P1——`FundFilterItem.index_tag`（宽基/行业/主题）+ `fetch_fund._classify_index`，新增 `sparkline.py` 与 `GET /api/funds/sparklines`（近 250 交易日归一化净值，只读 DB），选基页新增指数徽章列与近 1 年走势列；新增 `tests/test_index_classify.py`（37 例）与 `tests/test_sparkline.py`（16 例）
- feat: Agent HTTP 统一请求 ID 与错误契约——所有响应带 `X-Request-ID`（可透传合法客户端值），Agent 工具成功响应包新增 `request_id`；错误响应保留既有 `detail`（形状不变）并新增 `error` 对象（`code`/`message`/`request_id`/`retryable`，可选 `details`/`retry_after`）。`429`/`503` 为 `retryable=true` 并从 `Retry-After` 回填秒数，`503 database_busy` 保留原 `detail.code`；鉴权错误稳定码 `invalid_token`/`expired`/`revoked`/`auth_disabled`/`insufficient_scope`，限流 `rate_limited`，参数校验 `validation_error`（`details` 精简为 `loc/type/msg`），未处理异常统一 500 `internal_error` 且不泄漏细节。新增 `api_errors.py`；CORS 暴露 `X-Request-ID`/`Retry-After`；前端错误解析优先 `error`、回退 `detail`，MCP 错误解析优先 `error` 并回显 `request_id`；新增 `tests/test_agent_error_contract.py`（16 例）

### [0.26.0] - 2026-11-07

- feat: 定投手动执行提案（F6.3）——复用 `transactions:propose`，`create_operation_proposal` 新增 `execute_plan`：为一条**已存在**的定投计划手动生成一笔买入流水，并推进 `last_run`/`last_tx_id`。参数为 `plan_id` + `expected_digest`（`list_auto_invest_plans` 的 `row_digest`）+ 可选 `trade_date`（缺省今天，仅允许最近 7 天补记）+ 可选 `fee`（仅当服务端算不出申购费时必填）；`amount`/`fund_code`/`channel`/`note`/`is_t1` 及 `enabled`/`next_run`/`last_run`/`last_tx_id` 硬拒（422），金额、渠道、备注取计划快照，`is_t1` 按「交易日是否为今天且创建时点 ≥15:00」判定。创建期在写事务之外检查可投性并抓取费率（显式 `fee` 跳过；费率未知 `409 fee_unknown`，不静默写 0），快照固化进 `summary_json`；审批零联网，按快照写一笔 `buy`（`shares/nav` 为 `NULL` 待回填），`last_run = max(现有, trade_date)`，**不重算 `next_run`、不触发调度器**，网页 `/api/auto-invest/plans/{id}/execute` 与调度器 `run_all_due()` 行为不变。今天靠 `last_run == trade_date` 防重，补记历史日期另查「同一 `plan_id + trade_date` 的已成功提案」兜底；可投性严格阻断（`suspended`/`limit_exceeded`/`below_minimum`，与网页手动执行仅 warning 不同），停用计划仍可手动执行（warning）、非交易日仅 warning；审批成功记 `auto_invest_execute`（带 `proposal_id`）。提案 `summary` 新增 `plan_id`/`trade_date`/`is_t1`/`fee`/`fee_source`/`before`/`after`，前端提案列表/详情/审批确认支持执行摘要；MCP 白名单、docstring 与 instructions 同步；新增 `tests/test_execute_plan_proposals.py`（40 例）
- feat: 交易回填净值提案（F6.2）——复用 `transactions:propose`，`create_operation_proposal` 新增 `backfill_transaction_navs`：为 `nav` 仍 `NULL` 的**已存在**交易补净值（及连带重算的份额/金额/手续费），支持显式 `tx_ids` 批量（1–50 条、批内去重，**不做「回填全部」**），逐行带 `expected_digest`（取自 `GET /api/agent/tools/transactions/{tx_id}` 的 `row_digest`）作版本前置，可选 `fee`（仅当服务端离线算不出费率时才需显式给）。顶层与逐行未知字段硬拒（422）。分红行语义上不可按净值回填（分红 `nav` 是每份分红金额），整批拒绝 `422 dividend_not_backfillable`；`nav IS NULL` 不满足 `409 nav_present`；缺摘要 `409 target_changed`、行不存在 `409 target_not_found`、无本地可用净值 `409 nav_unavailable`、费率/确认净值未知 `409 fee_unknown`（此时可显式给 `fee` 重提）。创建期**离线**预计算每行 nav（本地 `nav_history`，T+1 取次日净值，缺当天取之后首个净值日）与 fee（已有非零沿用 `existing`，否则买入按金额 `calc_purchase_fee`/卖出按份额 `calc_redemption_fee` 算 `fetched`，与网页离线回填口径一致；Agent 显式提供记 `explicit`），快照固化进 `summary_json`，**审批零联网、不重算漂移值**；任一行不可执行整批拒绝、不建悬空提案。审批在单事务内逐行复读（`nav IS NULL`+digest 匹配），全对才整批写快照值，任一行已回填/已改/已删 → 整批 `conflict`（`partially_updated`/`target_changed`/`target_deleted`/`proposal_corrupt`），无部分写入；审计 `nav_backfill` 与网页/调度器对齐（`detail` 另带 `proposal_id`）；只补 nav/shares/amount/fee 四字段，不触碰 `date/action/fund_code/channel/note/is_t1`。提案 `summary` 新增 `count`/`funds`/`fee_sources`/`items`（逐行 `before`/`after` 仅覆盖回填四字段，`nav_date` 标注 T+1 采用的净值日），前端提案列表/详情/审批确认支持回填摘要（逐行净值前后、费率来源、T+1 标注与原子性提示）。新增只读工具 `precheck_backfill`（`POST /api/agent/tools/precheck/backfill`，复用 `transactions:propose`、受写总闸与 10 次/分钟限流约束、risk `propose`）：省略 `tx_ids` 盘点全部 nav-NULL 非分红行（上限 50），给定则按序逐行报告（含不可回填原因），每行返回 `row_digest`、净值/费率可用性与回填后 `after` 快照，供 Agent 直接构造提案；MCP 适配层同步暴露 `precheck_backfill`。新增 `tests/test_backfill_proposals.py` 覆盖创建校验、逐行拒绝语义与整批 422/409、审批整批写入/审计对齐/部分已回填整批冲突与 precheck 门控/限流
- feat: 提醒处理提案（F6.1）——新增 `alerts:propose` scope（与 `transactions:propose`/`plans:propose` 并列、独立签发），`create_operation_proposal` 新增 `resolve_alert`：把一条 `pending` 分红/止盈/止损提醒推进为 `confirmed`/`ignored`（不支持回滚 `pending`）；分红确认可携带已有分红/再投资流水 `tx_id`（不新建流水），止盈止损不接受 `tx_id`。`list_alerts` 每项新增 `row_digest`（覆盖提醒业务字段与 `status/resolved_at/tx_id`，`alert_type` 为 NULL 的旧行按 `dividend` 归一）作版本前置。提案 4 工具改多域授权（三 scope 任一进入、`create` 按 `operation_type` 精确复核、`capabilities` 任一命中即列出）。执行只更新提醒 `status`/`resolved_at`/`tx_id`，审计与网页对齐（`dividend_alert_update`/`tp_sl_alert_update`，带 `id`/`status`/`tx_id`/`proposal_id`），**永不写 transactions 表**；历史提醒引用已移除基金不阻断。前端提案列表/详情/审批确认支持提醒摘要，设置页新增 `alerts:propose`（默认不勾选）。新增 `tests/test_alert_proposals.py`
- feat: 定投计划维护提案（F5）——新增 `plans:propose` scope（与 `transactions:propose` 域对称、独立签发），`create_operation_proposal` 新增四种 operation_type：`create_plan`（创建计划，强制 `enabled=0`，审批后 `next_run` 按执行时点计算）、`update_plan`（部分字段 patch + `expected_digest` 版本前置，显式 `null` 清除 `day_of_week`/`day_of_month`，合并后整体校验）、`toggle_plan`（显式 `enable` 布尔启停，不重算 `next_run`，与网页启停一致；启用而 `next_run` 过期时 `scheduler_hint` 提示将补投一期）、`delete_plan`（删除计划行，历史交易与调度器簿记不动）。计划操作**永不写 transactions 表、不触发调度器执行**；启停必须走独立 `toggle_plan`，`create_plan`/`update_plan` 硬拒 `enabled`/`next_run`/`last_run`/`last_tx_id`（422）。`update`/`toggle`/`delete` 用 `expected_digest`（计划配置摘要 `plan_row_digest`，覆盖 `fund_code/amount/cadence/day_of_week/day_of_month/channel/note/enabled`，`amount` 取 `round(_,4)`、`enabled` 归一为 0/1；**排除** `next_run`/`last_run`/`last_tx_id` 调度器簿记，避免活跃计划每次执行后摘要失配）做版本前置，目标计划不存在 `404 target_not_found`（带 `plan_id`）、摘要失配 `409 target_changed`（带 `plan_id`）。`list_auto_invest_plans` 每项新增 `row_digest` 字段。提案工具（`create`/`list`/`get`/`cancel`）改为**双域授权**：`require_any_agent_scope` 接受 `transactions:propose` 或 `plans:propose` 任一进入，`agent_create_proposal` 在处理器内按 `operation_type` 精确复核（账本类需 `transactions:propose`、计划类需 `plans:propose`，跨域返回 403），`_AGENT_TOOL_REGISTRY` 提案 4 工具改用 `any_of_scopes`，`capabilities` 过滤新增 `_agent_tool_visible`（any_of 任一命中或单一 scope 命中）。重复检测仅 warning：同配置既有计划、同摘要待审 `create_plan`、同 `plan_id` 的其他待审计划提案。审计事件与网页对齐（`auto_invest_plan_create`/`update`/`toggle`/`delete`，`detail` 带 `plan_id`+`proposal_id`，`toggle` 另带 `enabled`）。`_build_summary` 新增 `plan_context` kwarg 与四种计划摘要分支（含 `schedule`/`scheduler_hint`/`before`/`after`/`changed_fields`/`enabled_before`/`enabled_after`）。前端 `types.ts` 新增 `PlanSnapshot` 与计划摘要/执行结果字段，`Proposals.tsx` 新增 `PlanSection`（排期、启停前后、配置 diff、`scheduler_hint`）与计划执行结果展示，`Settings.tsx` 新增 `plans:propose` scope 选项（默认不勾选），i18n zh/en 补计划文案。新增 `db.get_auto_invest_plan_conn`/`add_auto_invest_plan_conn`（显式 enabled）/`update_auto_invest_plan_conn`/`delete_auto_invest_plan_conn`/`get_fund_conn`/`get_nav_on_or_after_conn`/`is_trading_day_conn` 连接感知变体（避免在 `approve_proposal` 的 `BEGIN IMMEDIATE` 事务内再开连接死锁）；`auto_invest.py` 新增 `plan_row_digest` 与 `calculate_next_run_conn`，重构 `_is_qdii_fund_conn`/`_next_trading_day_conn` 为连接感知。MCP `create_operation_proposal` 白名单与 docstring 同步 4 种新操作、`list_auto_invest_plans` docstring 注明 `row_digest`、server instructions 提及计划维护。新增 `tests/test_plan_proposals.py`（创建/修改/启停/删除/HTTP/审批共 33 用例）
- feat: 批量追加导入提案（F4）——复用 `transactions:propose`，`create_operation_proposal` 新增 `batch_import`：单提案 1–50 条已发生交易（`transactions` 数组 + 可选 `note`），单次审批、单事务原子写入。每条必须 `fund_code`（不接受 `fund_name`），字段集同 `add_transaction`；不支持 `dividend_alert_id`（422 `batch_invalid_item`，`code=unsupported_in_batch`），`clear_existing`/`fetch_meta` 忽略并在 `summary.warnings`/`params.ignored_fields` 标注。创建期逐条校验（`BatchValidationError` 携带 `index`/`issues`，API 映射 422 `batch_invalid_item`）、逐条基金收录（409 `fund_not_registered` 带 `index`/`fund_code`）、批内重复硬拒绝（409 `batch_internal_duplicate` 带 `index`/`other_index`）；与账本/待审提案（同主体或他人）重复仅 warning，批量提案之间不互相判定重复（只比对单条 `add_transaction` 提案，已知限制）。审批期 `_exec_batch_import` 两阶段：先整体校验（基金仍在、参数合法、按「基金+渠道最终累计余额」批内顺序累加后非负），全部通过再逐条 `insert`，任一条失败整批不写、标 `conflict` 并带 `index`/`executed_before_failure=0`；成功逐条 `add_transaction` 审计带 `batch_index`。提案 `summary` 新增 `count`/`actions`/`funds`/`date_range`/`amount_total`/`items`，前端列表/详情支持批量汇总与逐条表格，MCP 白名单与 docstring 同步；新增 `tests/test_batch_import.py`（创建/审批/HTTP 共 30 个用例）
- feat: CSV/截图预检与对账预检（F3）——新增 `transaction_service.precheck_transactions`（`format=csv` 或 `items`，≤200 条、CSV ≤5 MB；`fund_code` 与 `fund_name` **均只查账本已收录基金**（离线，精确→唯一子串），逐条字段校验与重复检测，复用 `_duplicate_in_ledger`/`_duplicate_pending_proposal`，返回 `valid`/`invalid`/`duplicate` + `proposal_ready`；`pending_proposal` 命中附 `own`，他人提案只判重复不返回 `proposal_id`；`channel`/`fee` 缺失仅 warning，`missing_fee` 按原始条目是否提供 / CSV 是否有 fee 列判定；`parse_errors` 带行号）与 `precheck_reconciliation`（≤100 条持仓，先做基金识别 + `shares` 非负有限校验，未收录/非法进 `fund_resolution_errors` 且不生成 `maybe_sold`，合法条目复用 `analysis.reconcile_holdings` 生成差额与 `suggested_tx`；`maybe_sold` 恒 `proposal_ready=false` 并附 `absent_from_input`；`channel` ≤50 字符）。新增 `POST /api/agent/tools/precheck/transactions` 与 `/precheck/reconciliation`（scope `transactions:propose`、受写总闸约束、限流 10 次/分钟、risk `propose`/`requires_confirmation: false`）与 MCP 工具 `precheck_transactions`/`precheck_reconciliation`；成功时写审计 `agent_precheck_transactions`/`agent_precheck_reconciliation`（仅计数、format/channel）；设置页审计标签与 scope 文案补充预检与对账；新增 `tests/test_precheck.py`（44 例）
- feat: 基金转换/整对删除/分红提醒关联提案（F2）——复用 `transactions:propose`，`create_operation_proposal` 新增 `add_conversion`（`from_code`/`to_code`/`date`/`from_shares` + 可选净值费用，非 T+1 自动从卖出净到账推导转入金额，T+1 可暂缺；审批期在单事务内成对写入 `sell`/`buy` 两腿并共享新 `conversion_id`，不联网抓净值，转出份额不足仅 warning）与 `delete_conversion`（`conversion_id` + 两腿 `expected_from_digest`/`expected_to_digest` + 可选 `reason`；创建/审批期均校验恰好为 sell/buy 标准对，任一腿哈希变化 `409 target_changed` 附 `leg=from|to`，审批期整对删除；删除买入腿致转入基金超卖则 `insufficient_shares_after_change`，删除卖出腿恒放行）。`add_transaction` 的 `dividend`/`reinvest` 新增可选 `dividend_alert_id`：审批在同一事务内写流水并把提醒置为 `confirmed`、回填 `tx_id`，提醒已处理/不存在/类型不符/基金不符分别 `conflict`（`dividend_alert_resolved`/`not_found`/`type_mismatch`/`fund_mismatch`），失败不写流水。新增 `db.add_conversion_conn`/`get_conversion_pair_conn`/`delete_conversion_pair_conn`/`get_dividend_alert_conn`/`update_dividend_alert_conn`，网页与提案共用 `transaction_service.build_conversion_legs`；提案摘要含 `conversion`/`conversion_id`，前端提案详情展示两腿差异、审计标签补 `delete_conversion`/`dividend_alert_confirm`；新增 `tests/test_proposal_conversion.py`（约 21 例）
- feat: 单笔修改/删除提案（F1）——复用 `transactions:propose`，`create_operation_proposal` 新增 `update_transaction`/`delete_transaction`：目标行携带 `expected_digest`（内容 SHA-256，覆盖 `fund_code/action/date/amount/shares/nav/fee/channel/note/is_t1`，数值 `round(_,4)`）作版本前置，创建期校验存在/哈希（`404 target_not_found`、`409 target_changed`），审批期在 `BEGIN IMMEDIATE` 事务内复读，已变/已删转 `conflict`（`target_changed`/`target_deleted`）不覆盖。update 须完整字段集（非部分更新），delete 参数为 `tx_id`+`expected_digest`+可选 `reason`；转换腿单腿修改/删除一律 `409 conversion_leg_isolated`（整对删除由 F2 `delete_conversion` 承担）；份额连带复用 `_available_shares` 按基金+渠道累计，执行期阻断 `insufficient_shares_after_change`（删除卖出恒放行），创建期不阻断。`GET /api/agent/tools/transactions/{tx_id}` 新增 `row_digest`。新增 `db.update_transaction_conn`/`delete_transaction_conn`/`get_transaction_conn` 连接感知变体（避免在已持写事务内再开连接死锁），泛化 `create_pending_proposal_conn`；提案 `summary` 新增 `tx_id`/`before`/`after`/`changed_fields`/`reason`，前端提案详情新增前后差异展示；新增 `tests/test_proposal_update_delete.py`（约 16 例）
- feat: 可信单笔直记（F0）——新增 `transactions:create` scope + `transaction_service.py` + `POST /api/agent/tools/transactions`（MCP `record_transaction`），首期仅普通买入/卖出，让可信 Token 在用户明确陈述「外部已完成」时限额内直接写账本，无需逐笔网页审批。单事务内按序：参数/未来日期（422 `future_date`）→ 幂等重放 → 事务内复核 token/scope/写总闸 → 基金收录 → 每日额度（笔数含降级、金额仅直写，429 `daily_quota_exceeded` 不降级）→ 疑似重复（含待审提案）/卖出份额/单笔上限预检 → 直记或降级。软失败时有 `transactions:propose` 则降级为待审批提案（复用同主体同参 pending 提案），否则 409 稳定错误码；硬失败不降级；重放永不把降级提案升级为直写。响应 `execution_mode` 区分 `direct`/`proposal`，回执含 `unconfirmed_fields`/`daily_quota`/`verify_path`。新增 `transactions.source` 列（直记 `agent`，其余空串）+ 流水页「Agent」徽标 + 3 个审计 action；备份 v2 列集放宽接受无 `source` 旧变体，恢复补空串，FORMAT_VERSION 维持 2。额度 env 覆盖：单笔 50 万 / 日 10 笔 / 日 100 万
- fix: Agent 写能力多 worker 一致性——审批提案改为在事务内读取 `preferences.agent_write_enabled` 权威值（无记录回退运行时值），任一 worker 关闭总闸后立即阻断；SQLite 持锁超时映射为 `503 database_busy` + `Retry-After: 5`；备份排除清单补齐 `operation_proposals`；新增 vitest + Testing Library 前端测试基建（4 个回归用例）与 CI Frontend tests 步骤
- feat: Agent 写能力设置页开关——`ZFUNDPILOT_AGENT_WRITE_ENABLED` 改双重语义（`0` = 紧急刹车锁死，`1` = 仅首次启动默认值），日常开关走 `GET/PUT /api/settings/agent-write`（开启需当前登录密码确认，403 错误码 `env_forced_off`/`auth_required`/`wrong_password` 避免前端 401 登出）；状态存 `preferences`（key `agent_write_enabled`），lifespan 解析为运行时 `AGENT_WRITE_ENABLED`；审计 `agent_write_toggle`/`agent_write_toggle_denied`；capabilities 新增 `write_locked`；备份恢复后重新解析运行时开关；设置页新增「Agent 写能力」面板（AgentTokenPanel 上方）；Agent 写能力与访问令牌面板独立为「Agent 接入」tab（`settings?tab=agent`，未启用登录密码时隐藏）；新增 `tests/test_agent_write_settings.py`（15 用例）+ 恢复同步用例（总 841→857）
- feat: 账本提案与网页审批（E）——`transactions:propose` scope + `operation_proposals` 表；Agent 只能创建/查看/取消待审批提案，网页管理员批准后服务端同事务复核 token/写开关/业务规则、写入交易并记录 `proposal_approved` + `add_transaction` 审计；首期仅 `add_transaction`，7 天过期、幂等创建、每 token 20 条待处理上限；新增 `/proposals` 页面与导航角标；恢复备份时清空旧提案
- feat: 任务化数据刷新（D）——`data:refresh` scope + `refresh_jobs` 表；`start_data_refresh`/`get_job_status` 仅刷新净值/元数据，不回填交易净值、不执行定投；与网页/调度器共用互斥锁
- feat: 自选受控写入（B/C）——`watchlist:write` + `watchlist_service`；新增/更新/删除带幂等键与 revision 校验，删除保留墓碑，网页可恢复
- feat: 可验证备份恢复（P2）——备份 v2 + 预检 + 事务化恢复 + 自动安全备份；Agent token/审计/AI 密钥/幂等/任务/提案不进入备份

### [0.25.0] - 2026-10-26

- fix: 定投计划卡片（`transactions?tab=auto-invest`）未显示渠道——`AutoInvestPlansPanel` 卡片漏渲染 `plan.channel`，需点编辑才见。卡片头部代码同行显示渠道：有渠道显色点（`getColorForChannel`，与详情页/持仓页一致）+ `translateChannel` 译名；空渠道仅显示代码。纯前端，复用现有 i18n 键
- perf: 净值更新尾部「风险等级刷新」串行改 6 线程并发（`ThreadPoolExecutor` + 随机抖动，与 compare/fund_filter 一致），35 只基金耗时从 ~30s 降至 ~6s；DB 写入仍在主线程串行。单只失败不阻塞（`fetch_risk_level` 已吞异常返回空串，空值不写回）
- feat: 净值更新进度新增「阶段」状态（`nav_update_state.phase`，前端 `NavUpdateStatus.phase`）——净值抓取完成后尾部任务（回填/止盈止损/基准指数/申购状态·交易日历·风险等级）实时上报当前阶段，前端进度条不再停在 100% 静默等待，显示「刷新风险等级…」等阶段标签
- fix: 基金筛选/对比页「规模」「基金经理」为空——`compare._get_fund_archive` 档案页解析正则失配（规模页标签为「净资产规模」而非「基金规模」；经理姓名在 `<a>` 内，旧正则只捕到 `&nbsp;`）。改为兼容双标签 + 跳过中间标签取值；经理优先「基金经理人」表格行、回退「基金经理：」概要区，提取全部 `<a>` 姓名（支持多位）。新增 5 个 `test_compare.py` 用例，总测试 583→588
- changed: 其余页面移动端适配完善——自选列表（`Watchlist.tsx`，7 列宽表）与回测定投（`Backtest.tsx`，明细/汇总各 9 列宽表）窄屏收紧内边距并固定首列（复用持仓页 `[&_td]:px-2` + `sticky left-0` 模式）；交易流水（`Transactions.tsx`）卡片头、基金筛选（`Screener.tsx`）工具栏控件行加 `flex-wrap gap-2`；净值更新（`NavUpdate.tsx`）4 列表窄屏收紧内边距。纯前端，复用现有组件/i18n，`npm run build` 通过
- feat: 交易流水支持按渠道筛选——`TransactionFlowPanel` 筛选工具栏新增「渠道」下拉（与操作类型并列），选项从流水中实际出现的渠道动态生成（`translateChannel` 译名）+ 「未标注」项筛空渠道交易；`filteredTxs` 加 channel 过滤条件（`__unlabeled__` 哨兵值代表空渠道）。复用现有 i18n 键 `transactions.allChannels`/`common.unlabeled`，纯前端，`npm run build` 通过

### v0.24.0 - 2026-10-16

- changed: 持仓明细页移动端适配完善——列表视图工具栏控件组加 `flex-wrap`（窄屏下搜索框 `w-full`、渠道/风险下拉 `flex-1`，`sm` 起 `sm:w-auto`/固定宽 + 右对齐），修复此前控件横向溢出；列表表格窄屏 `[&_td]:px-2 [&_th]:px-2`（`sm:` 恢复 `px-4`）收紧内边距；「名称」列 `sticky left-0` + `border-r`（表头 `z-20`/表体 `z-10`/合计行 `bg-muted` 一致），横向滚动时基金名固定可见；列设置浮层加 `max-w-[calc(100vw-2rem)]`

- feat: 持仓明细列表自定义列——持仓列表（表格视图）工具栏新增「列设置」`Popover`（勾选控制列 + 「恢复默认列」），偏好存 `localStorage`（`zfundpilot_positionsColumns`，读取时按规范列序重排并过滤未知 id）。共 13 个可切换列：名称（锁定，始终显示）/类型/风险等级/板块/市值/盈亏/收益率/日内涨跌/渠道 = 默认可见 9 列（与改造前一致）；新增可选列 份额/持仓成本/成本单价/最新净值（默认隐藏，可排序）。表头/单元格（`renderCell`）/合计行均按可见列动态渲染，合计行改「每列一格」不再依赖固定 `colSpan`（值/盈亏/收益率/日内涨跌/份额/成本列显示合计，其余留空）。`操作`/`跳转` 两列固定。复用 `Popover`/`Checkbox` 组件，新增 i18n 键 `positions.columns`/`positions.resetColumns`。前端无测试框架，`npm run build`（tsc + vite）通过
- fix: 风险等级部署后显示「其它」——`funds.risk_level` 仅由定时净值更新（`0 21 * * 1-5`）内的 `_refresh_risk_levels()` 写入，手动刷新与容器启动都不触发，部署后当天 21:00 前持仓/纵览/收益/体检页风险等级全为空（归入「其它」），详情页因实时抓取正常。将三项元数据刷新抽取为 `refresh_fund_metadata()`（定时 + 手动共用，刷新后清 analysis 缓存）+ 新增启动补全 `_bootstrap_risk_levels()`（仅抓空值）。新增 3 个 scheduler 测试，总测试 580→583
- feat: 风险等级全站展示——`risk_level` 此前仅 FundDetail 实时抓取（`FundProfile` 临时态），不持久化。新增 `funds.risk_level` 列（`_migrate_add_risk_level` + CREATE TABLE）+ `Fund`/`Position` 模型字段，`fetch_fund.fetch_risk_level`（轻量单请求 HTML 正则，从 `fetch_fund_profile` 抽出复用）+ `refresh_risk_levels` 批量写回，scheduler 净值更新后刷新。`Position.risk_level` 经 `/api/positions` 自动透传；`/api/distribution/{field}` 白名单加 `risk_level`。前端四处：持仓页列表/卡片风险色点 badge + 筛选下拉 + 排序（列表新增「风险等级」列，按 低→高 语义序）、纵览页风险分布饼图（grid lg:4/xl:5 列）、收益页单基金明细 name 旁色点、体检页「持仓风险等级分布」进度条卡（低→高排序，占比+市值，含未标注「其它」）。新增 i18n 键 `common.riskLevel`/`riskLevelLabels.*`/`positions.allRiskLevels`/`overview.riskDist`/`risk.riskLevelDist`。新增 8 个测试（db 3 + fetch_fund 4 + analysis 1），总测试 572→580
- fix: 国内法定节假日定投误执行——`run_all_due` / `_next_trading_day` 只跳周末 + QDII 美股休市，不知道国内法定节假日/调休，国庆（10-1/10-2 工作日）照常建仓且每日计划假期逐日误执行。新增 A 股交易日历（`ak.tool_trade_date_hist_sina`）持久化到 `trade_calendar` 表（`db.upsert_trade_calendar` + `db.is_trading_day`，表为空/超覆盖范围退化周末判断，快照局部变量避免并发清缓存竞争），`fetch_fund.fetch_trade_calendar`（24h 缓存 + stale-if-error）+ `refresh_trade_calendar`。scheduler 净值更新后 + 定投执行前刷新日历。`run_all_due` 非交易日跳过（不建仓不更新 next_run，假期后首个交易日补齐），`_next_trading_day` 跳节假日预测 next_run。新增 10 个日历测试（auto_invest 4 + fetch_fund 4 + db 2），总测试 562→572
- feat: 定投申购状态可投性校验——定投执行前检查基金申购状态（暂停申购/封闭期→跳过，限大额且超日累计限额→跳过，金额低于购买起点→跳过），不建仓不更新 next_run 次日自动重试。新增 `fetch_fund.fetch_purchase_status`（`ak.fund_purchase_em` 全市场表 24h 缓存 + stale-if-error）+ `refresh_purchase_status` 写回 `funds` 表 3 个新字段（`purchase_status`/`daily_limit`/`min_purchase`）。scheduler 净值更新后 + 定投执行前（强制清缓存刷新）双重刷新。手动执行遇不可申购仍建仓但返回 `warnings`。FundDetail 顶栏新增申购状态 badge（绿/橙/红色点），定投计划列表对不可申购基金显示 `AlertTriangle` 警告。新增 `tests/test_auto_invest.py` 9 个 gate 测试 + `tests/test_fetch_fund.py` 5 个申购状态测试 + `tests/test_db.py` 3 个迁移/读写测试，总测试 545→562

### v0.23.0 - 2026-09-20

- feat: 组合与单基金 XIRR 年化收益率——原 `return_rate = 市值/成本 - 1` 是朴素总回报，对分批投入（定投）严重失真。新增 `returns.py` 模块（`xirr` 二分法 + `_build_xirr_cashflows` 现金流构建），买入=流出、卖出/现金分红=流入、再投资=现金中性跳过、终端值=当前市值作"假设变现"，已清仓不加终端值。`Position`/`PortfolioSummary` 新增 `annualized_return` 字段。Returns 页新增「年化收益」指标卡 + 单基金明细表「年化」可排序列 + 浮动收益率排序柱状图切换（累计/年化按钮组）。AI 上下文新增「年化收益率(XIRR)」行。新增 `tests/test_returns.py`（20 用例），总测试 492→512
- feat: 组合体检四维诊断——将风险页升级为「组合体检」统一视图，四维评分（配置/风险/流动性/收益，每维 0-100）+ 定级（优秀/良好/一般/关注/危险）。新增 `health.py` 模块（`calculate_liquidity` 按债券型 vs 权益类区分流动缓冲垫 + 四维 `_score_*` 规则引擎 + `build_health_report`），新增 `/api/portfolio/health` 端点，Risk.tsx 重构为体检页（评分 banner + 四维卡片 + 流动性指标 + 保留所有风险指标/提示/建议），AI 上下文追加体检评分段，导航 icon 改为 Activity。新增 `tests/test_health.py`（30 用例），总测试 512→542
- feat: 前端全局 UI 质感升级——平滑滚动 + 页面淡入过渡（路由切换 200ms）+ 跳过导航无障碍链接（skip-to-content）+ Returns 页指标卡响应式修复（2→3→5 列）+ 年化收益卡品牌强调色（红色小圆点）+ 404 页面（品牌化 NotFound 页 + 兜底路由）
- feat: 前端 UI 质量升级——侧边栏从硬编码 zinc/blue 改为语义 token（`bg-card`/`border-border`/`muted-foreground`，激活态 primary，深/浅主题均正确渲染）；`MetricCard` 新增 `iconTone` 语义 tint，Overview 删除重复 `CompactCard` 统一复用 `MetricCard`；`PageHeader` 标题加大（text-2xl/3xl）+ 总市值放大（text-3xl/4xl）；体检评级分数圆按 tier 淡色底 + 维度卡状态色顶条；`theme-color` meta 随明暗自适应
- feat: 页面 Tab 状态同步到 URL——5 个含 Tab 的页面（持仓/交易/设置/回测/对比）刷新后不再回落到默认标签。新增 `useTabParam` hook（读 `?tab=` 查询参数，白名单校验非法值回落默认，切 tab 用 `replace:true`）。Transactions/FundCompare 预填参数消费逻辑改为只清自身参数、保留 `tab`；Settings 无认证时 `account`→`ai` 兜底
- feat: 行业敞口表可展开显示基金构成明细——点击行业行的展开箭头，展开显示该行业下每只贡献基金的名称/代码、贡献市值、占该行业比例。新增 `IndustryFundContribution` dataclass + `IndustryExposureItem.funds` 字段。新增 `tests/test_industry_exposure.py` 扩展，总测试 424→428
- changed: 行业敞口图表改为单图切换——柱状图 + 饼图并排改为单图 BarChart/PieChart 切换（`localStorage` 持久化 `zfundpilot_industryChartType`）
- fix: 组合体检进度条不可见——填充条误用 `text-*` 色类（`SCORE_COLOR`），改为独立 `BAR_BG` 映射（`bg-success`/`bg-warning`/`bg-orange-500`/`bg-destructive`）
- fix: 行业敞口饼图全宽下过小——改为居中容器 + 百分比半径 `outerRadius="75%"`/`innerRadius="40%"`
- fix: 转换表单「全部」份额浮点精度 + 转入金额支持待确认留空——`toFixed(2)` → `toFixed(4)` + 校验加 `1e-3` 容差；非自动推导转入金额不再强制必填，空金额作为待确认占位保存。新增测试，总测试 457→458
- fix: QDII 基金定投在美股休市日误执行——新增 `us_calendar.py`（纯算法纽交所日历，零联网依赖），`auto_invest.py` 两层修复（`_next_trading_day` QDII 跳美股休市 + `run_all_due` 执行前 gate）。新增 `tests/test_us_calendar.py`（26 用例）+ `test_auto_invest.py` 扩 7 用例，总测试 458→492

### v0.22.0 - 2026-09-05

- feat: CPI/M2 财富水位线——组合收益曲线叠加通胀购买力线（CPI）与社会财富排位线（M2），回答「扣掉通胀我真的变富了吗」。`fetch_macro.py` 封装 `ak.macro_china_cpi()`（全国-当月为同比指数，链乘环比重建 2008-01=100 定基价格水平，`_build_cpi_level` 先按日期升序再链乘）+ `ak.macro_china_money_supply()`（M2 存量亿元），三级缓存（内存→DB→AkShare，复用 `index_history` 表，`source="macro"`），月度 45 天新鲜度窗口。`fetch_macro_baseline()` 选建仓日前最后一个月末作基期，使水位线在建仓日精确为 0。`/api/portfolio/benchmark` 扩展白名单 `COMPARABLE_CODES`，宏观代码走 `fetch_macro` 分支。前端 `BENCHMARK_DEFS` 新增 CPI/M2（虚线独立配色），i18n `benchmarkCPI`/`benchmarkM2`。调度器月度刷新宏观数据。AI 上下文新增「通胀与财富水位」段。新增 `tests/test_fetch_macro.py`（29 用例），总测试 428→457
- feat: 组合真实行业敞口（基金穿透）——跨基金聚合底层持仓的真实行业分布（证监会 ~19 类），而非基金名称推导的板块。`fetch_fund_industry_allocation()` 封装 `ak.fund_portfolio_industry_allocation_em`（当年无数据回退上一年，1h 缓存）；`aggregate_industry_exposure()` 按基金市值 × 行业占比加权求和，穿透/未穿透分离。新增 `GET /api/portfolio/industry-exposure` + `GET /api/funds/{code}/industry-allocation`。Positions 页改 Tabs（持仓列表/行业敞口/已清仓），行业敞口 Tab 含汇总条 + BarChart + PieChart + 明细表（`IndustryExposurePanel`）。FundDetail 新增行业配置卡片。AI 投顾上下文注入行业穿透数据。`taxonomyLabels` 新增 19 个证监会行业双语映射 + `translateIndustry()`。新增 12 个测试（6 fetch + 6 聚合），总测试 407→419
- fix: 行业名称中英文夹杂——QDII 基金返回 GICS 分类（非必需消费品/电信服务/能源等）与 CSRC 分类混合，映射未覆盖透传中文。`INDUSTRIES` 扩展至 ~35 条（CSRC + GICS + 别名变体）；后端新增 `_clean_industry_name()` 清洗前导数字脏值（"45信息技术"→"信息技术"）。新增 5 个测试，总测试 419→424
- feat: 页面标题统一加图标——`PageHeader` 新增 `icon` prop（`text-primary` 色 flex 居中），`tracking` 默认 `"default"`→`"tight"`。12 个内容页统一「图标+文字」：Overview→LayoutDashboard / Positions→Wallet / Returns→TrendingUp / Risk→Shield / Backtest→FlaskConical / NavUpdate→RefreshCw / Settings→SettingsIcon(别名) / Transactions→ArrowLeftRight / FundCompare→GitCompare / Screener→Search / Watchlist→Star / FundDetail→FileText。FundCompare/Screener/Watchlist 去手写 flex wrapper；清除 6 处冗余 `tracking="tight"`。Positions 页 PageHeader 从 list tab 内部提到 Tabs 上方（与 Transactions 一致），search/filter 改 `justify-end`

### v0.21.0 - 2026-09-05

- feat: 净值更新页进度条——更新进行中显示完成进度条（done/total 百分比，平滑过渡动画），保留 `(16/33)` 数字文本；README/README_EN 基金转换条目补充「转换」badge 可点击跳转配对腿说明
- fix: 英文模式货币符号——`format.ts` `money()`/`signedMoney()` 数据全为人民币，切英文仅换 locale 格式（千分位），不再切换 $ 避免暗示 USD
- fix: 英文模式硬编码中文漏网——`DividendCheckDialog` 分红备注改用 i18n 模板键（`dividendReinvestNote`/`dividendCashNote`）；`FundDetail` 持仓股市值「亿」改用 `formatLargeCN()`（英文 M/B/T）；`backendLabels` 新增 `BACKEND_ERRORS` 翻译表 + `translateBackendError()`（精确匹配 + 最长前缀匹配）；各 catch 块 toast/setParseError/setStartError 改用翻译；`Transactions`/`Returns`/`TransactionDetailDialog` 渠道显示加 `translateChannel()`；`Transactions` 定投执行去掉 `msg.includes("已执行")` 中文匹配改依赖 409 状态码
- feat: 基金转换功能——交易表单操作类型新增「转换」，录入转出基金（卖出腿：份额+净值+赎回费）和转入基金（买入腿：金额+净值+申购费），`POST /api/conversions` 原子创建两条关联交易，共享 `conversion_id`（UUID）。`transactions` 表加 `conversion_id TEXT` 列（幂等迁移 `_migrate_add_conversion_id`），`Transaction`/`TransactionCreate` 同步扩展，`db.add_conversion()` 单连接原子插入。转出份额复用卖出持有量校验 + 快捷比例按钮，双基金代码独立识别，双净值自动加载，赎回费/申购费分别自动计算（防抖 500ms），T+1/自定义渠道支持。T+1 时转入金额可留空，非 T+1 时未填则从卖出腿自动推导。交易列表对有 `conversion_id` 的流水显示「转换」badge。编辑转换腿时 payload 保留 `conversion_id` 防断链。持仓计算零改动（sell+buy 逻辑天然兼容）。新增 `tests/test_conversion.py`（15 用例），总测试 390→405
- feat: 转换腿关联——交易列表「转换」badge 可点击跳转配对腿详情弹窗（`role=button` + 键盘 Enter/Space 支持）；`TransactionDetailDialog` 新增「配对交易」区块（配对腿动作/代码/日期 + 「查看配对交易」按钮），配对腿从前端全量 `txs` 按 `conversion_id` 本地查找，无需新增 API。新增 i18n 键 `pairedTransaction`/`viewPairedTransaction`
- fix: 转入金额不可编辑——`toAmountManuallyEdited` ref 单向自动填充（镜像 `toFeeManuallyEdited` 模式），`value` 改为纯 `toAmount` 解除清空回弹锁死。"自动"标签手编辑后隐藏；差值提示显示"卖出净到账 ¥X（+/-Y.ZZ）"。新增 i18n 键 `sellNetProceeds`
- fix: 转换表单布局重排——转出/转入分行（Row1 转出侧、Row2 转入侧），空占位 div 加 `hidden sm:block` 确保仅 sm+ 4 列布局生效，移动端不产生多余间隙
- fix: 删除转换腿后孤儿 `conversion_id`——`db.delete_transaction` 删单条时检查 `conversion_id`，非空则 `UPDATE … SET conversion_id=''` 清空配对腿的 `conversion_id`，避免剩余交易显示不可点击的「转换」badge。新增 2 个测试（孤儿清理 + 普通删除无副作用），总测试 405→407
- fix: 编辑/删除转换腿无上下文提示——编辑表单顶部 `editingTx.conversion_id` 存在时显示提示横幅；删除确认弹窗对转换腿追加警告。新增 i18n 键 `conversionLegHint`/`conversionDeleteWarning`
- feat: 持仓明细页新增网格视图（Bento 大卡）——列表/网格切换，`localStorage` 持久化（`zfundpilot_positionsView`）；网格大卡展示代码/名称 + 仓位占比条 + 成本/估值/盈亏额/盈亏率 + 持仓天数/板块/跟踪指数；按市值/盈亏额/收益率/名称排序（仅网格显示排序下拉）；底部汇总条展示持仓基金数 + 总估值 + 总盈亏额。已清仓持仓仍仅表格显示。新增 i18n 键 `viewList`/`viewGrid`/`sortValue`/`sortPnl`/`sortReturn`/`sortName`/`positionsTotal`/`fundCountHintGrid`

### v0.20.1 - 2026-09-01

- perf: 消除 5 处 N+1 查询——(1) `api.py get_latest_navs` 逐只 `get_latest_nav` → `get_latest_navs_batch`；(2) `analysis.py calculate_positions` 逐持仓取净值 → 批量预取 `nav_map`；(3) `analysis.py backfill_transaction_navs` 逐笔查净值+逐条写库 → 批量预取净值 + `executemany` 单连接批量写（两阶段：批量读 → 算费率+normalize → 批量写）；(4) `scheduler.py _run_tp_sl_check` 逐持仓查状态 → `get_tp_sl_alert_states_batch` 批量预载 + 本地 dict 映射同步更新；(5) `api.py _mark_duplicates` / `fetch_dividend.py` 全表 `get_transactions` → SQL IN 过滤 + 内存查找表；(6) `analysis.py calculate_summary` 冗余查询 → `_get_transactions_cached` 共用 60s TTL 缓存。新增 `db.py` 三个批量函数 + `get_transactions` 扩展 `fund_codes/actions/dates` 可选参数
- fix: 修复 `_migrate_relax_transactions_schema` 幂等判断 bug——旧逻辑 `"NOT NULL" not in sql_text` 对新 schema 恒 False，导致每次启动重建 transactions 表。改为精确检测旧特征 + 新 CHECK 完整性
- fix: `update_auto_invest_plan` 加 key 白名单防 SQL 注入；`update_scheduler_cron`/`calc_fund_fee` 坏输入返回 400；`auth_login` 审计日志 try/except 不阻断 token 返回；`recalculate_t1` 启动 try/except 不阻止启动
- feat: 端点速率限制——AI/截图(20/min)、对比/回测(60/min)、CSV导入(30/min)；dividend_alerts UNIQUE 约束 + INSERT OR IGNORE 防竞态；auto_invest_plans CHECK(amount>0) + nav_history CHECK(nav>0)；4 个新索引 + 3 个冗余索引删除
- fix: 限流端点 key 与路由不匹配——`/api/ai/compare` 实际路由 `/api/funds/compare`（此前完全未限流），截图解析路由 `/api/ai/parse-screenshot`
- fix: `_migrate_add_indexes` 在表重建迁移之前执行，索引被 DROP——移到迁移链最后
- fix: `_migrate_dividend_alerts_unique` 去重误删 tp_sl 提醒——`COALESCE(ex_date,'')` 归并 NULL ex_date 行，仅对 ex_date 非空行去重
- fix: `_migrate_relax_transactions_schema` 未清负金额致重建失败；重建用 CASE 重算 is_t1 覆盖用户修正值
- fix: SortHeader 键盘不可达——加 tabIndex/role=button/aria-sort/onKeyDown(Enter/Space)，全站可排序表受益
- fix: IME 输入 bug——13 处 onKeyDown Enter 加 `!e.nativeEvent.isComposing` 防中文输入法提前提交
- fix: 加载态闪烁——Overview/FundDetail/Returns 共 8 处 useApi 解构 loading，空状态前加 loading guard
- fix: 破坏性操作无确认——8 处服务端/本地破坏性操作加 ConfirmDialog（tone=destructive）
- fix: AIChat 配置加载闪烁——useApi 加载中 data=null → configured=false → 闪"未配置"，加 configLoading guard
- fix: TpSlAlertsPanel error 用错组件——ErrorState 加 size prop，EmptyState → ErrorState + onRetry
- fix: Transactions 渲染阶段副作用——useApi().data.forEach 调 setFunds 移入 useEffect
- fix: FundDetail 表头标注错误——交易列表两列都标 actions，第一列改为 type
- fix: ErrorState AlertTriangle 丢失 `text-loss-500` 颜色——图标恢复红色
- fix: 未使用 import 清理——删除 7 页 LogoSpinner + Returns/Dialog/dropdown/backendLabels 共 ~20 处
- fix: TypeScript `any` 收窄——Overview ChartTooltip/FundDetail dot/Returns toggleLegend/Transactions 4 catch 块，共 7 处
- fix: Backtest 图表硬编码颜色——`#3b82f6`/`#10b981` 改为 `hsl(var(--chart-1/2))`，随主题切换
- fix: 文件名误导——`ScreenshotImportDialog.tsx` 重命名为 `ScreenshotImportPanel.tsx`（组件导出名一致）

### v0.20.0 - 2026-08-28

- feat: 截图导入交易/持仓对账——Transactions 页新增第 5 个 tab「截图导入」（inline 面板 `ScreenshotImportPanel`，切 tab 自动卸载重置，替代原 Dialog），上传购买记录或持仓截图，AI 视觉模型自动解析。两种模式：交易模式（解析交易行 → 预览编辑 → 批量保存，复用 `POST /api/csv/import`）；持仓对账模式（解析持仓 → 按渠道对比已记录份额 → 生成差额调整交易 → 勾选确认）。视觉模型独立配置（`ai_config.json` 新增 `vision_base_url`/`vision_api_key`/`vision_model`，Settings 新增视觉模型卡片，4 预设：智谱 GLM-4V 推荐/通义千问 VL/GPT-4o/Kimi 视觉）。后端 `ai.parse_screenshot` 非流式调用 `chat/completions`（content 含 image_url），`fund_filter.resolve_fund_code` 用 fund universe 名称→代码解析（精确/多候选前端下拉/无匹配手填），`verify_fund_code` 校验模型输出代码防编造。`analysis.reconcile_holdings` 按渠道对比份额，buy/new 用 latest_nav 估算成本标注「请核实」，maybe_sold 建议卖出全部。新增 `tests/test_vision.py`（29 用例）+ `tests/test_reconcile.py`（9 用例），总测试 178→216
- feat: 截图导入去重——`_mark_duplicates` 按 fund_code+action+date+amount（0.01 容差）或 shares 匹配标记疑似重复，预览表重复行加「重复」badge + 默认跳过不入库（+7 测试，216→223）
- feat: 截图导入视觉模型 token 用量追踪——`parse_screenshot` 从响应提取 `usage` 调用 `db.add_ai_usage`，与对话 AI 用量统一记录
- feat: 截图导入用户补充说明——解析前可输入 `user_hint` 补充语境（前端 textarea → client → API → prompt 末尾追加），提升无上下文截图解析准确率（+1 测试，223→224）
- perf: 截图导入图片自动缩放——发送前用 Pillow `_compress_image` 将图片缩到最长边 1280px + 转 JPEG quality 85（RGBA→RGB），手机截图（1080×2340）image tokens 减少 50-70%、网络 payload 同步减小。Dockerfile 加 `libjpeg62-turbo`，`pyproject.toml`/`requirements.txt` 加 Pillow 依赖（+5 测试，224→229）
- feat: 自选页列头点击排序——复用 `SortHeader` 组件（与 Screener/Positions/Returns/Transactions 一致），6 列可排序（代码/名称/类型/板块/分组/添加时间），默认按添加时间降序。点击同列切换升降序，切换列默认降序
- fix: DividendCheckDialog 关闭时 aria-hidden 警告——点击「记为分红」时 `onOpenChange(false)` + `navigate()` 同时触发，Radix Dialog 在退出动画期间对 `#root` 应用 `aria-hidden`，`onCloseAutoFocus` 尝试恢复焦点到隐藏元素触发浏览器警告。`DialogContent` 添加 `onCloseAutoFocus={(e) => e.preventDefault()}` 阻止焦点恢复
- fix: 幽灵分红提醒二次修复——v0.19.0 的 `_cleanup_stale_alerts` 仍无法清理部分幽灵提醒。(1) `fetched_funds.add(code)` 在 `if not rows: continue` 之后执行，AkShare 返回空 DataFrame 的基金（如 QDII 017641 摩根标普500）不进入 `fetched_funds`，其 pending 提醒被跳过永不清理。修复：移到空响应检查之前。(2) TTL 90 天兜底失效：SQLite `created_at` 是朴素无时区字符串（`datetime('now','localtime')`），与 aware `cutoff` 比较抛 TypeError 被 except 吞掉 → TTL 静默失效。修复：`created_dt.tzinfo is None` 时补 `config.TIMEZONE`（+5 测试，229→234）

### v0.19.0 - 2026-08-25

- feat: 基准指数数据持久化——新增 `index_history` 表存储沪深300/上证指数/创业板指历史收盘价。`fetch_index_history()` 改为三级缓存（L1 内存 1h → L2 SQLite → L3 新浪在线），在线拉取后自动持久化到 DB，离线时从 DB 返回已有数据。scheduler 净值更新后自动拉取并持久化基准指数。`BENCHMARK_INDICES` 提取到 `config.py` 共享。新增 6 个测试用例（upsert/get/get_latest_date + 持久化 + 离线 fallback + DB 命中不拉取）
- feat: 止盈止损提醒功能——净值更新完成后自动扫描持仓收益率，≥ 止盈阈值或 ≤ 止损阈值时生成提醒。状态机防重复：触发后 `disarmed`，收益率回落到 `threshold × reset_ratio`（复位比例，默认 80%）以下后重新 `armed`，避免部分止盈后剩余份额收益率不变导致重复提醒。复用 `dividend_alerts` 表（加 `alert_type`/`triggered_return`/`threshold` 列），新增 `tp_sl_alert_states` 状态表。Settings 页新增配置卡片（总开关即时生效 + 止盈/止损独立开关 + 阈值 + 复位比例），Returns 页新增 `TpSlAlertsPanel` 提醒列表（确认/忽略操作），Layout 红点拆分显示（Transactions 标分红提醒 / Returns 标止盈止损提醒）。配置存 `preferences` 表（`tp_sl_enabled` 默认关闭）。`get_dividend_alerts` 加 `alert_type='dividend'` 过滤确保现有分红提醒页不受 tp_sl 数据污染
- feat: 基金详情顶栏新增「加入自选」按钮（`Star` 图标，已加入时实心黄色高亮）+ 对比/自选按钮改为纯图标（去掉文字加 tooltip）。新增「定投」按钮（`Repeat` 图标），跳转到交易管理页定投 tab 并预填基金代码/渠道，弹窗自动打开
- feat: 分红提醒删除接口——新增 `DELETE /api/dividends/alerts/{alert_id}` + `db.delete_dividend_alert()`，DividendCheckDialog 每条提醒左侧加 `Trash2` 图标按钮直接删除误报。扫描响应新增 `cleaned` 字段，rescan toast + scheduler 日志/审计均含清理计数
- changed: `docker-compose.yml` 的 `container_name` 改为环境变量 `${CONTAINER_NAME:-zfundpilot}`，支持多实例部署。`.env.example` 新增 `CONTAINER_NAME`，`DEPLOY.md` 新增多实例部署方式 + 容器名冲突故障排查
- fix: `update.sh` 提示信息补全「按 Enter 继续」+ 补充 `.env` 和 `docker-compose.override.yml` 不受 `git reset --hard` 影响说明
- fix: 红点提醒可发现性——侧边栏红点原为合计数仅标 Transactions，止盈止损提醒在 Returns 页导致指向错误。拆分为 Transactions 标分红 / Returns 标止盈止损。Transactions 页「检查分红」按钮加数字红点 badge + 「单笔录入」tab trigger 加红点
- fix: 分红提醒幽灵数据自动清理——AkShare `fund_open_fund_info_em` 偶尔返回错误分红数据（后源数据修正但 DB 中提醒永久残留，如 004572 万家家瑞债券C 出现不存在的 2026-06-17 除息日）。`check_dividends()` 抓取数据时同步收集 `fetched_ex_dates`/`fetched_funds`，校验现有 pending 提醒是否仍存在于源数据，不存在则自动标记为 ignored。仅校验成功获取非空数据的基金，避免网络错误误清有效提醒。新增 `TestCleanupStaleAlerts` 5 个测试用例
- fix: 止盈止损提醒面板三问题——(1) 操作确认/忽略后面板卸载为 spinner 导致下方图表跳动闪烁，改为乐观更新（snapshot + setData）替代 reload()；(2) 已确认/已忽略提醒折叠为「已处理 (N) 条」可展开区域；(3) 已处理提醒无法二次操作，新增「重新打开」按钮恢复 pending。`PUT /api/alerts/{id}` 新增 `pending` 状态支持，改回 pending 时清空 `resolved_at`。确认按钮跳转交易页预填卖出，交易保存后自动标记 confirmed。`resetForm()` 补 `setPendingTpSlAlertId(null)` 防止取消后手动保存误标记错误提醒
- fix: 基金详情页分红方式标识圆点与文字间距（`button` 缺 `gap-1.5`）+ 加 `ChevronDown` 图标区分可点击标识 + 下拉框 `align="center"` 居中显示
- fix: `AutoInvestPlansPanel` 的 `useEffect` 依赖 `t.transactions.autoInvest`，切换语言时弹窗被意外重新打开。改为 `onPrefillConsumed` 回调模式，依赖数组仅 `[prefillCode]`

### v0.18.0 - 2026-08-22

- feat: 收益分析页日历视图支持周/月/年粒度——`PnLCalendar` 新增 `mode` 属性（day/week/month/year），内部按日数据聚合周（Monday-anchor）/月（YYYY-MM）/年（YYYY）buckets；日模式月历网格不变，周模式 12 行月份×5 列周 cell 按月分组，月模式 4×3 月格，年模式所有年份平铺。色阶复用 5 级 gain/loss 热力图，maxAbs 按当前粒度归一化。i18n 新增 `months`/`yearLabel`/`pnlCalendarUnit` 键，`pnlCalendarWinLose` 参数化单位。`Returns.tsx` 解除日历仅日模式限制，bar/calendar 切换按钮在所有模式下可见
- feat: 基金对比页改为随时增减的对比篮模式——`CompareContext` 全局管理对比篮（localStorage 持久化），FundCompare 页头部显示已选基金 chips，支持 X 移除和清空。Screener/Watchlist 通过 `addToCompare` 直接加入（toast 提示不走跳转），FundDetail 顶栏加「加入对比」按钮，Layout 导航栏对比图标显示数量 badge
- feat: 新增天天基金 fundgz 作为估值替补源——`_fetch_fundgz`/`_fetch_fundgz_batch` 并行补取，主源 `fund_value_estimation_em` 无数据时走替补链路，不替换主源。排除主源已有公布净值的基金（ok=False 且 gsz=0 才走替补），三级链路：主源 → fundgz 替补 → 指数/ETF 兜底
- fix: 收益分析页单基金明细表补显已清仓持仓——`getPositions(true)` 获取全部持仓，已清仓行 `opacity-60` + Badge 标识；汇总行 `realized_pnl`/`dividend_total` 改为累加全部持仓，与顶部卡片 `summary.realized_pnl`（后端 `calculate_summary` 已含已清仓）一致。浮动收益率排序图 YAxis `width` 120→140 + `tickFormatter` 截断长名（>8 字省略号）
- fix: 收益分析页 tooltip 暗色模式不可读——组合曲线 + 收益率排序 tooltip 补 `background: hsl(var(--card))` + `labelStyle`/`itemStyle` 前景色。Recharts 默认 tooltip 白底 + item 颜色 `#000`（`DefaultTooltipContent.js:58`），暗色模式下白底白字/黑底黑字；`itemStyle` spread 在 `color` 之后（第 59 行）可覆盖
- fix: 对比页空篮提示不显示——条件不应依赖 `data.ok`（空篮时 `data` 为 null）
- fix: PnLCalendar 周/月/年模式汇总文字 `{u}` 占位符未全局替换——`replace()` 只替换首个匹配，`"盈{win}{u} 亏{lose}{u}"` 有两处 `{u}`，第二个残留为字面量。改用正则 `/g` 全局替换

### v0.17.1 - 2026-08-19

- feat: 交易详情弹窗新增「查看基金」按钮，点击跳转到基金详情页（`TransactionDetailDialog` 新增可选 `onViewFund` prop，仅在 `Transactions.tsx` 传入，`FundDetail.tsx` 不传自动隐藏）
- feat: 自选页持仓基金加「持仓中」badge 标识（数据来自持仓列表，排除已清仓）
- docs: README 截图区扩充至 15 张（中英双语），路径迁移 `docs/screenshots/` → `assets/readme/screenshots_{zh,en}/`，交易页拆 2×2 表格展示
- perf: README 截图压缩 PNG→WebP（cwebp -q 85，全宽 1600px / 交易 1200px），125MB→1.4MB 压缩率 99%
- fix: card-hover 悬停效果修复——补默认边框 + hover 柔和高亮（border 50% 透明 + primary 25% + 阴影 8%），原定义因 Card 组件无 border 类导致 border-color 不可见
- fix: 首页低对比文字可读性提升（5 处 text-white/30 → /40~/50）
- fix: Overview 数据元素移除 fade-in-up（useApi.reload 设 loading=true 导致卸载重挂、动画重播）
- fix: 首页 bento 按钮补 cursor-pointer
- fix: AI 对话页切回时滚动位置修复——`useLayoutEffect` 依赖 `[configured]`，在 `aiConfig` 加载完成、滚动容器实际渲染后才触发 `scrollTop = scrollHeight` 瞬间跳底（`mountedRef` 区分挂载滚动 vs 新消息滚动 smooth）。根因：原 `useEffect([])` 在 `aiConfig` 未加载、容器未渲染时触发，`scrollContainerRef.current = null` 导致滚动从未执行
- fix: CSV 导入解析修复——`parseCsv` 裸 `fetch` 未带 `Authorization` 头，后端 auth 中间件返回 401 → `result.transactions` 为 `undefined` → 前端访问 `.length` 报 TypeError。补认证头 + 401/错误处理

### v0.17.0 - 2026-08-14

- feat: 组合曲线叠加基准指数对比——沪深300/上证指数/创业板指 toggle 切换，虚线叠加在右轴(%)上，直观看出跑赢/跑输大盘
- feat: 新增 API `GET /api/portfolio/benchmark?indices=000300,000001,399006`，返回基准累计收益率，按组合曲线日期 ffill 对齐
- feat: `fetch_estimate.py` 新增 `fetch_index_history()` 获取指数历史收盘价（新浪源 `ak.stock_zh_index_daily`，1h 缓存）
- fix: NavLinks 双实例轮询提升到 Layout 层，消除 desktop+mobile 重复 60s 定时器
- fix: DividendCheckDialog useEffect 加 active flag cleanup，防止弹窗关闭后 async 返回在已卸载组件上 setState
- fix: Settings 偏好设置 tab Card 宽度与 account/ai 一致（移除 `max-w-4xl`）
- fix: 渠道管理行布局：左 div `flex-1` 撑满，消除桌面端中间空白
- fix: 外观主题 segmented control 宽度与涨跌颜色选择器一致（`w-full` + `flex-1`）
- fix: 净值回填时自动拉取手续费（`backfill_transaction_navs` / `recalculate_t1_transactions` 在 `normalize` 前调 `calc_purchase_fee` / `calc_redemption_fee`，返回/审计日志 detail 新增 `fee` 字段）

### v0.16.0 - 2026-08-12

- feat: 分红自动检测功能（Phase 1）——按基金并行调 `ak.fund_open_fund_info_em(indicator="分红送配详情")`，检测持仓基金的未记录分红事件，弹窗预填确认入账
- feat: `funds` 表新增 `dividend_method` 字段（`cash`/`reinvest`，默认 `cash`），FundDetail 页加分红方式选择器
- feat: 新增 API `GET /api/dividends/check`（检测未记录分红）、`PUT /api/funds/{code}/dividend-method`（设置分红方式）
- feat: 分红操作审计日志（`dividend_check` / `update_dividend_method`）
- fix: AkShare 1.18.79 → 1.18.82（空响应不再抛异常）
- feat: 分红定时检测（Phase 2）——每天 09:30 自动扫描，新发现存入 `dividend_alerts` 表（pending/confirmed/ignored），启动时 bootstrap 补执行
- feat: `dividend_alerts` 表 + CRUD，去重查所有状态（ignored 后不再重复提醒）
- feat: 新增 API `GET /api/dividends/alerts`、`GET /api/dividends/alerts/count`、`PUT /api/dividends/alerts/{id}`、`POST /api/dividends/scan`、`PUT /api/dividends/auto-check`
- feat: 导航栏 Transactions 项红点提醒（60s 轮询 pending count）+ Settings 分红自动检测开关卡片
- feat: DividendCheckDialog 改为 alerts 模式（pending 列表 + 重新扫描 + 忽略 + 确认带 alert_id 跳转 + 保存后回调标记 confirmed）
- feat: 分红扫描/提醒处理审计日志（`dividend_scan` / `dividend_alert_update` / `dividend_auto_check_toggle`）
- 完整规划见 `tmp/dividend-auto-detect-plan.md`，Phase 1-2 已完成

### v0.15.1 - 2026-08-11

> 已部署至服务器（2026-08-11，`./update.sh` + Settings「重置板块」回填 tracking_index）

- fix: `_index_fallback` 移除 `est.dwjz > 0` 跳过条件，修复指数兜底不触发
- fix: `pyproject.toml` 补全 `python-multipart` 运行时依赖声明，修复 CI 测试收集失败
- ci: workflow 加固（3 版本并行 + fail-fast: false + concurrency + timeout + working-directory）
- docs: 新增 `NOTICE.md` 数据来源与合规声明（中英双语）
- docs: README 截图区新增交易管理页面（深/浅双主题合并图）
- fix: Settings 偏好设置 tab 布局优化（max-w-4xl + 渠道行/关键词行移动端响应式 + 触摸目标增大）
- fix: TransactionDetailDialog 移动端适配（详情网格移动端单列 + 操作栏 flex-wrap）

### v0.15.0 - 2026-08-06

- 指数基金跟踪指数估值：`funds` 表加 `tracking_index` 列，`fetch_fund.py` 按基金名称推断跟踪指数关键词
- `fetch_estimate.py` 新增 `fetch_index_quotes()` + `estimate_from_index()`：东财估值不可用时用指数/ETF 实时涨跌估算
- 数据源：`stock_zh_index_spot_sina` + `index_global_spot_em` + `stock_hk_index_spot_em` + `fund_etf_spot_em`（ETF 代理行业指数）
- 两级匹配：先查指数实时（~5s），未匹配再查 ETF（~17s，仅按需）
- 前端展示：FundDetail badge + Positions/Watchlist 板块列小字
- 回填：`reset_sectors` 端点同时重推 tracking_index，Settings 页面点「重置板块」一次性回填
- 自选关注列表分组功能：`watchlist` 表加 `group_name` 列，支持分组管理自选基金
- AI 助手流式回答跨页面持久化：`ChatContext` 方案，`ChatProvider` 挂在 `<Routes>` 外层，切换页面不丢失对话
- 修复审计日志 4 条操作缺失 i18n 标签、`get_fund_estimate` 未检查当日净值已入库、FundCompare 删除重复 FilterSection 等

### v0.14.0 - 2026-08-04

- 基金筛选器独立页面 `/screener`：全市场筛选 + Top 30 指标增强（1年收益/回撤/波动率/规模/经理），列头可排序，一键加入对比或自选
- `fund_filter.py` 激活死代码 `_EXECUTOR`/`_MAX_METRICS_FUNDS`，`_enrich_with_metrics()` 复用 `compare.py` 指标计算
- 自选关注列表 `/watchlist`：`watchlist` 表 + 3 个 API 端点，支持追踪未持有基金
- 全量数据备份导出 `GET /api/export/zip`：ZIP 含 5 个 CSV（交易/基金/自选/定投/偏好），Settings 页面加备份按钮
- 基金筛选器 UX 改进：筛选芯片自动搜索 + 代码搜索忽略类型/板块 + 两阶段加载指标（先基础后指标，非阻塞）
- 修复 /api/risk 和 /api/rebalance 序列化丢弃 `code`+`params`（v0.12.1 引入 i18n code 体系时 API 层漏传）
- Risk.tsx 再平衡建议因 loading 条件 bug 从未显示，改为四态分支

### v0.13.1 - 2026-08-03

- 基金详情顶栏新增风险等级色点 Badge，后端 `fund.eastmoney.com/{code}.html` 抓取风险等级（低风险~高风险）
- 前端 `RISK_LEVELS`/`RISK_LEVEL_DOT`/`FUND_TYPE_DOT`/`translateRiskLevel()` 工具函数
- 基金详情顶栏元数据行重构：基金代码 · 类型色点 Badge · 板块 Badge · 渠道色点 Badge · 风险色点 Badge
- 侧边栏交换「交易管理」与「持仓明细」顺序
- 移除未使用的 `profileRiskLevel` i18n key

### v0.13.0 - 2026-08-02

- 基金详情净值走势 tooltip 新增当期收益率（`pnlReturn`，`当日收益 +¥123.45 (+1.23%)`）
- 交易详情弹窗修复：头部栏去掉重复渠道、网格去掉重复操作类型、新增 `is_t1` 确认时间行（复用 `aiChat.afterClose`/`beforeClose`）
- 基金详情新增持仓卡片（Phase 1）：资产配置饼图 + 前十大重仓股表格（AkShare `fund_portfolio_hold_em`），重仓股市值 `持仓市值`（万元）前端 `/10000` 显示 `亿`
- 基金详情新增同类排名走势卡片（Phase 2）：AkShare `fund_open_fund_info_em(indicator="同类排名百分比")`，排名百分位（越低越好）折线图 Y 轴反转
- 基金详情新增基金档案信息栏（Phase 3）：天天基金 `pingzhongdata`（`Data_currentFundManager` 张坤/从业13年又310天/任期收益50.94% + `Data_fluctuationScale` 规模204.16亿），单请求比 AkShare `fund_manager_em` 全表扫描（~16s）更快更准
- 新增 API：`GET /api/funds/{code}/ranking`、`GET /api/funds/{code}/profile`
- 新增测试：`tests/test_fetch_fund.py`（11 个用例），总测试数 92 → 103

> 完整历史版本记录见 `CHANGELOG.md`。

### 待办

- 更多基金类型识别和板块分类
