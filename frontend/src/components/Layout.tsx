import { useState, useEffect, useRef } from "react"
import { NavLink, Outlet, useLocation } from "react-router-dom"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { api } from "@/api/client"
import Logo from "./Logo"
import {
  LayoutDashboard,
  ArrowLeftRight,
  Briefcase,
  RefreshCw,
  TrendingUp,
  Activity,
  Bot,
  GitCompare,
  FlaskConical,
  Star,
  Inbox,
  Search as SearchIcon,
  Gauge,
  Settings as SettingsIcon,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  House,
  Github,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { getColorTheme, getColorThemeAsync, applyColorTheme } from "@/lib/colorTheme"
import ThemeToggle from "./ThemeToggle"
import LanguageToggle from "./LanguageToggle"
import NotificationBell from "./NotificationBell"
import { useLang } from "@/i18n/LanguageContext"
import { useCompare } from "@/contexts/CompareContext"

const STORAGE_KEY = "zfundpilot_sidebar_collapsed"

const navGroups = [
  {
    labelKey: "groupOverview" as const,
    items: [
      { to: "/", labelKey: "home" as const, icon: House },
      { to: "/overview", labelKey: "overview" as const, icon: LayoutDashboard },
    ],
  },
  {
    labelKey: "groupTrading" as const,
    items: [
      { to: "/positions", labelKey: "positions" as const, icon: Briefcase },
      { to: "/transactions", labelKey: "transactions" as const, icon: ArrowLeftRight },
      { to: "/proposals", labelKey: "proposals" as const, icon: Inbox },
      { to: "/nav", labelKey: "navUpdate" as const, icon: RefreshCw },
    ],
  },
  {
    labelKey: "groupAnalysis" as const,
    items: [
      { to: "/returns", labelKey: "returns" as const, icon: TrendingUp },
      { to: "/risk", labelKey: "risk" as const, icon: Activity },
      { to: "/compare", labelKey: "compare" as const, icon: GitCompare },
      { to: "/screener", labelKey: "screener" as const, icon: SearchIcon },
      { to: "/valuation", labelKey: "valuation" as const, icon: Gauge },
      { to: "/watchlist", labelKey: "watchlist" as const, icon: Star },
      { to: "/backtest", labelKey: "backtest" as const, icon: FlaskConical },
      { to: "/ai", labelKey: "aiChat" as const, icon: Bot },
    ],
  },
]

const bottomNav = { to: "/settings", labelKey: "settings" as const, icon: SettingsIcon }

function NavLinks({ collapsed, onNavigate, dividendCount, tpSlCount, compareCount, proposalCount }: { collapsed: boolean; onNavigate?: () => void; dividendCount: number; tpSlCount: number; compareCount: number; proposalCount: number }) {
  const { t } = useLang()

  const linkClass = (isActive: boolean) =>
    cn(
      "flex items-center rounded-lg text-sm font-medium transition-colors duration-200",
      collapsed ? "justify-center px-0 py-2" : "gap-3 px-3 py-2",
      isActive
        ? "bg-primary/10 text-primary"
        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
    )

  return (
    <nav className={cn("flex-1 overflow-y-auto py-2", collapsed ? "px-2" : "px-3")}>
      {navGroups.map((group) => (
        <div key={group.labelKey} className="mb-1">
          {!collapsed && (
            <p className="px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">{t.nav[group.labelKey]}</p>
          )}
          {group.items.map(({ to, labelKey, icon: Icon }) => {
            const showBadge = to === "/transactions" && dividendCount > 0
            const showTpSlBadge = to === "/returns" && tpSlCount > 0
            const showCompareBadge = to === "/compare" && compareCount > 0
            const showProposalBadge = to === "/proposals" && proposalCount > 0
            return (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              onClick={onNavigate}
              className={({ isActive }) => linkClass(isActive)}
              title={collapsed ? t.nav[labelKey] : undefined}
            >
              <span className="relative shrink-0">
                <Icon className="h-[18px] w-[18px]" />
                {collapsed && showBadge && (
                  <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-destructive ring-1 ring-card" />
                )}
                {collapsed && showTpSlBadge && (
                  <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-destructive ring-1 ring-card" />
                )}
                {collapsed && showCompareBadge && (
                  <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-primary ring-1 ring-card" />
                )}
                {collapsed && showProposalBadge && (
                  <span className="absolute -top-1 -right-1.5 h-2 w-2 rounded-full bg-warning ring-1 ring-card" />
                )}
              </span>
              {!collapsed && <span className="whitespace-nowrap">{t.nav[labelKey]}</span>}
              {!collapsed && showBadge && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-semibold">
                  {dividendCount > 99 ? "99+" : dividendCount}
                </span>
              )}
              {!collapsed && showTpSlBadge && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-semibold">
                  {tpSlCount > 99 ? "99+" : tpSlCount}
                </span>
              )}
              {!collapsed && showCompareBadge && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold">
                  {compareCount > 99 ? "99+" : compareCount}
                </span>
              )}
              {!collapsed && showProposalBadge && (
                <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-warning text-warning-foreground text-[10px] font-semibold">
                  {proposalCount > 99 ? "99+" : proposalCount}
                </span>
              )}
            </NavLink>
            )
          })}
        </div>
      ))}
      <div className="mt-2 border-t border-border pt-2">
        <NavLink
          to={bottomNav.to}
          onClick={onNavigate}
          className={({ isActive }) => linkClass(isActive)}
          title={collapsed ? t.nav[bottomNav.labelKey] : undefined}
        >
          <bottomNav.icon className="h-[18px] w-[18px] shrink-0" />
          {!collapsed && <span className="whitespace-nowrap">{t.nav[bottomNav.labelKey]}</span>}
        </NavLink>
      </div>
    </nav>
  )
}

export default function Layout() {
  const { t } = useLang()
  const { count: compareCount } = useCompare()
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) === "true" } catch { return false }
  })
  const [mobileOpen, setMobileOpen] = useState(false)
  const [dividendCount, setDividendCount] = useState(0)
  const [tpSlCount, setTpSlCount] = useState(0)
  const [proposalCount, setProposalCount] = useState(0)
  const location = useLocation()
  const mainRef = useRef<HTMLElement>(null)

  useEffect(() => { setMobileOpen(false) }, [location.pathname])

  // 路由切换后回到顶部：main 是持久滚动容器，否则从长列表切页会停在新页面中间
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [location.pathname])

  useEffect(() => {
    if (!mobileOpen) return
    // Radix Dialog 负责焦点陷阱与焦点还原；这里额外锁定主滚动容器
    const main = mainRef.current
    if (!main) return
    const prev = main.style.overflow
    main.style.overflow = "hidden"
    return () => { main.style.overflow = prev }
  }, [mobileOpen])

  // 打开抽屉后若视口变为桌面宽度，抽屉会被 md:hidden 隐藏但焦点陷阱仍在，需主动关闭
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 768px)")
    const handler = (e: MediaQueryListEvent) => { if (e.matches) setMobileOpen(false) }
    mql.addEventListener("change", handler)
    return () => mql.removeEventListener("change", handler)
  }, [])

  useEffect(() => {
    applyColorTheme(getColorTheme())
    getColorThemeAsync().then(applyColorTheme).catch(() => {})
  }, [])

  useEffect(() => {
    let active = true
    const fetchCounts = () => {
      api.getPendingDividendAlertCount().then(r => { if (active) setDividendCount(r.count) }).catch(() => {})
      api.getPendingAlertCount("tp_sl").then(r => { if (active) setTpSlCount(r.count) }).catch(() => {})
      api.getProposalCount().then(r => { if (active) setProposalCount(r.pending) }).catch(() => {})
    }
    fetchCounts()
    const timer = setInterval(fetchCounts, 60000)
    const onChange = () => fetchCounts()
    window.addEventListener("zfund:proposals-changed", onChange)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener("zfund:proposals-changed", onChange)
    }
  }, [location.pathname])

  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(STORAGE_KEY, next ? "true" : "false") } catch {}
  }

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* 跳过导航链接（无障碍） */}
      <a href="#main-content" className="skip-to-content">{t.nav.skipToContent}</a>

      {/* 噪点叠加层 */}
      <div className="grain-overlay" aria-hidden="true" />

      {/* Mobile top bar + drawer（Radix Dialog：焦点陷阱 / 滚动锁定 / 焦点还原） */}
      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <header className="page-header-glass fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 px-4 md:hidden">
          <DialogPrimitive.Trigger asChild>
            <button
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
              aria-label={t.nav.openMenu}
            >
              <Menu className="h-5 w-5" />
            </button>
          </DialogPrimitive.Trigger>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10">
              <Logo className="h-5 w-5" />
            </div>
            <span className="text-base font-bold tracking-tight">ZFundPilot</span>
          </div>
          <NotificationBell className="ml-auto" popoverSide="bottom" popoverAlign="end" />
        </header>

        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm md:hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-64 flex-col sidebar-glass text-card-foreground duration-300 md:hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left"
          >
            <DialogPrimitive.Title className="sr-only">{t.nav.menu}</DialogPrimitive.Title>
            <div className="flex items-center justify-between py-5 px-5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
                  <Logo className="h-6 w-6" />
                </div>
                <span className="text-base font-bold text-foreground tracking-tight whitespace-nowrap">ZFundPilot</span>
              </div>
              <DialogPrimitive.Close asChild>
                <button
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                  aria-label={t.nav.closeMenu}
                >
                  <X className="h-5 w-5" />
                </button>
              </DialogPrimitive.Close>
            </div>

            <NavLinks collapsed={false} onNavigate={() => setMobileOpen(false)} dividendCount={dividendCount} tpSlCount={tpSlCount} compareCount={compareCount} proposalCount={proposalCount} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden md:flex flex-col sidebar-glass text-card-foreground transition-all duration-300",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div className={cn("flex py-5", collapsed ? "flex-col items-center gap-2" : "items-center gap-2.5 px-5")}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Logo className="h-6 w-6" />
          </div>
          {!collapsed && (
            <span className="text-base font-bold text-foreground tracking-tight whitespace-nowrap">ZFundPilot</span>
          )}
          <NotificationBell
            className={collapsed ? undefined : "ml-auto"}
            popoverSide="right"
            popoverAlign="start"
          />
        </div>

        <NavLinks collapsed={collapsed} dividendCount={dividendCount} tpSlCount={tpSlCount} compareCount={compareCount} proposalCount={proposalCount} />

        <div className={cn("border-t border-border", collapsed ? "px-2 py-3" : "px-3 py-3")}>
          <a
            href="https://github.com/Euzohn/ZFundPilot"
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "flex items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
              collapsed ? "justify-center w-full py-2" : "justify-start w-full gap-2 px-3 py-2 text-xs",
            )}
            title={collapsed ? "GitHub" : undefined}
          >
            <Github className="h-4 w-4 shrink-0" />
            {!collapsed && <span className="whitespace-nowrap">GitHub</span>}
          </a>
          <ThemeToggle
            variant="icon"
            label={collapsed ? undefined : t.nav.theme}
            className={cn(
              "mt-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              collapsed ? "justify-center w-full py-2" : "justify-start w-full gap-2 px-3 py-2 text-xs",
            )}
          />
          <LanguageToggle
            variant="icon"
            label={collapsed ? undefined : t.nav.language}
            className={cn(
              "mt-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              collapsed ? "justify-center w-full py-2" : "justify-start w-full gap-2 px-3 py-2 text-xs",
            )}
          />
          <button
            onClick={toggle}
            className={cn(
              "mt-1 flex items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
              collapsed ? "justify-center w-full py-2" : "justify-start w-full gap-2 px-3 py-2 text-xs",
            )}
            title={collapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <><ChevronLeft className="h-4 w-4" /> {t.nav.collapseSidebar}</>}
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main id="main-content" ref={mainRef} className="flex-1 overflow-y-auto pt-14 md:pt-0">
        <div className="mx-auto max-w-7xl px-4 py-4 md:px-8 md:py-6">
          <div key={location.pathname} className="page-transition">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  )
}
