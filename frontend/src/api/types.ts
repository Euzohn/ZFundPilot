export interface Fund {
  fund_code: string
  fund_name: string
  fund_type: string
  sector: string
  tracking_index: string
  dividend_method?: string
  purchase_status?: string
  daily_limit?: number
  min_purchase?: number
  risk_level?: string
}

export interface DividendEvent {
  fund_code: string
  fund_name: string
  record_date: string
  ex_date: string
  per_share: number
  pay_date: string
  held_shares: number
  estimated_amount: number
  dividend_method: string
  channel?: string
}

export interface DividendAlert {
  id: number
  fund_code: string
  fund_name: string
  record_date?: string
  ex_date?: string
  per_share?: number
  pay_date?: string
  held_shares?: number
  estimated_amount?: number
  dividend_method?: string
  channel?: string
  alert_type?: string
  triggered_return?: number
  threshold?: number
  status: "pending" | "confirmed" | "ignored"
  created_at: string
  resolved_at?: string
  tx_id?: number
}

export interface TpSlConfig {
  enabled: string
  take_profit_enabled: string
  stop_loss_enabled: string
  take_profit: string
  stop_loss: string
  reset_ratio: string
}

export interface AuditRetentionConfig {
  retention_days: number
  min_days: number
  max_days: number
  default_days: number
}

export interface Transaction {
  id?: number
  fund_code: string
  action: string
  date: string
  amount: number | null
  shares: number | null
  nav: number | null
  fee: number
  channel: string
  note: string
  is_t1?: boolean
  conversion_id?: string
  source?: string
}

export interface ConversionCreate {
  from_code: string
  to_code: string
  date: string
  from_shares: number
  from_nav?: number | null
  from_fee?: number
  to_amount?: number | null
  to_nav?: number | null
  to_fee?: number
  channel?: string
  note?: string
  is_t1?: boolean
}

export interface Position {
  fund_code: string
  fund_name: string
  fund_type: string
  sector: string
  channel: string
  tracking_index: string
  risk_level: string
  held_shares: number
  total_cost: number
  avg_cost_nav: number | null
  latest_nav: number | null
  latest_date: string | null
  market_value: number
  unrealized_pnl: number
  realized_pnl: number
  return_rate: number | null
  annualized_return: number | null
  weight: number
  buy_count: number
  sell_count: number
  dividend_count: number
  dividend_total: number
  total_pnl: number
  is_open: boolean
}

export interface DataStatus {
  missing_nav_fund_count: number
  stale_nav_fund_count: number
  pending_t1_transaction_count: number
}

export interface PortfolioSummary {
  total_cost: number
  total_value: number
  unrealized_pnl: number
  realized_pnl: number
  total_pnl: number
  total_return: number
  annualized_return: number | null
  total_buy: number
  total_sell: number
  total_dividend: number
  holding_count: number
  max_single_weight: number
  max_single_name: string
  as_of_date: string | null
  daily_pnl: number
  daily_return: number
  week_pnl: number
  week_return: number
  month_pnl: number
  month_return: number
  year_pnl: number
  year_return: number
  data_status?: DataStatus
}

export interface CurvePoint {
  date: string
  total_value: number
  invested_cost: number
  total_return: number
  [key: string]: string | number
}

export interface BenchmarkPoint {
  date: string
  [code: string]: string | number
}

export interface ChannelPnLPoint {
  date: string
  [channel: string]: string | number
}

export interface DistributionItem {
  [key: string]: string | number
  market_value: number
  weight: number
}

export interface RiskReport {
  max_drawdown: number | null
  volatility: number | null
  max_single_weight: number
  max_single_name: string
  hhi: number
  equity_weight: number
  bond_weight: number
  qdii_weight: number
  flags: RiskFlag[]
}

export interface RiskFlag {
  level: string
  code: string
  params: Record<string, unknown>
  title: string
  detail: string
}

export interface AdviceEvidence {
  metric: string
  value: number
  threshold: number | null
  params: Record<string, unknown>
}

export interface AdvicePositionRef {
  fund_code: string
  name: string
  channel: string
  weight: number
}

export interface AdviceSimulation {
  rule: string
  params: Record<string, unknown>
  before: Record<string, number>
  after: Record<string, number>
}

export interface AdviceRisk {
  code: string
  params: Record<string, unknown>
}

export interface Advice {
  code: string
  params: Record<string, unknown>
  category: string
  text: string
  // P3 Phase 1：四段可解释结构（旧响应可能缺失，按可选处理）
  evidence?: AdviceEvidence[]
  positions?: AdvicePositionRef[]
  simulation?: AdviceSimulation | null
  risks?: AdviceRisk[]
}

export interface HealthDimension {
  name: string
  score: number
  status: string
  metrics: Record<string, unknown>
}

export interface HealthReport {
  overall_score: number
  overall_tier: string
  dimensions: HealthDimension[]
  stable_weight: number
  volatile_weight: number
  risk_report: RiskReport
  advice: Advice[]
  summary: PortfolioSummary
}

export interface FetchResult {
  fund_code: string
  ok: boolean
  written: number
  message: string
  code: string
  latest_date: string | null
  latest_nav: number | null
}

export interface NavUpdateStatus {
  running: boolean
  total: number
  done: number
  current: string
  phase: string
  results: FetchResult[]
  error: string
}

export interface FundMeta {
  fund_code: string
  fund_name: string
  fund_type: string
  sector: string
  tracking_index: string
  dividend_method?: string
  ok: boolean
  message: string
}

export interface LatestNav {
  fund_code: string
  fund_name: string
  fund_type: string
  sector: string
  date: string | null
  nav: number | null
}

export interface CSVParseResult {
  transactions: Transaction[]
  errors: string[]
}

export interface AIUsageRow {
  id: number
  created_at: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  turns: number
}

export interface AIUsageStats {
  today: number
  total: number
  recent: AIUsageRow[]
}

export interface AIUsageDaily {
  date: string
  tokens: number
}

// ── 费率 ──
export interface PurchaseTier {
  min_amount: number
  max_amount: number | null
  rate: number
  is_fixed: boolean
  fixed_fee: number
  label: string
}

export interface RedemptionTier {
  min_days: number
  max_days: number | null
  rate: number
}

export interface FeeRatesResponse {
  ok: boolean
  fund_code: string
  message: string
  purchase: PurchaseTier[]
  redemption: RedemptionTier[]
  management_fee: number | null
  custodian_fee: number | null
  sales_fee: number | null
}

export interface CalcFeeResponse {
  fee: number
  rate: number
  label: string
  code: string
  amount: number
  nav: number | null
  lots: FeeLot[] | null
}

export interface FeeLot {
  buy_date: string
  buy_shares: number
  used_shares: number
  days_held: number
  rate: number
  fee: number
}

// ── 基金持仓 ──
export interface Holding {
  stock_code: string
  stock_name: string
  weight: number           // 占净值比例（小数，0.05 = 5%）
  shares: number           // 持股数（万股）
  market_value: number     // 持仓市值（万元）
  quarter: string          // 报告期
}

export interface FundHoldings {
  ok: boolean
  fund_code: string
  message: string
  code: string
  holdings: Holding[]
  stock_ratio: number
  bond_ratio: number
  cash_ratio: number
  other_ratio: number
  quarter: string
}

// ── 基金行业配置（证监会分类）──
export interface IndustryAllocation {
  industry: string          // 行业类别，如 "制造业" / "金融业"
  weight: number            // 占净值比例（小数）
  market_value: number      // 市值（万元）
  quarter: string           // 截止时间
}

export interface FundIndustryAllocation {
  ok: boolean
  fund_code: string
  message: string
  code: string
  allocations: IndustryAllocation[]
  quarter: string
  stock_ratio: number
}

// ── 组合行业敞口（基金穿透聚合）──
export interface IndustryFundContribution {
  fund_code: string
  fund_name: string
  market_value: number      // 该基金对该行业的贡献市值（元）
}

export interface IndustryExposureItem {
  industry: string
  market_value: number      // 加权市值（元）
  weight: number            // 占组合总市值比（小数）
  funds_count: number       // 贡献基金数
  fund_codes: string[]      // 贡献基金代码
  funds: IndustryFundContribution[]   // 贡献基金明细
}

export interface FundMissingData {
  fund_code: string
  fund_name: string
  fund_type: string
  market_value: number
  reason: string            // no_data / parse_error
  is_equity: boolean        // 是否权益类
}

export interface IndustryExposure {
  items: IndustryExposureItem[]
  total_market_value: number
  penetrated_market_value: number
  unpenetrated_market_value: number
  funds_count: number
  funds_with_data: number
  quarter: string
  funds_missing: FundMissingData[]
  equity_total_market_value: number
  equity_penetrated_market_value: number
  ok: boolean
  message: string
}

// ── 同类排名走势 ──
export interface RankingPoint {
  date: string
  percentile: number          // 排名百分位（0-100，越低越好）
}

export interface FundRanking {
  ok: boolean
  fund_code: string
  message: string
  code: string
  points: RankingPoint[]
}

// ── 基金 XIRR ──
export interface FundXirr {
  annualized_return: number | null
}

// ── 基金档案 ──
export interface FundProfile {
  ok: boolean
  fund_code: string
  message: string
  code: string
  manager: string
  manager_career_days: number | null   // 累计从业天数
  scale: number | null                 // 现任基金资产总规模（亿元）
  tenure_return: number | null         // 基金经理任期收益（%）
  management_fee: number | null
  custodian_fee: number | null
  sales_fee: number | null
  risk_level: string                  // 风险等级
  institution_ratio: number | null    // 机构持有比例（%）
  individual_ratio: number | null     // 个人持有比例（%）
  internal_ratio: number | null       // 内部持有比例（%）
  holder_report_date: string          // 持有人结构报告期（YYYY-MM-DD）
}

// ── 关键词映射 ──
export interface KeywordEntry {
  keyword: string
  mapped: string
}

export interface KeywordMaps {
  type_defaults: KeywordEntry[]
  sector_defaults: KeywordEntry[]
  type_custom: KeywordEntry[]
  sector_custom: KeywordEntry[]
  available_types: string[]
  available_sectors: string[]
}

// ── 定时任务 ──
export interface SchedulerStatus {
  enabled: boolean
  cron: string
  next_run: string | null
  last_run: string | null
  last_results: { fund_code: string; ok: boolean; written: number; latest_date: string | null; latest_nav: number | null }[] | null
  dividend_enabled: boolean
  dividend_last_run: string | null
  tp_sl_enabled: boolean
  tp_sl_last_run: string | null
}

// ── 实时估值 ──
export interface FundEstimateItem {
  fund_code: string
  fund_name: string
  held_shares: number
  dwjz: number
  gsz: number
  gszzl: number
  gztime: string
  estimated_pnl: number
  prev_value: number
  ok: boolean
  message: string
  code: string
}

export interface EstimateSummary {
  funds: FundEstimateItem[]
  total_estimated_pnl: number
  estimated_return: number
  gztime: string
}

export interface FundEstimate {
  fund_code: string
  fund_name: string
  jzrq: string
  dwjz: number
  gsz: number
  gszzl: number
  gztime: string
  ok: boolean
  message: string
  code: string
}

// ── 审计日志 ──
export interface AuditLog {
  id: number
  ts: string
  ip: string | null
  username: string | null
  action: string
  detail: string | null
}

// ── 基金对比 ──
export interface FundCompareItem {
  code: string
  name: string
  type: string
  sector: string
  inception_date: string
  scale: number | null
  manager: string
  management_fee: number | null
  custodian_fee: number | null
  sales_fee: number | null
  returns: Record<string, number | null>
  risk: Record<string, number | null>
  latest_nav: number | null
  latest_date: string | null
  ok: boolean
  message: string
  msg_code: string
}

export interface CompareResponse {
  funds: FundCompareItem[]
  correlations: (number | null)[][] | null
  nav_series: Record<string, { date: string; value: number }[]> | null
  ok: boolean
  message: string
  msg_code: string
}

// ── 基金筛选 ──
export interface FundFilterItem {
  code: string
  name: string
  type: string
  sector: string
  scale: number | null
  manager: string
  inception_date: string
  returns: Record<string, number | null> | null
  risk: Record<string, number | null> | null
  index_tag: string // broad / sector / theme / ""（非指数型为空）
  institution_ratio: number | null // 机构持有比例（%）
  individual_ratio: number | null  // 个人持有比例（%）
  internal_ratio: number | null    // 内部持有比例（%）
  holder_report_date: string       // 持有人结构报告期（YYYY-MM-DD）
}

export interface FundSparkline {
  code: string
  points: number[] // 归一化净值（首值=1），空数组表示无数据
  start: string
  end: string
}

export interface SparklinesResponse {
  ok: boolean
  sparklines: FundSparkline[]
}

export interface FilterResponse {
  funds: FundFilterItem[]
  total: number
  ok: boolean
  message: string
  code: string
}

// ── 自选关注列表 ──
export interface WatchlistItem {
  fund_code: string
  note: string
  group_name: string
  added_at: string
  revision: number
  fund_name: string
  fund_type: string
  sector: string
  tracking_index: string
}

export interface DeletedWatchlistItem {
  fund_code: string
  revision: number
  note: string
  group_name: string
  added_at: string | null
  deleted_at: string
  fund_name: string | null
}

export interface WatchlistWriteResult {
  ok: boolean
  code: string
  message: string
  replayed: boolean
  fund_code: string
  revision: number
  changed: boolean
  operation_id: number
  audit_id: number
}

// ── 定投回测 ──
export interface BacktestResult {
  fund_code: string
  fund_name: string
  strategy: string         // "dca" / "lumpsum"
  period_start: string
  period_end: string
  cadence: string          // "month" / "biweek" / "week"
  amount_per_period: number
  total_periods: number
  invested_capital: number
  total_fees: number
  final_value: number
  redemption_fee: number
  net_final_value: number
  total_return: number
  annualized_return: number | null
  max_drawdown: number | null
  sharpe_ratio: number | null
  curve: BacktestCurvePoint[]
  periods_detail: BacktestPeriodDetail[]
}

export interface BacktestCurvePoint {
  date: string
  invested: number
  value: number
  return: number
}

export interface BacktestPeriodDetail {
  planned_date: string
  actual_date: string
  nav: number
  amount: number
  fee: number
  invested: number
  shares: number
  cumulative_shares: number
  cumulative_invested: number
}

export interface DcaBacktestResponse {
  results: BacktestResult[]
  ok: boolean
  message: string
}

// ── 定投计划 ──
export interface AutoInvestPlan {
  id: number
  fund_code: string
  fund_name?: string
  amount: number
  cadence: 'daily' | 'week' | 'biweek' | 'month'
  day_of_week: number | null
  day_of_month: number | null
  channel: string
  note: string
  enabled: boolean
  next_run: string | null
  last_run: string | null
  last_tx_id: number | null
  created_at: string
  updated_at: string
  fee_mode?: 'auto' | 'free'
  purchase_status?: string
  daily_limit?: number
  min_purchase?: number
}

// ── 视觉模型配置 ──
export interface VisionConfig {
  base_url: string
  model: string
  has_key: boolean
}

// ── 截图解析结果 ──
export interface FundCandidate {
  code: string
  name: string
}

export interface ParsedTxItem {
  fund_name: string
  fund_code: string | null
  action: string
  date: string | null
  amount: number | null
  shares: number | null
  nav: number | null
  fee: number | null
  channel: string
  note: string
  is_t1: boolean
  code_status: 'exact' | 'multiple' | 'none'
  candidates: FundCandidate[]
  is_duplicate?: boolean
}

export interface ParsedHoldingItem {
  fund_name: string
  fund_code: string | null
  shares: number | null
  market_value: number | null
  code_status: 'exact' | 'multiple' | 'none'
  candidates: FundCandidate[]
}

export interface ParseScreenshotResult {
  ok: boolean
  items: ParsedTxItem[] | ParsedHoldingItem[]
  error: string
}

// ── 持仓对账 ──
export interface ReconcileDiffItem {
  fund_code: string
  fund_name: string
  recorded_shares: number
  screenshot_shares: number
  delta: number
  status: 'buy' | 'sell' | 'ok' | 'new' | 'maybe_sold'
  suggested_tx: {
    fund_code: string
    action: string
    date: string | null
    amount: number | null
    shares: number
    nav: number | null
    fee: number
    channel: string
    note: string
    is_t1: boolean
  } | null
}

export interface ReconcileResponse {
  channel: string
  items: ReconcileDiffItem[]
}

// ── Agent 只读访问令牌 ──
export interface AgentTokenInfo {
  id: number
  name: string
  token_prefix: string
  /** 空格分隔的 scope 列表，如 "funds:read portfolio:read" */
  scopes: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
  /** 后端列表接口计算得出：未撤销且未过期；创建/撤销响应可能不带该字段 */
  active?: boolean
}

export interface AgentTokenListResponse {
  tokens: AgentTokenInfo[]
  scopes: string[]
}

export interface AgentTokenCreateResponse {
  token: string
  token_info: AgentTokenInfo
  message: string
}

// ── Agent 写能力总开关（设置页） ──
export interface AgentWriteSettings {
  enabled: boolean
  locked: boolean
  can_enable: boolean
  source: "env_locked" | "settings" | "default"
}

// ── Agent 账本提案（网页审批） ──
export type ProposalStatus =
  | "pending"
  | "succeeded"
  | "failed"
  | "conflict"
  | "rejected"
  | "cancelled"
  | "expired"

export interface TransactionSnapshot {
  fund_code: string
  action: string
  date: string
  amount: number | null
  shares: number | null
  nav: number | null
  fee: number | null
  channel: string
  is_t1: boolean
  note: string
}

export interface ConversionLeg {
  fund_code: string
  fund_name?: string
  action: string
  action_label?: string
  amount?: number | null
  shares?: number | null
  nav?: number | null
  fee?: number | null
}

export interface PlanSnapshot {
  // F5 计划提案：update/toggle/delete 的 before/after 快照形状。
  fund_code: string
  amount: number | null
  cadence: string
  cadence_label: string
  day_of_week: number | null
  day_of_month: number | null
  channel: string
  note: string
  fee_mode?: 'auto' | 'free'
  fee_mode_label?: string
  enabled: boolean
  next_run: string | null
  last_run: string | null
}

export interface ProposalSummary {
  operation_type: string
  operation_label: string
  title: string
  fund_code: string
  fund_name: string
  action: string
  action_label: string
  date: string
  amount: number | null
  shares: number | null
  nav: number | null
  fee: number | null
  channel: string
  is_t1: boolean
  note: string
  warnings: string[]
  // F1 update/delete: 目标行快照与修改后值（仅 update_transaction /
  // delete_transaction 提案携带）。
  tx_id?: number
  before?: TransactionSnapshot | PlanSnapshot
  after?: TransactionSnapshot | PlanSnapshot
  changed_fields?: string[]
  reason?: string
  // F2 转换提案：两腿明细（add_conversion / delete_conversion 携带）。
  conversion?: {
    from: ConversionLeg
    to: ConversionLeg
  }
  conversion_id?: string
  // F4 批量导入提案：摘要与逐条明细（batch_import 携带）。
  count?: number
  actions?: Record<string, number>
  funds?: Array<{ fund_code: string; fund_name: string }>
  date_range?: { from: string; to: string }
  amount_total?: number
  items?: BatchImportItem[]
  // F5 定投计划提案（create_plan / update_plan / toggle_plan / delete_plan
  // 携带）。before/after 复用 PlanSnapshot 形状。
  plan_id?: number
  cadence?: string
  cadence_label?: string
  schedule?: string
  day_of_week?: number | null
  day_of_month?: number | null
  fee_mode?: 'auto' | 'free'
  fee_mode_label?: string
  fee_locked?: boolean
  enabled?: boolean
  enabled_before?: boolean
  enabled_after?: boolean
  next_run?: string | null
  scheduler_hint?: string
  // F6.1 提醒处理提案（resolve_alert 携带）。只推进提醒状态机，不写账本。
  alert_id?: number
  alert_type?: string
  alert_type_label?: string
  before_status?: string | null
  after_status?: string
  linked_tx_id?: number | null
  record_date?: string | null
  ex_date?: string | null
  pay_date?: string | null
  per_share?: number | null
  held_shares?: number | null
  estimated_amount?: number | null
  dividend_method?: string | null
  triggered_return?: number | null
  threshold?: number | null
  // F6.2 回填净值提案（backfill_transaction_navs 携带）。逐行 before/after，
  // 仅覆盖回填的 nav/shares/amount/fee 四字段。
  fee_sources?: Record<string, number>
  backfill_items?: BackfillItem[]
  // F6.3 定投手动执行提案（execute_plan 携带）。当天/补记交易日、T+1 快照、
  // 费率来源与计划簿记前后值。
  trade_date?: string
  fee_source?: string
  fee_source_label?: string
  last_run?: string | null
}

export interface BackfillItem {
  index?: number
  tx_id: number
  fund_code: string
  fund_name?: string
  date: string
  nav_date: string
  before: { nav: number | null; shares: number | null; amount: number | null; fee: number | null }
  after: { nav: number | null; shares: number | null; amount: number | null; fee: number | null }
  fee_source: string
  fee_source_label?: string
}

export interface BatchImportItem {
  fund_code: string
  fund_name: string
  action: string
  action_label: string
  date: string
  amount: number | null
  shares: number | null
  nav: number | null
  fee: number | null
  channel: string
  note: string
  is_t1: boolean
}

export interface ProposalExecution {
  ok: boolean
  tx_id?: number
  reason?: string
  message?: string
  fund_code?: string
  action?: string
  date?: string
  amount?: number | null
  shares?: number | null
  nav?: number | null
  fee?: number | null
  channel?: string
  // F4 批量导入执行结果。
  tx_ids?: number[]
  count?: number
  index?: number
  other_index?: number
  available?: number
  executed_before_failure?: number
  // F5 定投计划执行结果（create/update/toggle/delete_plan 携带）。
  plan_id?: number
  enabled?: boolean
  next_run?: string | null
  cadence?: string
  warnings?: string[]
}

export interface OperationProposal {
  proposal_id: number
  operation_type: string
  operation_label: string
  status: ProposalStatus
  risk_level: string
  created_at: string
  expires_at: string
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string
  execution_result: ProposalExecution | null
  audit_id: number | null
  completed_at: string | null
  summary: ProposalSummary
  params: Record<string, unknown>
  can_cancel: boolean
  can_approve: boolean
}

export interface ProposalListResponse {
  ok: boolean
  code: string
  message: string
  count: number
  total: number
  pending_count: number
  items: OperationProposal[]
  pagination: { limit: number; offset: number; total: number }
}

export interface ProposalCountResponse {
  pending: number
}

export interface ProposalActionResult extends OperationProposal {
  ok: boolean
  code: string
  message: string
}

// ── 备份 v2 预检/恢复 ──
export interface BackupTablePreview {
  rows: number
  current_rows: number
}

export interface BackupPreview {
  format: string
  format_version: number
  app_version: string
  created_at: string
  tables: Record<string, BackupTablePreview>
  total_rows: number
  current_total_rows: number
  replace_all: boolean
  can_restore: boolean
  warnings: string[]
  excluded: Record<string, string>
  excluded_secrets: Record<string, string>
  safety_backup: string
}

export interface BackupRestoreResult {
  ok: boolean
  restored: Record<string, number>
  total_rows: number
  safety_backup: string
  replace_all: boolean
}

// ── 指数估值（宽基 PE/PB 百分位 + 温度）──
export interface IndexValuation {
  index_code: string
  index_name: string
  keyword: string
  pe: number | null
  pe_percentile: number | null
  pb: number | null
  pb_percentile: number | null
  window: string // "10y" | "all"
  window_months: number
  history_months: number
  temperature: string // low / fair / high / unknown
  data_date: string
  updated_at: string
  stale: boolean
  source: string
  ok: boolean
  message: string
}

export interface ValuationProgress {
  total: number
  remaining: number
  current: string | null
  current_code: string | null
  failed: number
}

export interface IndexValuationListResponse {
  ok: boolean
  indices: IndexValuation[]
  degraded: boolean
  refreshing: boolean
  progress: ValuationProgress | null
  as_of: string
  window: string
  source: string
  note: string
}

export interface ValuationHistoryPoint {
  date: string
  pe: number | null
  pb: number | null
  pe_percentile: number | null
  pb_percentile: number | null
}

export interface ValuationHistoryResponse {
  ok: boolean
  index: IndexValuation
  points: ValuationHistoryPoint[]
}

export interface TrackedFund {
  code: string
  name: string
  type: string
  sector: string
  index_tag: string
}

export interface TrackedFundsResponse {
  ok: boolean
  funds: TrackedFund[]
}

// 统一站内提醒中心（P3 Phase 2）
export type NotificationSourceType =
  | "dividend" | "tpsl" | "auto_invest" | "job" | "nav_update" | "data_health"

export interface NotificationItem {
  id: number
  source_type: NotificationSourceType
  source_id: string
  dedupe_key: string
  title_code: string
  title_params: Record<string, unknown>
  status: "unread" | "read" | "dismissed"
  created_at: string
  read_at: string | null
}

export interface NotificationListResponse {
  items: NotificationItem[]
  pagination: { limit: number; offset: number; total: number; has_more: boolean }
}
