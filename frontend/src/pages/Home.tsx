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
import ThemeToggle from "@/components/ThemeToggle"
import LanguageToggle from "@/components/LanguageToggle"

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

function concentrationColor(w: number | undefined): string {
  if (w == null) return "home-strong"
  if (w > 0.5) return "text-loss"
  if (w > 0.3) return "text-brand-accent"
  return "text-gain"
}

function pnlColorDark(v: number | null | undefined): string {
  if (v == null || v === 0) return "home-muted"
  if (v > 0) return "text-gain"
  return "text-loss"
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
  const { data: summary, loading, reload } = useApi<PortfolioSummary>(() => api.getSummary())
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
    if (!navigator.userAgent.includes("jsdom")) {
      try { window.scrollTo({ top: 0, left: 0, behavior: "auto" }) } catch {}
    }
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

  return (
    <div className="home-shell safe-top safe-bottom relative flex min-h-[100dvh] flex-col">
      {/* CRT scanlines */}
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

      {/* Main content */}
      <main className="safe-page-x mx-auto flex w-full max-w-5xl flex-1 flex-col justify-start px-4 py-6 sm:px-6 sm:py-10 lg:justify-center md:py-14">
        {/* Hero — logo inline with title */}
        <section className="fade-in-up mb-6 flex items-start gap-3 sm:mb-10 sm:gap-5">
          <svg
            viewBox="0 0 64 64"
            className="mt-0.5 h-9 w-9 shrink-0 sm:mt-1 sm:h-12 sm:w-12 md:h-14 md:w-14 lg:h-16 lg:w-16"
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
            <circle cx="32" cy="32" r="10" stroke="hsl(var(--home-fg))" strokeWidth="1" />
            <path
              d="M27 28 L37 28 L27 36 L37 36"
              stroke="hsl(var(--brand-accent))"
              strokeWidth="2"
              strokeLinecap="square"
              strokeLinejoin="miter"
              fill="none"
            />
          </svg>
          <div>
            <h1
              className="text-2xl font-bold tracking-tighter leading-none min-[360px]:text-3xl sm:text-5xl md:text-6xl lg:text-7xl"
              style={{ textShadow: "0 0 30px rgba(234,234,234,0.08)" }}
            >
              ZFUNDPILOT
            </h1>
            <p className={`mt-2 text-sm tracking-wider home-muted ${labelFont}`}>
              {tr.tagline}
            </p>
            <p className="mt-2 font-mono text-xs tracking-wider home-muted">
              <span ref={clockRef}>{formatDateTime(now, lang)}</span>
              <span aria-hidden="true"> · </span>
              <span>{greeting(tr.greetings)}</span>
            </p>
          </div>
          <div className="ml-auto flex shrink-0 gap-1">
            <ThemeToggle
              variant="icon"
              className="home-muted home-control h-10 w-10 justify-center"
            />
            <LanguageToggle
              variant="icon"
              className="home-muted home-control h-10 w-10 justify-center"
            />
          </div>
        </section>

        {/* Metrics */}
        <section className="fade-in-up mb-6 min-h-[120px]" style={{ animationDelay: "100ms" }} aria-busy={loading}>
          {loading ? (
            <div className="home-border home-divider grid grid-cols-1 gap-px border sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="home-panel p-4 sm:p-6">
                  <div className={`h-3 w-20 home-skeleton ${reducedMotion ? "" : "animate-pulse"}`} />
                  <div className={`mt-3 h-7 w-28 home-skeleton ${reducedMotion ? "" : "animate-pulse"}`} />
                </div>
              ))}
            </div>
          ) : summary && summary.holding_count === 0 ? (
            <div>
              <p className={`text-lg tracking-wider home-muted ${labelFont}`}>{tr.noData}</p>
              <button
                type="button"
                onClick={() => navigate("/transactions")}
                className="mt-2 font-mono text-sm tracking-wider text-brand-accent transition-colors hover:text-[hsl(var(--home-fg))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 focus-visible:ring-offset-brand-bg-dark active:scale-[0.98]"
              >
                {tr.initiateTx}
              </button>
            </div>
          ) : summary ? (
            <div className="home-border home-divider grid grid-cols-1 gap-px border sm:grid-cols-2 lg:grid-cols-4">
              <div className="home-panel p-4 sm:p-6">
                <p className={`text-sm tracking-wider home-muted ${labelFont}`}>{dailyPnlLabel}</p>
                <output className={`mt-2 block font-mono text-2xl font-bold tabular-nums ${pnlColorDark(summary.daily_pnl)}`}>
                  {dailyPnl}{" "}
                  <span className="text-sm font-normal home-muted">({dailyReturn})</span>
                </output>
              </div>
              <div className="home-panel p-4 sm:p-6">
                <p className={`text-sm tracking-wider home-muted ${labelFont}`}>{tr.currentValue}</p>
                <output className="mt-2 block font-mono text-2xl font-bold tabular-nums home-strong">
                  {totalValue}
                </output>
              </div>
              <div className="home-panel p-4 sm:p-6">
                <p className={`text-sm tracking-wider home-muted ${labelFont}`}>{tr.totalPnl}</p>
                <output className={`mt-2 block font-mono text-2xl font-bold tabular-nums ${pnlColorDark(summary.total_pnl)}`}>
                  {totalPnl}{" "}
                  <span className="text-sm font-normal home-muted">({totalReturn})</span>
                </output>
              </div>
              <div className="home-panel p-4 sm:p-6">
                <p className={`text-sm tracking-wider home-muted ${labelFont}`}>{tr.holdings}</p>
                <output className="mt-2 block font-mono text-2xl font-bold tabular-nums home-strong">
                  {holdingCount} {tr.units}
                </output>
              </div>
            </div>
          ) : (
            <div>
              <p className={`text-lg tracking-wider text-brand-accent ${labelFont}`}>{tr.error}</p>
              <button
                type="button"
                onClick={reload}
                className="mt-2 font-mono text-sm tracking-wider text-brand-accent transition-colors hover:text-[hsl(var(--home-fg))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 focus-visible:ring-offset-brand-bg-dark active:scale-[0.98]"
              >
                {tr.retry}
              </button>
            </div>
          )}
        </section>

        {/* System status */}
        {summary && summary.holding_count > 0 && (
          <section className="fade-in-up mb-6" style={{ animationDelay: "200ms" }}>
            <div className="home-border home-panel border p-4">
              <p className={`text-sm tracking-wider home-muted ${labelFont}`}>{tr.systemStatus}</p>
              <p className="mt-2 font-mono text-xs tracking-wider">
                <span className="home-muted">{tr.market}:</span>{" "}
                <span className={mkt ? "text-gain" : "home-muted"}>
                  {mkt ? tr.marketOpen : tr.marketClosed}
                </span>
                <span aria-hidden="true" className="mx-3 home-muted">///</span>
                <span className="home-muted">{tr.navDate}:</span>{" "}
                <span className={summary.as_of_date === todayStr ? "text-gain" : "home-strong"}>
                  {navStatus}
                </span>
                <span aria-hidden="true" className="mx-3 home-muted">///</span>
                <span className="home-muted">{tr.concentration}:</span>{" "}
                <span className={concentrationColor(summary.max_single_weight)}>
                  {concentrationLabel(summary.max_single_weight, tr)}
                  {summary.max_single_weight ? ` ${(summary.max_single_weight * 100).toFixed(1)}%` : ""}
                </span>
              </p>
            </div>
          </section>
        )}

        {/* Navigation — asymmetric bento (TX + AI span 2 cols on desktop) */}
        <section className="fade-in-up" style={{ animationDelay: "300ms" }}>
          <p className={`mb-4 text-sm tracking-wider home-muted ${labelFont}`}>{tr.navigation}</p>
          <div className="home-border home-divider grid grid-cols-2 gap-px border sm:grid-cols-4">
            {t.quickActions.map(({ label, desc }, i) => {
              const codes = ["TX", "NV", "PS", "RT", "RK", "AI"]
              const routes = ["/transactions", "/nav", "/positions", "/returns", "/risk", "/ai"]
              const isWide = i === 0 || i === 5
              return (
                <button
                  key={routes[i]}
                  type="button"
                  onClick={() => navigate(routes[i])}
                  className={`home-panel home-card group relative cursor-pointer p-4 text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 focus-visible:ring-offset-brand-bg-dark active:scale-[0.98] sm:p-6 ${isWide ? "sm:col-span-2" : ""}`}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1 top-1 h-2 w-2 border-l border-t border-brand-accent opacity-0 transition-opacity group-hover:opacity-100"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-1 bottom-1 h-2 w-2 border-r border-b border-brand-accent opacity-0 transition-opacity group-hover:opacity-100"
                  />
                  <div className={`flex items-center gap-3 ${isWide ? "sm:flex-row sm:items-center" : "flex-col"}`}>
                    <p className="font-mono text-2xl font-bold">{codes[i]}</p>
                    <div className={isWide ? "sm:border-l sm:border-[hsl(var(--home-border))] sm:pl-3" : ""}>
                      <p className={`text-sm ${labelFont}`}>{label}</p>
                      <p className={`mt-0.5 home-card-desc text-xs ${descFont}`}>
                        {desc}
                      </p>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="home-border border-t">
        <div className="mx-auto max-w-5xl px-6 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span aria-hidden="true" className="font-mono text-sm text-brand-accent">+</span>
              <span className="font-mono text-xs uppercase tracking-wider home-muted">ZFUNDPILOT ®</span>
              <span className="font-mono text-xs uppercase tracking-wider home-muted">v{authStatus?.version ?? "..."}</span>
            </div>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider home-muted transition-colors hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 focus-visible:ring-offset-brand-bg-dark active:scale-[0.98]"
            >
              <span>[ GITHUB ]</span>
              <span
                aria-hidden="true"
                className="inline-block translate-x-0 home-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand-accent"
              >
                ↗
              </span>
            </a>
          </div>
          <p className={`mt-2 text-[11px] tracking-wider home-muted ${lang === "zh" ? "font-sans" : "font-mono uppercase"}`}>
            {tr.disclaimer}
          </p>
        </div>
      </footer>
    </div>
  )
}
