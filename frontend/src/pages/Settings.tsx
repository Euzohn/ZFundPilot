import { useState, useEffect, useRef, type Dispatch, type SetStateAction } from "react"
import { LineChart, Line, ResponsiveContainer } from "recharts"
import { getChannels, getChannelsAsync, saveChannels, getDefaultChannels, invalidateChannelsCache } from "@/lib/channels"
import { getChannelColors, getChannelColorsAsync, saveChannelColors, getDefaultChannelColors, getPalette, invalidateChannelColorsCache } from "@/lib/channelColors"
import { getColorTheme, getColorThemeAsync, saveColorTheme, applyColorTheme, type ColorTheme } from "@/lib/colorTheme"
import { formatRelativeTime, formatTokens } from "@/lib/format"
import { isTokenExpiringSoon } from "@/lib/tokenExpiry"
import { translateBackendError } from "@/lib/backendLabels"
import PageHeader from "@/components/PageHeader"
import LoadingState from "@/components/LoadingState"
import ErrorState from "@/components/ErrorState"
import EmptyState from "@/components/EmptyState"
import ConfirmDialog from "@/components/ConfirmDialog"
import { useApi } from "@/lib/useApi"
import { api } from "@/api/client"
import { clearToken, setToken } from "@/lib/auth"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Checkbox } from "@/components/ui/checkbox"
import { Select } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import ThemeToggle from "@/components/ThemeToggle"
import FieldError from "@/components/FieldError"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { toast } from "sonner"
import { useLang } from "@/i18n/LanguageContext"
import { cn } from "@/lib/utils"
import { copyText } from "@/lib/clipboard"
import { useTabParam } from "@/hooks/useTabParam"
import type { AIUsageStats, AIUsageDaily, AgentTokenInfo, AgentTokenListResponse, AgentWriteSettings, AuditLog, AuditRetentionConfig, BackupPreview, KeywordMaps, SchedulerStatus, TpSlConfig, VisionConfig } from "@/api/types"
import {
  ChevronUp, ChevronDown, Plus, Trash2, RotateCcw,
  KeyRound, Bot, ShoppingCart, ShieldCheck, Save, RefreshCw,
  SlidersHorizontal, LogOut, Loader2, CheckCircle2, XCircle, Zap, Cable,
  Search, X, Palette, UserCircle, Clock, Archive, FileDown, Gift, Copy,
  Bell, TrendingUp, TrendingDown, Camera, Settings as SettingsIcon,
} from "lucide-react"

function Sparkline({ data }: { data: number[] }) {
  if (!data || data.length < 2) return null
  const chartData = data.map((v, i) => ({ i, v }))
  return (
    <ResponsiveContainer width="100%" height={40}>
      <LineChart data={chartData}>
        <Line type="monotone" dataKey="v" stroke="hsl(var(--primary))" strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  )
}

const AGENT_SCOPE_KEYS = [
  "portfolio:read",
  "funds:read",
  "health:read",
  "transactions:read",
  "watchlist:read",
  "alerts:read",
  "plans:read",
  "watchlist:write",
  "data:refresh",
  "transactions:propose",
  "plans:propose",
  "alerts:propose",
  "transactions:create",
] as const

// 新 scope 默认不勾选，避免签发时静默扩权；需要时由用户显式勾选。
const AGENT_DEFAULT_SCOPES = ["portfolio:read", "funds:read", "health:read"] as const

// 新签发令牌的明文（仅显示一次）。状态提升到 Settings 父级保存：
// Radix Tabs 切换会卸载非活动面板，留在父级内存可保证切回 tab 仍可见/可复制，
// 且不写入浏览器存储（刷新页面即清除，与“仅显示一次”的安全提示一致）。
interface CreatedAgentToken {
  id: number
  token: string
  name: string
}

function AgentWritePanel() {
  const { t } = useLang()
  const { data, loading, error, reload } = useApi<AgentWriteSettings>(() => api.getAgentWriteSettings(), [])
  const [toggling, setToggling] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [password, setPassword] = useState("")
  const [passwordError, setPasswordError] = useState("")

  const disable = async () => {
    setToggling(true)
    try {
      await api.updateAgentWriteSettings(false)
      toast.success(t.settings.agentWriteDisabledToast)
      await reload()
    } catch (e) {
      toast.error(`${t.common.operationFailed}: ${e}`)
    } finally {
      setToggling(false)
    }
  }

  const handleToggle = () => {
    if (!data || toggling) return
    // 关闭不需要密码；开启需弹窗输入当前登录密码
    if (data.enabled) {
      void disable()
      return
    }
    setPassword("")
    setPasswordError("")
    setDialogOpen(true)
  }

  const confirmEnable = async () => {
    if (!password) {
      setPasswordError(t.settings.agentWritePasswordRequired)
      return
    }
    setToggling(true)
    try {
      await api.updateAgentWriteSettings(true, password)
      setDialogOpen(false)
      toast.success(t.settings.agentWriteEnabledToast)
      await reload()
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === "wrong_password") {
        setPasswordError(t.settings.agentWriteWrongPassword)
        return
      }
      setDialogOpen(false)
      if (err.code === "auth_required") toast.error(t.settings.agentWriteAuthHint)
      else if (err.code === "env_forced_off") toast.error(t.settings.agentWriteLockedHint)
      else toast.error(`${t.common.operationFailed}: ${e}`)
      await reload()
    } finally {
      setToggling(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Zap className="h-5 w-5 text-primary" />
          {t.settings.agentWrite}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{t.settings.agentWriteHint}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <div className="flex items-center gap-2 py-2">
            <span className="text-xs text-loss-700">{t.settings.agentWriteLoadFailed}</span>
            <button onClick={reload} className="text-xs text-primary hover:underline">{t.common.retry}</button>
          </div>
        ) : !data ? (
          loading ? <LoadingState size="sm" /> : null
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleToggle}
                disabled={toggling || data.locked || (!data.enabled && !data.can_enable)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                  data.enabled
                    ? "border-primary/30 bg-primary/10 text-primary"
                    : "border-border bg-background text-muted-foreground hover:bg-accent"
                )}
              >
                {toggling ? t.settings.switching : data.enabled ? t.settings.enabled : t.settings.paused}
              </button>
              {data.locked && <Badge variant="warning">{t.settings.agentWriteLocked}</Badge>}
            </div>
            {data.locked && (
              <p className="text-xs text-muted-foreground">{t.settings.agentWriteLockedHint}</p>
            )}
            {!data.locked && !data.can_enable && (
              <p className="text-xs text-warning">{t.settings.agentWriteAuthHint}</p>
            )}
          </>
        )}
      </CardContent>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (toggling) return
          setDialogOpen(open)
          if (!open) setPasswordError("")
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.settings.agentWriteEnableTitle}</DialogTitle>
            <DialogDescription>{t.settings.agentWriteEnableDesc}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="agent-write-password" className="text-xs font-medium text-muted-foreground">
              {t.settings.currentPassword}
            </Label>
            <Input
              id="agent-write-password"
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setPasswordError("") }}
              placeholder={t.settings.currentPasswordPlaceholder}
              autoComplete="current-password"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void confirmEnable()
                }
              }}
              aria-invalid={!!passwordError}
              aria-describedby={passwordError ? "agent-write-password-error" : undefined}
            />
            <FieldError id="agent-write-password-error" error={passwordError || undefined} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={toggling}>
              {t.common.cancel}
            </Button>
            <Button onClick={() => void confirmEnable()} disabled={toggling}>
              {toggling ? t.settings.switching : t.settings.agentWriteConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function AgentTokenPanel({
  created,
  onCreatedChange,
}: {
  created: CreatedAgentToken | null
  onCreatedChange: Dispatch<SetStateAction<CreatedAgentToken | null>>
}) {
  const { t } = useLang()
  const { data, loading, error, reload } = useApi<AgentTokenListResponse>(() => api.getAgentTokens(), [])
  const [name, setName] = useState("")
  const [scopes, setScopes] = useState<string[]>([...AGENT_DEFAULT_SCOPES])
  const [expires, setExpires] = useState("90")
  const [creating, setCreating] = useState(false)
  const [copied, setCopied] = useState(false)
  const tokenInputRef = useRef<HTMLInputElement>(null)
  const [revokeTarget, setRevokeTarget] = useState<AgentTokenInfo | null>(null)
  const [revoking, setRevoking] = useState(false)

  const scopeLabels: Record<string, string> = {
    "portfolio:read": t.settings.agentTokenScopePortfolio,
    "funds:read": t.settings.agentTokenScopeFunds,
    "health:read": t.settings.agentTokenScopeHealth,
    "transactions:read": t.settings.agentTokenScopeTransactions,
    "watchlist:read": t.settings.agentTokenScopeWatchlist,
    "alerts:read": t.settings.agentTokenScopeAlerts,
    "plans:read": t.settings.agentTokenScopePlans,
    "watchlist:write": t.settings.agentTokenScopeWatchlistWrite,
    "data:refresh": t.settings.agentTokenScopeDataRefresh,
    "transactions:propose": t.settings.agentTokenScopeTransactionsPropose,
    "plans:propose": t.settings.agentTokenScopePlansPropose,
    "alerts:propose": t.settings.agentTokenScopeAlertsPropose,
    "transactions:create": t.settings.agentTokenScopeTransactionsCreate,
  }

  const toggleScope = (scope: string) => {
    setScopes((prev) => prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope])
  }

  const formatTime = (value: string | null) =>
    value ? value.slice(0, 16).replace("T", " ") : "—"

  const handleCreate = async () => {
    const trimmed = name.trim()
    if (!trimmed || scopes.length === 0) {
      toast.error(t.settings.agentTokenRequired)
      return
    }
    let ttl: number | null = null
    if (expires.trim() !== "") {
      const n = Number(expires)
      if (!Number.isInteger(n) || n < 1 || n > 3650) {
        toast.error(t.settings.agentTokenExpiresInvalid)
        return
      }
      ttl = n
    }
    setCreating(true)
    try {
      const res = await api.createAgentToken(trimmed, scopes, ttl)
      onCreatedChange({ id: res.token_info.id, token: res.token, name: res.token_info.name })
      setCopied(false)
      setName("")
      await reload()
      toast.success(t.settings.agentTokenCreated)
    } catch (e) {
      toast.error(`${t.common.operationFailed}: ${e}`)
    } finally {
      setCreating(false)
    }
  }

  const handleCopy = async () => {
    if (!created) return
    const token = created.token
    const input = tokenInputRef.current
    // 非安全上下文优先在可见输入框内选中复制，避免隐藏节点的兼容问题
    const ok = await copyText(token, input?.value === token ? input : null)
    // 异步剪贴板请求期间可能已撤销或新签发了令牌，不能更新旧令牌的 UI。
    const current = tokenInputRef.current
    if (!current || current.value !== token) return
    setCopied(ok)
    if (ok) {
      toast.success(t.settings.agentTokenCopied)
      return
    }
    // 剪贴板不可用：选中明文，让用户手动复制
    current.focus()
    current.select()
    toast.info(t.settings.agentTokenSelectHint)
  }

  const handleRevoke = async () => {
    const target = revokeTarget
    if (!target) return
    setRevoking(true)
    try {
      await api.revokeAgentToken(target.id)
      toast.success(t.settings.agentTokenRevokedToast)
      onCreatedChange((prev) => (prev?.id === target.id ? null : prev))
      setRevokeTarget(null)
      await reload()
    } catch (e) {
      toast.error(`${t.common.operationFailed}: ${e}`)
    } finally {
      setRevoking(false)
    }
  }

  const renderStatus = (token: AgentTokenInfo) => {
    if (token.revoked_at) return <Badge variant="secondary">{t.settings.agentTokenRevoked}</Badge>
    if (token.active === false) return <Badge variant="warning">{t.settings.agentTokenExpired}</Badge>
    if (isTokenExpiringSoon(token.expires_at)) {
      return <Badge variant="warning">{t.settings.agentTokenExpiringSoon}</Badge>
    }
    return <Badge variant="success">{t.settings.agentTokenActive}</Badge>
  }

  return (
    <Card className="mt-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-5 w-5 text-primary" />
          {t.settings.agentTokens}
        </CardTitle>
        <p className="text-sm text-muted-foreground">{t.settings.agentTokensHint}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {created && (
          <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium">
                {t.settings.agentTokenCreated} · {created.name}
              </span>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleCopy}>
                  {copied
                    ? <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-success" />
                    : <Copy className="mr-1 h-3.5 w-3.5" />}
                  {t.settings.agentTokenCopy}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 w-7 p-0"
                  onClick={() => onCreatedChange(null)}
                  aria-label={t.common.close}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <input
              ref={tokenInputRef}
              readOnly
              value={created.token}
              autoComplete="off"
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
              aria-label={t.settings.agentTokens}
              className="block w-full rounded bg-background px-2 py-1.5 font-mono text-[11px] leading-relaxed outline-none focus:ring-1 focus:ring-ring"
            />
            <p className="text-xs text-muted-foreground">{t.settings.agentTokenCreatedHint}</p>
          </div>
        )}

        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">{t.settings.agentTokenName}</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-8 text-xs"
                placeholder={t.settings.agentTokenNamePlaceholder}
                maxLength={64}
              />
            </div>
            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">{t.settings.agentTokenExpires}</Label>
              <Input
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
                className="h-8 text-xs"
                inputMode="numeric"
                placeholder="90"
              />
            </div>
            <div className="flex items-end">
              <Button size="sm" onClick={handleCreate} disabled={creating}>
                {creating
                  ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  : <Plus className="mr-1.5 h-3.5 w-3.5" />}
                {creating ? t.settings.agentTokenCreating : t.settings.agentTokenCreate}
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t.settings.agentTokenExpiresHint}</p>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-xs font-medium text-muted-foreground">{t.settings.agentTokenScopes}</span>
            {AGENT_SCOPE_KEYS.map((scope) => (
              <label key={scope} className="flex cursor-pointer items-center gap-1.5 text-xs">
                <Checkbox checked={scopes.includes(scope)} onCheckedChange={() => toggleScope(scope)} />
                {scopeLabels[scope]}
                <span className="font-mono text-[11px] text-muted-foreground">{scope}</span>
              </label>
            ))}
          </div>
          {(scopes.includes("watchlist:write") || scopes.includes("data:refresh") || scopes.includes("transactions:propose") || scopes.includes("plans:propose") || scopes.includes("alerts:propose")) && (
            <p className="text-xs text-warning">{t.settings.agentTokenWriteHint}</p>
          )}
          {scopes.includes("transactions:create") && (
            <p className="text-xs text-loss-700">{t.settings.agentTokenCreateRiskHint}</p>
          )}
        </div>

        <div className="border-t pt-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{t.settings.agentTokenDocsHint}</span>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={reload} disabled={loading}>
              <RefreshCw className={cn("mr-1 h-3 w-3", loading && "animate-spin")} />
              {loading ? t.common.loading : t.common.refresh}
            </Button>
          </div>
          {error ? (
            <div className="flex items-center gap-2 py-2">
              <span className="text-xs text-loss-700">{t.settings.agentTokenLoadFailed}</span>
              <button onClick={reload} className="text-xs text-primary hover:underline">{t.common.retry}</button>
            </div>
          ) : !data ? (
            <LoadingState size="sm" />
          ) : data.tokens.length === 0 ? (
            <EmptyState title={t.settings.agentTokenNone} size="sm" />
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">{t.settings.agentTokenName}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenPrefix}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenScopesCol}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenCreatedAt}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenExpiresAt}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenLastUsed}</TableHead>
                    <TableHead className="text-xs">{t.settings.agentTokenStatus}</TableHead>
                    <TableHead className="text-xs">{t.common.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.tokens.map((token) => (
                    <TableRow key={token.id}>
                      <TableCell className="text-xs font-medium">{token.name}</TableCell>
                      <TableCell className="font-mono text-[11px] text-muted-foreground">{token.token_prefix}…</TableCell>
                      <TableCell className="text-xs">
                        <div className="flex flex-wrap gap-1">
                          {token.scopes.split(/\s+/).filter(Boolean).map((scope) => (
                            <span key={scope} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                              {scope}
                            </span>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {formatTime(token.created_at)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {token.expires_at ? formatTime(token.expires_at) : t.settings.agentTokenNeverExpires}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {token.last_used_at ? formatTime(token.last_used_at) : t.settings.agentTokenNeverUsed}
                      </TableCell>
                      <TableCell>{renderStatus(token)}</TableCell>
                      <TableCell>
                        {token.active ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setRevokeTarget(token)}
                          >
                            <Trash2 className="mr-1 h-3 w-3" />
                            {t.settings.agentTokenRevoke}
                          </Button>
                        ) : <span className="text-xs text-muted-foreground">—</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </CardContent>

      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(open) => { if (!open) setRevokeTarget(null) }}
        title={t.settings.agentTokenRevokeTitle}
        description={revokeTarget ? (
          <div className="space-y-1">
            <p className="font-mono text-xs">{revokeTarget.name}（{revokeTarget.token_prefix}…）</p>
            <p>{t.settings.agentTokenRevokeDesc}</p>
          </div>
        ) : undefined}
        confirmText={t.settings.agentTokenRevoke}
        tone="destructive"
        loading={revoking}
        onConfirm={handleRevoke}
      />
    </Card>
  )
}

interface AuditFilters {
  action: string
  username: string
  from: string
  to: string
}

const EMPTY_AUDIT_FILTERS: AuditFilters = {
  action: "",
  username: "",
  from: "",
  to: "",
}

function AuditLogPanel() {
  const { t } = useLang()
  const [draft, setDraft] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS)
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS)
  const { data: logs, loading, error, reload } = useApi<AuditLog[]>(
    () => api.getAuditLogs({
      limit: 200,
      action: filters.action || undefined,
      username: filters.username || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
    }),
    [filters],
  )

  // 审计保留期：服务端强校验下限（保护补记防重契约），前端同范围预校验
  const { data: retention, error: retentionError, reload: reloadRetention } =
    useApi<AuditRetentionConfig>(() => api.getAuditRetention(), [])
  const [retentionDraft, setRetentionDraft] = useState("")
  const [savingRetention, setSavingRetention] = useState(false)
  useEffect(() => {
    if (retention) setRetentionDraft(String(retention.retention_days))
  }, [retention])

  const handleSaveRetention = async () => {
    if (!retention) return
    const days = Number(retentionDraft)
    if (!Number.isInteger(days) || days < retention.min_days || days > retention.max_days) {
      toast.error(t.settings.auditRetentionInvalid
        .replace("{min}", String(retention.min_days))
        .replace("{max}", String(retention.max_days)))
      return
    }
    setSavingRetention(true)
    try {
      await api.updateAuditRetention(days)
      toast.success(t.settings.auditRetentionSaved)
      await reloadRetention()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t.settings.auditRetentionSaveFailed)
    } finally {
      setSavingRetention(false)
    }
  }

  const applyFilters = () => {
    if (draft.from && draft.to && draft.from > draft.to) {
      toast.error(t.settings.auditFilterRangeInvalid)
      return
    }
    setFilters({ ...draft, username: draft.username.trim() })
  }

  const resetFilters = () => {
    setDraft(EMPTY_AUDIT_FILTERS)
    setFilters(EMPTY_AUDIT_FILTERS)
  }

  const filtersActive = Boolean(
    filters.action || filters.username || filters.from || filters.to,
  )

  const auditLabels: Record<string, string> = {
    login_success: t.settings.auditLabels.login_success,
    login_failed: t.settings.auditLabels.login_failed,
    auth_setup: t.settings.auditLabels.auth_setup,
    change_password: t.settings.auditLabels.change_password,
    change_username: t.settings.auditLabels.change_username,
    add_transaction: t.settings.auditLabels.add_transaction,
    update_transaction: t.settings.auditLabels.update_transaction,
    delete_transaction: t.settings.auditLabels.delete_transaction,
    delete_all_transactions: t.settings.auditLabels.delete_all_transactions,
    clear_then_import: t.settings.auditLabels.clear_then_import,
    csv_import: t.settings.auditLabels.csv_import,
    update_ai_config: t.settings.auditLabels.update_ai_config,
    scheduler_toggle: t.settings.auditLabels.scheduler_toggle,
    scheduler_cron_change: t.settings.auditLabels.scheduler_cron_change,
    t1_nav_fix: t.settings.auditLabels.t1_nav_fix,
    nav_backfill: t.settings.auditLabels.nav_backfill,
    auto_invest_plan_create: t.settings.auditLabels.auto_invest_plan_create,
    auto_invest_plan_update: t.settings.auditLabels.auto_invest_plan_update,
    auto_invest_plan_delete: t.settings.auditLabels.auto_invest_plan_delete,
    auto_invest_plan_toggle: t.settings.auditLabels.auto_invest_plan_toggle,
    auto_invest_execute: t.settings.auditLabels.auto_invest_execute,
    watchlist_add: t.settings.auditLabels.watchlist_add,
    watchlist_group: t.settings.auditLabels.watchlist_group,
    watchlist_remove: t.settings.auditLabels.watchlist_remove,
    watchlist_update: t.settings.auditLabels.watchlist_update,
    watchlist_restore: t.settings.auditLabels.watchlist_restore,
    watchlist_write_rejected: t.settings.auditLabels.watchlist_write_rejected,
    agent_write_rejected: t.settings.auditLabels.agent_write_rejected,
    proposal_created: t.settings.auditLabels.proposal_created,
    proposal_create_rejected: t.settings.auditLabels.proposal_create_rejected,
    proposal_cancelled: t.settings.auditLabels.proposal_cancelled,
    proposal_expired: t.settings.auditLabels.proposal_expired,
    proposal_approved: t.settings.auditLabels.proposal_approved,
    proposal_rejected: t.settings.auditLabels.proposal_rejected,
    proposal_failed: t.settings.auditLabels.proposal_failed,
    proposal_conflict: t.settings.auditLabels.proposal_conflict,
    agent_direct_add: t.settings.auditLabels.agent_direct_add,
    agent_direct_downgraded: t.settings.auditLabels.agent_direct_downgraded,
    agent_direct_rejected: t.settings.auditLabels.agent_direct_rejected,
    agent_precheck_transactions: t.settings.auditLabels.agent_precheck_transactions,
    agent_precheck_reconciliation: t.settings.auditLabels.agent_precheck_reconciliation,
    data_refresh_started: t.settings.auditLabels.data_refresh_started,
    data_refresh_succeeded: t.settings.auditLabels.data_refresh_succeeded,
    data_refresh_failed: t.settings.auditLabels.data_refresh_failed,
    data_refresh_busy: t.settings.auditLabels.data_refresh_busy,
    data_refresh_rejected: t.settings.auditLabels.data_refresh_rejected,
    export_backup: t.settings.auditLabels.export_backup,
    backup_preflight: t.settings.auditLabels.backup_preflight,
    backup_preflight_rejected: t.settings.auditLabels.backup_preflight_rejected,
    restore_backup_rejected: t.settings.auditLabels.restore_backup_rejected,
    restore_backup: t.settings.auditLabels.restore_backup,
    update_dividend_method: t.settings.auditLabels.update_dividend_method,
    dividend_check: t.settings.auditLabels.dividend_check,
    dividend_scan: t.settings.auditLabels.dividend_scan,
    dividend_alert_update: t.settings.auditLabels.dividend_alert_update,
    dividend_alert_delete: t.settings.auditLabels.dividend_alert_delete,
    dividend_auto_check_toggle: t.settings.auditLabels.dividend_auto_check_toggle,
    tp_sl_config_update: t.settings.auditLabels.tp_sl_config_update,
    tp_sl_alert: t.settings.auditLabels.tp_sl_alert,
    tp_sl_alert_update: t.settings.auditLabels.tp_sl_alert_update,
    add_conversion: t.settings.auditLabels.add_conversion,
    delete_conversion: t.settings.auditLabels.delete_conversion,
    dividend_alert_confirm: t.settings.auditLabels.dividend_alert_confirm,
    update_vision_config: t.settings.auditLabels.update_vision_config,
    agent_token_created: t.settings.auditLabels.agent_token_created,
    agent_token_revoked: t.settings.auditLabels.agent_token_revoked,
    agent_auth_ok: t.settings.auditLabels.agent_auth_ok,
    agent_auth_failed: t.settings.auditLabels.agent_auth_failed,
    agent_rate_limited: t.settings.auditLabels.agent_rate_limited,
    agent_write_toggle: t.settings.auditLabels.agent_write_toggle,
    agent_write_toggle_denied: t.settings.auditLabels.agent_write_toggle_denied,
    audit_retention_update: t.settings.auditLabels.audit_retention_update,
  }

  return (
    <Card className="mt-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Clock className="h-5 w-5 text-primary" />
          {t.settings.auditLog}
        </CardTitle>
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">{t.settings.auditLogRecordsHint}</p>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={reload} disabled={loading}>
            <RefreshCw className={cn("mr-1 h-3 w-3", loading && "animate-spin")} />
            {loading ? t.common.loading : t.common.refresh}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {/* 保留期设置：下限保护补记防重契约，修改后下次清理生效 */}
        {retention ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
            <Label htmlFor="audit-retention-days" className="text-xs text-muted-foreground">
              {t.settings.auditRetention}
            </Label>
            <Input
              id="audit-retention-days"
              type="number"
              min={retention.min_days}
              max={retention.max_days}
              value={retentionDraft}
              onChange={(e) => setRetentionDraft(e.target.value)}
              className="h-8 w-24 text-xs"
              aria-label={t.settings.auditRetention}
            />
            <span className="text-xs text-muted-foreground">{t.settings.auditRetentionUnit}</span>
            <Button size="sm" variant="outline" className="h-7 text-xs"
              onClick={handleSaveRetention} disabled={savingRetention}>
              {savingRetention ? t.common.processing : t.common.save}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t.settings.auditRetentionHint
                .replace("{min}", String(retention.min_days))
                .replace("{max}", String(retention.max_days))}
            </span>
          </div>
        ) : retentionError ? (
          <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
            {t.settings.auditRetentionLoadFailed}
            <button onClick={reloadRetention} className="text-primary hover:underline">{t.common.retry}</button>
          </div>
        ) : null}
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <div className="min-w-[9rem] flex-1 sm:flex-none">
            <Label className="mb-1 block text-xs text-muted-foreground">
              {t.settings.auditFilterAction}
            </Label>
            <Select
              value={draft.action}
              onChange={(e) => setDraft((prev) => ({ ...prev, action: e.target.value }))}
              className="h-8 text-xs"
              aria-label={t.settings.auditFilterAction}
            >
              <option value="">{t.settings.auditFilterAllActions}</option>
              {Object.keys(auditLabels).map((action) => (
                <option key={action} value={action}>{auditLabels[action]}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[8rem] flex-1 sm:flex-none">
            <Label className="mb-1 block text-xs text-muted-foreground">
              {t.settings.auditUser}
            </Label>
            <Input
              value={draft.username}
              onChange={(e) => setDraft((prev) => ({ ...prev, username: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) applyFilters() }}
              className="h-8 text-xs"
              placeholder={t.settings.auditFilterUserPlaceholder}
              maxLength={64}
            />
          </div>
          <div>
            <Label className="mb-1 block text-xs text-muted-foreground">
              {t.settings.auditFilterFrom}
            </Label>
            <Input
              type="date"
              value={draft.from}
              onChange={(e) => setDraft((prev) => ({ ...prev, from: e.target.value }))}
              className="h-8 text-xs"
            />
          </div>
          <div>
            <Label className="mb-1 block text-xs text-muted-foreground">
              {t.settings.auditFilterTo}
            </Label>
            <Input
              type="date"
              value={draft.to}
              onChange={(e) => setDraft((prev) => ({ ...prev, to: e.target.value }))}
              className="h-8 text-xs"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={applyFilters}
            disabled={loading}
          >
            {t.settings.auditFilterApply}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-xs"
            onClick={resetFilters}
            disabled={loading}
          >
            {t.settings.auditFilterReset}
          </Button>
        </div>
        {error ? (
          <div className="flex items-center gap-2 py-2">
            <span className="text-xs text-loss-700">{t.common.loadFailed}</span>
            <button onClick={reload} className="text-xs text-primary hover:underline">{t.common.retry}</button>
          </div>
        ) : !logs ? (
          <LoadingState size="sm" />
        ) : logs.length === 0 ? (
          <EmptyState
            title={filtersActive ? t.settings.auditFilterEmpty : t.settings.noAuditLogs}
            size="sm"
          />
        ) : (
          <div className="overflow-x-auto rounded-md border max-h-96 overflow-y-auto">
            <Table>
              <TableHeader className="sticky top-0 bg-background">
                <TableRow>
                  <TableHead className="text-xs">{t.settings.auditTime}</TableHead>
                  <TableHead className="text-xs">IP</TableHead>
                  <TableHead className="text-xs">{t.settings.auditUser}</TableHead>
                  <TableHead className="text-xs">{t.common.actions}</TableHead>
                  <TableHead className="text-xs">{t.settings.auditDetail}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                      {log.ts.slice(5, 19).replace("T", " ")}
                    </TableCell>
                    <TableCell className="text-xs font-mono">{log.ip || "—"}</TableCell>
                    <TableCell className="text-xs">{log.username || "—"}</TableCell>
                    <TableCell className="text-xs">{auditLabels[log.action] || log.action}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.detail ? (
                        <details className="group">
                          <summary className="cursor-pointer list-none max-w-[280px] truncate hover:text-foreground">
                            {log.detail}
                          </summary>
                          <pre className="mt-1 max-w-[400px] overflow-x-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-[11px] leading-relaxed">
                            {JSON.stringify(JSON.parse(log.detail), null, 2)}
                          </pre>
                        </details>
                      ) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

const PROVIDER_PRESETS = [
  { name: { zh: "智谱 GLM", en: "Zhipu GLM" }, baseUrl: "https://open.bigmodel.cn/v1", model: "glm-4-plus" },
  { name: { zh: "Kimi", en: "Kimi" }, baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
  { name: { zh: "DeepSeek", en: "DeepSeek" }, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-flash" },
  { name: { zh: "通义千问", en: "Qwen" }, baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
]

const VISION_PRESETS = [
  { name: { zh: "智谱 GLM-4V", en: "Zhipu GLM-4V" }, baseUrl: "https://open.bigmodel.cn/v1", model: "glm-4v-plus", recommended: true },
  { name: { zh: "通义千问 VL", en: "Qwen VL" }, baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-vl-max" },
  { name: { zh: "OpenAI GPT-4o", en: "OpenAI GPT-4o" }, baseUrl: "https://api.openai.com/v1", model: "gpt-4o" },
  { name: { zh: "Kimi 视觉", en: "Kimi Vision" }, baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k-vision-preview" },
]

export default function Settings() {
  const { t, lang } = useLang()
  // Channels
  const [channels, setChannels] = useState<string[]>(() => getChannels())
  const [newChannel, setNewChannel] = useState("")
  // Channel colors
  const [channelColors, setChannelColors] = useState<Record<string, string>>(() => getChannelColors())
  const palette = getPalette()
  // Color theme
  const [colorTheme, setColorTheme] = useState<ColorTheme>(() => getColorTheme())
  const [colorThemeLoading, setColorThemeLoading] = useState(false)

  // 备份 v2 预检/恢复
  const [backupFile, setBackupFile] = useState<File | null>(null)
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)

  // 新签发 Agent 令牌明文提升到父级：切换 tab 会卸载 AgentTokenPanel，
  // 留在父级内存可保证切回 tab 仍可见/可复制（刷新页面即清除）。
  const [createdAgentToken, setCreatedAgentToken] = useState<CreatedAgentToken | null>(null)

  // Scheduler
  const { data: schedulerStatus, error: schedulerError, reload: reloadScheduler } = useApi<SchedulerStatus>(() => api.getSchedulerStatus(), [])
  const [schedulerToggling, setSchedulerToggling] = useState(false)
  const [cronTime, setCronTime] = useState("21:00")
  const [cronWeekdaysOnly, setCronWeekdaysOnly] = useState(true)
  const [cronSaving, setCronSaving] = useState(false)

  // TP/SL Alerts config
  const { data: tpSlConfig, error: tpSlError, reload: reloadTpSlConfig } = useApi<TpSlConfig>(() => api.getTpSlConfig(), [])
  const [tpSlEnabled, setTpSlEnabled] = useState(false)
  const [tpSlTakeProfitEnabled, setTpSlTakeProfitEnabled] = useState(true)
  const [tpSlStopLossEnabled, setTpSlStopLossEnabled] = useState(true)
  const [tpSlTakeProfit, setTpSlTakeProfit] = useState("20")
  const [tpSlStopLoss, setTpSlStopLoss] = useState("15")
  const [tpSlResetRatio, setTpSlResetRatio] = useState("80")
  const [tpSlSaving, setTpSlSaving] = useState(false)

  useEffect(() => {
    if (tpSlConfig) {
      setTpSlEnabled(tpSlConfig.enabled === "true")
      setTpSlTakeProfitEnabled(tpSlConfig.take_profit_enabled === "true")
      setTpSlStopLossEnabled(tpSlConfig.stop_loss_enabled === "true")
      setTpSlTakeProfit(String(Math.round(parseFloat(tpSlConfig.take_profit) * 100)))
      setTpSlStopLoss(String(Math.abs(Math.round(parseFloat(tpSlConfig.stop_loss) * 100))))
      setTpSlResetRatio(String(Math.round(parseFloat(tpSlConfig.reset_ratio) * 100)))
    }
  }, [tpSlConfig])

  const handleSaveTpSlConfig = async () => {
    setTpSlSaving(true)
    try {
      const tp = parseFloat(tpSlTakeProfit) / 100
      const sl = -parseFloat(tpSlStopLoss) / 100
      const rr = parseFloat(tpSlResetRatio) / 100
      if (Number.isNaN(tp) || Number.isNaN(sl) || Number.isNaN(rr)) {
        toast.error(t.settings.invalidNumber)
        setTpSlSaving(false)
        return
      }
      await api.updateTpSlConfig({
        enabled: String(tpSlEnabled),
        take_profit_enabled: String(tpSlTakeProfitEnabled),
        stop_loss_enabled: String(tpSlStopLossEnabled),
        take_profit: String(tp),
        stop_loss: String(sl),
        reset_ratio: String(rr),
      })
      reloadTpSlConfig()
      toast.success(t.settings.tpSlConfigSaved)
    } catch (e) { toast.error(`${t.common.saveFailed}: ${e}`) }
    finally { setTpSlSaving(false) }
  }

  const handleTpSlToggle = async () => {
    const next = !tpSlEnabled
    setTpSlEnabled(next)
    setTpSlSaving(true)
    try {
      await api.updateTpSlConfig({ enabled: String(next) })
      reloadTpSlConfig()
      toast.success(next ? t.settings.enabled : t.settings.paused)
    } catch (e) {
      setTpSlEnabled(!next)
      toast.error(`${t.common.operationFailed}: ${e}`)
    } finally { setTpSlSaving(false) }
  }

  useEffect(() => {
    if (schedulerStatus?.cron) {
      const parts = schedulerStatus.cron.split(/\s+/)
      if (parts.length === 5) {
        const h = parts[1].padStart(2, "0")
        const m = parts[0].padStart(2, "0")
        setCronTime(`${h}:${m}`)
        setCronWeekdaysOnly(parts[4] === "1-5")
      }
    }
  }, [schedulerStatus?.cron])

  const handleCronSave = async () => {
    const [h, m] = cronTime.split(":")
    if (h == null || m == null) { toast.warning(t.settings.invalidTimeFormat); return }
    const cron = `${parseInt(m)} ${parseInt(h)} * * ${cronWeekdaysOnly ? "1-5" : "*"}`
    setCronSaving(true)
    try {
      await api.setSchedulerCron(cron)
      toast.success(t.settings.scheduleTimeUpdated)
      reloadScheduler()
    } catch (e) { toast.error(`${t.common.saveFailed}: ${e}`) }
    finally { setCronSaving(false) }
  }

  // 页面加载时尝试从服务端同步渠道设置
  useEffect(() => {
    getChannelsAsync().then(setChannels).catch(() => {})
    getChannelColorsAsync().then(setChannelColors).catch(() => {})
    getColorThemeAsync().then((t) => { setColorTheme(t); applyColorTheme(t) }).catch(() => {})
  }, [])

  // Auth
  const { data: authStatus } = useApi(() => api.getAuthStatus(), [])
  const { data: authMe } = useApi(() => api.getMe(), [])
  const [currentPwd, setCurrentPwd] = useState("")
  const [newPwd, setNewPwd] = useState("")
  const [confirmPwd, setConfirmPwd] = useState("")
  const [pwdErrors, setPwdErrors] = useState<{ current?: string; newPwd?: string; confirm?: string }>({})
  const [setupUsername, setSetupUsername] = useState("admin")
  const [setupPwd, setSetupPwd] = useState("")
  const [setupConfirmPwd, setSetupConfirmPwd] = useState("")
  const [setupErrors, setSetupErrors] = useState<{ username?: string; pwd?: string; confirm?: string }>({})
  const [settingUp, setSettingUp] = useState(false)
  const [usernameErrors, setUsernameErrors] = useState<{ username?: string; password?: string }>({})
  const [changingPwd, setChangingPwd] = useState(false)
  const [newUsername, setNewUsername] = useState("")
  const [usernamePwd, setUsernamePwd] = useState("")
  const [changingUsername, setChangingUsername] = useState(false)

  // AI config
  const { data: aiConfig, error: aiConfigError, reload: reloadAIConfig } = useApi(() => api.getAIConfig(), [])
  const [aiBaseUrl, setAiBaseUrl] = useState("")
  const [aiApiKey, setAiApiKey] = useState("")
  const [aiModel, setAiModel] = useState("")
  const [aiWebSearch, setAiWebSearch] = useState(true)
  const [aiCustomPrompt, setAiCustomPrompt] = useState("")
  const [savingAI, setSavingAI] = useState(false)
  const [resettingSectors, setResettingSectors] = useState(false)

  // AI test connection
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; provider?: string; model?: string; has_search?: boolean; error?: string } | null>(null)

  // Vision model config (screenshot import)
  const { data: visionConfig, reload: reloadVisionConfig } = useApi<VisionConfig>(() => api.getVisionConfig(), [])
  const [visionBaseUrl, setVisionBaseUrl] = useState("")
  const [visionApiKey, setVisionApiKey] = useState("")
  const [visionModel, setVisionModel] = useState("")
  const [savingVision, setSavingVision] = useState(false)
  const [testingVision, setTestingVision] = useState(false)
  const [visionTestResult, setVisionTestResult] = useState<{ ok: boolean; model?: string; error?: string } | null>(null)

  // AI usage
  const { data: usageStats } = useApi<AIUsageStats>(() => api.getAIUsage(), [])
  const { data: usageDaily } = useApi<AIUsageDaily[]>(() => api.getAIUsageDaily(7), [])

  const [deletingChannelIndex, setDeletingChannelIndex] = useState<number | null>(null)
  const [showRestoreDefaults, setShowRestoreDefaults] = useState(false)
  const [showResetKeywords, setShowResetKeywords] = useState(false)
  const [showResetSectors, setShowResetSectors] = useState(false)

  useEffect(() => {
    if (aiConfig) {
      setAiBaseUrl(aiConfig.base_url)
      setAiModel(aiConfig.model)
      setAiWebSearch(aiConfig.web_search)
      setAiCustomPrompt(aiConfig.custom_prompt || "")
    }
  }, [aiConfig])

  // Vision config sync
  useEffect(() => {
    if (visionConfig) {
      setVisionBaseUrl(visionConfig.base_url)
      setVisionModel(visionConfig.model)
    }
  }, [visionConfig])

  // Clear test results when config changes
  useEffect(() => { setTestResult(null) }, [aiBaseUrl, aiApiKey, aiModel, aiWebSearch, aiCustomPrompt])
  useEffect(() => { setVisionTestResult(null) }, [visionBaseUrl, visionApiKey, visionModel])

  // --- Channels ---
  const moveUp = async (i: number) => {
    if (i === 0) return
    const next = [...channels]
    ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
    setChannels(next); await saveChannels(next)
  }
  const moveDown = async (i: number) => {
    if (i === channels.length - 1) return
    const next = [...channels]
    ;[next[i + 1], next[i]] = [next[i], next[i + 1]]
    setChannels(next); await saveChannels(next)
  }
  const remove = async (i: number) => {
    const next = channels.filter((_, idx) => idx !== i)
    setChannels(next); await saveChannels(next)
  }
  const add = async () => {
    const name = newChannel.trim()
    if (!name) return
    if (channels.includes(name)) { toast.warning(t.settings.channelExists); return }
    const next = [...channels, name]
    setChannels(next); setNewChannel(""); await saveChannels(next)
  }
  const handleReset = async () => {
    const defaults = getDefaultChannels()
    setChannels(defaults); await saveChannels(defaults)
    toast.success(t.settings.channelsReset)
  }

  // --- Channel colors ---
  const handleColorChange = async (channel: string, color: string) => {
    const next = { ...channelColors, [channel]: color }
    setChannelColors(next)
    await saveChannelColors(next)
  }
  const handleColorsReset = async () => {
    const defaults = getDefaultChannelColors()
    setChannelColors(defaults)
    await saveChannelColors(defaults)
    toast.success(t.settings.channelColorsReset)
  }

  // --- Color theme ---
  const handleThemeChange = async (theme: ColorTheme) => {
    setColorTheme(theme)
    applyColorTheme(theme)
    setColorThemeLoading(true)
    try {
      await saveColorTheme(theme)
    } catch { /* server unavailable */ }
    finally { setColorThemeLoading(false) }
  }

  // --- Scheduler ---
  const handleSchedulerToggle = async () => {
    if (!schedulerStatus) return
    setSchedulerToggling(true)
    try {
      await api.toggleScheduler(!schedulerStatus.enabled)
      await reloadScheduler()
      toast.success(schedulerStatus.enabled ? t.settings.schedulePaused : t.settings.scheduleResumed)
    } catch (e) { toast.error(`${t.common.operationFailed}: ${e}`) }
    finally { setSchedulerToggling(false) }
  }

  const handleDividendToggle = async () => {
    if (!schedulerStatus) return
    setSchedulerToggling(true)
    try {
      await api.toggleDividendAutoCheck(!schedulerStatus.dividend_enabled)
      await reloadScheduler()
      toast.success(schedulerStatus.dividend_enabled ? t.settings.dividendAutoCheckOff : t.settings.dividendAutoCheckOn)
    } catch (e) { toast.error(`${t.common.operationFailed}: ${e}`) }
    finally { setSchedulerToggling(false) }
  }

  // --- Password ---
  const handleSetupAuth = async () => {
    const errs: typeof setupErrors = {}
    const username = setupUsername.trim()
    if (username.length < 2) errs.username = t.settings.usernameTooShort
    if (setupPwd.length < 6) errs.pwd = t.settings.passwordTooShort
    if (setupPwd !== setupConfirmPwd) errs.confirm = t.settings.passwordMismatch
    if (Object.keys(errs).length) {
      setSetupErrors(errs)
      return
    }
    setSetupErrors({})
    setSettingUp(true)
    try {
      await api.setupAuth(username, setupPwd)
    } catch (e) {
      toast.error(`${t.settings.setupPasswordFailed}: ${e}`)
      setSettingUp(false)
      return
    }
    // 密码已写入；自动登录失败（限流/网络抖动）不应误报“设置失败”，
    // 刷新后回到登录页让用户用新密码登录即可。
    try {
      const res = await api.login(username, setupPwd)
      if (res.token) setToken(res.token)
    } catch {
      // 忽略：设置本身已成功
    }
    toast.success(t.settings.setupPasswordDone)
    setTimeout(() => window.location.reload(), 800)
    setSettingUp(false)
  }

  const handleChangePassword = async () => {
    const errs: typeof pwdErrors = {}
    if (!currentPwd) errs.current = t.settings.currentPasswordRequired
    if (newPwd.length < 6) errs.newPwd = t.settings.passwordTooShort
    if (newPwd !== confirmPwd) errs.confirm = t.settings.passwordMismatch
    if (Object.keys(errs).length) { setPwdErrors(errs); return }
    setPwdErrors({})
    setChangingPwd(true)
    try {
      await api.changePassword(currentPwd, newPwd)
      toast.success(t.settings.passwordChanged)
      setTimeout(() => { clearToken(); window.location.reload() }, 1500)
    } catch (e) { toast.error(`${t.settings.changeFailed}: ${e}`) }
    finally { setChangingPwd(false) }
  }

  const handleChangeUsername = async () => {
    const errs: typeof usernameErrors = {}
    if (newUsername.trim().length < 2) errs.username = t.settings.usernameTooShort
    if (!usernamePwd) errs.password = t.settings.currentPasswordRequired
    if (Object.keys(errs).length) { setUsernameErrors(errs); return }
    setUsernameErrors({})
    setChangingUsername(true)
    try {
      await api.changeUsername(usernamePwd, newUsername.trim())
      toast.success(t.settings.usernameChanged)
      setTimeout(() => { clearToken(); window.location.reload() }, 1500)
    } catch (e) { toast.error(`${t.settings.changeFailed}: ${e}`) }
    finally { setChangingUsername(false) }
  }

  // --- AI config ---
  const handleSaveAI = async () => {
    if (!aiBaseUrl.trim() || !aiModel.trim()) { toast.error(t.settings.aiConfigRequired); return }
    setSavingAI(true)
    try {
      await api.updateAIConfig(aiBaseUrl.trim(), aiApiKey, aiModel.trim(), aiWebSearch, aiCustomPrompt.trim().slice(0, 1000))
      setAiApiKey("")
      reloadAIConfig()
      toast.success(t.settings.aiConfigSaved)
    } catch (e) { toast.error(`${t.common.saveFailed}: ${e}`) }
    finally { setSavingAI(false) }
  }

  const handleTestConnection = async () => {
    const baseUrl = aiBaseUrl.trim()
    const model = aiModel.trim()
    if (!baseUrl || !model) { toast.error(t.settings.aiConfigRequired); return }
    setTesting(true)
    setTestResult(null)
    try {
      const res = await api.testAIConnection(baseUrl, aiApiKey.trim(), model, aiWebSearch)
      setTestResult(res)
      if (res.ok) toast.success(`${t.settings.connectionSuccess} · ${res.provider} · ${res.model}`)
      else toast.error(`${t.settings.connectionFailed}: ${translateBackendError(res.error || "")}`)
    } catch (e) {
      toast.error(`${t.settings.testFailed}: ${translateBackendError(String(e))}`)
    } finally {
      setTesting(false)
    }
  }

  const handleSaveVision = async () => {
    if (!visionBaseUrl.trim() || !visionModel.trim()) { toast.error(t.settings.aiConfigRequired); return }
    setSavingVision(true)
    try {
      await api.updateVisionConfig(visionBaseUrl.trim(), visionApiKey, visionModel.trim())
      setVisionApiKey("")
      reloadVisionConfig()
      toast.success(t.settings.visionConfigSaved)
    } catch (e) { toast.error(`${t.common.saveFailed}: ${e}`) }
    finally { setSavingVision(false) }
  }

  const handleTestVision = async () => {
    setTestingVision(true)
    setVisionTestResult(null)
    try {
      const res = await api.testVision()
      setVisionTestResult(res)
      if (res.ok) toast.success(`${t.settings.visionTestOk} · ${res.model}`)
      else toast.error(`${t.settings.visionTestFail}`.replace("{error}", translateBackendError(res.error || "")))
    } catch (e) {
      toast.error(`${t.settings.testFailed}: ${translateBackendError(String(e))}`)
    } finally {
      setTestingVision(false)
    }
  }

  const handleResetSectors = async () => {
    setResettingSectors(true)
    try {
      const res = await api.resetSectors()
      toast.success(t.settings.sectorsReset.replace("{n}", String(res.reset)))
    } catch (e) { toast.error(`${t.settings.resetFailed}: ${e}`) }
    finally { setResettingSectors(false) }
  }

  // --- Keyword Maps ---
  const [keywordMaps, setKeywordMaps] = useState<KeywordMaps | null>(null)
  // 权威最新值（同步更新）：调用方据此构建 next，避免快速连续操作读到陈旧 state
  // 造成丢失更新；kwGenRef 代际号保证失败回滚不覆盖后续已发起的保存。
  const kwMapsRef = useRef<KeywordMaps | null>(null)
  const kwGenRef = useRef(0)
  const [kwTab, setKwTab] = useState("sector")
  const [kwSearch, setKwSearch] = useState("")
  const [kwShowDefaults, setKwShowDefaults] = useState(false)
  const [newKwKeyword, setNewKwKeyword] = useState("")
  const [newKwMapped, setNewKwMapped] = useState("")

  const { data: kwData, reload: reloadKeywordMaps } = useApi(() => api.getKeywordMaps(), [])
  // kwData 仅在挂载与备份恢复后 reload 时变化，直接同步到本地状态；
  // 本地增删改不会触发 kwData 变化，故不会覆盖用户编辑。
  useEffect(() => {
    if (kwData) { kwMapsRef.current = kwData; setKeywordMaps(kwData) }
  }, [kwData])

  const kwCustom = keywordMaps ? (kwTab === "sector" ? keywordMaps.sector_custom : keywordMaps.type_custom) : []
  const kwDefaults = keywordMaps ? (kwTab === "sector" ? keywordMaps.sector_defaults : keywordMaps.type_defaults) : []
  const kwAvailable = keywordMaps ? (kwTab === "sector" ? keywordMaps.available_sectors : keywordMaps.available_types) : []

  const kwFilteredDefaults = kwDefaults.filter((e) => !kwSearch || e.keyword.includes(kwSearch) || e.mapped.includes(kwSearch))

  // 乐观更新自定义关键词并持久化（增/删/排序/重置共用）：
  // 保存失败时 toast 提示并回滚到保存前快照，避免界面显示未持久化的改动。
  // 代际守卫：若回滚时已有更新的保存发起，则不回滚（避免覆盖后续改动）。
  const persistKeywordMaps = async (next: KeywordMaps, successToast?: string): Promise<boolean> => {
    const gen = ++kwGenRef.current
    const prev = kwMapsRef.current
    kwMapsRef.current = next
    setKeywordMaps(next)
    try {
      await api.saveKeywordMaps(JSON.stringify(next.type_custom), JSON.stringify(next.sector_custom))
      if (successToast) toast.success(successToast)
      return true
    } catch (e) {
      if (kwGenRef.current === gen) {
        kwMapsRef.current = prev
        setKeywordMaps(prev)
      }
      toast.error(`${t.common.saveFailed}: ${e}`)
      return false
    }
  }

  const addCustomKeyword = async () => {
    const keyword = newKwKeyword.trim()
    const mapped = newKwMapped.trim()
    if (!keyword || !mapped) { toast.warning(t.settings.kwKeywordMappedRequired); return }
    // 从权威 ref 读取最新值构建 next：快速连续添加不致丢失前一次改动
    const base = kwMapsRef.current
    if (!base) return
    const field = kwTab === "sector" ? "sector_custom" : "type_custom"
    const custom = base[field]
    if (custom.some((e) => e.keyword === keyword)) { toast.warning(t.settings.kwKeywordExists); return }
    const nextMaps: KeywordMaps = { ...base, [field]: [...custom, { keyword, mapped }] }
    // 保存成功后再清空输入；失败时保留用户输入便于重试
    if (await persistKeywordMaps(nextMaps)) {
      setNewKwKeyword(""); setNewKwMapped("")
    }
  }

  const deleteCustomKeyword = async (idx: number) => {
    const base = kwMapsRef.current
    if (!base) return
    const field = kwTab === "sector" ? "sector_custom" : "type_custom"
    const nextMaps: KeywordMaps = { ...base, [field]: base[field].filter((_, i) => i !== idx) }
    await persistKeywordMaps(nextMaps)
  }

  const moveCustomKeyword = async (idx: number, dir: -1 | 1) => {
    const base = kwMapsRef.current
    if (!base) return
    const field = kwTab === "sector" ? "sector_custom" : "type_custom"
    const next = [...base[field]]
    const target = idx + dir
    if (target < 0 || target >= next.length) return
    ;[next[idx], next[target]] = [next[target], next[idx]]
    const nextMaps: KeywordMaps = { ...base, [field]: next }
    await persistKeywordMaps(nextMaps)
  }

  const handleBackupPreflight = async (file: File) => {
    setBackupBusy(true)
    setBackupPreview(null)
    setBackupFile(null)
    try {
      const preview = await api.preflightBackup(file)
      setBackupFile(file)
      setBackupPreview(preview)
      toast.success(t.settings.backupPreflightOk)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t.settings.backupPreflightFailed)
    } finally {
      setBackupBusy(false)
    }
  }

  // 备份恢复后重读偏好类配置。channels/channelColors 的异步 getter 首次加载后会缓存，
  // 先显式失效缓存再异步重读（纯读刷新，不回写服务端），保证本页及后续挂载读到的
  // 都是恢复后的数据。
  const reloadChannelPreferences = async () => {
    invalidateChannelsCache()
    invalidateChannelColorsCache()
    getChannelsAsync().then(setChannels).catch(() => {})
    getChannelColorsAsync().then(setChannelColors).catch(() => {})
    const theme = await getColorThemeAsync()
    setColorTheme(theme)
    applyColorTheme(theme)
  }

  const handleRestoreBackup = async () => {
    if (!backupFile) return
    setBackupBusy(true)
    try {
      const result = await api.restoreBackup(backupFile, "RESTORE")
      toast.success(`${t.settings.backupRestoreDone} (${result.total_rows})`)
      setBackupPreview(null)
      setBackupFile(null)
      // 恢复会整体替换 preferences 等数据表：重新拉取本页已加载的各项配置，
      // 避免陈旧内存值在后续保存时覆盖恢复后的数据。
      reloadScheduler()
      reloadTpSlConfig()
      reloadAIConfig()
      reloadVisionConfig()
      reloadKeywordMaps()
      await reloadChannelPreferences()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t.settings.backupRestoreFailed)
    } finally {
      setBackupBusy(false)
    }
  }

  const authRequired = authStatus?.required
  const [tab, setTab] = useTabParam("tab", "ai", ["account", "agent", "ai", "prefs"])
  const activeTab = tab

  return (
    <div className="space-y-6">
      <Tabs value={activeTab} onValueChange={setTab}>
        <PageHeader
          title={t.settings.title}
          icon={<SettingsIcon className="h-5 w-5" />}
          subheader={
            <TabsList className="flex w-full justify-start gap-1 overflow-x-auto [&>button]:shrink-0 sm:inline-flex sm:w-auto">
              <TabsTrigger value="account" className="gap-1.5">
                <ShieldCheck className="h-4 w-4" />
                <span className="hidden sm:inline">{t.settings.accountSecurity}</span><span className="sm:hidden">{t.settings.account}</span>
              </TabsTrigger>
              <TabsTrigger value="agent" className="gap-1.5">
                <Cable className="h-4 w-4" />
                <span className="hidden sm:inline">{t.settings.agentAccess}</span><span className="sm:hidden">{t.settings.agent}</span>
              </TabsTrigger>
              <TabsTrigger value="ai" className="gap-1.5">
                <Bot className="h-4 w-4" />
                <span className="hidden sm:inline">{t.settings.aiAdvisor}</span><span className="sm:hidden">{t.settings.ai}</span>
              </TabsTrigger>
              <TabsTrigger value="prefs" className="gap-1.5">
                <SlidersHorizontal className="h-4 w-4" />
                <span className="hidden sm:inline">{t.settings.preferences}</span><span className="sm:hidden">{t.settings.prefs}</span>
              </TabsTrigger>
            </TabsList>
          }
        />

        {/* ── 账户与安全 ── */}
        <TabsContent value="account">
          {!authRequired ? (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-5 w-5 text-primary" />
                  {t.settings.setupPasswordTitle}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {t.settings.setupPasswordHint}
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="setup-username" className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t.settings.setupUsername}
                    </Label>
                    <Input
                      id="setup-username"
                      value={setupUsername}
                      onChange={(e) => {
                        setSetupUsername(e.target.value)
                        setSetupErrors((prev) => ({ ...prev, username: undefined }))
                      }}
                      className="h-8 text-xs"
                      placeholder={t.settings.setupUsernamePlaceholder}
                      autoComplete="username"
                      aria-invalid={!!setupErrors.username}
                      aria-describedby={setupErrors.username ? "setup-username-error" : undefined}
                    />
                    <FieldError id="setup-username-error" error={setupErrors.username} />
                  </div>
                  <div>
                    <Label htmlFor="setup-password" className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t.settings.setupPassword}
                    </Label>
                    <Input
                      id="setup-password"
                      type="password"
                      value={setupPwd}
                      onChange={(e) => {
                        setSetupPwd(e.target.value)
                        setSetupErrors((prev) => ({ ...prev, pwd: undefined }))
                      }}
                      className="h-8 text-xs"
                      placeholder={t.settings.passwordMinHint}
                      autoComplete="new-password"
                      aria-invalid={!!setupErrors.pwd}
                      aria-describedby={setupErrors.pwd ? "setup-password-error" : undefined}
                    />
                    <FieldError id="setup-password-error" error={setupErrors.pwd} />
                  </div>
                  <div>
                    <Label htmlFor="setup-password-confirm" className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t.settings.setupConfirmPassword}
                    </Label>
                    <Input
                      id="setup-password-confirm"
                      type="password"
                      value={setupConfirmPwd}
                      onChange={(e) => {
                        setSetupConfirmPwd(e.target.value)
                        setSetupErrors((prev) => ({ ...prev, confirm: undefined }))
                      }}
                      className="h-8 text-xs"
                      placeholder={t.settings.confirmPasswordPlaceholder}
                      autoComplete="new-password"
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          void handleSetupAuth()
                        }
                      }}
                      aria-invalid={!!setupErrors.confirm}
                      aria-describedby={setupErrors.confirm ? "setup-password-confirm-error" : undefined}
                    />
                    <FieldError id="setup-password-confirm-error" error={setupErrors.confirm} />
                  </div>
                </div>
                <Button size="sm" onClick={handleSetupAuth} disabled={settingUp}>
                  <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                  {settingUp ? t.settings.settingPassword : t.settings.setupPasswordAction}
                </Button>
              </CardContent>
            </Card>
          ) : (
            <>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-5 w-5 text-primary" />
                  {t.settings.accountSecurity}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {t.settings.currentUsername}<span className="font-medium text-foreground">{authMe?.username || "—"}</span>
                </p>
              </CardHeader>
            <CardContent className="space-y-5">
              {aiConfigError && (
                <div className="flex items-center gap-2 rounded-md border border-loss-200 bg-loss-50 px-3 py-2 text-xs">
                  <span className="text-loss-700">{t.settings.aiConfigLoadFailed}</span>
                  <button
                    onClick={reloadAIConfig}
                    className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                  >
                    {t.common.retry}
                  </button>
                </div>
              )}
                {/* 修改用户名 */}
                <div className="space-y-2">
                  <Label className="text-xs font-medium text-muted-foreground">{t.settings.changeUsername}</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Input value={newUsername}
                        onChange={(e) => { setNewUsername(e.target.value); setUsernameErrors(prev => ({ ...prev, username: undefined })) }}
                        className="h-8 text-xs" placeholder={t.settings.newUsernamePlaceholder}
                        autoComplete="username"
                        aria-invalid={!!usernameErrors.username}
                        aria-describedby={usernameErrors.username ? "username-error" : undefined} />
                      <FieldError id="username-error" error={usernameErrors.username} />
                    </div>
                    <div>
                      <Input type="password" value={usernamePwd}
                        onChange={(e) => { setUsernamePwd(e.target.value); setUsernameErrors(prev => ({ ...prev, password: undefined })) }}
                        className="h-8 text-xs" placeholder={t.settings.currentPassword}
                        autoComplete="current-password"
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleChangeUsername() } }}
                        aria-invalid={!!usernameErrors.password}
                        aria-describedby={usernameErrors.password ? "username-pwd-error" : undefined} />
                      <FieldError id="username-pwd-error" error={usernameErrors.password} />
                    </div>
                  </div>
                  <Button size="sm" onClick={handleChangeUsername} disabled={changingUsername} variant="outline">
                    <UserCircle className="mr-1.5 h-3.5 w-3.5" /> {changingUsername ? t.settings.changing : t.settings.changeUsername}
                  </Button>
                </div>

                <div className="border-t pt-4" />

                {/* 修改密码 */}
                <div className="space-y-2">
                  <Label className="text-xs font-medium text-muted-foreground">{t.settings.changePassword}</Label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <Label htmlFor="pwd-current" className="mb-1 block text-xs text-muted-foreground">{t.settings.currentPassword}</Label>
                      <Input id="pwd-current" type="password" value={currentPwd}
                        onChange={(e) => { setCurrentPwd(e.target.value); setPwdErrors(prev => ({ ...prev, current: undefined })) }}
                        className="h-8 text-xs" placeholder={t.settings.currentPasswordPlaceholder}
                        autoComplete="current-password"
                        aria-invalid={!!pwdErrors.current}
                        aria-describedby={pwdErrors.current ? "pwd-current-error" : undefined} />
                      <FieldError id="pwd-current-error" error={pwdErrors.current} />
                    </div>
                    <div>
                      <Label htmlFor="pwd-new" className="mb-1 block text-xs text-muted-foreground">{t.settings.newPassword}</Label>
                      <Input id="pwd-new" type="password" value={newPwd}
                        onChange={(e) => { setNewPwd(e.target.value); setPwdErrors(prev => ({ ...prev, newPwd: undefined })) }}
                        className="h-8 text-xs" placeholder={t.settings.passwordMinHint}
                        autoComplete="new-password"
                        aria-invalid={!!pwdErrors.newPwd}
                        aria-describedby={pwdErrors.newPwd ? "pwd-new-error" : undefined} />
                      <FieldError id="pwd-new-error" error={pwdErrors.newPwd} />
                    </div>
                    <div>
                      <Label htmlFor="pwd-confirm" className="mb-1 block text-xs text-muted-foreground">{t.settings.confirmNewPassword}</Label>
                      <Input id="pwd-confirm" type="password" value={confirmPwd}
                        onChange={(e) => { setConfirmPwd(e.target.value); setPwdErrors(prev => ({ ...prev, confirm: undefined })) }}
                        className="h-8 text-xs" placeholder={t.settings.confirmPasswordPlaceholder}
                        autoComplete="new-password"
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleChangePassword() } }}
                        aria-invalid={!!pwdErrors.confirm}
                        aria-describedby={pwdErrors.confirm ? "pwd-confirm-error" : undefined} />
                      <FieldError id="pwd-confirm-error" error={pwdErrors.confirm} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={handleChangePassword} disabled={changingPwd} variant="outline">
                      <KeyRound className="mr-1.5 h-3.5 w-3.5" /> {changingPwd ? t.settings.changing : t.settings.changePassword}
                    </Button>
                    <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => { clearToken(); window.location.reload() }}>
                      <LogOut className="mr-1.5 h-3.5 w-3.5" /> {t.settings.logout}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* ── 审计日志 ── */}
            <AuditLogPanel />
            </>
          )}
        </TabsContent>

        {/* ── Agent 接入 ── */}
        <TabsContent value="agent">
          {/* ── Agent 写能力开关 ── */}
          <AgentWritePanel />

          {/* ── Agent 访问令牌 ── */}
          <AgentTokenPanel created={createdAgentToken} onCreatedChange={setCreatedAgentToken} />
        </TabsContent>

        {/* ── AI 投顾 ── */}
        <TabsContent value="ai">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-5 w-5 text-primary" />
                {t.settings.aiAdvisorConfig}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t.settings.aiConfigHint}</p>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* API 配置 */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="ai-base-url" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiBaseUrl}</Label>
                    <Input id="ai-base-url" value={aiBaseUrl} onChange={(e) => setAiBaseUrl(e.target.value)}
                      className="h-8 text-xs" placeholder="https://api.moonshot.cn/v1" />
                  </div>
                  <div>
                    <Label htmlFor="ai-api-key" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiApiKey}</Label>
                    <Input id="ai-api-key" type="password" value={aiApiKey} onChange={(e) => setAiApiKey(e.target.value)}
                      className="h-8 text-xs"
                      placeholder={aiConfig?.has_key ? t.settings.apiKeyConfigured : "sk-..."} />
                  </div>
                  <div>
                    <Label htmlFor="ai-model" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiModel}</Label>
                    <Input id="ai-model" value={aiModel} onChange={(e) => setAiModel(e.target.value)}
                      className="h-8 text-xs" placeholder="glm-4-plus / moonshot-v1-8k / deepseek-flash" />
                  </div>
                </div>

                {/* 平台快捷预设 */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">{t.settings.quickFill}</span>
                  {PROVIDER_PRESETS.map((p) => (
                    <button
                      key={p.name.zh}
                      type="button"
                      onClick={() => { setAiBaseUrl(p.baseUrl); setAiModel(p.model) }}
                      className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                    >
                      {p.name[lang]}
                    </button>
                  ))}
                </div>

                {/* 联网搜索 */}
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
                    <Checkbox checked={aiWebSearch} onCheckedChange={(v) => setAiWebSearch(!!v)} />
                    {t.settings.enableWebSearch}
                  </label>
                </div>

                {/* 浅色分隔线 — 技术配置 / 个性化指令 */}
                <div className="border-t border-border/40" />

                {/* 自定义指令 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs text-muted-foreground">{t.settings.customPrompt}</Label>
                    <span className="text-[11px] text-muted-foreground">{aiCustomPrompt.length}/1000</span>
                  </div>
                  <textarea
                    value={aiCustomPrompt}
                    onChange={(e) => setAiCustomPrompt(e.target.value.slice(0, 1000))}
                    rows={4}
                    placeholder={t.settings.customPromptPlaceholder}
                    className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-xs leading-relaxed outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 placeholder:text-muted-foreground"
                  />
                  <p className="text-[11px] text-muted-foreground">{t.settings.customPromptHint}</p>
                </div>

                {/* 操作按钮 */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={handleSaveAI} disabled={savingAI}>
                    <Save className="mr-1.5 h-3.5 w-3.5" /> {savingAI ? t.settings.saving : t.settings.saveConfig}
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleTestConnection} disabled={testing}>
                    {testing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Zap className="mr-1.5 h-3.5 w-3.5" />}
                    {testing ? t.settings.testing : t.settings.testConnection}
                  </Button>
                </div>

                {/* 测试结果 */}
                {testResult && (
                  <div className={cn(
                    "flex items-center gap-1.5 rounded-md px-3 py-2 text-xs",
                    testResult.ok ? "bg-success/10 text-success border border-success/30" : "bg-destructive/10 text-destructive border border-destructive/30"
                  )}>
                    {testResult.ok
                      ? <><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {t.settings.connectionSuccess} · {testResult.provider} · {testResult.model}{testResult.has_search ? ` · ${t.settings.webSearchEnabled}` : ""}</>
                      : <><XCircle className="h-3.5 w-3.5 shrink-0" /> {testResult.error}</>
                    }
                  </div>
                )}
              </div>

              {/* 分隔线 — AI 配置 / 视觉模型 */}
              <div className="border-t border-border/60" />

              {/* 视觉模型配置（截图导入） */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Camera className="h-4 w-4 text-primary" />
                  <p className="text-sm font-medium">{t.settings.visionModel}</p>
                </div>
                <p className="text-xs text-muted-foreground -mt-2">{t.settings.visionModelHint}</p>

                {/* API 配置 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="vision-base-url" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiBaseUrl}</Label>
                    <Input id="vision-base-url" value={visionBaseUrl} onChange={(e) => setVisionBaseUrl(e.target.value)}
                      className="h-8 text-xs" placeholder="https://open.bigmodel.cn/v1" />
                  </div>
                  <div>
                    <Label htmlFor="vision-api-key" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiApiKey}</Label>
                    <Input id="vision-api-key" type="password" value={visionApiKey} onChange={(e) => setVisionApiKey(e.target.value)}
                      className="h-8 text-xs"
                      placeholder={visionConfig?.has_key ? t.settings.apiKeyConfigured : "sk-..."} />
                  </div>
                  <div>
                    <Label htmlFor="vision-model" className="mb-1 block text-xs text-muted-foreground">{t.settings.aiModel}</Label>
                    <Input id="vision-model" value={visionModel} onChange={(e) => setVisionModel(e.target.value)}
                      className="h-8 text-xs" placeholder={t.settings.visionModelPlaceholder} />
                  </div>
                </div>

                {/* 平台快捷预设 */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">{t.settings.quickFill}</span>
                  {VISION_PRESETS.map((p) => (
                    <button
                      key={p.name.zh}
                      type="button"
                      onClick={() => { setVisionBaseUrl(p.baseUrl); setVisionModel(p.model) }}
                      className="rounded-full border border-border bg-background px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                    >
                      {p.name[lang]}{p.recommended ? ` · ${t.settings.visionRecommended}` : ""}
                    </button>
                  ))}
                </div>

                {/* 操作按钮 */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={handleSaveVision} disabled={savingVision}>
                    <Save className="mr-1.5 h-3.5 w-3.5" /> {savingVision ? t.settings.saving : t.settings.saveConfig}
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleTestVision} disabled={testingVision}>
                    {testingVision ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Zap className="mr-1.5 h-3.5 w-3.5" />}
                    {testingVision ? t.settings.visionTesting : t.settings.testConnection}
                  </Button>
                </div>

                {/* 测试结果 */}
                {visionTestResult && (
                  <div className={cn(
                    "flex items-center gap-1.5 rounded-md px-3 py-2 text-xs",
                    visionTestResult.ok ? "bg-success/10 text-success border border-success/30" : "bg-destructive/10 text-destructive border border-destructive/30"
                  )}>
                    {visionTestResult.ok
                      ? <><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {t.settings.visionTestOk} · {visionTestResult.model}</>
                      : <><XCircle className="h-3.5 w-3.5 shrink-0" /> {visionTestResult.error}</>
                    }
                  </div>
                )}
              </div>

              {/* 分隔线 — 视觉模型 / Token 用量 */}
              <div className="border-t border-border/60" />

              {/* Token 用量 */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">{t.aiChat.tokenUsed}</p>
                  {usageStats && (
                    <p className="text-xs text-muted-foreground">
                      {t.aiChat.todayLabel} <span className="font-medium text-foreground">{formatTokens(usageStats.today)}</span>
                      {" · "}{t.aiChat.totalLabel} <span className="font-medium text-foreground">{formatTokens(usageStats.total)}</span>
                    </p>
                  )}
                </div>

                {/* 7 天趋势 sparkline */}
                {usageDaily && usageDaily.length >= 2 ? (
                  <div className="rounded-lg border bg-muted/50 px-3 py-2">
                    <Sparkline data={usageDaily.map((d) => d.tokens)} />
                    <div className="flex justify-between text-[11px] text-muted-foreground mt-0.5">
                      <span>{usageDaily[0].date.slice(5)}</span>
                      <span>{t.settings.last7Days}</span>
                      <span>{usageDaily[usageDaily.length - 1].date.slice(5)}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-2">{t.settings.noUsageData}</p>
                )}

                {/* 最近调用表格 */}
                {usageStats && usageStats.recent.length > 0 ? (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="text-xs">{t.settings.auditTime}</TableHead>
                          <TableHead className="text-xs">{t.settings.aiModel}</TableHead>
                          <TableHead className="text-xs text-right">{t.aiChat.inputLabel}</TableHead>
                          <TableHead className="text-xs text-right">{t.aiChat.outputLabel}</TableHead>
                          <TableHead className="text-xs text-right">{t.common.total}</TableHead>
                          <TableHead className="text-xs text-right">{t.aiChat.turnsUnit}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {usageStats.recent.slice(0, 10).map((r) => (
                          <TableRow key={r.id}>
                            <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{formatRelativeTime(r.created_at)}</TableCell>
                            <TableCell className="text-xs font-mono whitespace-nowrap">{r.model || "—"}</TableCell>
                            <TableCell className="text-xs text-right tabular-nums">{formatTokens(r.prompt_tokens)}</TableCell>
                            <TableCell className="text-xs text-right tabular-nums">{formatTokens(r.completion_tokens)}</TableCell>
                            <TableCell className="text-xs text-right tabular-nums font-medium">{formatTokens(r.total_tokens)}</TableCell>
                            <TableCell className="text-xs text-right tabular-nums">{r.turns}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  !usageStats && <LoadingState size="sm" />
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── 偏好设置 ── */}
        <TabsContent value="prefs" className="space-y-4">
          {/* 渠道管理 */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShoppingCart className="h-5 w-5 text-primary" />
                {t.settings.channelManagement}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t.settings.channelMgmtHint}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                {channels.map((ch, i) => (
                  <div key={ch} className="flex flex-col gap-2 rounded-lg px-3 py-2 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-2">
                    <div className="flex flex-1 items-center gap-2">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-medium text-muted-foreground">
                        {i + 1}
                      </span>
                      <span className="flex-1 text-sm font-semibold">{ch}</span>
                      {i === 0 && <span className="text-[11px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{t.settings.defaultLabel}</span>}
                      <button onClick={() => setDeletingChannelIndex(i)} title={t.common.delete}
                        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-6 sm:w-6">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => moveUp(i)} disabled={i === 0} title={t.settings.moveUp}
                        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-5 sm:w-5">
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => moveDown(i)} disabled={i === channels.length - 1} title={t.settings.moveDown}
                        className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-20 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-5 sm:w-5">
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                      <div className="flex flex-wrap items-center gap-1">
                        {palette.map(color => (
                          <button key={color} onClick={() => handleColorChange(ch, color)} title={`${t.settings.channelColor} ${color}`}
                            className={cn("h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                              channelColors[ch] === color ? "border-border" : "border-transparent")}
                            style={{ background: color }} />
                        ))}
                      </div>
                      <input type="color" value={channelColors[ch] ?? "#3b82f6"}
                        onChange={(e) => handleColorChange(ch, e.target.value)}
                        className="h-7 w-7 rounded cursor-pointer border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <div className="flex flex-1 gap-2 min-w-0">
                  <Input
                    value={newChannel}
                    onChange={(e) => setNewChannel(e.target.value)}
                    placeholder={t.settings.newChannelPlaceholder}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }}
                    className="h-8 text-xs max-w-[180px]"
                  />
                  <Button variant="outline" size="sm" onClick={add} className="h-8 shrink-0">
                    <Plus className="mr-1 h-3.5 w-3.5" /> {t.common.add}
                  </Button>
                </div>
                <Button variant="outline" size="sm" onClick={() => setShowRestoreDefaults(true)} className="h-8 shrink-0">
                  <RotateCcw className="mr-1 h-3.5 w-3.5" /> {t.settings.restoreDefaults}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* 显示设置 */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette className="h-5 w-5 text-primary" />
                {t.settings.displaySettings}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-semibold">{t.settings.upDownColor}</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleThemeChange("international")}
                    disabled={colorThemeLoading}
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                      colorTheme === "international"
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-accent"
                    )}
                  >
                    <span className="text-success font-semibold">▲</span> {t.settings.greenUp}
                    <span className="text-destructive font-semibold ml-2">▼</span> {t.settings.redDown}
                    <span className="block text-[11px] text-muted-foreground mt-0.5">{t.settings.internationalConvention}</span>
                  </button>
                  <button
                    onClick={() => handleThemeChange("china")}
                    disabled={colorThemeLoading}
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                      colorTheme === "china"
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-accent"
                    )}
                  >
                    <span className="text-destructive font-semibold">▲</span> {t.settings.redUp}
                    <span className="text-success font-semibold ml-2">▼</span> {t.settings.greenDown}
                    <span className="block text-[11px] text-muted-foreground mt-0.5">{t.settings.chinaConvention}</span>
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-semibold">{t.settings.appearanceTheme}</p>
                <ThemeToggle variant="segmented" className="w-full" />
                <p className="text-xs text-muted-foreground">{t.settings.themeHint}</p>
              </div>
            </CardContent>
          </Card>

          {/* 定时净值更新 */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="h-5 w-5 text-primary" />
                {t.settings.scheduledNavUpdate}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t.settings.autoFetchNav}</p>
            </CardHeader>
            <CardContent>
              {schedulerError ? (
                <div className="flex items-center gap-2 py-2">
                  <span className="text-xs text-loss-700">{t.common.loadFailed}</span>
                  <button
                    onClick={reloadScheduler}
                    className="text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                  >
                    {t.common.retry}
                  </button>
                </div>
              ) : schedulerStatus ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleSchedulerToggle}
                      disabled={schedulerToggling}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                        schedulerStatus.enabled
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-accent"
                      )}
                    >
                      {schedulerToggling ? t.settings.switching : schedulerStatus.enabled ? t.settings.enabled : t.settings.paused}
                    </button>
                    <span className="text-xs text-muted-foreground font-mono">
                      cron: {schedulerStatus.cron}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    {schedulerStatus.next_run && (
                      <span>{t.settings.nextRun}<span className="font-semibold text-foreground">{schedulerStatus.next_run}</span></span>
                    )}
                    {schedulerStatus.last_run && (
                      <span>{t.settings.lastRun}<span className="font-semibold text-foreground">{schedulerStatus.last_run}</span></span>
                    )}
                    {schedulerStatus.last_results && schedulerStatus.last_results.length > 0 && (
                      <span>
                        {t.settings.lastResult}{" "}
                        <span className="text-gain-700 font-semibold">
                          {schedulerStatus.last_results.filter(r => r.ok).length} {t.common.success}
                        </span>
                        {" / "}
                        <span className="text-loss-700 font-semibold">
                          {schedulerStatus.last_results.filter(r => !r.ok).length} {t.common.failed}
                        </span>
                      </span>
                    )}
                  </div>
                  {/* 时间设置 */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60">
                    <span className="text-xs text-muted-foreground">{t.settings.scheduleTime}</span>
                    <input
                      type="time"
                      value={cronTime}
                      onChange={(e) => setCronTime(e.target.value)}
                      className="h-7 rounded-md border border-input bg-background px-2 text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    />
                    <label className="flex items-center gap-1 text-xs text-muted-foreground cursor-pointer">
                      <Checkbox
                        checked={cronWeekdaysOnly}
                        onCheckedChange={(v) => setCronWeekdaysOnly(!!v)}
                      />
                      {t.settings.weekdaysOnly}
                    </label>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleCronSave} disabled={cronSaving}>
                      {cronSaving ? t.settings.saving : t.common.save}
                    </Button>
                  </div>
                </div>
              ) : (
                <LoadingState size="xs" />
              )}
            </CardContent>
          </Card>

          {/* 分红自动检测 */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Gift className="h-5 w-5 text-primary" />
                {t.settings.dividendAutoCheck}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t.settings.dividendAutoCheckDesc}</p>
            </CardHeader>
            <CardContent>
              {schedulerStatus ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleDividendToggle}
                      disabled={schedulerToggling}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                        schedulerStatus.dividend_enabled
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-accent"
                      )}
                    >
                      {schedulerToggling ? t.settings.switching : schedulerStatus.dividend_enabled ? t.settings.enabled : t.settings.paused}
                    </button>
                    <span className="text-xs text-muted-foreground">09:30</span>
                  </div>
                  {schedulerStatus.dividend_last_run && (
                    <div className="text-xs text-muted-foreground">
                      {t.settings.lastRun}<span className="font-semibold text-foreground ml-1">{schedulerStatus.dividend_last_run}</span>
                    </div>
                  )}
                </div>
              ) : (
                <LoadingState size="xs" />
              )}
            </CardContent>
          </Card>

          {/* 止盈止损提醒 */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Bell className="h-5 w-5 text-primary" />
                {t.settings.tpSlAlerts}
              </CardTitle>
              <p className="text-sm text-muted-foreground">{t.settings.tpSlAlertsDesc}</p>
            </CardHeader>
            <CardContent>
              {tpSlError ? (
                <ErrorState message={tpSlError} onRetry={reloadTpSlConfig} size="sm" />
              ) : tpSlConfig ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleTpSlToggle}
                      disabled={tpSlSaving}
                      className={cn(
                        "rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]",
                        tpSlEnabled
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:bg-accent"
                      )}
                    >
                      {tpSlSaving ? t.settings.switching : tpSlEnabled ? t.settings.enabled : t.settings.paused}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id="tp-take-profit-enabled"
                          checked={tpSlTakeProfitEnabled}
                          onCheckedChange={(v) => setTpSlTakeProfitEnabled(Boolean(v))}
                        />
                        <Label htmlFor="tp-take-profit-enabled" className="text-sm">{t.settings.takeProfitEnabled}</Label>
                        <TrendingUp className="h-4 w-4 text-gain-500" />
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          value={tpSlTakeProfit}
                          onChange={(e) => setTpSlTakeProfit(e.target.value)}
                          className="h-8 text-xs"
                        />
                        <span className="text-xs text-muted-foreground">%</span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id="tp-stop-loss-enabled"
                          checked={tpSlStopLossEnabled}
                          onCheckedChange={(v) => setTpSlStopLossEnabled(Boolean(v))}
                        />
                        <Label htmlFor="tp-stop-loss-enabled" className="text-sm">{t.settings.stopLossEnabled}</Label>
                        <TrendingDown className="h-4 w-4 text-loss-500" />
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          value={tpSlStopLoss}
                          onChange={(e) => setTpSlStopLoss(e.target.value)}
                          className="h-8 text-xs"
                        />
                        <span className="text-xs text-muted-foreground">%</span>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">{t.settings.resetRatio}</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        value={tpSlResetRatio}
                        onChange={(e) => setTpSlResetRatio(e.target.value)}
                        className="h-8 text-xs w-24"
                      />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{t.settings.resetRatioDesc}</p>
                  </div>
                  <Button size="sm" onClick={handleSaveTpSlConfig} disabled={tpSlSaving}>
                    {tpSlSaving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}
                    {t.common.save}
                  </Button>
                </div>
              ) : (
                <LoadingState size="xs" />
              )}
            </CardContent>
          </Card>

          {/* ── 关键词映射 ── */}
          {keywordMaps && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Search className="h-5 w-5 text-primary" />
                  {t.settings.keywordMapping}
                </CardTitle>
                <p className="text-sm text-muted-foreground">{t.settings.keywordMappingHint}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Tab: 板块 / 类型 */}
                <div className="flex gap-1 rounded-lg bg-muted p-1 w-fit">
                  {([["sector", t.settings.sectorKeywords], ["type", t.settings.typeKeywords]] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => { setKwTab(key); setKwSearch("") }}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] ${kwTab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* 添加自定义 */}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-0 sm:min-w-[120px]">
                    <Label className="mb-1 block text-xs text-muted-foreground">{t.settings.keyword}</Label>
                    <Input value={newKwKeyword} onChange={(e) => setNewKwKeyword(e.target.value)}
                      placeholder={t.settings.keywordPlaceholder} className="h-8 text-xs"
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) addCustomKeyword() }} />
                  </div>
                  <div className="flex-1 min-w-0 sm:min-w-[120px]">
                    <Label className="mb-1 block text-xs text-muted-foreground">{t.settings.mapTo}</Label>
                    <Select
                      value={newKwMapped}
                      onChange={(e) => setNewKwMapped(e.target.value)}
                      className="h-8 text-xs shadow-sm"
                    >
                      <option value="">{t.settings.selectLabel}{kwTab === "sector" ? t.common.sector : t.common.type}</option>
                      {kwAvailable.map((a) => <option key={a} value={a}>{a}</option>)}
                    </Select>
                  </div>
                  <Button size="sm" onClick={addCustomKeyword} className="h-8 shrink-0">
                    <Plus className="mr-1 h-3.5 w-3.5" /> {t.common.add}
                  </Button>
                </div>

                {/* 自定义关键词列表 */}
                {kwCustom.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">{t.settings.customKeywordsCount.replace("{n}", String(kwCustom.length))}</p>
                    {kwCustom.map((e, i) => (
                      <div key={i} className="flex flex-col gap-1.5 rounded-lg border border-warning/30 bg-warning/10 px-3 py-1.5 sm:flex-row sm:items-center sm:gap-2">
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => moveCustomKeyword(i, -1)} disabled={i === 0} title={t.settings.moveUp}
                            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-5 sm:w-5">
                            <ChevronUp className="h-3 w-3" />
                          </button>
                          <button onClick={() => moveCustomKeyword(i, 1)} disabled={i === kwCustom.length - 1} title={t.settings.moveDown}
                            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-accent disabled:opacity-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-5 sm:w-5">
                            <ChevronDown className="h-3 w-3" />
                          </button>
                        </div>
                        <span className="text-sm font-medium flex-1">{e.keyword}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">→</span>
                          <span className="text-sm font-medium text-primary">{e.mapped}</span>
                          <button onClick={() => deleteCustomKeyword(i)} title={t.common.delete}
                            className="flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] sm:h-5 sm:w-5">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 默认关键词（默认展开） */}
                <div>
                  <button
                    type="button"
                    onClick={() => setKwShowDefaults(!kwShowDefaults)}
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                  >
                    {kwShowDefaults ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    {kwShowDefaults ? t.settings.collapse : t.settings.expand}{t.settings.defaultKeywordsCount.replace("{n}", String(kwDefaults.length))}
                  </button>
                  {kwShowDefaults && (
                    <div className="mt-2 space-y-2">
                      <Input
                        value={kwSearch}
                        onChange={(e) => setKwSearch(e.target.value)}
                        placeholder={t.settings.searchKeywordPlaceholder}
                        className="h-7 text-xs max-w-[200px]"
                      />
                      <div className="max-h-48 overflow-y-auto rounded border border-border/60 divide-y divide-border/60">
                        {kwFilteredDefaults.map((e, i) => (
                          <div key={i} className="flex items-center gap-2 px-3 py-1 text-xs hover:bg-accent">
                            <span className="font-mono">{e.keyword}</span>
                            <span className="text-muted-foreground">→</span>
                            <span>{e.mapped}</span>
                          </div>
                        ))}
                        {kwFilteredDefaults.length === 0 && (
                          <p className="px-3 py-2 text-xs text-muted-foreground">{t.common.noResults}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* 重置 */}
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setShowResetKeywords(true)}>
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> {t.settings.resetCustom}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setShowResetSectors(true)} disabled={resettingSectors}>
                    <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", resettingSectors && "animate-spin")} />
                    {resettingSectors ? t.settings.resetting : t.settings.resetSectorMapping}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
          {/* ── 数据备份 ── */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Archive className="h-5 w-5 text-primary" />
                {t.settings.dataBackup}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">{t.settings.backupHint}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.exportZip()
                      toast.success(t.settings.backupExported)
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : t.settings.backupFailed)
                    }
                  }}
                >
                  <FileDown className="mr-1.5 h-4 w-4" />
                  {t.settings.exportZip}
                </Button>
                <Input
                  type="file"
                  accept=".zip,application/zip"
                  className="max-w-xs text-xs"
                  disabled={backupBusy}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0]
                    if (file) void handleBackupPreflight(file)
                    e.currentTarget.value = ""
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t.settings.backupFormatHint}</p>
              {backupPreview && (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">{t.settings.backupPreviewTitle}</span>
                    <Badge variant="outline">
                      {t.settings.backupFormatVersion} v{backupPreview.format_version}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.backupRows}: {backupPreview.total_rows} · {t.settings.backupCurrentRows}: {backupPreview.current_total_rows}
                  </p>
                  <div className="grid gap-1 text-xs sm:grid-cols-2">
                    {Object.entries(backupPreview.tables)
                      .filter(([name]) => name !== "preferences" && name !== "trade_calendar")
                      .map(([name, info]) => (
                        <div key={name} className="flex items-center justify-between gap-2 rounded bg-muted/40 px-2 py-1">
                          <span className="font-mono">{name}</span>
                          <span className="text-muted-foreground">{info.rows} / {info.current_rows}</span>
                        </div>
                      ))}
                  </div>
                  {backupPreview.warnings.map((warning) => (
                    <p key={warning} className="text-xs text-warning">{warning}</p>
                  ))}
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={backupBusy}
                    onClick={() => setRestoreOpen(true)}
                  >
                    <RotateCcw className="mr-1.5 h-4 w-4" />
                    {t.settings.backupRestore}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={deletingChannelIndex !== null}
        onOpenChange={(open) => { if (!open) setDeletingChannelIndex(null) }}
        title={t.common.delete}
        tone="destructive"
        onConfirm={() => { if (deletingChannelIndex !== null) { remove(deletingChannelIndex); setDeletingChannelIndex(null) } }}
      />
      <ConfirmDialog
        open={showRestoreDefaults}
        onOpenChange={setShowRestoreDefaults}
        title={t.settings.restoreDefaults}
        tone="destructive"
        onConfirm={() => { handleReset(); handleColorsReset(); setShowRestoreDefaults(false) }}
      />
      <ConfirmDialog
        open={showResetKeywords}
        onOpenChange={setShowResetKeywords}
        title={t.settings.resetCustom}
        tone="destructive"
        onConfirm={async () => {
          const base = kwMapsRef.current ?? keywordMaps
          if (!base) return
          await persistKeywordMaps({ ...base, type_custom: [], sector_custom: [] }, t.settings.allCustomKwReset)
        }}
      />
      <ConfirmDialog
        open={showResetSectors}
        onOpenChange={setShowResetSectors}
        title={t.settings.resetSectorMapping}
        tone="destructive"
        onConfirm={async () => { setShowResetSectors(false); await handleResetSectors() }}
      />
      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        title={t.settings.backupRestoreTitle}
        tone="destructive"
        loading={backupBusy}
        confirmText={t.settings.backupRestoreConfirm}
        description={
          <div className="space-y-2">
            <p>{t.settings.backupRestoreDesc}</p>
            <p className="text-xs">{t.settings.backupSafetyHint}</p>
          </div>
        }
        onConfirm={handleRestoreBackup}
      />
    </div>
  )
}
