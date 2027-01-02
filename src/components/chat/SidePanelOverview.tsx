import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { ArrowUpRight, HelpCircle, Loader2, Search, Send, Trash2, X } from 'lucide-react'
import type { Session } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import type { SideQuestionThreadRecord } from '../../utils/side-panel-tabs'
import { AntigravityRunningIndicator } from '../common/SessionStatusIndicator'

// Prefill payload emitted when launching a new /btw side question from a highlighted message.
export interface SidePanelDraftRequest {
  text: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  timestamp: number
}

// Pending message anchor attached to an unsubmitted /btw side-question draft.
export interface SidePanelPendingAnchor {
  anchorMessageId?: string
  anchorMessagePreview?: string
}

// Props for the side-panel overview view (/btw composer and grouped thread list).
export interface SidePanelOverviewProps {
  activeMainSession: Session | null
  threadsCount: number
  openTabIds: string[]
  busySessionIds: string[]
  promotingSessionId: string | null
  overviewSections: {
    currentConversation: SideQuestionThreadRecord[]
    otherConversations: SideQuestionThreadRecord[]
  }
  overviewQuery: string
  onChangeOverviewQuery: (query: string) => void
  newQuestionText: string
  onChangeNewQuestionText: (text: string) => void
  pendingAnchor: SidePanelPendingAnchor | null
  onClearPendingAnchor: () => void
  draftFocusNonce: number
  lastFocusedDraftNonceRef: MutableRefObject<number>
  onAskNewSideQuestion: (
    question: string,
    anchorOverride?: { anchorMessageId?: string; anchorMessagePreview?: string }
  ) => Promise<void> | void
  onSelectTab: (sessionId: string) => void
  onPromoteThread: (sessionId: string) => Promise<void> | void
  onDeleteThread: (sessionId: string) => Promise<void> | void
  onShowOrigin: (parentSessionId: string, anchorMessageId?: string) => void
}

// Renders the /btw quick side-question composer and searchable thread overview groups.
export function SidePanelOverview({
  activeMainSession,
  threadsCount,
  openTabIds,
  busySessionIds,
  promotingSessionId,
  overviewSections,
  overviewQuery,
  onChangeOverviewQuery,
  newQuestionText,
  onChangeNewQuestionText,
  pendingAnchor,
  onClearPendingAnchor,
  draftFocusNonce,
  lastFocusedDraftNonceRef,
  onAskNewSideQuestion,
  onSelectTab,
  onPromoteThread,
  onDeleteThread,
  onShowOrigin,
}: SidePanelOverviewProps) {
  const { tr } = useI18n()
  const [isCreatingNew, setIsCreatingNew] = useState(false)

  const newQuestionInputRef = useRef<HTMLTextAreaElement>(null)
  const isComposingRef = useRef(false)
  const lastCompositionEndRef = useRef(0)

  // StrictMode-safe auto-focus: only stamp lastFocusedDraftNonceRef when the timer actually fires.
  useEffect(() => {
    if (draftFocusNonce === 0 || draftFocusNonce === lastFocusedDraftNonceRef.current) return
    const timer = window.setTimeout(() => {
      lastFocusedDraftNonceRef.current = draftFocusNonce
      const input = newQuestionInputRef.current
      if (input) {
        input.focus()
        const len = input.value.length
        input.setSelectionRange(len, len)
      }
    }, 30)
    return () => window.clearTimeout(timer)
  }, [draftFocusNonce, lastFocusedDraftNonceRef])

  const handleCreateFromOverview = useCallback(async () => {
    const trimmed = newQuestionText.trim()
    if (!trimmed || isCreatingNew) return
    setIsCreatingNew(true)
    try {
      await onAskNewSideQuestion(trimmed, pendingAnchor || undefined)
      onChangeNewQuestionText('')
      onClearPendingAnchor()
    } finally {
      setIsCreatingNew(false)
    }
  }, [
    newQuestionText,
    isCreatingNew,
    onAskNewSideQuestion,
    pendingAnchor,
    onChangeNewQuestionText,
    onClearPendingAnchor,
  ])

  const filteredOverview = useMemo(() => {
    const q = overviewQuery.trim().toLowerCase()
    if (!q) return overviewSections
    const match = (item: SideQuestionThreadRecord) =>
      item.title.toLowerCase().includes(q) ||
      (item.anchorMessagePreview || '').toLowerCase().includes(q) ||
      (item.parentTitle || '').toLowerCase().includes(q) ||
      item.sessionId.toLowerCase().includes(q)
    return {
      currentConversation: overviewSections.currentConversation.filter(match),
      otherConversations: overviewSections.otherConversations.filter(match),
    }
  }, [overviewSections, overviewQuery])

  return (
    <div className="flex-1 overflow-y-auto p-3.5 space-y-4 bg-[#111219] select-text">
      {/* New Side Question Quick Composer */}
      <div className="rounded-xl border border-[#242838] bg-[#151722] p-3 space-y-2.5 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
            <span>{tr('新建 Side Question (/btw)', 'New Side Question (/btw)')}</span>
          </div>
          {activeMainSession && (
            <span
              className="text-[10px] text-zinc-400 truncate max-w-[200px]"
              title={activeMainSession.title}
            >
              {tr('基于主对话:', 'Forks:')} {activeMainSession.title}
            </span>
          )}
        </div>

        {pendingAnchor?.anchorMessagePreview && (
          <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-sky-950/40 border border-sky-700/40 text-[11px] text-sky-200">
            <span className="truncate">
              {tr('引用片段:', 'Anchor:')} “{pendingAnchor.anchorMessagePreview}”
            </span>
            <button
              type="button"
              onClick={onClearPendingAnchor}
              className="text-sky-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        <textarea
          ref={newQuestionInputRef}
          value={newQuestionText}
          onChange={(e) => onChangeNewQuestionText(e.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false
            lastCompositionEndRef.current = Date.now()
          }}
          onKeyDown={(e) => {
            const isComp =
              isComposingRef.current ||
              e.nativeEvent.isComposing ||
              e.keyCode === 229 ||
              Date.now() - lastCompositionEndRef.current < 60
            if (isComp) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleCreateFromOverview()
            }
          }}
          rows={3}
          placeholder={tr(
            '输入你想在不打断主对话的情况下旁路询问或验证的问题 (Enter 发送)…',
            'Ask a question in a forked Side Question tab without interrupting Main (Enter to send)…'
          )}
          className="w-full rounded-lg bg-[#0d0f16] border border-[#262b3d] focus:border-sky-500/60 p-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none resize-none"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-zinc-500 leading-tight">
            {tr(
              '自动复制当前上下文且不进入左侧工程列表；回复默认仅回答、不自动写回主对话',
              'Forks full context; hidden from left list until Promote; isolated from Main'
            )}
          </span>
          <button
            type="button"
            disabled={!newQuestionText.trim() || isCreatingNew}
            onClick={() => void handleCreateFromOverview()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            {isCreatingNew ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>{tr('发起提问', 'Ask')}</span>
          </button>
        </div>
      </div>

      {/* Search & Reopen Closed / Existing Side Questions */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
            {tr('Side Questions 总览', 'Side Questions Overview')} ({threadsCount})
          </h3>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={overviewQuery}
            onChange={(e) => onChangeOverviewQuery(e.target.value)}
            placeholder={tr(
              '搜索已关闭或运行中的 Side Question…',
              'Search closed or active Side Questions…'
            )}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#151722] border border-[#242838] focus:border-sky-500/50 text-xs text-zinc-200 placeholder:text-zinc-500 outline-none"
          />
        </div>

        {/* Section 1: Current Main Conversation */}
        <OverviewThreadGroup
          heading={tr('当前主对话的 Side Questions', 'Current Conversation')}
          items={filteredOverview.currentConversation}
          openTabIds={openTabIds}
          busySessionIds={busySessionIds}
          promotingSessionId={promotingSessionId}
          emptyText={tr(
            '当前主对话暂无 Side Question（使用上方输入框、主聊天 /btw，或划词点击 Ask /btw 创建）',
            'No Side Questions for this conversation yet'
          )}
          onOpen={(sid) => onSelectTab(sid)}
          onPromote={(sid) => void onPromoteThread(sid)}
          onDelete={(sid) => void onDeleteThread(sid)}
          onShowOrigin={onShowOrigin}
        />

        {/* Section 2: All Other Conversations */}
        {filteredOverview.otherConversations.length > 0 && (
          <OverviewThreadGroup
            heading={tr('其他对话的 Side Questions', 'Other Conversations')}
            items={filteredOverview.otherConversations}
            openTabIds={openTabIds}
            busySessionIds={busySessionIds}
            promotingSessionId={promotingSessionId}
            onOpen={(sid) => onSelectTab(sid)}
            onPromote={(sid) => void onPromoteThread(sid)}
            onDelete={(sid) => void onDeleteThread(sid)}
            onShowOrigin={onShowOrigin}
          />
        )}
      </div>
    </div>
  )
}

function OverviewThreadGroup({
  heading,
  items,
  openTabIds,
  busySessionIds,
  promotingSessionId,
  emptyText,
  onOpen,
  onPromote,
  onDelete,
  onShowOrigin,
}: {
  heading: string
  items: SideQuestionThreadRecord[]
  openTabIds: string[]
  busySessionIds: string[]
  promotingSessionId: string | null
  emptyText?: string
  onOpen: (sessionId: string) => void
  onPromote: (sessionId: string) => void
  onDelete: (sessionId: string) => void
  onShowOrigin: (parentSessionId: string, anchorMessageId?: string) => void
}) {
  const { tr } = useI18n()
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-zinc-400 px-0.5">
        {heading} ({items.length})
      </div>
      {items.length === 0 && emptyText ? (
        <div className="rounded-lg border border-dashed border-[#242838] p-3 text-[11px] text-zinc-500 text-center">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-1.5">
          {items.map((item) => {
            const isTabOpen = openTabIds.includes(item.sessionId)
            const isBusy = busySessionIds.includes(item.sessionId)
            return (
              <div
                key={item.sessionId}
                onClick={() => onOpen(item.sessionId)}
                className="group rounded-lg border border-[#222636] hover:border-sky-500/40 bg-[#151722] hover:bg-[#191c2b] p-2.5 cursor-pointer transition-all flex items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    {isBusy ? (
                      <AntigravityRunningIndicator />
                    ) : (
                      <HelpCircle className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span className="text-xs font-medium text-zinc-100 truncate">
                      {item.title}
                    </span>
                    {!isTabOpen && (
                      <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-400 text-[9px] shrink-0">
                        {tr('已收起', 'Closed tab')}
                      </span>
                    )}
                  </div>
                  {item.parentSessionId && item.parentSessionId !== '__draft__' && (
                    <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 truncate">
                      <span className="truncate">
                        Started from “
                        {item.anchorMessagePreview || item.parentTitle || item.parentSessionId}”
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onShowOrigin(item.parentSessionId, item.anchorMessageId)
                        }}
                        className="text-sky-400 hover:text-sky-200 underline cursor-pointer shrink-0"
                      >
                        Show
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">
                  <button
                    type="button"
                    disabled={isBusy || promotingSessionId === item.sessionId}
                    onClick={(e) => {
                      e.stopPropagation()
                      onPromote(item.sessionId)
                    }}
                    className="p-1 rounded hover:bg-sky-950/60 text-sky-300 hover:text-white cursor-pointer disabled:opacity-40"
                    title="Promote to Conversation"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  {item.kind !== 'swarm-worker' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDelete(item.sessionId)
                      }}
                      className="p-1 rounded hover:bg-rose-950/50 text-zinc-400 hover:text-rose-400 cursor-pointer"
                      title={tr('删除', 'Delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
