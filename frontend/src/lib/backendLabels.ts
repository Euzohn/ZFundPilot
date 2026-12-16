import { getCurrentLang } from "@/i18n/LanguageContext"

type Bilingual = { zh: string; en: string }

function pct(v: unknown): string {
  const n = Number(v) || 0
  return `${(n * 100).toFixed(1)}%`
}
function pct0(v: unknown): string {
  const n = Number(v) || 0
  return `${Math.round(n * 100)}%`
}

// ── Risk flags ──
export interface RiskFlagLabel {
  title: Bilingual
  detail: (p: Record<string, unknown>) => Bilingual
}

export const RISK_FLAGS: Record<string, RiskFlagLabel> = {
  single_fund_high: {
    title: { zh: "单基金集中度过高", en: "Single Fund Over-concentration" },
    detail: (p) => ({
      zh: `${p.name} 占比 ${pct(p.weight)}，超过 ${pct0(p.threshold)}，建议控制单一基金暴露。`,
      en: `${p.name} weight ${pct(p.weight)}, exceeds ${pct0(p.threshold)}. Consider reducing single fund exposure.`,
    }),
  },
  single_fund_warn: {
    title: { zh: "单基金集中度偏高", en: "Single Fund Concentration High" },
    detail: (p) => ({
      zh: `${p.name} 占比 ${pct(p.weight)}，超过 ${pct0(p.threshold)}。`,
      en: `${p.name} weight ${pct(p.weight)}, exceeds ${pct0(p.threshold)}.`,
    }),
  },
  equity_heavy: {
    title: { zh: "权益/成长风格偏重", en: "Equity / Growth Overweight" },
    detail: (p) => ({
      zh: `权益类资产占比 ${pct(p.weight)}，超过 ${pct0(p.threshold)}，组合波动可能较大。`,
      en: `Equity assets ${pct(p.weight)}, exceeds ${pct0(p.threshold)}. Portfolio volatility may be high.`,
    }),
  },
  bond_low: {
    title: { zh: "防守型资产偏低", en: "Defensive Assets Low" },
    detail: (p) => ({
      zh: `债券型占比仅 ${pct(p.weight)}，低于 ${pct0(p.threshold)}，组合缺乏缓冲。`,
      en: `Bond allocation only ${pct(p.weight)}, below ${pct0(p.threshold)}. Portfolio lacks buffer.`,
    }),
  },
  qdii_high: {
    title: { zh: "海外暴露较高", en: "Overseas Exposure High" },
    detail: (p) => ({
      zh: `QDII 占比 ${pct(p.weight)}，超过 ${pct0(p.threshold)}，注意汇率与海外市场波动。`,
      en: `QDII weight ${pct(p.weight)}, exceeds ${pct0(p.threshold)}. Mind FX and overseas market volatility.`,
    }),
  },
  drawdown_high: {
    title: { zh: "历史回撤较大", en: "Large Historical Drawdown" },
    detail: (p) => ({
      zh: `组合最大回撤 ${pct(p.value)}，低于 ${pct0(p.threshold)}，属高风险区间。`,
      en: `Max drawdown ${pct(p.value)}, below ${pct0(p.threshold)}. High risk zone.`,
    }),
  },
  volatility_high: {
    title: { zh: "波动率偏高", en: "High Volatility" },
    detail: (p) => ({
      zh: `组合年化波动率约 ${pct(p.value)}，超过 ${pct0(p.threshold)}。`,
      en: `Annualized volatility ~${pct(p.value)}, exceeds ${pct0(p.threshold)}.`,
    }),
  },
  no_risk: {
    title: { zh: "暂无明显风险提示", en: "No Significant Risk" },
    detail: () => ({
      zh: "当前组合各项风险指标处于设定阈值内。",
      en: "All risk indicators are within set thresholds.",
    }),
  },
}

export function translateRiskFlag(
  flag: { level: string; code: string; params: Record<string, unknown>; title: string; detail: string },
): { title: string; detail: string } {
  const label = RISK_FLAGS[flag.code]
  const lang = getCurrentLang()
  if (!label) return { title: flag.title, detail: flag.detail }
  const d = label.detail(flag.params || {})
  return { title: label.title[lang], detail: d[lang] }
}

// ── Rebalance advice ──
export interface AdviceLabel {
  category: Bilingual
  text: (p: Record<string, unknown>) => Bilingual
}

export const ADVICE: Record<string, AdviceLabel> = {
  no_holding: {
    category: { zh: "提示", en: "Info" },
    text: () => ({
      zh: "当前没有持仓数据，先添加基金后再查看结构建议。",
      en: "No holdings data. Add funds first to view structure advice.",
    }),
  },
  concentration_high: {
    category: { zh: "集中度", en: "Concentration" },
    text: (p) => ({
      zh: `单只基金「${p.name}」占比达 ${pct(p.weight)}，结构上高度依赖单一标的，可考虑将单一基金控制在 ${pct0(p.threshold)} 以内以分散风险。`,
      en: `Fund "${p.name}" weight ${pct(p.weight)}. Consider limiting single fund to ${pct0(p.threshold)} for diversification.`,
    }),
  },
  concentration_mid: {
    category: { zh: "集中度", en: "Concentration" },
    text: (p) => ({
      zh: `最大单基金「${p.name}」占比 ${pct(p.weight)}，集中度中等偏高，可适度均衡。`,
      en: `Largest fund "${p.name}" weight ${pct(p.weight)}. Consider moderate rebalancing.`,
    }),
  },
  equity_heavy: {
    category: { zh: "结构", en: "Structure" },
    text: (p) => ({
      zh: `权益类资产占比 ${pct(p.weight)}，组合偏成长/进攻；若希望降低波动，可提高债券等低波动资产比例。`,
      en: `Equity ${pct(p.weight)}, portfolio leans growth/offensive. Consider increasing bond allocation to reduce volatility.`,
    }),
  },
  bond_low: {
    category: { zh: "结构", en: "Structure" },
    text: (p) => ({
      zh: `债券型占比仅 ${pct(p.weight)}，防守型资产偏低，组合缺乏下行缓冲，可考虑提升至 ${pct0(p.threshold)} 以上。`,
      en: `Bond allocation only ${pct(p.weight)}. Consider raising to ${pct0(p.threshold)} for downside buffer.`,
    }),
  },
  qdii_high: {
    category: { zh: "风格", en: "Style" },
    text: (p) => ({
      zh: `QDII/海外资产占比 ${pct(p.weight)}，海外与汇率暴露较高，注意与 A 股资产的相关性及汇率波动。`,
      en: `QDII/overseas ${pct(p.weight)}. Mind correlation with A-shares and FX volatility.`,
    }),
  },
  sector_concentrated: {
    category: { zh: "板块", en: "Sector" },
    text: (p) => ({
      zh: `最大板块「${p.sector}」占比 ${pct(p.weight)}，板块集中度较高，单一主题回调时影响明显。`,
      en: `Top sector "${p.sector}" weight ${pct(p.weight)}. Sector concentration high, vulnerable to theme pullbacks.`,
    }),
  },
  tech_heavy: {
    category: { zh: "板块", en: "Sector" },
    text: (p) => ({
      zh: `科技/成长相关板块合计约 ${pct(p.weight)}，风格高度集中于科技成长，可考虑增加低相关性资产以平衡。`,
      en: `Tech/growth sectors total ~${pct(p.weight)}. Consider adding low-correlation assets for balance.`,
    }),
  },
  balanced: {
    category: { zh: "结构", en: "Structure" },
    text: () => ({
      zh: "当前组合结构相对均衡，暂无明显的结构性调整建议，可保持并持续跟踪。",
      en: "Portfolio structure is relatively balanced. No significant structural adjustments needed.",
    }),
  },
}

export function translateAdvice(
  advice: { code: string; params: Record<string, unknown>; category: string; text: string },
): { category: string; text: string } {
  const label = ADVICE[advice.code]
  const lang = getCurrentLang()
  if (!label) return { category: advice.category, text: advice.text }
  const t = label.text(advice.params || {})
  return { category: label.category[lang], text: t[lang] }
}

// ── Action item segments (P3 Phase 1: evidence / simulation / risks) ──
export const ADVICE_METRICS: Record<string, Bilingual> = {
  max_single_weight: { zh: "最大单基金占比", en: "Largest fund weight" },
  equity_weight: { zh: "权益类占比", en: "Equity weight" },
  bond_weight: { zh: "债券类占比", en: "Bond weight" },
  qdii_weight: { zh: "QDII 占比", en: "QDII weight" },
  sector_weight: { zh: "最大板块占比", en: "Top sector weight" },
  tech_weight: { zh: "科技/成长板块占比", en: "Tech/growth sector weight" },
}

export const SIMULATION_METRICS: Record<string, Bilingual> = {
  max_single_weight: { zh: "最大单基金占比", en: "Largest fund weight" },
  equity_weight: { zh: "权益类占比", en: "Equity weight" },
  bond_weight: { zh: "债券类占比", en: "Bond weight" },
  qdii_weight: { zh: "QDII 占比", en: "QDII weight" },
  top_sector_weight: { zh: "最大板块占比", en: "Top sector weight" },
  tech_weight: { zh: "科技/成长占比", en: "Tech/growth weight" },
  allocation_score: { zh: "体检配置分", en: "Allocation score" },
}

export const SIMULATION_RULES: Record<string, (p: Record<string, unknown>) => Bilingual> = {
  reduce_single_fund: (p) => ({
    zh: `假设将「${p.name}」降至 ${pct0(p.target)}，腾出市值按比例分配到其他持仓`,
    en: `Hypothetically reduce "${p.name}" to ${pct0(p.target)}; freed value redistributed pro-rata to other holdings`,
  }),
  equity_to_bond: (p) => p.side === "bond" ? ({
    zh: `假设将债券型提升至 ${pct0(p.target)}，差额从权益类按比例转出`,
    en: `Hypothetically raise bond funds to ${pct0(p.target)}, funded pro-rata from equity`,
  }) : ({
    zh: `假设将权益类降至 ${pct0(p.target)}，差额按比例转入债券型基金`,
    en: `Hypothetically reduce equity to ${pct0(p.target)}, transferring the difference pro-rata into bond funds`,
  }),
  reduce_qdii: (p) => ({
    zh: `假设将 QDII 合计降至 ${pct0(p.target)}，腾出市值按比例分配到其他持仓`,
    en: `Hypothetically reduce total QDII to ${pct0(p.target)}; freed value redistributed pro-rata to other holdings`,
  }),
  reduce_sector: (p) => ({
    zh: `假设将「${p.sector}」板块合计降至 ${pct0(p.target)}，腾出市值按比例分配到其他板块`,
    en: `Hypothetically reduce the "${p.sector}" sector to ${pct0(p.target)}; freed value redistributed pro-rata to other sectors`,
  }),
  reduce_tech: (p) => ({
    zh: `假设将科技/成长板块合计降至 ${pct0(p.target)}，腾出市值按比例分配到其他板块`,
    en: `Hypothetically reduce tech/growth sectors to ${pct0(p.target)}; freed value redistributed pro-rata to other sectors`,
  }),
}

export const ADVICE_RISKS: Record<string, (p: Record<string, unknown>) => Bilingual> = {
  not_investment_advice: () => ({
    zh: "仅为结构参考，不构成投资建议或交易指令。",
    en: "Structural reference only; not investment advice or a trading instruction.",
  }),
  model_limitation: () => ({
    zh: "阈值为经验规则，未考虑个人目标、税费与申赎限制。",
    en: "Thresholds are empirical rules; personal goals, fees and subscription/redemption limits are not considered.",
  }),
  simulation_assumption: () => ({
    zh: "模拟为假设演算：总市值不变、按比例再分配，不代表实际可执行结果。",
    en: "Simulation is hypothetical: total value unchanged, pro-rata redistribution; not an executable outcome.",
  }),
  simulation_unavailable: () => ({
    zh: "持仓不足或缺少目标资产类别，无法演算。",
    en: "Not enough holdings or missing target asset class to simulate.",
  }),
  data_stale: (p) => ({
    zh: `${p.stale ?? 0} 只基金净值可能过期、${p.missing ?? 0} 只缺正式净值，演算基于最新正式净值。`,
    en: `${p.stale ?? 0} fund(s) may have stale NAV, ${p.missing ?? 0} missing formal NAV; simulation uses latest formal NAV.`,
  }),
}

export function translateAdviceMetric(code: string): string {
  const lang = getCurrentLang()
  return (ADVICE_METRICS[code] ?? SIMULATION_METRICS[code])?.[lang] ?? code
}

export function translateSimulationMetric(code: string): string {
  const lang = getCurrentLang()
  return SIMULATION_METRICS[code]?.[lang] ?? code
}

export function translateSimulationRule(code: string, params?: Record<string, unknown>): string {
  const fn = SIMULATION_RULES[code]
  const lang = getCurrentLang()
  return fn ? fn(params ?? {})[lang] : code
}

export function translateAdviceRisk(r: { code: string; params?: Record<string, unknown> }): string {
  const fn = ADVICE_RISKS[r.code]
  const lang = getCurrentLang()
  return fn ? fn(r.params ?? {})[lang] : r.code
}

// ── Fee labels ──
export const FEE_LABELS: Record<string, Bilingual> = {
  fee_unknown: { zh: "费率未知", en: "Fee rate unknown" },
  purchase_rate: { zh: "申购费率", en: "Purchase fee rate" },
  purchase_fixed: { zh: "固定申购费", en: "Fixed purchase fee" },
  redemption_rate: { zh: "赎回费率", en: "Redemption fee rate" },
  pending_nav: { zh: "待确认净值后计算手续费", en: "Fee pending NAV confirmation" },
  no_buy_record: { zh: "无买入记录，无法计算持有期", en: "No buy records to calculate holding period" },
  amount_empty: { zh: "金额为空", en: "Amount is empty" },
  shares_empty: { zh: "份额为空", en: "Shares is empty" },
  date_empty: { zh: "日期为空", en: "Date is empty" },
  unsupported_action: { zh: "不支持的操作", en: "Unsupported action" },
}

export function translateFeeLabel(code: string, fallback: string): string {
  const lang = getCurrentLang()
  return FEE_LABELS[code]?.[lang] ?? fallback
}

// ── Estimate / Compare / Filter / FundMeta message codes ──
export const MESSAGE_CODES: Record<string, Bilingual> = {
  ok: { zh: "成功", en: "Success" },
  code_empty: { zh: "基金代码为空", en: "Fund code is empty" },
  not_found: { zh: "未找到", en: "Not found" },
  fetch_failed: { zh: "获取失败", en: "Fetch failed" },
  network_error: { zh: "网络请求失败", en: "Network request failed" },
  meta_failed: { zh: "获取基本信息失败", en: "Failed to get fund info" },
  meta_error: { zh: "获取基本信息异常", en: "Fund info error" },
  codes_empty: { zh: "基金代码列表为空", en: "Fund code list is empty" },
  too_many: { zh: "一次最多对比 20 只基金", en: "Maximum 20 funds per comparison" },
  all_failed: { zh: "所有基金获取失败", en: "All fund fetches failed" },
  exception: { zh: "处理异常", en: "Processing error" },
  fetch_error: { zh: "净值获取失败", en: "NAV fetch error" },
  universe_failed: { zh: "基金池加载失败，请稍后重试", en: "Fund universe load failed, please retry" },
}

export function translateMessage(code: string, fallback: string): string {
  const lang = getCurrentLang()
  return MESSAGE_CODES[code]?.[lang] ?? fallback
}

// ── Backend raw error messages (HTTPException detail) ──
// 后端错误消息为裸中文（如 "用户名或密码错误"），前端展示前翻译。
export const BACKEND_ERRORS: Record<string, Bilingual> = {
  "用户名或密码错误": { zh: "用户名或密码错误", en: "Invalid username or password" },
  // 登录限流 429 裸消息含可变秒数（"尝试次数过多，请 N 秒后再试"），前缀匹配归一为
  // 通用文案；zh 与后端通用措辞一致，en 不再泄漏中文
  "尝试次数过多": { zh: "尝试次数过多，请稍后再试", en: "Too many attempts, please try again later" },
  "未启用密码认证": { zh: "未启用密码认证", en: "Password authentication not enabled" },
  "当前密码错误": { zh: "当前密码错误", en: "Current password is incorrect" },
  "新密码至少 6 位": { zh: "新密码至少 6 位", en: "New password must be at least 6 characters" },
  "用户名至少 2 位": { zh: "用户名至少 2 位", en: "Username must be at least 2 characters" },
  "图片大小不能超过 10MB": { zh: "图片大小不能超过 10MB", en: "Image size must not exceed 10MB" },
  "图片为空": { zh: "图片为空", en: "Empty image" },
  "图片无法识别，仅支持 PNG/JPEG/WebP 截图": { zh: "图片无法识别，仅支持 PNG/JPEG/WebP 截图", en: "Unrecognized image. Only PNG/JPEG/WebP screenshots are supported" },
  "图片像素过大，请压缩后重试": { zh: "图片像素过大，请压缩后重试", en: "Image resolution is too large. Please compress it and try again" },
  "交易信息不完整": { zh: "交易信息不完整", en: "Transaction info is incomplete" },
  "转出基金和转入基金不能相同": { zh: "转出基金和转入基金不能相同", en: "From-fund and to-fund must be different" },
  "转出信息不完整（需要份额）": { zh: "转出信息不完整（需要份额）", en: "From-side info incomplete (shares required)" },
  "转入信息不完整（需要金额或份额）": { zh: "转入信息不完整（需要金额或份额）", en: "To-side info incomplete (amount or shares required)" },
  "基金代码不能为空": { zh: "基金代码不能为空", en: "Fund code cannot be empty" },
  "净值更新正在进行中": { zh: "净值更新正在进行中", en: "NAV update in progress" },
  "CSV 文件大小不能超过 5MB": { zh: "CSV 文件大小不能超过 5MB", en: "CSV file size must not exceed 5MB" },
  "该定投计划今日已执行": { zh: "该定投计划今日已执行", en: "This auto-invest plan was already executed today" },
  "定投计划不存在": { zh: "定投计划不存在", en: "Auto-invest plan not found" },
  "转出份额不能超过持有份额": { zh: "转出份额不能超过持有份额", en: "Shares out exceed holdings" },
  "配置不完整（Base URL / API Key / Model）": { zh: "配置不完整（Base URL / API Key / Model）", en: "Incomplete config (Base URL / API Key / Model)" },
  "AI 模型未配置，请先到设置页面配置。": { zh: "AI 模型未配置，请先到设置页面配置。", en: "AI model not configured. Please configure it in Settings." },
  "视觉模型未配置，请先到设置页面配置。": { zh: "视觉模型未配置，请先到设置页面配置。", en: "Vision model not configured. Please configure it in Settings." },
  "模型未返回内容": { zh: "模型未返回内容", en: "Model returned no content" },
  "模型返回内容无法解析为 JSON": { zh: "模型返回内容无法解析为 JSON", en: "Model output is not valid JSON" },
}

/**
 * 翻译后端裸错误消息。支持精确匹配 + 前缀匹配（含变量的消息，如 "未找到基金 000001"）。
 * 无匹配时返回原文兜底。
 */
export function translateBackendError(msg: string): string {
  // 去掉 "Error: " 前缀（String(e) 产物）
  const raw = msg.replace(/^Error:\s*/, "")
  const lang = getCurrentLang()
  if (BACKEND_ERRORS[raw]) return BACKEND_ERRORS[raw][lang]
  // 前缀匹配（含变量的消息，如 "未找到基金 000001"）：取最长命中，避免短 key 抢先
  let best: [string, Bilingual] | null = null
  for (const key of Object.keys(BACKEND_ERRORS)) {
    if (raw.startsWith(key) && (!best || key.length > best[0].length)) best = [key, BACKEND_ERRORS[key]]
  }
  if (best) return best[1][lang]
  return msg
}
