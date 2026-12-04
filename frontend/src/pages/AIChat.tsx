import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react"
import { useApi } from "@/lib/useApi"
import { api } from "@/api/client"
import type { CalcFeeResponse } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import FeeBreakdownCard from "@/components/FeeBreakdownCard"
import { ChevronDown, ChevronRight, Eye, EyeOff, ShieldAlert, Lightbulb, PlusCircle, Newspaper } from "lucide-react"
import { Bot, Send, Search, Plus, Check, X, Loader2, Clock, Pencil } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { formatRelativeTime, formatTokens, localDateStr, money } from "@/lib/format"
import LogoTyping from "@/components/LogoTyping"
import EmptyState from "@/components/EmptyState"
import LoadingState from "@/components/LoadingState"
import ConfirmDialog from "@/components/ConfirmDialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { useLang } from "@/i18n/LanguageContext"
import { useChat, extractToolCall, stripJsonBlock, type ExtractedTx } from "@/contexts/ChatContext"

const QUICK_PROMPT_ICONS = [ShieldAlert, Lightbulb, PlusCircle, Newspaper]

export default function AIChat() {
  const { t } = useLang()
  const {
    messages, streaming, searching, activeId, currentTitle, archive, txStatus, systemPrompt,
    includeContext, lastUsage, usageStats,
    handleSend, handleNewChat, handleSwitchChat, handleDeleteArchived, handleRenameArchived,
    handleConfirmTx, handleDiscardTx, setIncludeContext, setCurrentTitle,
  } = useChat()
  const { data: aiConfig, loading: configLoading } = useApi(() => api.getAIConfig(), [])
  const configured = aiConfig?.base_url && aiConfig?.model

  const [input, setInput] = useState("")
  const [showSysPrompt, setShowSysPrompt] = useState(false)
  const [adding, setAdding] = useState<number | null>(null)
  // 同步并发守卫：state 更新异步，快速双击会在重渲染前绕过 disabled，ref 即时拦截
  const addingRef = useRef(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [showUsage, setShowUsage] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [editingArchiveId, setEditingArchiveId] = useState<string | null>(null)
  const [deletingArchiveId, setDeletingArchiveId] = useState<string | null>(null)
  const [titleInput, setTitleInput] = useState("")

  const chatEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(false)

  useLayoutEffect(() => {
    if (!mountedRef.current && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight
      mountedRef.current = true
    }
  }, [configured])

  useEffect(() => {
    if (mountedRef.current) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" })
    }
  }, [messages, searching])

  const autoResize = useCallback(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = "auto"
    ta.style.height = Math.min(ta.scrollHeight, 120) + "px"
  }, [])

  useEffect(() => { autoResize() }, [input, autoResize])

  const onSend = (text?: string) => {
    const content = (text ?? input).trim()
    if (!content || streaming) return
    setInput("")
    handleSend(content)
  }

  const onConfirmTx = async (msgIndex: number, tx: ExtractedTx) => {
    if (addingRef.current) return
    addingRef.current = true
    setAdding(msgIndex)
    try {
      await handleConfirmTx(msgIndex, tx)
    } finally {
      addingRef.current = false
      setAdding(null)
    }
  }

  const startEditTitle = () => {
    setTitleInput(currentTitle)
    setEditingTitle(true)
  }

  const saveTitle = () => {
    const title = titleInput.trim()
    if (title) setCurrentTitle(title)
    setEditingTitle(false)
  }

  return (
    <div className="flex flex-col h-[calc(100dvh-9rem)] md:h-[calc(100dvh-8rem)] max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b pb-2 md:pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="h-5 w-5 text-primary shrink-0" />
          {editingTitle ? (
            <Input
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) saveTitle()
                if (e.key === "Escape") setEditingTitle(false)
              }}
              onBlur={saveTitle}
              autoFocus
              className="h-7 text-base font-bold max-w-[200px] sm:max-w-[280px]"
            />
          ) : archive.length > 0 ? (
            <Popover open={dropdownOpen} onOpenChange={setDropdownOpen}>
              <div className="flex items-center gap-1">
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={streaming}
                    className="flex items-center gap-1 text-base font-bold hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none"
                  >
                    <span className="truncate max-w-[100px] sm:max-w-[180px]">{currentTitle}</span>
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
                  </button>
                </PopoverTrigger>
                <button
                  type="button"
                  onClick={startEditTitle}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                  title={t.aiChat.rename}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
              <PopoverContent className="w-72 max-w-[80vw]" align="start">
                <div className="flex items-center gap-2 px-3 py-2 border-b">
                  <span className="text-sm font-medium truncate flex-1">{currentTitle}</span>
                  <span className="text-[11px] text-muted-foreground shrink-0">{t.aiChat.current}</span>
                </div>
                {archive.length === 0 ? (
                  <EmptyState title={t.aiChat.noHistory} size="sm" />
                ) : (
                  <div className="max-h-64 overflow-y-auto py-1">
                    {archive.map((s) => (
                      <div
                        key={s.id}
                        role="button"
                        aria-label={s.title}
                        aria-disabled={streaming}
                        tabIndex={streaming ? -1 : 0}
                        className={`group flex items-center gap-2 px-3 py-2 ${streaming ? "cursor-not-allowed opacity-50" : "hover:bg-muted/50 cursor-pointer"} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
                        onClick={() => { if (streaming) return; handleSwitchChat(s.id); setDropdownOpen(false); setEditingTitle(false) }}
                        onKeyDown={(e) => {
                          if (streaming) return
                          // 仅当焦点在行本身时触发，避免嵌套按钮/输入框的 Enter 冒泡误切换
                          if (e.target !== e.currentTarget) return
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            handleSwitchChat(s.id); setDropdownOpen(false); setEditingTitle(false)
                          }
                        }}
                      >
                        <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <div className="flex-1 min-w-0">
                          {editingArchiveId === s.id ? (
                            <Input
                              value={titleInput}
                              onChange={(e) => setTitleInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.nativeEvent.isComposing) { handleRenameArchived(s.id, titleInput); setEditingArchiveId(null) }
                                if (e.key === "Escape") setEditingArchiveId(null)
                              }}
                              onBlur={() => { handleRenameArchived(s.id, titleInput); setEditingArchiveId(null) }}
                              onClick={(e) => e.stopPropagation()}
                              autoFocus
                              className="h-6 text-sm"
                            />
                          ) : (
                            <>
                              <p className="text-sm truncate">{s.title}</p>
                              <p className="text-[11px] text-muted-foreground">{formatRelativeTime(s.updatedAt)}</p>
                            </>
                          )}
                        </div>
                        {editingArchiveId !== s.id && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setTitleInput(s.title); setEditingArchiveId(s.id) }}
                              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 shrink-0 rounded p-1 text-muted-foreground hover:text-primary hover:bg-primary/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                              title={t.aiChat.rename}
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setDeletingArchiveId(s.id) }}
                              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 shrink-0 rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                              title={t.aiChat.deleteChat}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </PopoverContent>
            </Popover>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={startEditTitle}
                className="text-base font-bold truncate hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                {currentTitle}
              </button>
              <button
                type="button"
                onClick={startEditTitle}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                title={t.aiChat.rename}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIncludeContext(!includeContext)}
            disabled={streaming}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] ${includeContext ? "border-primary/30 bg-primary/5 text-primary" : "border-border bg-card text-muted-foreground"}`}
            title={includeContext ? t.aiChat.contextWithPositions : t.aiChat.contextWithoutPositions}
          >
            {includeContext ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>{t.aiChat.positionDetail}</span>
          </button>
          <Button variant="outline" size="sm" className="h-7 shrink-0" onClick={() => { handleNewChat(); setDropdownOpen(false); setEditingTitle(false) }} disabled={streaming} title={t.aiChat.startNewChat}>
            <Plus className="h-3.5 w-3.5 mr-1" /> {t.aiChat.newChat}
          </Button>
        </div>
      </div>

      {/* Chat body */}
      {configLoading ? <LoadingState size="sm" /> : configured ? (
        <div className="flex flex-col flex-1 min-h-0 gap-2 md:gap-3 pt-2 md:pt-3">
          {/* 系统提示词折叠面板 */}
          {systemPrompt && (
            <div className="shrink-0 rounded-xl border bg-muted/30">
              <button
                type="button"
                onClick={() => setShowSysPrompt(!showSysPrompt)}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
              >
                {showSysPrompt ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                <span>{t.aiChat.systemPrompt}</span>
                <span className="text-[10px] text-muted-foreground/50">
                  ({includeContext ? t.aiChat.withPositions : t.aiChat.withoutPositions} · {systemPrompt.length} {t.aiChat.charsUnit})
                </span>
              </button>
              {showSysPrompt && (
                <pre className="max-h-48 overflow-y-auto px-3 pb-2 text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap font-mono">
                  {systemPrompt}
                </pre>
              )}
            </div>
          )}

          {/* 消息列表 */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto space-y-4 min-h-0">
            {messages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full gap-4 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
                  <Bot className="h-8 w-8 text-primary" />
                </div>
                <div className="space-y-1">
                  <p className="text-base font-semibold">{t.aiChat.assistantTitle}</p>
                  <p className="text-sm text-muted-foreground max-w-sm">
                    {t.aiChat.welcomeHint}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 w-full max-w-md mt-2">
                  {t.aiChat.quickQuestions.map((text, i) => {
                    const Icon = QUICK_PROMPT_ICONS[i] || Lightbulb
                    return (
                    <button
                      key={text}
                      onClick={() => onSend(text)}
                      disabled={streaming}
                      className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left text-xs text-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="leading-tight">{text}</span>
                    </button>
                    )
                  })}
                </div>
              </div>
            )}
            {messages.map((msg, i) => {
              const display = msg.role === "assistant" ? stripJsonBlock(msg.content) : msg.content
              return (
                <div key={i} className={msg.role === "user" ? "flex justify-end" : "flex justify-start gap-2.5"}>
                  {msg.role === "assistant" && (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 mt-0.5">
                      <Bot className="h-4 w-4 text-primary" />
                    </div>
                  )}
                  <div className={msg.role === "user" ? "max-w-[80%]" : "max-w-[80%] flex-1"}>
                    {msg.role === "user" ? (
                      <div className="inline-block rounded-xl bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                        {msg.content}
                      </div>
                    ) : display ? (
                      <div className="prose prose-sm max-w-none prose-p:my-1 prose-ul:my-1 prose-ol:my-1 prose-li:my-0 prose-headings:mb-1 prose-headings:mt-2">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{display}</ReactMarkdown>
                      </div>
                    ) : streaming && i === messages.length - 1 ? (
                      <span className="inline-flex items-center gap-2 text-muted-foreground text-sm">
                        <LogoTyping className="h-5 w-5" />
                        {t.aiChat.thinking}
                      </span>
                    ) : null}
                  </div>
                </div>
              )
            })}
            {messages.map((msg, i) => {
              const tx = msg.role === "assistant" ? extractToolCall(msg.content) : null
              const status = txStatus[i]
              return tx && !streaming ? (
                <div key={`tx-${activeId}-${i}`} className="flex justify-start gap-2.5">
                  <div className="w-7 shrink-0" />
                  <div className="max-w-[80%] flex-1">
                    <TxConfirmCard
                      tx={tx}
                      status={status}
                      adding={adding === i}
                      onConfirm={(finalTx) => onConfirmTx(i, finalTx)}
                      onDiscard={() => handleDiscardTx(i)}
                    />
                  </div>
                </div>
              ) : null
            })}
            {searching && (
              <div className="flex justify-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted mt-0.5">
                  <Search className="h-3.5 w-3.5 text-muted-foreground animate-pulse" />
                </div>
                <span className="inline-flex items-center rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
                  {t.aiChat.searching}
                </span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* 输入区 */}
          <div className="shrink-0">
            <div className="flex items-end gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-sm focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 transition-shadow">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    onSend()
                  }
                }}
                disabled={streaming}
                rows={1}
                placeholder={t.aiChat.inputPlaceholder}
                className="flex-1 resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60 disabled:opacity-50"
                style={{ maxHeight: "120px" }}
              />
              <Button
                onClick={() => onSend()}
                disabled={streaming || !input.trim()}
                size="icon"
                title={t.aiChat.send}
                aria-label={t.aiChat.send}
                className="shrink-0 h-8 w-8"
              >
                {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
            {/* token 用量 */}
            <div className="flex items-center justify-between mt-1 px-1">
              <p className="text-[10px] text-muted-foreground/60">
                {lastUsage
                  ? `${t.aiChat.thisTime} ${formatTokens(lastUsage.total)} (${t.aiChat.inputLabel} ${formatTokens(lastUsage.prompt)} / ${t.aiChat.outputLabel} ${formatTokens(lastUsage.completion)})`
                  : t.aiChat.tokenHint}
                {usageStats ? ` · ${t.aiChat.todayLabel} ${formatTokens(usageStats.today)} · ${t.aiChat.totalLabel} ${formatTokens(usageStats.total)}` : ""}
              </p>
              {usageStats && usageStats.recent.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUsage(true)}
                  className="text-[10px] text-muted-foreground/50 hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]"
                >
                  {t.aiChat.usageDetail}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center flex-1 gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
            <Bot className="h-8 w-8 text-muted-foreground" />
          </div>
          <p className="text-sm text-muted-foreground">{t.aiChat.configRequired}</p>
        </div>
      )}

      {/* 用量明细弹窗 */}
      <Dialog open={showUsage && !!usageStats} onOpenChange={(open) => !open && setShowUsage(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t.aiChat.usageDialogTitle}</DialogTitle>
            <DialogDescription>{t.aiChat.todayLabel} {formatTokens(usageStats?.today ?? 0)} · {t.aiChat.totalLabel} {formatTokens(usageStats?.total ?? 0)}</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {usageStats?.recent.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Clock className="h-3 w-3 text-muted-foreground shrink-0" />
                  <span className="text-muted-foreground shrink-0">{formatRelativeTime(r.created_at)}</span>
                  <span className="truncate">{r.model || "-"}</span>
                </div>
                <span className="tabular-nums shrink-0 ml-2">
                  {formatTokens(r.total_tokens)}({t.aiChat.inputLabel} {formatTokens(r.prompt_tokens)} / {t.aiChat.outputLabel} {formatTokens(r.completion_tokens)})
                  <span className="text-muted-foreground ml-1">· {r.turns} {t.aiChat.turnsUnit}</span>
                </span>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setShowUsage(false)}>
              {t.common.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deletingArchiveId !== null}
        onOpenChange={(open) => { if (!open) setDeletingArchiveId(null) }}
        title={t.aiChat.deleteChat}
        description={t.aiChat.deleteChatDesc}
        tone="destructive"
        onConfirm={() => { if (deletingArchiveId) { handleDeleteArchived(deletingArchiveId); setDeletingArchiveId(null) } }}
      />
    </div>
  )
}

export function TxConfirmCard({
  tx,
  status,
  adding,
  onConfirm,
  onDiscard,
}: {
  tx: ExtractedTx
  status?: { state: "added"; id: number } | { state: "discarded" }
  adding: boolean
  onConfirm: (tx: ExtractedTx) => void
  onDiscard: () => void
}) {
  const { t } = useLang()
  const [editDate, setEditDate] = useState(tx.date)
  const [afterThree, setAfterThree] = useState(tx.after_three)
  const [editFee, setEditFee] = useState(() => tx.fee ? String(tx.fee) : "")
  // 用户是否手动改过手续费：改过后自动估算不再覆盖（日期变化触发重算时尤其重要）
  const feeTouchedRef = useRef(false)
  const [feeCalcResult, setFeeCalcResult] = useState<CalcFeeResponse | null>(null)
  const [feeCalcLoading, setFeeCalcLoading] = useState(false)
  const [estimatedAmount, setEstimatedAmount] = useState<number | null>(null)
  const [estimatedNav, setEstimatedNav] = useState<number | null>(null)

  // tx 身份变化（切换会话/消息复用同一卡片实例）时重置全部本地编辑与估算状态，
  // 避免把上一笔交易的手续费/估算金额/净值带入新交易
  useEffect(() => {
    setEditDate(tx.date)
    setAfterThree(tx.after_three)
    setEditFee(tx.fee ? String(tx.fee) : "")
    feeTouchedRef.current = false
    setFeeCalcResult(null)
    setFeeCalcLoading(false)
    setEstimatedAmount(null)
    setEstimatedNav(null)
  }, [tx.fund_code, tx.action, tx.date, tx.after_three, tx.amount, tx.shares, tx.nav, tx.fee])

  // 卖出估算日期：tx 自带日期优先；LLM 缺日期时用用户补填的 editDate（补填即触发估算）
  const calcDate = tx.date || editDate
  // 盘后（T+1）订单按次日确认：净值与赎回费持有天数都用次日口径，
  // 与 Transactions 手工表单的 effectiveNavDate 一致，避免估算净值/费率档错一天
  const navCalcDate = useMemo(() => {
    if (!calcDate) return ""
    if (!afterThree) return calcDate
    const [y, m, d] = calcDate.split("-").map(Number)
    if (!y || !m || !d) return calcDate
    // 按本地日期解析再 +1 天：new Date("YYYY-MM-DD") 是 UTC 午夜，西时区下会落到前一天
    return localDateStr(new Date(y, m - 1, d + 1))
  }, [calcDate, afterThree])

  useEffect(() => {
    if (!tx.fund_code) return
    const amt = tx.amount ?? 0
    const sh = tx.shares ?? 0
    const dt = navCalcDate
    // stale 守卫：tx/日期变化或卸载后，过期响应不再覆盖当前估算
    let stale = false
    if (tx.action === "buy" && amt > 0) {
      setFeeCalcLoading(true)
      api.calcFundFee(tx.fund_code, { action: "buy", amount: amt })
        .then((res) => {
          if (stale) return
          setFeeCalcResult(res)
          if (!tx.fee && !feeTouchedRef.current && res.fee > 0) {
            setEditFee(res.fee.toFixed(2))
          }
        })
        .catch(() => {})
        .finally(() => { if (!stale) setFeeCalcLoading(false) })
    } else if (tx.action === "sell" && sh > 0 && dt) {
      setFeeCalcLoading(true)
      api.calcFundFee(tx.fund_code, { action: "sell", shares: sh, date: dt })
        .then((res) => {
          if (stale) return
          setFeeCalcResult(res)
          if (!tx.fee && !feeTouchedRef.current && res.fee > 0) {
            setEditFee(res.fee.toFixed(2))
          }
          if (res.nav) setEstimatedNav(res.nav)
          if (res.amount > 0) setEstimatedAmount(res.amount)
        })
        .catch(() => {})
        .finally(() => { if (!stale) setFeeCalcLoading(false) })
    } else {
      setFeeCalcLoading(false)
    }
    return () => { stale = true }
  }, [tx.fund_code, tx.action, tx.amount, tx.shares, navCalcDate])

  if (status?.state === "added") {
    return (
      <div className="mt-2 inline-flex items-center gap-1.5 rounded-xl border border-gain-200 bg-gain-50 px-3 py-1.5 text-sm text-gain-700">
        <Check className="h-3.5 w-3.5" /> {t.aiChat.txAddedLabel}{status.id}
      </div>
    )
  }
  if (status?.state === "discarded") {
    return (
      <div className="mt-2 inline-flex items-center gap-1.5 rounded-xl border bg-muted px-3 py-1.5 text-sm text-muted-foreground">
        <X className="h-3.5 w-3.5" /> {t.aiChat.txDiscarded}
      </div>
    )
  }

  const finalTx: ExtractedTx = {
    ...tx, date: editDate, after_three: afterThree,
    fee: parseFloat(editFee) || 0,
    amount: tx.amount ?? estimatedAmount ?? null,
    nav: tx.nav ?? estimatedNav ?? null,
  }
  const canConfirm = !!finalTx.fund_code && !!finalTx.date && !adding

  return (
    <div className="mt-2 inline-block text-left w-full rounded-xl border border-primary/20 bg-primary/5 p-3">
      <div className="flex items-center gap-2 mb-2.5">
        <Plus className="h-4 w-4 text-primary" />
        <span className="text-sm font-medium">{t.aiChat.pendingTx}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{t.common.actions}</span>
          <Badge variant={tx.action === "buy" ? "success" : tx.action === "sell" ? "destructive" : "outline"}>
            {t.actionLabels[tx.action as keyof typeof t.actionLabels] ?? tx.action}
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{t.common.code}</span>
          <span className="font-mono text-xs">{tx.fund_code || "-"}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{t.common.date}</span>
          {tx.date ? (
            <span>{tx.date}</span>
          ) : (
            <Input
              type="date"
              value={editDate}
              onChange={(e) => setEditDate(e.target.value)}
              className="h-7 w-36 text-xs"
            />
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{t.common.channel}</span>
          <span>{tx.channel || "-"}</span>
        </div>
        <div className="col-span-2 flex items-center gap-2">
          <span className="text-muted-foreground">{t.aiChat.orderTime}</span>
          <button
            type="button"
            onClick={() => setAfterThree(!afterThree)}
            className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98] ${afterThree ? "border-accent/30 bg-accent/10 text-accent" : "border-border bg-card text-muted-foreground"}`}
          >
            {afterThree ? t.aiChat.afterClose : t.aiChat.beforeClose}
          </button>
        </div>
        {finalTx.amount != null && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t.common.amount}</span>
            <span className="tabular-nums">{money(finalTx.amount)}</span>
            {estimatedAmount != null && tx.action === "sell" && <span className="text-[10px] text-muted-foreground">{t.aiChat.estimated}</span>}
          </div>
        )}
        {tx.shares != null && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t.common.shares}</span>
            <span className="tabular-nums">{tx.shares.toFixed(2)}</span>
          </div>
        )}
        {tx.nav != null && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t.common.nav}</span>
            <span className="tabular-nums">{tx.nav.toFixed(4)}</span>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{t.common.fee}</span>
          <Input
            type="number"
            step="0.01"
            min="0"
            value={editFee}
            onChange={(e) => { feeTouchedRef.current = true; setEditFee(e.target.value) }}
            className="h-7 w-24 text-xs tabular-nums"
            placeholder="0"
          />
          {feeCalcLoading && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
        </div>
      </div>
      {feeCalcResult && (
        <div className="mt-1.5">
          <FeeBreakdownCard result={feeCalcResult} action={tx.action === "sell" ? "sell" : "buy"} />
        </div>
      )}
      {tx.note && (
        <div className="mt-1.5 flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">{t.common.note}</span>
          <span>{tx.note}</span>
        </div>
      )}
      <div className="flex gap-2 mt-3">
        <Button size="sm" className="h-7" onClick={() => onConfirm(finalTx)} disabled={!canConfirm}>
          {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Check className="h-3.5 w-3.5 mr-1" />}
          {adding ? t.aiChat.adding : t.aiChat.confirmAdd}
        </Button>
        <Button size="sm" variant="outline" className="h-7" onClick={onDiscard} disabled={adding}>
          <X className="h-3.5 w-3.5 mr-1" /> {t.aiChat.discard}
        </Button>
      </div>
    </div>
  )
}
