import type {
  Advice,
  AuditLog,
  AuditRetentionConfig,
  AutoInvestPlan,
  BacktestResult,
  ChannelPnLPoint,
  CompareResponse,
  CurvePoint,
  BenchmarkPoint,
  DistributionItem,
  DividendAlert,
  DividendEvent,
  EstimateSummary,
  FundEstimate,
  FundMeta,
  FilterResponse,
  LatestNav,
  NavUpdateStatus,
  NotificationListResponse,
  PortfolioSummary,
  Position,
  RiskReport,
  Transaction,
  ConversionCreate,
  CSVParseResult,
  WatchlistItem,
  DeletedWatchlistItem,
  WatchlistWriteResult,
  AIUsageStats,
  AIUsageDaily,
  FeeRatesResponse,
  CalcFeeResponse,
  FundHoldings,
  FundRanking,
  FundProfile,
  FundXirr,
  HealthReport,
  KeywordMaps,
  SchedulerStatus,
  SparklinesResponse,
  IndexValuationListResponse,
  ValuationHistoryResponse,
  TrackedFundsResponse,
  TpSlConfig,
  VisionConfig,
  ParseScreenshotResult,
  ReconcileResponse,
  IndustryExposure,
  FundIndustryAllocation,
  AgentTokenInfo,
  AgentTokenListResponse,
  AgentTokenCreateResponse,
  AgentWriteSettings,
  BackupPreview,
  BackupRestoreResult,
  ProposalActionResult,
  ProposalCountResponse,
  ProposalListResponse,
} from "./types"
import { getToken, clearToken } from "@/lib/auth"
import { getCurrentLang } from "@/i18n/LanguageContext"

const BASE = "/api"

const ERR_401 = { zh: "未登录或登录已过期", en: "Not authenticated or session expired" }

// 每次用户动作生成一个幂等键；同一次操作的网络重试应复用同一个键。
function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

// 解析后端错误体（FastAPI {"detail": ...} 或 {"error": {message, code}}），
// 返回附带 status/body/code 的 Error，供各请求路径统一复用。
async function apiErrorFromResponse(res: Response): Promise<Error & { code?: string; status?: number; body?: unknown }> {
  const text = await res.text().catch(() => res.statusText)
  let msg = text || `${res.status}`
  let code: string | undefined
  let body: unknown
  try {
    const j = JSON.parse(text)
    body = j
    const apiError = j?.error
    const detail = j?.detail
    if (apiError && typeof apiError === "object") {
      if (typeof apiError.message === "string") msg = apiError.message
      if (typeof apiError.code === "string") code = apiError.code
    } else if (detail) {
      if (typeof detail === "string") msg = detail
      else if (Array.isArray(detail)) {
        // FastAPI 422 校验错误 detail 为数组：拼接各条 msg，避免把原始 JSON 甩给用户
        const msgs = detail
          .map((d) => (d && typeof d.msg === "string" ? d.msg : ""))
          .filter(Boolean)
        msg = msgs.length ? msgs.join("; ") : JSON.stringify(detail)
      }
      else if (typeof detail.message === "string") msg = detail.message
      else msg = JSON.stringify(detail)
      if (typeof detail?.code === "string") code = detail.code
    }
    if (!code && typeof j?.code === "string") code = j.code
  } catch { /* not json */ }
  const err = new Error(msg) as Error & { code?: string; status?: number; body?: unknown }
  err.code = code
  err.status = res.status
  err.body = body
  return err
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers["Authorization"] = `Bearer ${token}`

  const res = await fetch(`${BASE}${url}`, {
    ...options,
    headers: { ...headers, ...options?.headers },
  })

  // 登录接口的 401 表示用户名/密码错误，交给登录页展示错误文案，不触发全局重新登录
  if (res.status === 401 && url !== "/auth/login") {
    clearToken()
    window.location.reload()
    throw new Error(ERR_401[getCurrentLang()])
  }
  if (!res.ok) throw await apiErrorFromResponse(res)
  return res.json()
}

async function downloadWithAuth(url: string, filename: string) {
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers["Authorization"] = `Bearer ${token}`
  const res = await fetch(`${BASE}${url}`, { headers })
  if (res.status === 401) {
    clearToken()
    window.location.reload()
    throw new Error(ERR_401[getCurrentLang()])
  }
  if (!res.ok) throw await apiErrorFromResponse(res)
  const blob = await res.blob()
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

async function uploadWithAuth<T>(url: string, form: FormData): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers["Authorization"] = `Bearer ${token}`
  const res = await fetch(`${BASE}${url}`, { method: "POST", body: form, headers })
  if (res.status === 401) {
    clearToken()
    window.location.reload()
    throw new Error(ERR_401[getCurrentLang()])
  }
  // 统一复用 apiErrorFromResponse：与 request/download 一致地解析 error/detail/code，
  // 并附带 status/body（此前内联解析丢失 code/status，422 数组 detail 处理也不一致）
  if (!res.ok) throw await apiErrorFromResponse(res)
  return res.json()
}

export const api = {
  // Auth
  getAuthStatus: () => request<{ required: boolean; version: string }>("/auth/status"),
  getMe: () => request<{ username: string }>("/auth/me"),
  login: (username: string, password: string) =>
    request<{ ok: boolean; token: string; message: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  setupAuth: (username: string, password: string) =>
    request<{ ok: boolean; message: string }>("/auth/setup", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean; message: string }>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    }),
  changeUsername: (currentPassword: string, newUsername: string) =>
    request<{ ok: boolean; message: string }>("/auth/change-username", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_username: newUsername }),
    }),

  // Agent Tokens
  getAgentTokens: () => request<AgentTokenListResponse>("/agent/tokens"),
  createAgentToken: (name: string, scopes: string[], expiresInDays: number | null) =>
    request<AgentTokenCreateResponse>("/agent/tokens", {
      method: "POST",
      body: JSON.stringify({ name, scopes, expires_in_days: expiresInDays }),
    }),
  revokeAgentToken: (id: number) =>
    request<{ ok: boolean; already_revoked: boolean; token_info: AgentTokenInfo }>(
      `/agent/tokens/${id}`, { method: "DELETE" }),

  // Agent Write Switch
  getAgentWriteSettings: () =>
    request<AgentWriteSettings>("/settings/agent-write"),
  updateAgentWriteSettings: (enabled: boolean, password = "") =>
    request<{ ok: boolean } & AgentWriteSettings>("/settings/agent-write", {
      method: "PUT",
      body: JSON.stringify({ enabled, password }),
    }),

  // AI Config
  getAIConfig: () =>
    request<{ base_url: string; model: string; has_key: boolean; web_search: boolean; custom_prompt: string }>("/settings/ai"),
  updateAIConfig: (base_url: string, api_key: string, model: string, web_search: boolean, custom_prompt: string = "") =>
    request<{ ok: boolean }>("/settings/ai", {
      method: "PUT",
      body: JSON.stringify({ base_url, api_key, model, web_search, custom_prompt }),
    }),

  // AI Usage
  getAIUsage: () => request<AIUsageStats>("/ai/usage"),

  // AI System Prompt (build once per conversation, reuse)
  getSystemPrompt: (includeContext?: boolean) =>
    request<{ system_prompt: string }>(`/ai/system-prompt?include_context=${includeContext ?? true}`),

  // AI Connection Test
  testAIConnection: (base_url: string, api_key: string, model: string, web_search: boolean) =>
    request<{ ok: boolean; provider?: string; model?: string; has_search?: boolean; error?: string }>("/ai/test", {
      method: "POST",
      body: JSON.stringify({ base_url, api_key, model, web_search }),
    }),

  // Vision Model Config
  getVisionConfig: () =>
    request<VisionConfig>("/settings/vision"),
  updateVisionConfig: (base_url: string, api_key: string, model: string) =>
    request<{ ok: boolean }>("/settings/vision", {
      method: "PUT",
      body: JSON.stringify({ base_url, api_key, model }),
    }),
  testVision: () =>
    request<{ ok: boolean; model?: string; error?: string }>("/ai/vision-test", { method: "POST" }),

  // AI Usage Daily (for sparkline)
  getAIUsageDaily: (days = 7) => request<AIUsageDaily[]>(`/ai/usage/daily?days=${days}`),

  // AI Chat (SSE streaming — bypasses standard request() wrapper)
  streamChat: async (
    messages: { role: string; content: string }[],
    sentAt: string,
    onChunk: (data: { content?: string; status?: string; error?: string; done?: boolean; usage?: { prompt: number; completion: number; total: number } }) => void,
  ) => {
    const token = getToken()
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (token) headers["Authorization"] = `Bearer ${token}`

    const res = await fetch(`${BASE}/ai/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages, sent_at: sentAt }),
    })

    if (res.status === 401) {
      clearToken()
      window.location.reload()
      throw new Error(ERR_401[getCurrentLang()])
    }
    if (!res.ok) {
      throw await apiErrorFromResponse(res)
    }

    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ""

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      const lines = buffer.split("\n")
      buffer = lines.pop() || ""

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const data = line.slice(6).trim()
          if (data === "[DONE]") return
          try {
            onChunk(JSON.parse(data))
          } catch { /* skip malformed */ }
        }
      }
    }
  },

  // Summary
  getSummary: () => request<PortfolioSummary>("/summary"),
  getDistribution: (field: string) =>
    request<DistributionItem[]>(`/distribution/${field}`),
  getIndustryExposure: () =>
    request<IndustryExposure>("/portfolio/industry-exposure"),

  // Positions
  getPositions: (includeClosed = false) =>
    request<Position[]>(`/positions?include_closed=${includeClosed}`),

  // Transactions
  getTransactions: () => request<Transaction[]>("/transactions"),
  getTransactionsByFund: (code: string) =>
    request<Transaction[]>(`/transactions?fund_code=${encodeURIComponent(code)}`),
  addTransaction: (tx: Transaction) =>
    request<{ id: number }>("/transactions", {
      method: "POST",
      body: JSON.stringify(tx),
    }),
  deleteTransaction: (id: number) =>
    request<{ ok: boolean }>(`/transactions/${id}`, { method: "DELETE" }),
  updateTransaction: (id: number, tx: Transaction) =>
    request<{ ok: boolean }>(`/transactions/${id}`, {
      method: "PUT",
      body: JSON.stringify(tx),
    }),
  deleteAllTransactions: () =>
    request<{ ok: boolean }>("/transactions", { method: "DELETE" }),
  addConversion: (body: ConversionCreate) =>
    request<{ from_id: number; to_id: number }>(
      "/conversions",
      { method: "POST", body: JSON.stringify(body) },
    ),

  // Funds
  getFunds: () => request<FundMeta[]>("/funds"),
  getFund: (code: string) => request<FundMeta>(`/funds/${encodeURIComponent(code)}`),
  fetchFundMeta: (code: string) =>
    request<FundMeta>(`/funds/${encodeURIComponent(code)}/fetch`, { method: "POST" }),

  // Fee rates
  getFundFeeRates: (code: string) =>
    request<FeeRatesResponse>(`/funds/${encodeURIComponent(code)}/fee-rates`),
  getFundHoldings: (code: string) =>
    request<FundHoldings>(`/funds/${encodeURIComponent(code)}/holdings`),
  getFundIndustryAllocation: (code: string) =>
    request<FundIndustryAllocation>(`/funds/${encodeURIComponent(code)}/industry-allocation`),
  getFundRanking: (code: string) =>
    request<FundRanking>(`/funds/${encodeURIComponent(code)}/ranking`),
  getFundProfile: (code: string) =>
    request<FundProfile>(`/funds/${encodeURIComponent(code)}/profile`),
  getFundXirr: (code: string) =>
    request<FundXirr>(`/funds/${encodeURIComponent(code)}/xirr`),
  calcFundFee: (code: string, params: { action: string; amount?: number; shares?: number; date?: string }) => {
    const q = new URLSearchParams()
    q.set("action", params.action)
    if (params.amount != null) q.set("amount", String(params.amount))
    if (params.shares != null) q.set("shares", String(params.shares))
    if (params.date) q.set("date", params.date)
    return request<CalcFeeResponse>(`/funds/${encodeURIComponent(code)}/calc-fee?${q.toString()}`)
  },

  // NAV
  updateNav: () => request<{ ok: boolean; message: string; total: number }>("/nav/update", { method: "POST" }),
  getNavUpdateStatus: () => request<NavUpdateStatus>("/nav/update/status"),
  getLatestNavs: () => request<LatestNav[]>("/nav/latest"),
  getNavHistory: (code: string) =>
    request<{ fund_code: string; date: string; nav: number; accumulated_nav: number | null; source: string }[]>(`/nav/${encodeURIComponent(code)}`),
  getNavForDate: (code: string, date: string) =>
    request<{ date: string; nav: number }[]>(`/nav/${encodeURIComponent(code)}?date=${date}`),

  // Portfolio curve
  getPortfolioCurve: () => request<CurvePoint[]>("/portfolio/curve"),
  getPortfolioBenchmark: (indices: string[]) =>
    request<BenchmarkPoint[]>(`/portfolio/benchmark?indices=${indices.join(",")}`),
  getChannelPnl: () => request<ChannelPnLPoint[]>("/portfolio/channel-pnl"),

  // Risk & Rebalance
  getRiskReport: () => request<RiskReport>("/risk"),
  getRebalanceAdvice: () => request<Advice[]>("/rebalance"),
  getHealthReport: () => request<HealthReport>("/portfolio/health"),

  // CSV
  downloadTemplate: () => downloadWithAuth("/csv/template", "transactions_template.csv"),
  exportCsv: () => {
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`
    return downloadWithAuth("/csv/export", `transactions_${ts}.csv`)
  },
  exportZip: () => {
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    return downloadWithAuth("/export/zip", `zfundpilot_backup_${ts}.zip`)
  },
  preflightBackup: (file: File) => {
    const form = new FormData()
    form.append("file", file)
    return uploadWithAuth<BackupPreview>("/backup/preflight", form)
  },
  restoreBackup: (file: File, confirmation: string) => {
    const form = new FormData()
    form.append("file", file)
    form.append("confirmation", confirmation)
    return uploadWithAuth<BackupRestoreResult>("/backup/restore", form)
  },
  parseCsv: async (file: File): Promise<CSVParseResult> => {
    const form = new FormData()
    form.append("file", file)
    const token = getToken()
    const headers: Record<string, string> = {}
    if (token) headers["Authorization"] = `Bearer ${token}`
    const res = await fetch(`${BASE}/csv/parse`, { method: "POST", body: form, headers })
    if (res.status === 401) {
      clearToken()
      window.location.reload()
      throw new Error(ERR_401[getCurrentLang()])
    }
    if (!res.ok) throw await apiErrorFromResponse(res)
    return res.json()
  },
  resetSectors: () => request<{ reset: number }>("/sectors/reset", { method: "POST" }),

  confirmImport: (transactions: Transaction[], clearExisting: boolean, fetchMeta: boolean) =>
    request<{ imported: number }>("/csv/import", {
      method: "POST",
      body: JSON.stringify({
        transactions,
        clear_existing: clearExisting,
        fetch_meta: fetchMeta,
      }),
    }),

  // Screenshot Import (vision model)
  parseScreenshot: async (file: File | Blob, mode: 'transactions' | 'holdings', channelHint: string = '', userHint: string = ''): Promise<ParseScreenshotResult> => {
    const form = new FormData()
    form.append("file", file)
    const token = getToken()
    const headers: Record<string, string> = {}
    if (token) headers["Authorization"] = `Bearer ${token}`
    const params = new URLSearchParams({ mode, channel_hint: channelHint, user_hint: userHint })
    const res = await fetch(`${BASE}/ai/parse-screenshot?${params}`, {
      method: "POST",
      body: form,
      headers,
    })
    if (res.status === 401) {
      clearToken()
      window.location.reload()
      throw new Error(ERR_401[getCurrentLang()])
    }
    if (!res.ok) throw await apiErrorFromResponse(res)
    return res.json()
  },

  reconcileHoldings: (items: { fund_code: string; shares: number | null; market_value: number | null }[], channel: string) =>
    request<ReconcileResponse>("/ai/reconcile", {
      method: "POST",
      body: JSON.stringify({ items, channel }),
    }),

  // Preferences
  getPreferences: () => request<Record<string, string>>("/preferences"),
  savePreferences: (body: { channels?: string; channel_colors?: string; color_theme?: string }) =>
    request<{ ok: boolean }>("/preferences", {
      method: "PUT",
      body: JSON.stringify({
        channels: body.channels ?? "",
        channel_colors: body.channel_colors ?? "",
        color_theme: body.color_theme ?? "",
      }),
    }),

  // Keyword maps
  getKeywordMaps: () => request<KeywordMaps>("/keyword-maps"),
  saveKeywordMaps: (type_custom: string, sector_custom: string) =>
    request<{ ok: boolean }>("/keyword-maps", {
      method: "PUT",
      body: JSON.stringify({ type_custom, sector_custom }),
    }),

  // Scheduler
  getSchedulerStatus: () => request<SchedulerStatus>("/scheduler/status"),
  toggleScheduler: (enabled: boolean) =>
    request<SchedulerStatus>("/scheduler/toggle", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  setSchedulerCron: (cron: string) =>
    request<SchedulerStatus>("/scheduler/cron", {
      method: "PUT",
      body: JSON.stringify({ cron }),
    }),

  // Estimate (real-time fundgz)
  getEstimate: () => request<EstimateSummary>("/estimate"),
  getFundEstimate: (code: string) =>
    request<FundEstimate>(`/funds/${encodeURIComponent(code)}/estimate`),

  // Audit log（支持动作/用户/时间范围过滤与偏移分页）
  getAuditLogs: (params: {
    limit?: number
    offset?: number
    action?: string
    username?: string
    from?: string
    to?: string
  } = {}) => {
    const query = new URLSearchParams()
    query.set("limit", String(params.limit ?? 100))
    if (params.offset) query.set("offset", String(params.offset))
    if (params.action) query.set("action", params.action)
    if (params.username) query.set("username", params.username)
    if (params.from) query.set("from", params.from)
    if (params.to) query.set("to", params.to)
    return request<AuditLog[]>(`/audit?${query.toString()}`)
  },
  getAuditRetention: () =>
    request<AuditRetentionConfig>("/settings/audit-retention"),
  updateAuditRetention: (retention_days: number) =>
    request<AuditRetentionConfig>("/settings/audit-retention", {
      method: "PUT",
      body: JSON.stringify({ retention_days }),
    }),

  // Fund filter
  filterFunds: ({ signal, ...params }: { types?: string[]; sectors?: string[]; keyword?: string; limit?: number; offset?: number; with_metrics?: boolean; signal?: AbortSignal }) =>
    request<FilterResponse>("/funds/filter", {
      method: "POST",
      body: JSON.stringify(params),
      signal,
    }),

  // Fund sparklines（选基列表迷你走势，≤50 只）
  getSparklines: (codes: string[]) =>
    request<SparklinesResponse>(`/funds/sparklines?codes=${encodeURIComponent(codes.join(","))}`),

  // Index valuation（宽基指数估值，TTL 24h；refresh=true 强制刷新）
  getIndexValuations: (refresh = false) =>
    request<IndexValuationListResponse>(`/valuation/indices${refresh ? "?refresh=1" : ""}`),
  getIndexValuationHistory: (code: string, window?: string) =>
    request<ValuationHistoryResponse>(
      `/valuation/indices/${encodeURIComponent(code)}/history${window ? `?window=${encodeURIComponent(window)}` : ""}`,
    ),
  getIndexValuationFunds: (code: string, limit = 20) =>
    request<TrackedFundsResponse>(`/valuation/indices/${encodeURIComponent(code)}/funds?limit=${limit}`),

  // Fund compare
  compareFunds: (codes: string[]) =>
    request<CompareResponse>("/funds/compare", {
      method: "POST",
      body: JSON.stringify({ codes }),
    }),

  // DCA backtest
  runDcaBacktest: (params: {
    fund_codes: string[]
    start_date: string
    end_date: string
    amount_per_period: number
    cadence: string
    include_lumpsum: boolean
  }) =>
    request<{ results: BacktestResult[]; ok: boolean; message: string }>("/backtest/dca", {
      method: "POST",
      body: JSON.stringify(params),
    }),

  // Auto invest plans
  getAutoInvestPlans: () => request<AutoInvestPlan[]>("/auto-invest/plans"),
  createAutoInvestPlan: (plan: {
    fund_code: string
    amount: number
    cadence: string
    day_of_week?: number | null
    day_of_month?: number | null
    channel?: string
    note?: string
    fee_mode?: 'auto' | 'free'
  }) => request<{ id: number }>("/auto-invest/plans", {
    method: "POST",
    body: JSON.stringify(plan),
  }),
  updateAutoInvestPlan: (id: number, plan: {
    fund_code: string
    amount: number
    cadence: string
    day_of_week?: number | null
    day_of_month?: number | null
    channel?: string
    note?: string
    fee_mode?: 'auto' | 'free'
  }) => request<{ ok: boolean }>(`/auto-invest/plans/${id}`, {
    method: "PUT",
    body: JSON.stringify(plan),
  }),
  deleteAutoInvestPlan: (id: number) =>
    request<{ ok: boolean }>(`/auto-invest/plans/${id}`, { method: "DELETE" }),
  toggleAutoInvestPlan: (id: number, enabled: boolean) =>
    request<{ ok: boolean }>(`/auto-invest/plans/${id}/toggle`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  executeAutoInvestPlan: (id: number) =>
    request<{ ok: boolean; tx_id?: number; warnings?: string[] }>(`/auto-invest/plans/${id}/execute`, {
      method: "POST",
    }),

  // Watchlist
  getWatchlist: () => request<WatchlistItem[]>("/watchlist"),
  getDeletedWatchlist: () => request<{ items: DeletedWatchlistItem[] }>("/watchlist/deleted"),
  addToWatchlist: (code: string, note?: string, groupName?: string) =>
    request<WatchlistWriteResult>("/watchlist", {
      method: "POST",
      headers: { "Idempotency-Key": newIdempotencyKey() },
      body: JSON.stringify({ code, note: note ?? "", group_name: groupName ?? "" }),
    }),
  updateWatchlistItem: (
    code: string,
    expectedRevision: number,
    patch: { note?: string; group_name?: string },
  ) =>
    request<WatchlistWriteResult>(`/watchlist/${encodeURIComponent(code)}`, {
      method: "PATCH",
      headers: { "Idempotency-Key": newIdempotencyKey() },
      body: JSON.stringify({ expected_revision: expectedRevision, ...patch }),
    }),
  updateWatchlistGroup: (code: string, groupName: string, expectedRevision: number) =>
    request<WatchlistWriteResult>(`/watchlist/${encodeURIComponent(code)}/group`, {
      method: "PUT",
      headers: { "Idempotency-Key": newIdempotencyKey() },
      body: JSON.stringify({ group_name: groupName, expected_revision: expectedRevision }),
    }),
  removeFromWatchlist: (code: string, expectedRevision: number) =>
    request<WatchlistWriteResult>(
      `/watchlist/${encodeURIComponent(code)}?expected_revision=${expectedRevision}`,
      { method: "DELETE", headers: { "Idempotency-Key": newIdempotencyKey() } },
    ),
  restoreWatchlistItem: (code: string, expectedRevision: number) =>
    request<WatchlistWriteResult>(`/watchlist/${encodeURIComponent(code)}/restore`, {
      method: "POST",
      headers: { "Idempotency-Key": newIdempotencyKey() },
      body: JSON.stringify({ expected_revision: expectedRevision }),
    }),

  // 账本提案（Agent 提交，网页管理员审批）
  getProposalCount: () => request<ProposalCountResponse>("/proposals/count"),
  getProposals: (status?: string, limit = 50, offset = 0) =>
    request<ProposalListResponse>(
      `/proposals?limit=${limit}&offset=${offset}${status ? `&status=${encodeURIComponent(status)}` : ""}`,
    ),
  getProposal: (id: number) =>
    request<ProposalActionResult>(`/proposals/${id}`),
  approveProposal: (id: number) =>
    request<ProposalActionResult>(`/proposals/${id}/approve`, { method: "POST" }),
  rejectProposal: (id: number, reason: string) =>
    request<ProposalActionResult>(`/proposals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  // Dividend
  checkDividends: () => request<DividendEvent[]>("/dividends/check"),
  updateDividendMethod: (code: string, method: string) =>
    request<{ ok: boolean }>(`/funds/${encodeURIComponent(code)}/dividend-method`, {
      method: "PUT",
      body: JSON.stringify({ method }),
    }),
  getDividendAlerts: (status?: string) =>
    request<DividendAlert[]>(`/dividends/alerts${status ? `?status=${status}` : ""}`),
  getPendingAlertCount: (type?: string) =>
    request<{ count: number }>(`/alerts/count${type ? `?type=${type}` : ""}`),
  getPendingDividendAlertCount: () =>
    request<{ count: number }>("/dividends/alerts/count"),
  updateDividendAlert: (id: number, status: string, txId?: number) =>
    request<{ ok: boolean }>(`/dividends/alerts/${id}`, {
      method: "PUT",
      body: JSON.stringify({ status, tx_id: txId ?? null }),
    }),
  deleteDividendAlert: (id: number) =>
    request<{ ok: boolean }>(`/dividends/alerts/${id}`, { method: "DELETE" }),
  scanDividends: () =>
    request<{ found: number; new: number; cleaned: number }>("/dividends/scan", { method: "POST" }),
  toggleDividendAutoCheck: (enabled: boolean) =>
    request<SchedulerStatus>("/dividends/auto-check", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),

  // TP/SL Alerts
  getTpSlConfig: () => request<TpSlConfig>("/alerts/config"),
  updateTpSlConfig: (config: Partial<TpSlConfig>) =>
    request<TpSlConfig>("/alerts/config", {
      method: "PUT",
      body: JSON.stringify(config),
    }),
  getTpSlAlerts: (status?: string) =>
    request<DividendAlert[]>(`/alerts?type=tp_sl${status ? `&status=${status}` : ""}`),
  updateAlert: (id: number, status: string) =>
    request<{ ok: boolean }>(`/alerts/${id}`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),

  // 统一站内提醒中心（P3 Phase 2）
  getNotifications: (params?: { status?: string; sourceType?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams()
    if (params?.status) q.set("status", params.status)
    if (params?.sourceType) q.set("source_type", params.sourceType)
    q.set("limit", String(params?.limit ?? 50))
    q.set("offset", String(params?.offset ?? 0))
    return request<NotificationListResponse>(`/notifications?${q.toString()}`)
  },
  getNotificationCount: (status = "unread") =>
    request<{ count: number }>(`/notifications/count?status=${encodeURIComponent(status)}`),
  markNotificationsRead: (ids?: number[]) =>
    request<{ ok: boolean; updated: number }>("/notifications/read", {
      method: "POST",
      body: JSON.stringify(ids ? { ids } : { all: true }),
    }),
  dismissNotifications: (ids?: number[]) =>
    request<{ ok: boolean; updated: number }>("/notifications/dismiss", {
      method: "POST",
      body: JSON.stringify(ids ? { ids } : { all: true }),
    }),
}
