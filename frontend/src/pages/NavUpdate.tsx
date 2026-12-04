import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { useApi } from "@/lib/useApi"
import { api } from "@/api/client"
import type { NavUpdateStatus, Position } from "@/api/types"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import LogoRipple from "@/components/LogoRipple"
import ErrorState from "@/components/ErrorState"
import { RefreshCw, CheckCircle2, XCircle, RotateCw, AlertTriangle } from "lucide-react"
import { navStr, localDateStr } from "@/lib/format"
import PageHeader from "@/components/PageHeader"
import LoadingState from "@/components/LoadingState"
import EmptyState from "@/components/EmptyState"
import { useLang } from "@/i18n/LanguageContext"
import { translateMessage, translateBackendError } from "@/lib/backendLabels"
import { cn } from "@/lib/utils"

export default function NavUpdate() {
  // 和持仓页同源：用 getPositions 取数据（含 latest_date / latest_nav）
  const { data: positions, loading, error, reload } = useApi<Position[]>(() => api.getPositions())
  const [status, setStatus] = useState<NavUpdateStatus | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  // 启动请求已返回、等待轮询确认 running 的阶段（期间保持按钮禁用）
  const pendingStartConfirm = useRef(false)
  const { t } = useLang()

  // 轮询拉取后端进度（从页面挂载时就开始，兼容恢复进行中的更新）
  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const s = await api.getNavUpdateStatus()
        if (!cancelled) {
          setStatus(s)
          // 收到启动后的首个状态响应即放开按钮：running=true 由 updating 接管，
          // 若任务已秒级完成则直接恢复可点，两种情况都不再误触 409
          if (pendingStartConfirm.current) {
            pendingStartConfirm.current = false
            setSubmitting(false)
          }
        }
      } catch {
        // 忽略单次轮询失败；确认标志保留，等下一次成功轮询再放开
      }
    }
    poll()
    const id = setInterval(poll, 1500)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  // 后端完成后自动 reload 持仓数据
  const wasRunning = useRef(false)
  useEffect(() => {
    if (!status) return
    if (status.running) {
      wasRunning.current = true
    } else if (wasRunning.current) {
      wasRunning.current = false
      reload()
    }
  }, [status, reload])

  const todayStr = localDateStr()

  // 按基金代码合并（跨渠道），取 latest_date
  const rows = useMemo(() => {
    if (!positions) return []
    const merged: Record<string, { fund_code: string; fund_name: string; date: string | null; nav: number | null }> = {}
    for (const p of positions) {
      const m = merged[p.fund_code]
      if (!m) {
        merged[p.fund_code] = {
          fund_code: p.fund_code,
          fund_name: p.fund_name || p.fund_code,
          date: p.latest_date,
          nav: p.latest_nav,
        }
      } else {
        // 取最新的日期
        if (p.latest_date && (!m.date || p.latest_date > m.date)) {
          m.date = p.latest_date
          m.nav = p.latest_nav
        }
      }
    }
    return Object.values(merged)
  }, [positions])

  // 需要更新的基金：无净值数据 或 最新净值日期 < 今天
  const needsUpdate = useMemo(() => {
    return rows.filter((r) => !r.date || r.date < todayStr).length
  }, [rows, todayStr])

  // 最近更新日期：所有基金中最新净值日期的最大值
  const lastUpdateDate = useMemo(() => {
    if (rows.length === 0) return ""
    let max = ""
    for (const r of rows) {
      if (r.date && r.date > max) max = r.date
    }
    return max
  }, [rows])

  // 页面获得焦点时自动刷新
  const handleVisibilityChange = useCallback(() => {
    if (document.visibilityState === "visible") {
      reload()
    }
  }, [reload])

  useEffect(() => {
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange)
  }, [handleVisibilityChange])

  const handleUpdate = async () => {
    if (submitting || status?.running) return
    setStartError(null)
    setSubmitting(true)
    try {
      await api.updateNav()
      // 请求返回 ≠ 轮询已确认 running：保持禁用，直到下一次状态轮询返回
      // （见上方 poll effect），堵住窗口内重复点击触发后端 409 的路径
      pendingStartConfirm.current = true
    } catch (e) {
      setStartError(translateBackendError(String(e)))
      setSubmitting(false)
    }
  }

  const updating = !!status?.running
  const results: NavUpdateStatus["results"] | null = !status?.running && status && status.results.length > 0
    ? status.results
    : null
  const okCount = results?.filter((r) => r.ok).length ?? 0
  const failCount = results?.filter((r) => !r.ok).length ?? 0

  // 尾部阶段标签（净值抓取完成后：回填/基准/风险等级等），无则空串走净值抓取文案
  const phaseLabel = status?.phase
    ? (t.navUpdate.phase as Record<string, string>)[status.phase] ?? t.navUpdate.postUpdate
    : ""

  // 合并更新结果
  const displayRows = useMemo(() => {
    if (results) {
      return rows.map((r) => {
        const u = results.find((r2) => r2.fund_code === r.fund_code)
        return { ...r, hasResult: !!u, ok: u?.ok, message: u?.message ?? "", code: u?.code ?? "" }
      })
    }
    return rows.map((r) => ({ ...r, hasResult: false, ok: undefined, message: "", code: "" }))
  }, [rows, results])

  // 排序：待更新在前（无净值 > 净值过时），已更新在后
  const sortedRows = useMemo(() => {
    // slice().sort 而非 toSorted：构建目标无 polyfill，保持 ES2020 运行时兼容
    return displayRows.slice().sort((a, b) => {
      const aNeeds = !a.date || a.date < todayStr ? 0 : 1
      const bNeeds = !b.date || b.date < todayStr ? 0 : 1
      if (aNeeds !== bNeeds) return aNeeds - bNeeds
      if (!a.date && !b.date) return a.fund_code.localeCompare(b.fund_code)
      if (!a.date) return -1
      if (!b.date) return 1
      if (a.date !== b.date) return a.date < b.date ? -1 : 1
      return a.fund_code.localeCompare(b.fund_code)
    })
  }, [displayRows, todayStr])

  // 状态列渲染：更新结果优先，其次按净值新鲜度给出徽章/图标（早返回，避免嵌套三元）
  const renderStatus = (r: (typeof displayRows)[number]) => {
    if (r.hasResult) {
      if (r.ok) {
        return <span title={t.navUpdate.updateSuccess}><CheckCircle2 className="h-4 w-4 text-success inline" /></span>
      }
      return (
        <span className="inline-flex items-center gap-1 text-destructive" title={translateMessage(r.code, r.message)} aria-label={`${t.common.failed}: ${translateMessage(r.code, r.message)}`}>
          <XCircle className="h-4 w-4" />
          <span className="text-[10px]">{t.common.failed}</span>
        </span>
      )
    }
    if (!r.date) {
      return (
        <Badge variant="outline" className="text-warning border-warning/40 bg-warning/10 text-[11px] px-1.5 py-0">
          {t.navUpdate.outdated}
        </Badge>
      )
    }
    if (r.date < todayStr) {
      return (
        <Badge variant="outline" className="text-warning border-warning/40 bg-warning/10 text-[11px] px-1.5 py-0">
          {t.navUpdate.stale}
        </Badge>
      )
    }
    return <span title={t.navUpdate.upToDate}><CheckCircle2 className="h-4 w-4 text-success inline" /></span>
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t.navUpdate.title} icon={<RefreshCw className="h-5 w-5" />} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 md:gap-4">
        <Card>
          <CardContent className="flex items-center justify-between p-4 md:p-6">
            <div>
              <p className="text-sm text-muted-foreground">{t.navUpdate.fundCount}</p>
              <p className="text-xl md:text-2xl font-bold">{rows.length} {t.navUpdate.units}</p>
            </div>
            <RefreshCw className="h-8 w-8 text-primary" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4 md:p-6">
            <div>
              <p className="text-sm text-muted-foreground">{t.navUpdate.pendingUpdateCount}</p>
              <p className="text-xl md:text-2xl font-bold">
                <span className={needsUpdate > 0 ? "text-warning" : "text-success"}>{needsUpdate}</span>
                <span className="text-base text-muted-foreground"> / {rows.length}</span>
              </p>
            </div>
            <AlertTriangle className={`h-8 w-8 ${needsUpdate > 0 ? "text-warning" : "text-success"}`} />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 md:p-6">
            <p className="text-sm text-muted-foreground">{t.navUpdate.navLastUpdate}</p>
            <p className="text-xl md:text-2xl font-bold">
              {lastUpdateDate || t.navUpdate.notUpdated}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {lastUpdateDate === todayStr ? t.navUpdate.isLatest : lastUpdateDate ? t.navUpdate.notLatest : ""}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.navUpdate.batchUpdate}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {t.navUpdate.dataSourceHint}
          </p>
          {!updating && (
            <Button onClick={handleUpdate} disabled={submitting} className="w-full">
              <RefreshCw className={cn("mr-2 h-4 w-4", submitting && "animate-spin")} />
              {submitting ? t.navUpdate.fetching : t.navUpdate.updateAllNav}
            </Button>
          )}

          {startError && (
            <p className="text-sm text-destructive">{t.navUpdate.startFailed}: {startError}</p>
          )}

          {updating && (
            <div className="flex flex-col items-center gap-3 py-4">
              <LogoRipple className="h-12 w-12" />
              <div className="h-2 w-full max-w-sm rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-500 ease-out"
                  style={{ width: `${status?.total ? Math.round((status.done / status.total) * 100) : 0}%` }}
                />
              </div>
              {status?.phase ? (
                <>
                  <p className="text-sm text-muted-foreground">{phaseLabel}…</p>
                  <p className="text-xs text-muted-foreground/60">
                    {status?.done ?? 0}/{status?.total ?? 0} {t.navUpdate.units}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t.navUpdate.fetchingNav} ({status?.done ?? 0}/{status?.total ?? 0})
                  </p>
                  {status?.current && (
                    <p className="font-mono text-xs text-muted-foreground/70">{status.current}</p>
                  )}
                </>
              )}
            </div>
          )}

          {!updating && status?.error && (
            <p className="text-sm text-destructive">{t.navUpdate.updateError}: {status.error}</p>
          )}

          {results && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex items-center gap-1 text-success">
                  <CheckCircle2 className="h-4 w-4" /> {t.common.success} {okCount} {t.navUpdate.units}
                </span>
                {failCount > 0 && (
                  <span className="flex items-center gap-1 text-destructive">
                    <XCircle className="h-4 w-4" /> {t.common.failed} {failCount} {t.navUpdate.units}
                  </span>
                )}
              </div>
              {failCount > 0 && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3">
                  {results.filter((r) => !r.ok).map((r) => (
                    <p key={r.fund_code} className="text-sm text-destructive">
                      {`${r.fund_code}: ${translateMessage(r.code, r.message)}`}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base">
            {t.navUpdate.fundNavList}
            {results && <span className="text-sm text-muted-foreground font-normal ml-2">{t.navUpdate.updateResultLabel}</span>}
          </CardTitle>
          <Button variant="outline" size="sm" onClick={() => reload()} className="h-8">
            <RotateCw className="mr-1 h-3.5 w-3.5" /> {t.common.refresh}
          </Button>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState size="md" />
          ) : error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : sortedRows.length === 0 ? (
            <EmptyState title={t.navUpdate.noFundData} />
          ) : (
            <Table className="[&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-3 sm:[&_th]:px-3">
              <TableHeader>
                <TableRow>
                  <TableHead>{t.navUpdate.fundName}</TableHead>
                  <TableHead>{t.navUpdate.latestDate}</TableHead>
                  <TableHead className="text-right">{t.navUpdate.latestNav}</TableHead>
                  <TableHead className="text-center">{t.navUpdate.status}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedRows.map((r) => {
                  const outdated = !r.date || r.date < todayStr
                  return (
                    <TableRow key={r.fund_code} className={outdated ? "bg-warning/10" : ""}>
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-medium max-w-[160px] truncate" title={r.fund_name}>
                            {r.fund_name}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">{r.fund_code}</span>
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">{r.date ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{navStr(r.nav)}</TableCell>
                      <TableCell className="text-center">
                        {renderStatus(r)}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}