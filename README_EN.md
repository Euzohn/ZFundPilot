<div align="center">

> 🌐 [简体中文](README.md) | **English**

<p align="center">
  <img src="./assets/readme/hero_en.svg" width="100%" alt="ZFundPilot — Personal Fund Analysis &amp; Risk Management System">
</p>

</div>

> ⚠️ For data analysis and risk management only. No automated trading, no price predictions, no investment advice.
>
> 🚧 This project is under active development. Features may change and some may break. If you encounter issues or have ideas, please [submit an Issue](https://github.com/Euzohn/ZFundPilot/issues). Contributions welcome!

---

## Screenshots

<div align="center">
  <img src="assets/readme/screenshots_en/home.webp" alt="Home Portal" width="90%">
  <p><b>Home Portal</b> — Responsive blueprint-console style with portfolio P&L, launch modules, and data status</p>
  <br>
  <img src="assets/readme/screenshots_en/overview.webp" alt="Portfolio Overview" width="90%">
  <p><b>Portfolio Overview</b> — Cost, market value, P&L at a glance + asset/channel/sector distribution charts + data status hint (latest formal NAV date, funds with NAV to review, T+1 pending transaction count)</p>
  <br>
  <img src="assets/readme/screenshots_en/positions.webp" alt="Positions" width="90%">
  <p><b>Positions</b> — Cross-channel merged view per fund, with NAV freshness indicator</p>
  <br>
  <details>
<summary>More Screenshots (Click to expand)</summary>

  <br>
  <img src="assets/readme/screenshots_en/positions-grid.webp" alt="Positions (Grid View)" width="90%">
  <p><b>Positions (Grid View)</b> — Bento large cards with allocation bars + cost/estimate/P&L + holding days/sector</p>
  <br>
  <table>
    <tr>
      <td><img src="assets/readme/screenshots_en/transaction-1.webp" alt="Trade Entry" width="100%"></td>
      <td><img src="assets/readme/screenshots_en/transaction-2.webp" alt="Transaction Log" width="100%"></td>
    </tr>
    <tr>
      <td><img src="assets/readme/screenshots_en/transaction-3.webp" alt="CSV Import/Export" width="100%"></td>
      <td><img src="assets/readme/screenshots_en/transaction-4.webp" alt="Auto-Invest Plans" width="100%"></td>
    </tr>
  </table>
  <p><b>Transactions</b> — Trade entry, transaction log, CSV import/export, screenshot import (AI vision recognition of trades/holdings), auto-invest plans</p>
  <br>
  <img src="assets/readme/screenshots_en/proposals.webp" alt="Pending Proposals" width="90%">
  <p><b>Pending Proposals</b> — Agent proposal queue with risk summary and human approval; approved changes are written to the ledger and audited</p>
  <br>
  <img src="assets/readme/screenshots_en/update.webp" alt="NAV Updates" width="90%">
  <p><b>NAV Updates</b> — Tiantian Fund primary, AkShare fallback, bulk NAV history fetch</p>
  <br>
  <img src="assets/readme/screenshots_en/returns.webp" alt="Return Analysis" width="90%">
  <p><b>Return Analysis</b> — Unrealized/realized P&L, XIRR annualized return, portfolio curve, benchmark comparison, day/week/month/year calendar view</p>
  <br>
  <img src="assets/readme/screenshots_en/risk.webp" alt="Portfolio Health Check" width="90%">
  <p><b>Portfolio Health Check</b> — 4-dimension diagnosis (allocation/risk/liquidity/return) + risk flags + explainable action list</p>
  <br>
  <img src="assets/readme/screenshots_en/compare.webp" alt="Fund Compare" width="90%">
  <p><b>Fund Compare</b> — Multi-dimensional side-by-side comparison + NAV curve overlay + correlation matrix</p>
  <br>
  <img src="assets/readme/screenshots_en/screener.webp" alt="Fund Screener" width="90%">
  <p><b>Fund Screener</b> — Full market filter + top 30 enriched metrics, sortable columns</p>
  <br>
  <img src="assets/readme/screenshots_en/watchlist.webp" alt="Watchlist" width="90%">
  <p><b>Watchlist</b> — Track funds of interest, held funds show "Held" badge, sortable columns</p>
  <br>
  <img src="assets/readme/screenshots_en/backtest.webp" alt="DCA Backtest" width="90%">
  <p><b>DCA Backtest</b> — DCA vs lump-sum, XIRR annualized return, max drawdown, Sharpe ratio</p>
  <br>
  <img src="assets/readme/screenshots_en/setting.webp" alt="Settings" width="90%">
  <p><b>Settings</b> — Account security, Agent access tokens, AI config, preferences, audit log</p>

</details>
</div>

## What is this

ZFundPilot is a **self-hosted Chinese mutual fund portfolio analysis tool**. Record every transaction, auto-fetch NAV data, calculate returns and risks, and get structure-based rebalancing advice. It is not a trading system — no automated buying/selling, no broker integration.

## Why it's different

- **Self-hosted, your data stays yours** — Run locally or via Docker. Data never leaves your machine
- **Built for the Chinese fund market** — Data sourced from AkShare and Tiantian Fund. Full-dimension analysis including live estimates, fee calculation, and sector classification
- **Data-driven, not hype-driven** — No leaderboards, no marketing pitches. Just quantitative metrics based on your actual portfolio
- **AI-assisted, not AI-decided** — OpenAI-compatible API provides context-aware answers. Recommendations are for reference only — you make the decisions
- **Agent-readable, still auditable** — Dedicated Agent tokens plus an MCP adapter let Claude Desktop / Cursor read your portfolio, maintain the watchlist, submit pending proposals, or (for trusted tokens) directly record a confirmed single transaction — within explicit scopes, rate limits, and audit boundaries, not the whole API

## Quick Start

### Docker (Fastest)

```bash
docker compose up -d --build
```

Open http://localhost:8000

### Local Development

```bash
# Backend API
pip install -e .
uvicorn zfundpilot.api:app --reload --port 8000

# Frontend dev server (separate terminal)
cd frontend && npm install && npm run dev
```

> Native Windows is also supported (`tzdata` is installed automatically). Note that SQLite
> local time follows the host timezone — keep it consistent with the app timezone
> (default `Asia/Shanghai`); see [DEPLOY.md](DEPLOY.md).

### macOS Desktop Client (Apple Silicon)

Download `ZFundPilot-x.y.z-arm64.dmg` from
[Releases](https://github.com/Euzohn/ZFundPilot/releases), open it, and drag the app
into Applications. The current build is **ad-hoc signed and not notarized**; if
Gatekeeper blocks the first launch:

- macOS 15 (Sequoia) and later: double-click the app → click **Done** → open
  **System Settings → Privacy & Security** → scroll to **Security** → click
  **Open Anyway** → authenticate (first launch only; the button appears for about
  an hour after the blocked attempt)
- macOS 14 and earlier: right-click the app → **Open** → **Open Anyway**

- macOS 13 (Ventura) or later, Apple Silicon (arm64) only
- Data directory: `~/Library/Application Support/ZFundPilot` (preserved across
  installs and upgrades)
- Set an access password under Settings → Account & Security on first launch; then
  issue Agent tokens under Agent Access
- MCP/Agent clients can connect to `http://127.0.0.1:17653` with an Agent token;
  `/api/agent/tools/*` does not require the desktop launch token
- Closing the window minimizes to the tray; the 21:00 NAV scheduler only runs while
  the app is alive (including in the tray). Missed runs are caught up on next launch
- Migrate to/from Docker/server deployments with the backup ZIP (Settings → Backup &
  Restore)
- Build from source: `pip install -r requirements.txt && pip install -e ".[desktop]"`
  → `./scripts/build-sidecar-macos.sh` → `cd desktop && npm ci && npm run dist:mac`
  (the script runs `npm ci` automatically if `frontend/node_modules` is missing)

See [DEPLOY.md](DEPLOY.md) for detailed deployment guide.

## Feature Highlights

### Transactions & Holdings

- **Transaction Management** — Record buys/sells/dividends/reinvests/conversions. Form entry + CSV bulk import/export + full backup ZIP export (format v2 with NAV history and per-table checksums, preflight and restore supported)
- **Fund Conversion** — Record a conversion (sell from-fund + buy to-fund) in one form. Two linked transactions created atomically, shares validated against holdings, redemption/subscription fees auto-calculated separately, conversions badged in the transaction log; click the badge to view the paired leg
- **Multi-Channel Support** — Alipay, WeChat, Tiantian Fund, etc. Same fund tracked separately across channels
- **Auto Fee Lookup** — Fetches purchase/redemption fee rates from Tiantian Fund on entry. FIFO-based redemption fee calculation. Manual override supported
- **Auto Portfolio Aggregation** — Moving weighted average cost by fund + channel. Realized P&L transferred on sell
- **Position Views** — Toggle between list view (cross-channel detail + NAV freshness + custom columns) and grid view (Bento cards with allocation bars, cost/estimate/P&L, holding days/sector)
- **Industry Look-Through** — Aggregates real industry exposure across funds (CSRC categories), revealing true portfolio industry distribution rather than fund-name-derived sectors. Positions page industry tab includes look-through coverage, BarChart + PieChart + detail table. Fund detail page shows single-fund industry allocation pie. AI advisor context includes industry exposure data

### Analysis & Estimates

- **NAV Updates** — Tiantian Fund primary, AkShare fallback. Auto-fetch fund name/type/sector on code entry
- **Return Analysis** — Unrealized/realized P&L, XIRR annualized return (portfolio + per-fund, cash-flow bisection), portfolio return curve, benchmark comparison (CSI 300 / SSE Composite / ChiNext + CPI purchasing power / M2 wealth ranking waterlines, data persisted for offline use), return rate ranking (cumulative/annualized toggle), day/week/month/year calendar view, stacked bar by channel
- **Wealth Waterlines (CPI/M2)** — Portfolio return curve overlaid with inflation purchasing power line (CPI MoM-chained price level) and social wealth ranking line (M2 stock expansion), answering "am I actually richer after inflation". Waterline uses last month-end before portfolio start as baseline, exactly 0 at start date. AI advisor context includes real return (inflation-adjusted) and wealth ranking direction
- **Live Estimates** — Real-time fund change estimates during trading hours. Auto-invalidates when actual NAV is published. Auto-falls back to fundgz API (6 threads) when primary source is unavailable, with index/ETF fallback tier
- **Fund Compare** — Multi-dimensional side-by-side comparison + NAV curve overlay + correlation matrix. Global compare basket with add/remove, badge count in nav bar
- **Fund Screener** — Filter from full market universe by type/sector/keyword, top 30 auto-enriched with returns/risk metrics and institutional holding ratio, sortable columns, one-click add to compare or watchlist; index funds tagged broad-based/sector/theme with a 1-year mini trend
- **Index Valuation** — PE/PB percentiles and valuation temperature for 12 broad-based indices (PE TTM percentile <30 low / 30–70 fair / >70 high), default 10-year window (full history when shorter, labeled in UI), expandable history curve and tracking funds; ⓘ hover hints in column headers explain PE/PB/percentile/temperature; Jiucaishuo (primary) + Legulegu (backup) sources with full daily history since 2008, 24h cache and graceful degradation, for reference only
- **Watchlist** — Track funds of interest, held funds show a "Held" badge, sortable columns, auto-fetch name/type/sector on add, quick links to detail/compare/buy
- **Screenshot Import** — Upload purchase record or holdings screenshots for AI vision model recognition. Holdings reconcile mode compares recorded shares by channel, one-click generates adjustment transactions. Vision model independently configurable (Zhipu GLM-4V / Qwen VL / GPT-4o / Kimi Vision), auto-matches fund codes from names when screenshots lack them
- **Fund Details** — NAV trend + asset allocation pie chart + top 10 holdings + peer ranking trend + fund profile (manager/assets/inception date/holder structure) + risk level + quick actions (compare/watchlist/buy/sell/auto-invest)
- **DCA Backtest** — Simulate DCA (monthly/biweekly/weekly) vs lump-sum with historical NAV data. Calculates XIRR, max drawdown, Sharpe ratio
- **Auto-Invest Plan** — Set up daily/weekly/biweekly/monthly auto-buy, auto-skip non-trading days (A-share trading calendar incl. public holidays/make-up days), **fee policy per plan: auto (public purchase rate) or fee-free (DCA coupon; the waived value is locked and never overwritten by backfill)**, T+1 NAV backfill. Pre-execution check for fund purchase status (suspended/limited/below-minimum auto-skipped, retries next day)

### Health Check & Optimization

- **Portfolio Health Check** — 4-dimension diagnosis (allocation/risk/liquidity/return, each 0-100) + overall tier (excellent→danger), reuses risk metrics + rebalancing advice, single API returns all
- **Rebalancing Advice (Action List)** — Structure-based optimization suggestions (not trading signals); each item expands into four explainable segments: evidence (metric vs threshold), positions involved, what-if before/after simulation (hypothetical, not an instruction), and risks & limits
- **Take-Profit / Stop-Loss Alerts** — Automatically checks fund returns after NAV update and alerts when thresholds are hit. State machine prevents repeats: after triggering, returns must fall back below the reset ratio before re-arming, avoiding repeated alerts after partial profit-taking. Independent take-profit/stop-loss toggles, globally configurable thresholds. Confirm jumps to transaction page pre-filled with sell
- **Dividend Auto-Detection** — Scans held funds for unrecorded dividends daily at 09:30, dialog pre-fills for quick recording. Phantom alert auto-cleanup: marks invalid alerts as ignored when source data is corrected
- **Unified Notification Center** — Bell with unread badge in the sidebar/top bar + notification popover: dividends, take-profit/stop-loss, skipped/failed auto-invest, failed refresh jobs, NAV-update failures, and data-health anomalies aggregated in one place, grouped by source and deduplicated; mark read / mark all read / dismiss, click through to the source page, deleted sources shown as "Expired"; alert confirm/ignore automatically syncs notification state. Notification write failures never affect core business flows
- **Risk-Level Display** — Fund risk levels (low/low-medium/medium/medium-high/high) persisted and shown site-wide: colored badges + risk-level filter + semantic sort in the positions list, risk-distribution pie on the overview, per-fund dots in returns analysis, and a risk-level distribution bar in the health check

### AI Assistant

- **AI Advisor Chat** — Configure an OpenAI-compatible API (Zhipu/Kimi/Qwen/DeepSeek) for advice based on your portfolio. Models with web search support can look up recent news when search is enabled. Each turn carries its send time so the model can interpret dates like “today” and “yesterday.” The DeepSeek integration uses the **Chat Completions API** (`/chat/completions` with `messages`), with web search for `deepseek-flash` and regular chat for `deepseek-v4-pro`.
- **AI-Assisted Transactions** — Describe a trade in natural language, AI parses structured data with auto fee calculation, confirm and save

### Agent Access (API / MCP)

**Supported today**

- **Dedicated Agent tokens** — High-entropy tokens physically isolated from web login sessions; only SHA-256 digests are stored; authorized by read and optional write scopes, default-deny, revocable/expiring; disabled when no admin password is set
- **29 read-only tools** — Portfolio summary, data status, positions, fund detail, fund deep profile (holdings/ranking/manager), health, returns, comparison, transactions, watchlist, alerts, in-app notifications, plans, curve, benchmark, risk, industry exposure, index valuation, fund search, screening, backtesting, job status, and capability discovery; stable response envelope and formal-NAV semantics, writing nothing to the ledger (precheck tools are still gated by the write switch)
- **Write master switch** — Agent writes are off by default and toggled on the web Settings page ("Agent Access"), requiring the login password and persisting across restarts; cannot be enabled without a password
- **Controlled writes: watchlist / refresh / trusted direct record** — Watchlist maintenance (`watchlist:write`) and NAV/metadata refresh (`data:refresh`) run directly; `record_transaction` (`transactions:create`) directly records a single ordinary buy/sell the user **explicitly states already happened on an external platform**, within quotas, downgrading to a pending proposal on precheck anomalies
- **Approval-based bookkeeping: proposal tools** — Four proposal tools (`create_operation_proposal` and friends) submit pending proposals only, authorized via `transactions:propose`/`plans:propose`/`alerts:propose`, covering single add/update/delete, fund conversion and paired deletion, **batch import**, dividend-alert linking, plan create/update/toggle/delete, transaction NAV backfill, alert resolution, and manual plan execution; after web approval the server re-checks and writes in one transaction, never bypassing approval; mutations use `row_digest` as a version precondition. Manual plan execution inserts one buy and advances plan bookkeeping only — it never recomputes `next_run` or triggers the scheduler
- **CSV/screenshot precheck, reconciliation & NAV-backfill inventory** — Validate CSV/items and reconcile holdings before proposing, or inventory the transactions whose NAV can be backfilled; returns a report only, never writing the ledger, calling the network, or creating proposals
- **MCP adapter** — Optional stdio bridge (`python -m zfundpilot.mcp_server`) for Claude Desktop / Cursor within scope boundaries; authentication, scopes, and rate limits reuse the HTTP entry point
- **Auditable boundary** — Auth success/failure, rate limiting, issuance, and revocation are audited (token prefix only); rate limiting is per token + endpoint, and HTTPS is required for remote access. Every response carries `X-Request-ID`, and errors include a stable `error.code` plus `retryable`. See [docs/AGENT_API_EN.md](docs/AGENT_API_EN.md) for endpoints, examples, and setup

> **Boundary**: ZFundPilot is a personal fund analysis and risk-management tool. It **never auto-trades, never connects to a broker for order placement, and never predicts prices**. The agent may read data, maintain the watchlist, refresh NAV, or — when authorized — record trades the user **already completed on an external platform**. Trusted direct record is a **pre-authorization** the administrator granted to a token; it is not proof that the server verified human confirmation in this conversation, and it is not a recommendation to trade.

**Planned (not shipped, not a commitment)**

- **P3 Phase 3** — Turn action-list items into pending proposals (human web approval, no trading instructions); valuation-timing linkage (temperature-band change alerts + historical backtest reference for "buy more when undervalued / less when overvalued", no predictions, no auto-adjustment); off-site notifications (webhook/email) evaluated last, minimal-disclosure and off by default (the explainable action list and unified notification center have shipped)

### Security & Customization

- **Password Auth** — Username + password login, HMAC-signed token, bcrypt password hashing, login rate limiting
- **API Key Encryption** — AI API key encrypted at rest (Fernet AES-128-CBC + HMAC-SHA256); the master key `data/secret.key` is mode 0o600. Encryption protects against reading a single config file, not against reading the entire `data/` directory — restrict directory permissions accordingly. Remote AI endpoints must use HTTPS; plain HTTP is only allowed for loopback addresses
- **Audit Log** — Sensitive operations logged, viewable in Settings
- **Language Switch** — Full UI supports Chinese/English toggle, switch from sidebar, data format (¥/$) adapts automatically
- **Color Theme Switch** — Toggle between "Green-up/Red-down (International)" and "Red-up/Green-down (A-share)"
- **Dark Mode** — light/dark/system three-way toggle, defaults to system preference
- **Responsive & Accessible** — Optimized down to 320px; positions and transaction logs use mobile card layouts, tabs and filter bars wrap without clipping; includes PWA safe areas, keyboard focus, accessible control names, high-contrast semantic colors, and sign-plus-color P&L cues
- **Channel Color Customization** — Preset palette + custom color picker, synced server-side
- **Custom Keyword Mapping** — Sector/type classification rules are user-editable, synced across devices

## Usage Guide

1. **Transactions** → Enter fund code, auto-fill info, select action type and channel, save
2. **NAV Update** → Click "Update All NAV" to fetch historical data, or enable auto-scheduler
3. **Portfolio & Analysis** → View positions, return curves, risk metrics, and structural advice
4. **AI Assistant** → Configure API to chat for advice or have AI enter trades for you

> Buy: enter amount (NAV auto-filled, shares auto-calculated). Sell: enter shares (amount auto-calculated). Dividend: enter amount. Reinvest: enter shares + NAV.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite + TypeScript + Tailwind + shadcn/ui |
| Backend | FastAPI + SQLite + Pandas |
| Data Source | AkShare + Tiantian Fund |
| AI | OpenAI-compatible API (Zhipu / Kimi / Qwen / DeepSeek) |
| Deployment | Docker / Uvicorn |

## Project Structure

<details>
<summary>Click to expand</summary>

```text
ZFundPilot/
├── pyproject.toml        # Package config, dependencies, Ruff/Pytest config
├── Dockerfile            # Multi-stage Docker image build (TZ=Asia/Shanghai built-in)
├── docker-compose.yml    # Docker deployment
├── .github/workflows/    # GitHub Actions CI/CD
│   └── ci.yml            #   ruff → pytest → tsc → build
├── src/zfundpilot/       # Python package
│   ├── __init__.py
│   ├── config.py         # Global config, channels, risk thresholds, auth/AI config
│   ├── models.py         # Data structures (Fund / Transaction / Position)
│   ├── db.py             # SQLite database operations
│   ├── fetch_fund.py     # NAV fetching + name/type/sector + fee lookup + holdings/ranking/profile/industry
│   ├── fetch_estimate.py # Real-time fund estimate (AkShare)
│   ├── fetch_macro.py    # Macro wealth waterlines (CPI price level + M2 stock)
│   ├── fetch_dividend.py # Fund dividend detection (Tiantian Fund)
│   ├── compare.py        # Fund comparison (returns/risk/correlation)
│   ├── fund_filter.py    # Fund filter (full market universe + metrics enrichment + index tagging)
│   ├── sparkline.py      # Screener mini sparklines (normalized 250-day NAV)
│   ├── valuation.py      # Index valuation (Jiucaishuo primary + Legulegu fallback, PE/PB percentiles + temperature)
│   ├── analysis.py       # Transaction aggregation, return calculation, curve, industry exposure
│   ├── returns.py        # XIRR annualized return (cash-flow bisection + cashflow builder)
│   ├── risk.py           # Risk analysis (drawdown/volatility/concentration)
│   ├── health.py         # Portfolio health check (4-dimension scoring: allocation/risk/liquidity/return)
│   ├── rebalance.py      # Portfolio rebalancing advice
│   ├── backtest.py       # DCA backtest
│   ├── auto_invest.py    # Auto-invest plan execution
│   ├── crypto.py         # Field encryption (Fernet)
│   ├── backup_service.py # Backup format v2, preflight, transactional restore
│   ├── data_io.py        # CSV import/export (backup compatibility wrapper)
│   ├── transaction_service.py # Agent trusted direct write (F0)
│   ├── proposal_service.py    # Ledger/plan/alert operation proposals (create + web confirm + execute)
│   ├── watchlist_service.py   # Watchlist write service (controlled)
│   ├── refresh_service.py     # Job service: data refresh + DCA backtest
│   ├── nav_update_state.py    # Shared NAV update state
│   ├── notification_service.py # Unified in-app notification center (best-effort writes)
│   ├── agent_tokens.py        # Agent access tokens (scopes / rate limit / idempotency)
│   ├── us_calendar.py         # US (NYSE) trading calendar
│   ├── ak_compat.py      # akshare cross-version compat layer + process-wide V8 serialization
│   ├── api_errors.py     # Request ID + unified error envelope
│   ├── mcp_server.py     # MCP adapter layer (stdio, 36 tools)
│   ├── api.py            # FastAPI REST API (140+ routes + auth middleware)
│   ├── ai.py             # AI advisor chat (portfolio context + web search)
│   └── scheduler.py      # APScheduler NAV update + auto-invest + dividend check + TP/SL check
├── tests/                # Pytest test suite (1514 tests)
│   ├── conftest.py       #   Shared fixtures
│   └── test_*.py         #   65 test modules
├── data/
│   ├── fund.db           # SQLite database (auto-generated)
│   ├── auth.json         # Password hash / token secret (auto-generated)
│   ├── ai_config.json    # AI model config (auto-generated)
│   └── sector_map.json   # Fund code → sector mapping (auto-maintained)
├── frontend/             # React + Vite + TypeScript + Tailwind + shadcn/ui
│   ├── src/
│   │   ├── pages/        # 18 pages
│   │   ├── components/   # Layout + shadcn/ui + business components
│   │   ├── i18n/         # LanguageContext + zh.ts + en.ts translation files
│   │   ├── api/          # Typed API client + streamChat (SSE)
│   │   └── lib/          # Utilities (format/actionLabels/rangeLabels lang-aware)
│   └── dist/             # Build output (production mode)
├── assets/readme/        # README visual assets
└── .env.example           # Environment variable template
```

</details>

## Environment Variables

<details>
<summary>Click to expand</summary>

| Variable | Default | Description |
|----------|---------|-------------|
| `ZFUNDPILOT_USERNAME` | `admin` | Used only on first launch for login username |
| `ZFUNDPILOT_PASSWORD` | empty | Used only on first launch for password hash (bcrypt) |
| `ZFUNDPILOT_SECRET` | auto-generated | Used only on first launch for token signing key |
| `ZFUNDPILOT_NAV_CRON` | `0 21 * * 1-5` | Cron expression for scheduled NAV updates |
| `ZFUNDPILOT_HOME` | project root | Location of the `data/` directory |
| `ZFUNDPILOT_TRUSTED_PROXIES` | empty | Trusted proxy CIDRs (only needed behind Nginx/Caddy) |
| `CONTAINER_NAME` | `zfundpilot` | Docker container name. Set a different value per instance for multi-instance deployments (see DEPLOY.md) |

</details>

## Security

<details>
<summary>Click to expand</summary>

| Measure | Description |
|---------|-------------|
| Password Hashing | bcrypt (cost=12), backward-compatible with SHA-256, auto-upgraded on login |
| Login Rate Limiting | 5 failed attempts within 5 min → 15 min lockout |
| Token Auth | HMAC-SHA256 signed tokens, 7-day expiry, invalidated on password change |
| Agent Token | High-entropy random string, SHA-256 digest only, default-deny scope allowlist, revocable + expiring |
| Error Sanitization | Upstream AI errors logged server-side, never exposed to client |
| Trusted Proxy | `ZFUNDPILOT_TRUSTED_PROXIES` controls X-Forwarded-For trust. Empty by default |

- **IP-only / LAN**: Set a password. Default config is safe
- **Domain + HTTPS**: Use Caddy for automatic TLS. Configure `TRUSTED_PROXIES` for correct client IP
- **Agent tokens**: Pass them only via `Authorization: Bearer` — never in URLs, browser storage, or model prompts; use HTTPS for any remote access

</details>

## CSV Column Reference (Transactions)

<details>
<summary>Click to expand</summary>

| Column | Description | Required |
|--------|-------------|----------|
| fund_code | Fund code | ✅ |
| action | buy/sell/dividend/reinvest (also accepts Chinese) | ✅ |
| date | Trade date YYYY-MM-DD | ✅ |
| amount | Trade amount | Required for buy/dividend |
| shares | Trade shares | Required for sell/reinvest |
| nav | NAV at trade | Auto-filled if two of three provided |
| fee | Transaction fee | |
| channel | Channel | |
| note | Note | |

Any two of `amount` / `shares` / `nav` can be provided; the third is auto-calculated. Chinese headers supported.

</details>

## Risk Thresholds

<details>
<summary>Click to expand</summary>

| Metric | Default Threshold |
|--------|-------------------|
| Single fund weight (high / very high) | 20% / 40% |
| Minimum bond allocation | 10% |
| QDII overseas exposure | 30% |
| Equity overweight | 70% |
| High-risk drawdown | -15% |
| High volatility | 25% |

Default thresholds defined in `config.py` under `RiskThresholds`, adjustable as needed.

</details>

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Contributing

Welcome to submit [Issues](https://github.com/Euzohn/ZFundPilot/issues) for bugs or feature requests, and [Pull Requests](https://github.com/Euzohn/ZFundPilot/pulls) to help improve the project.

**Contact**: [Zongid@outlook.com](mailto:Zongid@outlook.com)

## License

MIT License © 2025 Euzohn

See [NOTICE.md](./NOTICE.md) for data source attribution and compliance terms.

---

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=Euzohn/ZFundPilot&type=Date)](https://star-history.com/#Euzohn/ZFundPilot&Date)
