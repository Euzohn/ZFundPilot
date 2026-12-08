import { useEffect, useMemo, useRef, useState, useCallback } from "react"
import { useNavigate } from "react-router-dom"
import { useApi } from "@/lib/useApi"
import { api } from "@/api/client"
import type { PortfolioSummary } from "@/api/types"
import { money, pct, signedMoney, localDateStr } from "@/lib/format"
import { getColorTheme, getColorThemeAsync, applyColorTheme } from "@/lib/colorTheme"
import { isMarketOpen } from "@/lib/market"
import { useLang } from "@/i18n/LanguageContext"
import { useCountUp } from "@/hooks/useCountUp"
import LanguageToggle from "@/components/LanguageToggle"
import ThemeToggle from "@/components/ThemeToggle"
import { cn } from "@/lib/utils"

const GITHUB_URL = "https://github.com/Euzohn/ZFundPilot"
const formatInt = (n: number) => String(Math.round(n))

function greeting(greetings: string[]) {
  const h = new Date().getHours()
  if (h < 6) return greetings[0]
  if (h < 12) return greetings[1]
  if (h < 14) return greetings[2]
  if (h < 18) return greetings[3]
  return greetings[4]
}

function formatDateTime(d: Date, lang: "zh" | "en") {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  const weekdays = lang === "zh"
    ? ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
    : ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
  const w = weekdays[d.getDay()]
  const h = String(d.getHours()).padStart(2, "0")
  const min = String(d.getMinutes()).padStart(2, "0")
  const s = String(d.getSeconds()).padStart(2, "0")
  return `${y}.${m}.${day} / ${w} / ${h}:${min}:${s}`
}

function concentrationLabel(w: number | undefined, conc: { concHigh: string; concModerate: string; concLow: string }): string {
  if (w == null) return "---"
  if (w > 0.5) return conc.concHigh
  if (w > 0.3) return conc.concModerate
  return conc.concLow
}

function pnlColorHero(v: number | null | undefined): string {
  if (v == null || v === 0) return "home-hero-muted"
  if (v > 0) return "text-gain"
  return "text-loss"
}

function concentrationColorHero(w: number | undefined): string {
  if (w == null) return "home-hero-strong"
  if (w > 0.5) return "text-loss"
  if (w > 0.3) return "text-[hsl(var(--home-accent))]"
  return "text-gain"
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => setReduced(mq.matches)
    update()
    mq.addEventListener("change", update)
    return () => mq.removeEventListener("change", update)
  }, [])
  return reduced
}

export default function Home() {
  const navigate = useNavigate()
  const { data: summary, loading, error: summaryError, reload } = useApi<PortfolioSummary>(() => api.getSummary())
  const { data: authStatus } = useApi(() => api.getAuthStatus(), [])
  const { lang, t } = useLang()
  const [now, setNow] = useState(new Date())
  const reducedMotion = usePrefersReducedMotion()

  const clockRef = useRef<HTMLSpanElement>(null)

  const tr = t.home
  const labelFont = lang === "zh" ? "font-sans" : "font-mono uppercase"
  const descFont = lang === "zh" ? "font-sans" : "font-mono uppercase tracking-wider"

  useEffect(() => {
    applyColorTheme(getColorTheme())
    getColorThemeAsync().then(applyColorTheme).catch(() => {})
  }, [])

  useEffect(() => {
    try { window.scrollTo({ top: 0, left: 0, behavior: "auto" }) } catch {}
  }, [])

  useEffect(() => {
    let lastMin = -1
    const tick = () => {
      const d = new Date()
      // 减少动效模式下不逐秒改写时钟文本，但 now 仍按分钟更新（跨天日期派生依赖它）
      if (!reducedMotion && clockRef.current) clockRef.current.textContent = formatDateTime(d, lang)
      const min = d.getHours() * 60 + d.getMinutes()
      if (min !== lastMin) {
        lastMin = min
        setNow(d)
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [reducedMotion, lang])

  const handleVisibility = useCallback(() => {
    if (document.visibilityState === "visible") reload()
  }, [reload])
  useEffect(() => {
    document.addEventListener("visibilitychange", handleVisibility)
    return () => document.removeEventListener("visibilitychange", handleVisibility)
  }, [handleVisibility])

  const mkt = useMemo(() => isMarketOpen(now), [now])
  // 随每分钟更新的 now 派生：页面长时间挂起跨天后「今天/昨天」标签自动滚动，无需整页刷新
  const todayStr = useMemo(() => localDateStr(now), [now])
  // 按日历日减一天而非减 24h 毫秒：夏令时切换日时长非 24h，减毫秒会落到错误日期
  const yesterdayStr = useMemo(
    () => localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)),
    [now])
  const navStatus = summary?.as_of_date
    ? summary.as_of_date === todayStr
      ? tr.navLatest
      : summary.as_of_date
    : "---"

  const showScanlines = !reducedMotion
  const dailyPnlLabel = summary?.as_of_date
    ? summary.as_of_date === todayStr
      ? tr.dailyPnl
      : summary.as_of_date === yesterdayStr
        ? tr.yesterdayPnl
        : summary.as_of_date
    : tr.dailyPnl

  const dailyPnl = useCountUp(summary?.daily_pnl ?? 0, signedMoney)
  const dailyReturn = useCountUp(summary?.daily_return ?? 0, pct)
  const totalValue = useCountUp(summary?.total_value ?? 0, money)
  const totalPnl = useCountUp(summary?.total_pnl ?? 0, signedMoney)
  const totalReturn = useCountUp(summary?.total_return ?? 0, pct)
  const holdingCount = useCountUp(summary?.holding_count ?? 0, formatInt)
  const staleFunds = (summary?.data_status?.missing_nav_fund_count ?? 0) + (summary?.data_status?.stale_nav_fund_count ?? 0)
  const pendingT1 = summary?.data_status?.pending_t1_transaction_count ?? 0

  return (
    <div className="home-shell safe-top safe-bottom relative flex min-h-[100dvh] flex-col">
      {showScanlines && (
        <div
          aria-hidden="true"
          className="home-scanlines fixed inset-0 pointer-events-none z-10"
          style={{
            background:
              "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.1) 2px, rgba(0,0,0,0.1) 4px)",
          }}
        />
      )}

      <main className="safe-page-x mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-3 sm:px-6 lg:py-4">
        <div className="mb-2 flex items-center justify-between gap-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] home-muted">
            PERSONAL FUND OS / {authStatus?.version ? `v${authStatus.version}` : "v..."}
          </p>
          <div className="flex items-center gap-1">
            <ThemeToggle
              variant="icon"
              className="home-muted home-control h-10 w-10 justify-center border home-border"
            />
            <LanguageToggle
              variant="icon"
              className="home-muted home-control h-10 w-10 justify-center border home-border"
            />
          </div>
        </div>

        <div className="my-auto w-full space-y-3">
        <section className="home-hero p-4 sm:p-5 lg:p-6">
          <div className="relative z-10 grid gap-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:items-end">
            <div>
              <div className="mb-3 flex items-center gap-3">
                <svg
                  viewBox="0 0 64 64"
                  className="h-9 w-9 shrink-0 sm:h-10 sm:w-10"
                  fill="none"
                  role="img"
                  aria-label="ZFundPilot logo"
                >
                  <title>ZFundPilot</title>
                  <path d="M2 10 L2 2 L10 2" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <path d="M54 2 L62 2 L62 10" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <path d="M62 54 L62 62 L54 62" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <path d="M10 62 L2 62 L2 54" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <line x1="32" y1="6" x2="32" y2="20" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <line x1="32" y1="44" x2="32" y2="58" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <line x1="6" y1="32" x2="20" y2="32" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <line x1="44" y1="32" x2="58" y2="32" stroke="hsl(var(--brand-accent))" strokeWidth="1" />
                  <circle cx="32" cy="32" r="10" stroke="hsl(var(--home-hero-fg))" strokeWidth="1" />
                  <path d="M27 28 L37 28 L27 36 L37 36" stroke="hsl(var(--brand-accent))" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" fill="none" />
                </svg>
                <div className="font-mono text-[11px] uppercase tracking-[0.26em] home-hero-muted">
                  <span className="text-[hsl(var(--home-accent))]">●</span>{" "}
                  {lang === "zh" ? "基金组合控制台" : "FUND PORTFOLIO CONTROL"}
                </div>
              </div>
              <h1 className="text-4xl font-bold leading-none tracking-tighter sm:text-5xl lg:text-6xl">
                ZFUNDPILOT
              </h1>
              <p className={`mt-2 max-w-xl text-sm tracking-wide home-hero-muted sm:text-base ${labelFont}`}>
                {tr.tagline}
              </p>
              <p className="mt-2 font-mono text-xs tracking-wider home-hero-muted">
                <span ref={clockRef}>{formatDateTime(now, lang)}</span>
                <span aria-hidden="true"> · </span>
                <span>{greeting(tr.greetings)}</span>
              </p>
            </div>

            <div className="home-hero-line border-t pt-4 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-1">
              {loading ? (
                <div role="status" aria-busy="true" aria-live="polite">
                  <span className="sr-only">{tr.loading}</span>
                  <div className="home-skeleton h-3 w-28 rounded-sm" />
                  <div className="home-skeleton mt-4 h-12 w-52 rounded-sm" />
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <div className="home-skeleton h-10 rounded-sm" />
                    <div className="home-skeleton h-10 rounded-sm" />
                    <div className="home-skeleton h-10 rounded-sm" />
                  </div>
                </div>
              ) : summaryError ? (
                <div>
                  <p className={`text-lg tracking-wider text-loss ${labelFont}`}>{tr.error}</p>
                  <button
                    type="button"
                    onClick={reload}
                    className="mt-3 font-mono text-sm tracking-wider text-[hsl(var(--home-accent))] transition-colors hover:text-[hsl(var(--home-hero-fg))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--home-accent))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--home-hero-bg))]"
                  >
                    {tr.retry}
                  </button>
                </div>
              ) : summary && summary.holding_count === 0 ? (
                <div>
                  <p className={`text-lg tracking-wider home-hero-muted ${labelFont}`}>{tr.noData}</p>
                  <button
                    type="button"
                    onClick={() => navigate("/transactions")}
                    className="mt-3 font-mono text-sm tracking-wider text-[hsl(var(--home-accent))] transition-colors hover:text-[hsl(var(--home-hero-fg))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--home-accent))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--home-hero-bg))]"
                  >
                    {tr.initiateTx}
                  </button>
                </div>
              ) : summary ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <p className={`text-sm tracking-wider home-hero-muted ${labelFont}`}>{dailyPnlLabel}</p>
                    <span className="font-mono text-[11px] uppercase tracking-[0.18em] home-hero-muted">P&amp;L / LIVE</span>
                  </div>
                  <output className={`mt-1 block font-mono text-3xl font-bold tabular-nums sm:text-4xl ${pnlColorHero(summary.daily_pnl)}`}>
                    {dailyPnl}
                  </output>
                  <p className={`mt-1 font-mono text-sm tabular-nums ${pnlColorHero(summary.daily_return)}`}>
                    {dailyReturn}
                  </p>
                  <div className="mt-4 grid grid-cols-3 gap-px border-t home-hero-line pt-3">
                    <div>
                      <p className="font-mono text-[11px] uppercase tracking-wider home-hero-muted">{tr.currentValue}</p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums home-hero-strong sm:text-base">{totalValue}</p>
                    </div>
                    <div className="border-l home-hero-line pl-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider home-hero-muted">{tr.totalPnl}</p>
                      <p className={`mt-1 font-mono text-sm font-semibold tabular-nums sm:text-base ${pnlColorHero(summary.total_pnl)}`}>{totalPnl}</p>
                      <p className={`mt-0.5 font-mono text-[11px] tabular-nums ${pnlColorHero(summary.total_return)}`}>{totalReturn}</p>
                    </div>
                    <div className="border-l home-hero-line pl-3">
                      <p className="font-mono text-[11px] uppercase tracking-wider home-hero-muted">{tr.holdings}</p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums home-hero-strong sm:text-base">{holdingCount} {tr.units}</p>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          <div className="relative z-10 mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t home-hero-line pt-3 font-mono text-[11px] tracking-wider home-hero-muted sm:text-xs">
            <span>
              {tr.market}:{" "}
              <span className={mkt ? "text-gain" : "home-hero-strong"}>{mkt ? tr.marketOpen : tr.marketClosed}</span>
            </span>
            <span className="hidden sm:inline">///</span>
            <span>{tr.navDate}: <span className={summary?.as_of_date === todayStr ? "text-gain" : "home-hero-strong"}>{navStatus}</span></span>
            <span className="hidden sm:inline">///</span>
            <span>{tr.concentration}: <span className={concentrationColorHero(summary?.max_single_weight)}>{concentrationLabel(summary?.max_single_weight, tr)}</span></span>
          </div>
        </section>

        <section className="grid gap-3 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,0.72fr)]">
          <div className="home-panel home-border border p-3 sm:p-4">
            <div className="mb-3 flex items-end justify-between gap-4 border-b home-border pb-2">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.24em] home-muted">LAUNCH</p>
                <h2 className="mt-1 text-base font-bold tracking-tight">{tr.navigation}</h2>
              </div>
              <span className="font-mono text-[11px] uppercase tracking-wider home-muted">06 MODULES</span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {t.quickActions.map(({ label, desc }, i) => {
                const codes = ["TX", "NV", "PS", "RT", "RK", "AI"]
                const routes = ["/transactions", "/nav", "/positions", "/returns", "/risk", "/ai"]
                const tags = ["LEDGER", "DATA", "PORTFOLIO", "ANALYTICS", "RISK", "AI"]
                const isWide = i === 0 || i === 5
                return (
                  <button
                    key={routes[i]}
                    type="button"
                    onClick={() => navigate(routes[i])}
                    aria-label={`${label}：${desc}`}
                    className={`home-tile group relative min-h-24 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--home-accent))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--home-bg))] ${isWide ? "col-span-2" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px] uppercase tracking-[0.18em] home-muted">
                      <span>{tags[i]}</span>
                      <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5">↗</span>
                    </div>
                    <div className="mt-3">
                      <p className="home-tile-code font-mono text-xl font-bold tracking-tight">{codes[i]}</p>
                      <p className={`mt-1 text-sm font-semibold ${labelFont}`}>{label}</p>
                      <p className={`mt-1 text-xs home-muted ${descFont}`}>{desc}</p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <aside className="home-panel home-border border p-3 sm:p-4">
            <div className="flex items-center justify-between border-b home-border pb-2">
              <h2 className="text-base font-bold tracking-tight">{tr.dataHealth}</h2>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider home-muted">
                <span className={cn("h-1.5 w-1.5 rounded-full", staleFunds > 0 ? "bg-warning" : "bg-success")} />
                {staleFunds > 0 ? "ATTENTION" : "ONLINE"}
              </span>
            </div>
            <dl className="divide-y divide-[hsl(var(--home-border))]">
              <div className="flex items-center justify-between gap-4 py-2 text-sm">
                <dt className="home-muted">{tr.formalNav}</dt>
                <dd className={summary?.as_of_date ? "font-medium text-gain" : "font-medium text-warning"}>{summary?.as_of_date ? tr.navReady : tr.navPending}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2 text-sm">
                <dt className="home-muted">{t.overview.staleFunds}</dt>
                <dd className={staleFunds > 0 ? "font-medium text-warning" : "font-medium text-gain"}>{staleFunds} {t.common.units}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2 text-sm">
                <dt className="home-muted">{t.overview.pendingT1}</dt>
                <dd className={pendingT1 > 0 ? "font-medium text-warning" : "font-medium text-gain"}>{pendingT1} {t.overview.txUnits}</dd>
              </div>
            </dl>
            <p className="mt-2 border-t home-border pt-2 text-[11px] leading-relaxed home-muted">
              {tr.disclaimer}
            </p>
          </aside>
        </section>
        </div>
      </main>

      <footer className="home-border border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2 font-mono text-[11px] uppercase tracking-wider home-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>ZFUNDPILOT ®</span>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex items-center gap-1.5 transition-colors hover:text-[hsl(var(--home-accent))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--home-accent))] focus-visible:ring-offset-2 focus-visible:ring-offset-[hsl(var(--home-bg))]"
          >
            [ GITHUB ] <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5">↗</span>
          </a>
        </div>
      </footer>
    </div>
  )
}
