import { useState, useCallback, useEffect, useMemo, useRef } from "react"
import { api } from "@/api/client"
import type { FundFilterItem, FundSparkline } from "@/api/types"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { translateFundType, translateIndexTag, translateSector } from "@/lib/taxonomyLabels"
import PageHeader from "@/components/PageHeader"
import LoadingState from "@/components/LoadingState"
import EmptyState from "@/components/EmptyState"
import MiniSparkline from "@/components/MiniSparkline"
import { makeSortHeader } from "@/components/SortHeader"
import { pct, pnlColor } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useLang } from "@/i18n/LanguageContext"
import { useCompare } from "@/contexts/CompareContext"
import { toast } from "sonner"
import { Search, RefreshCw, Check, Star, GitCompare, Loader2 } from "lucide-react"

type SortField = "code" | "1y" | "max_drawdown" | "volatility" | "scale" | "institution_ratio"

const PAGE_SIZE = 50

function isConnectionError(error: unknown): boolean {
  return error instanceof TypeError || (
    error instanceof Error &&
    /Failed to fetch|Load failed|NetworkError|ERR_EMPTY_RESPONSE/i.test(error.message)
  )
}

// 指数分类徽章配色（宽基/行业/主题）
const INDEX_TAG_STYLE: Record<string, string> = {
  broad: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400",
  sector: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  theme: "border-violet-500/30 bg-violet-500/10 text-violet-600 dark:text-violet-400",
}

export default function Screener() {
  const { t } = useLang()
  const { addCodes } = useCompare()

  const [types, setTypes] = useState<string[]>([])
  const [sectors, setSectors] = useState<string[]>([])
  const [keyword, setKeyword] = useState("")
  const [results, setResults] = useState<FundFilterItem[]>([])
  const [sparklines, setSparklines] = useState<Record<string, FundSparkline>>({})
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [metricsLoading, setMetricsLoading] = useState(false)
  const [error, setError] = useState("")
  const [searched, setSearched] = useState(false)
  const [page, setPage] = useState(0)
  const [sortField, setSortField] = useState<SortField>("1y")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [availTypes, setAvailTypes] = useState<string[]>([])
  const [availSectors, setAvailSectors] = useState<string[]>([])

  const skipAutoSearch = useRef(true)
  const searchIdRef = useRef(0)
  const searchAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    api.getKeywordMaps().then((m) => {
      setAvailTypes(m.available_types)
      setAvailSectors(m.available_sectors)
    }).catch(() => {})
  }, [])

  useEffect(() => () => {
    searchAbortRef.current?.abort()
    searchIdRef.current += 1
  }, [])

  const isCodeSearch = (kw: string) => /^\d{6}$/.test(kw)

  const handleSearch = useCallback(async (offsetOverride?: number) => {
    searchAbortRef.current?.abort()
    const controller = new AbortController()
    searchAbortRef.current = controller
    const kw = keyword.trim()
    const codeMode = isCodeSearch(kw)
    const searchTypes = codeMode ? [] : types
    const searchSectors = codeMode ? [] : sectors
    const mySearchId = ++searchIdRef.current
    const offset = offsetOverride ?? 0

    setPage(Math.floor(offset / PAGE_SIZE))
    setSearched(true)
    setError("")
    setSelected(new Set())
    setMetricsLoading(false)
    setSparklines({})

    // Phase 1: basic results (fast)
    setLoading(true)
    setResults([])
    setTotal(0)
    try {
      const res = await api.filterFunds({
        types: searchTypes, sectors: searchSectors, keyword: kw, limit: PAGE_SIZE, offset,
        with_metrics: false, signal: controller.signal,
      })
      if (mySearchId !== searchIdRef.current) return
      if (res.ok) {
        setResults(res.funds)
        setTotal(res.total)
        // 迷你走势：一次批量取回（本地 DB 读取，快）；失败静默降级，不阻塞列表
        api.getSparklines(res.funds.map(f => f.code)).then((sres) => {
          if (mySearchId !== searchIdRef.current) return
          const map: Record<string, FundSparkline> = {}
          for (const s of sres.sparklines) map[s.code] = s
          setSparklines(map)
        }).catch(() => { /* 走势缺失时显示「—」 */ })
      } else {
        setError(res.message)
        setLoading(false)
        return
      }
    } catch (e: unknown) {
      if (mySearchId !== searchIdRef.current) return
      setError(isConnectionError(e) ? t.screener.connectionFailed : e instanceof Error ? e.message : t.screener.searchFailed)
      setLoading(false)
      return
    }
    setLoading(false)

    // Phase 2: enrich with metrics (slow, non-blocking)
    if (mySearchId !== searchIdRef.current) return
    setMetricsLoading(true)
    try {
      const res2 = await api.filterFunds({
        types: searchTypes, sectors: searchSectors, keyword: kw, limit: PAGE_SIZE, offset,
        with_metrics: true, signal: controller.signal,
      })
      if (mySearchId !== searchIdRef.current) return
      if (res2.ok) {
        const metricsMap = new Map(res2.funds.map(f => [f.code, f]))
        setResults(prev => prev.map(f => {
          const m = metricsMap.get(f.code)
          return m ? { ...f, returns: m.returns, risk: m.risk, scale: m.scale, manager: m.manager, inception_date: m.inception_date, institution_ratio: m.institution_ratio, individual_ratio: m.individual_ratio, internal_ratio: m.internal_ratio, holder_report_date: m.holder_report_date } : f
        }))
      }
    } catch {
      // silently fail — basic results still usable
    } finally {
      if (mySearchId === searchIdRef.current) setMetricsLoading(false)
    }
  }, [types, sectors, keyword, t.screener.connectionFailed, t.screener.searchFailed])

  // Auto-search on filter chip change
  useEffect(() => {
    if (skipAutoSearch.current) {
      skipAutoSearch.current = false
      return
    }
    handleSearch(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [types, sectors])

  const toggleType = (tp: string) => {
    setTypes((prev) => prev.includes(tp) ? prev.filter((x) => x !== tp) : [...prev, tp])
  }
  const toggleSector = (s: string) => {
    setSectors((prev) => prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s])
  }
  const toggleSelect = (code: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code); else next.add(code)
      return next
    })
  }

  const toggleSort = (field: string) => {
    if (sortField === field) {
      setSortDir((d) => d === "asc" ? "desc" : "asc")
    } else {
      setSortField(field as SortField)
      setSortDir("desc")
    }
  }

  const getSortValue = (f: FundFilterItem, field: SortField): number | string => {
    switch (field) {
      case "code": return f.code
      case "1y": return f.returns?.["1y"] ?? -Infinity
      case "max_drawdown": return f.risk?.max_drawdown ?? Infinity
      case "volatility": return f.risk?.volatility ?? Infinity
      case "scale": return f.scale ?? -Infinity
      case "institution_ratio": return f.institution_ratio ?? -Infinity
    }
  }

  const sorted = useMemo(() => {
    const copy = [...results]
    copy.sort((a, b) => {
      const va = getSortValue(a, sortField)
      const vb = getSortValue(b, sortField)
      const cmp = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number)
      return sortDir === "asc" ? cmp : -cmp
    })
    return copy
  }, [results, sortField, sortDir])

  const SortHeader = makeSortHeader({ sortField, sortDir, toggleSort })

  const handleAddToCompare = () => {
    if (selected.size === 0) return
    addCodes(Array.from(selected))
    setSelected(new Set())
    toast.success(t.screener.addedToCompare.replace("{count}", String(selected.size)))
  }

  const handleAddSelectedToWatchlist = async () => {
    const codes = Array.from(selected)
    if (codes.length === 0) return
    // 各添加请求相互独立，并行执行；重复添加（already_exists）视为已存在，不算失败
    const outcomes = await Promise.all(codes.map(async (c) => {
      try {
        await api.addToWatchlist(c)
        return true
      } catch (e) {
        return (e as { code?: string }).code === "already_exists" || (e as { status?: number }).status === 409
      }
    }))
    const failed = outcomes.filter((ok) => !ok).length
    if (failed === codes.length) {
      // 全部失败：如实报错并保留选中集，便于重试
      toast.error(t.watchlist.addFailed)
      return
    }
    if (failed > 0) {
      toast.warning(`${t.watchlist.addFailed} (${failed}/${codes.length})`)
    } else {
      toast.success(t.watchlist.added)
    }
    setSelected(new Set())
  }

  const codeMode = isCodeSearch(keyword.trim())

  const MetricCell = ({ value, color }: { value: number | null | undefined; color?: string }) => {
    if (value != null) {
      return <span className={cn("tabular-nums font-medium", color)}>{pct(value)}</span>
    }
    if (metricsLoading) {
      return <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
    }
    return <span className="text-muted-foreground">—</span>
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t.screener.title} icon={<Search className="h-5 w-5" />} />

      <Card>
        <CardContent className="p-4">
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 text-xs text-muted-foreground">{t.compare.assetType}</p>
              <div className="flex flex-wrap gap-2">
                {availTypes.map((tp) => (
                  <label key={tp} className={cn(
                    "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors",
                    "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
                    types.includes(tp) ? "border-primary/40 bg-primary/10 text-primary" : "border-border hover:bg-muted/50",
                  )}>
                    <input type="checkbox" checked={types.includes(tp)} onChange={() => toggleType(tp)} className="sr-only" />
                    {types.includes(tp) && <Check className="h-3 w-3" />}
                    {tp}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs text-muted-foreground">{t.compare.sector}</p>
              <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
                {availSectors.map((s) => (
                  <label key={s} className={cn(
                    "inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors shrink-0",
                    "focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
                    sectors.includes(s) ? "border-primary/40 bg-primary/10 text-primary" : "border-border hover:bg-muted/50",
                  )}>
                    <input type="checkbox" checked={sectors.includes(s)} onChange={() => toggleSector(s)} className="sr-only" />
                    {sectors.includes(s) && <Check className="h-3 w-3" />}
                    {s}
                  </label>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <Input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSearch(0) }}
                placeholder={t.compare.nameOrCode}
                className="h-9 text-sm flex-1"
              />
              <Button size="sm" onClick={() => handleSearch(0)} disabled={loading}>
                {loading ? <RefreshCw className="mr-1 h-4 w-4 animate-spin" /> : <Search className="mr-1 h-4 w-4" />}
                {loading ? t.screener.loadingMetrics : t.common.search}
              </Button>
            </div>

            {codeMode && (types.length > 0 || sectors.length > 0) && (
              <p className="text-xs text-muted-foreground">{t.screener.codeSearchHint}</p>
            )}
            {error && <p className="text-xs text-loss-700">{error}</p>}
          </div>
        </CardContent>
      </Card>

      {loading && (
        <Card>
          <CardContent className="py-16">
            <LoadingState />
          </CardContent>
        </Card>
      )}

      {!loading && !error && results.length > 0 && (
        <>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3">
              <p className="text-xs text-muted-foreground">
                {t.compare.resultCount.replace("{total}", String(total)).replace("{shown}", String(results.length))}
              </p>
              {metricsLoading && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t.screener.metricsLoading}
                </span>
              )}
            </div>
            {selected.size > 0 && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={handleAddToCompare}>
                  <GitCompare className="mr-1 h-3.5 w-3.5" />
                  {t.screener.addToCompare} ({selected.size})
                </Button>
                <Button size="sm" variant="outline" onClick={handleAddSelectedToWatchlist}>
                  <Star className="mr-1 h-3.5 w-3.5" />
                  {t.screener.addToWatchlist} ({selected.size})
                </Button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-md border">
            <Table className="w-full text-sm">
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-8 px-2 py-2 text-left" />
                  <SortHeader field="code" className="px-2 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">{t.common.code}</SortHeader>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground">{t.common.name}</TableHead>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground">{t.common.type}</TableHead>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">{t.screener.indexTag}</TableHead>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground">{t.compare.sector}</TableHead>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground whitespace-nowrap">{t.screener.trend}</TableHead>
                  <SortHeader field="1y" className="px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">{t.screener.return1y}</SortHeader>
                  <SortHeader field="max_drawdown" className="px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">{t.compare.maxDrawdown}</SortHeader>
                  <SortHeader field="volatility" className="px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">{t.compare.volatility}</SortHeader>
                  <SortHeader field="scale" className="px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">{t.compare.scale}</SortHeader>
                  <SortHeader field="institution_ratio" className="px-2 py-2 text-right text-xs font-medium text-muted-foreground whitespace-nowrap">{t.screener.institutionRatio}</SortHeader>
                  <TableHead className="px-2 py-2 text-left text-xs font-medium text-muted-foreground">{t.compare.manager}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((f) => (
                  <TableRow key={f.code} className="border-t border-border/50">
                    <TableCell className="px-2 py-1.5">
                      <input type="checkbox" checked={selected.has(f.code)} onChange={() => toggleSelect(f.code)} className="h-4 w-4 accent-blue-600" aria-label={`${f.code} ${f.name}`} />
                    </TableCell>
                    <TableCell className="px-2 py-1.5 font-mono text-xs">{f.code}</TableCell>
                    <TableCell className="max-w-[200px] truncate px-2 py-1.5 text-xs" title={f.name}>{f.name}</TableCell>
                    <TableCell className="px-2 py-1.5 text-xs">{translateFundType(f.type)}</TableCell>
                    <TableCell className="px-2 py-1.5 text-xs">
                      {f.index_tag ? (
                        <span className={cn(
                          "inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
                          INDEX_TAG_STYLE[f.index_tag],
                        )}>
                          {translateIndexTag(f.index_tag)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-xs">{f.sector ? translateSector(f.sector) : "—"}</TableCell>
                    <TableCell className="px-2 py-1.5">
                      <div className="w-20">
                        <MiniSparkline
                          data={sparklines[f.code]?.points ?? []}
                          title={sparklines[f.code]?.start
                            ? `${sparklines[f.code].start} ~ ${sparklines[f.code].end}`
                            : undefined}
                        />
                      </div>
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right text-xs">
                      <MetricCell value={f.returns?.["1y"]} color={pnlColor(f.returns?.["1y"] ?? 0)} />
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right text-xs">
                      <MetricCell value={f.risk?.max_drawdown} color="text-loss-700" />
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right text-xs">
                      <MetricCell value={f.risk?.volatility} />
                    </TableCell>
                    <TableCell className="px-2 py-1.5 text-right text-xs tabular-nums">
                      {f.scale != null ? f.scale.toFixed(1) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell
                      className="px-2 py-1.5 text-right text-xs tabular-nums"
                      title={f.holder_report_date
                        ? `${t.screener.institutionRatio} · ${f.holder_report_date}`
                        : undefined}
                    >
                      {f.institution_ratio != null
                        ? `${f.institution_ratio.toFixed(1)}%`
                        : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="max-w-[100px] truncate px-2 py-1.5 text-xs text-muted-foreground" title={f.manager}>{f.manager || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {total > PAGE_SIZE && (
            <div className="flex items-center justify-end gap-2">
              <span className="text-xs text-muted-foreground">
                {t.screener.pageOf
                  .replace("{page}", String(page + 1))
                  .replace("{pages}", String(Math.max(1, Math.ceil(total / PAGE_SIZE))))}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page === 0 || loading}
                onClick={() => handleSearch((page - 1) * PAGE_SIZE)}
              >
                {t.screener.prevPage}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={(page + 1) * PAGE_SIZE >= total || loading}
                onClick={() => handleSearch((page + 1) * PAGE_SIZE)}
              >
                {t.screener.nextPage}
              </Button>
            </div>
          )}
        </>
      )}

      {!loading && !error && results.length === 0 && searched && (
        <Card>
          <CardContent className="py-16">
            <EmptyState title={t.screener.noResults} size="lg" />
          </CardContent>
        </Card>
      )}

      {!loading && !error && results.length === 0 && !searched && (
        <Card>
          <CardContent className="py-16">
            <EmptyState title={t.screener.empty} size="lg" />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
