import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  CornerUpLeft,
  FilePlus2,
  GitBranch,
  Loader2,
  Network,
  Square,
  Trash2,
} from 'lucide-react'
import type { Session } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import type { SidePanelViewMode, SideQuestionThreadRecord } from '../../utils/side-panel-tabs'

// Props for the active side-thread header bar, handoff menu, and origin/swarm jump controls.
export interface SidePanelThreadHeaderProps {
  activeThread: SideQuestionThreadRecord
  activeMainSession: Session | null
  sessions: Session[]
  isSideBusy: boolean
  promotingSessionId: string | null
  latestAssistantAnswer: string
  hasSwarmTab: boolean
  onStartRename: (tabId: string, currentTitle: string) => void
  onAbort: () => Promise<void> | void
  onSendToMainDraft: (tabTitle: string, answerText: string) => void
  onInjectToMainContext: (parentSessionId: string, tabTitle: string, answerText: string) => void
  onPromoteThread: (sessionId: string) => Promise<void> | void
  onDeleteThread: (sessionId: string) => Promise<void> | void
  onShowOrigin: (parentSessionId: string, anchorMessageId?: string) => void
  onSetViewMode: (mode: SidePanelViewMode) => void
}

// Renders the active side-question or swarm-worker header bar with To Main handoff, promote, delete, and origin jump.
export function SidePanelThreadHeader({
  activeThread,
  activeMainSession,
  sessions,
  isSideBusy,
  promotingSessionId,
  latestAssistantAnswer,
  hasSwarmTab,
  onStartRename,
  onAbort,
  onSendToMainDraft,
  onInjectToMainContext,
  onPromoteThread,
  onDeleteThread,
  onShowOrigin,
  onSetViewMode,
}: SidePanelThreadHeaderProps) {
  const { tr } = useI18n()
  const [openSendMainForSessionId, setOpenSendMainForSessionId] = useState<string | null>(null)
  const sendMainMenuRef = useRef<HTMLDivElement>(null)
  const isSendMainMenuOpen =
    Boolean(latestAssistantAnswer) && openSendMainForSessionId === activeThread.sessionId

  useEffect(() => {
    if (!isSendMainMenuOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (sendMainMenuRef.current && !sendMainMenuRef.current.contains(e.target as Node)) {
        setOpenSendMainForSessionId(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenSendMainForSessionId(null)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isSendMainMenuOpen])

  const hasOwningMain = Boolean(
    activeThread.parentSessionId && activeThread.parentSessionId !== '__draft__'
  )
  const isAlreadyInOwningMain = Boolean(
    hasOwningMain && activeMainSession?.id === activeThread.parentSessionId
  )
  const resolvedMainTitle =
    activeThread.parentTitle ||
    (hasOwningMain ? sessions.find((s) => s.id === activeThread.parentSessionId)?.title : undefined) ||
    activeThread.swarmTitle ||
    (hasOwningMain ? activeThread.parentSessionId : tr('Swarm 协作会话', 'Swarm session'))

  return (
    <div className="px-3 py-2 border-b border-[#1f1f2c] bg-[#13141c] flex flex-col gap-1.5 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div
          onDoubleClick={() => onStartRename(activeThread.sessionId, activeThread.title)}
          className="flex items-center gap-1.5 min-w-0 cursor-text"
          title={activeThread.title}
        >
          <span
            className={
              activeThread.kind === 'swarm-worker'
                ? 'text-[11px] font-semibold text-violet-400 shrink-0'
                : 'text-[11px] font-semibold text-sky-400 shrink-0'
            }
          >
            {activeThread.kind === 'swarm-worker' ? 'Swarm Worker:' : 'Side Question:'}
          </span>
          <span className="text-xs font-medium text-zinc-100 truncate">
            {activeThread.kind === 'swarm-worker' && activeThread.title.startsWith('[Swarm:')
              ? activeThread.swarmMemberName
                ? `@${activeThread.swarmMemberName}`
                : activeThread.title
              : activeThread.title}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isSideBusy && (
            <button
              type="button"
              onClick={() => void onAbort()}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-rose-950/60 hover:bg-rose-900/70 border border-rose-700/50 text-rose-200 text-[11px] font-medium cursor-pointer transition-colors"
              title={tr('停止生成', 'Stop Side Question')}
            >
              <Square className="w-2.5 h-2.5 fill-current" />
              <span>{tr('停止', 'Stop')}</span>
            </button>
          )}

          {/* Scheme 1 UI Handoff Dropdown */}
          {latestAssistantAnswer && (
            <div ref={sendMainMenuRef} className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenSendMainForSessionId((prev) =>
                    prev === activeThread.sessionId ? null : activeThread.sessionId
                  )
                }
                className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#181b25] hover:bg-[#222736] border border-[#2b3144] text-zinc-200 text-[11px] font-medium cursor-pointer transition-colors"
                title={tr(
                  '将本旁路结论同步到主对话（手动UI确认）',
                  'Send finding back to main conversation'
                )}
              >
                <CornerUpLeft className="w-3 h-3 text-sky-400" />
                <span className="hidden sm:inline">{tr('同步主对话', 'To Main')}</span>
                <ChevronDown className="w-3 h-3 text-zinc-400" />
              </button>

              {isSendMainMenuOpen && (
                <div className="absolute right-0 mt-1 w-56 rounded-xl bg-[#161822] border border-[#2c3244] shadow-2xl p-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => {
                      onSendToMainDraft(activeThread.title, latestAssistantAnswer)
                      setOpenSendMainForSessionId(null)
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-zinc-200 hover:bg-sky-950/50 hover:text-sky-200 transition-colors cursor-pointer"
                  >
                    <CornerUpLeft className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <div>
                      <div className="font-medium">
                        {tr('引用到主输入框', 'Quote to Main Input')}
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        {tr('填入主对话草稿，由你确认发送', 'Insert into main composer draft')}
                      </div>
                    </div>
                  </button>
                  {hasOwningMain && (
                    <button
                      type="button"
                      onClick={() => {
                        onInjectToMainContext(
                          activeThread.parentSessionId,
                          activeThread.title,
                          latestAssistantAnswer
                        )
                        setOpenSendMainForSessionId(null)
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-zinc-200 hover:bg-emerald-950/40 hover:text-emerald-200 transition-colors cursor-pointer mt-0.5"
                    >
                      <FilePlus2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <div>
                        <div className="font-medium">
                          {tr('静默写入主上下文', 'Inject Context Silently')}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {tr(
                            'noReply 仅附加上下文，不打断主AI',
                            'Append noReply note without waking AI'
                          )}
                        </div>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Prominent Promote to Conversation Button (available for Side Questions & Swarm Workers) */}
          <button
            type="button"
            disabled={isSideBusy || promotingSessionId === activeThread.sessionId}
            onClick={() => void onPromoteThread(activeThread.sessionId)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed shadow-sm ${
              activeThread.kind === 'swarm-worker'
                ? 'bg-violet-600/20 hover:bg-violet-500/30 border-violet-500/50 text-violet-200 hover:text-white'
                : 'bg-sky-600/20 hover:bg-sky-500/30 border-sky-500/50 text-sky-200 hover:text-white'
            }`}
            title={
              activeThread.kind === 'swarm-worker'
                ? tr(
                    '将此 Swarm Worker 原地升级为正式独立对话并显示到左侧工程列表与搜索中',
                    'Promote Swarm Worker in place to a first-class conversation in sidebar & search'
                  )
                : tr(
                    '将当前 Side Question 转为正式独立对话并显示到左侧工程列表',
                    'Promote to full conversation and add to main sidebar'
                  )
            }
          >
            {promotingSessionId === activeThread.sessionId ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ArrowUpRight className="w-3 h-3" />
            )}
            <span>{tr('Promote to Conversation', 'Promote to Conversation')}</span>
          </button>

          {activeThread.kind !== 'swarm-worker' && (
            <button
              type="button"
              onClick={() => void onDeleteThread(activeThread.sessionId)}
              className="p-1.5 rounded-md text-zinc-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
              title={tr('永久删除此 Side Question', 'Delete Side Question')}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Started from "xxx" Show Origin Anchor Bar (Side Questions only) */}
      {activeThread.kind !== 'swarm-worker' && hasOwningMain && (
        <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-[#171925] border border-[#242838] text-[11px] text-zinc-400">
          <div className="flex items-center gap-1.5 min-w-0">
            <GitBranch className="w-3 h-3 text-sky-400 shrink-0" />
            <span className="truncate">
              {tr('Started from', 'Started from')}{' '}
              <span className="text-zinc-200 font-medium">
                “
                {activeThread.anchorMessagePreview ||
                  activeThread.parentTitle ||
                  activeThread.parentSessionId}
                ”
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              onShowOrigin(activeThread.parentSessionId, activeThread.anchorMessageId)
            }
            className="px-2 py-0.5 rounded bg-[#222638] hover:bg-sky-950/70 text-sky-300 hover:text-sky-100 border border-[#303752] text-[10px] font-medium cursor-pointer transition-colors shrink-0"
            title={tr(
              '在左侧主对话定位到发起消息',
              'Jump left pane to origin conversation & message'
            )}
          >
            Show
          </button>
        </div>
      )}

      {/* Swarm Worker Origin Jump Bar */}
      {activeThread.kind === 'swarm-worker' && (
        <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-violet-950/20 border border-violet-500/25 text-[11px] text-zinc-300">
          <div className="flex items-center gap-1.5 min-w-0">
            <Network className="w-3 h-3 text-violet-400 shrink-0" />
            <span className="truncate" title={resolvedMainTitle}>
              {tr('所属主对话：', 'Main chat: ')}{' '}
              <span className="text-zinc-100 font-medium">{resolvedMainTitle}</span>
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasOwningMain && (
              <button
                type="button"
                onClick={() => onShowOrigin(activeThread.parentSessionId)}
                className={`px-2 py-0.5 rounded border text-[10px] font-medium cursor-pointer transition-colors ${
                  isAlreadyInOwningMain
                    ? 'bg-emerald-950/35 hover:bg-emerald-900/45 text-emerald-300 border-emerald-500/35'
                    : 'bg-violet-600/30 hover:bg-violet-500/40 text-violet-100 hover:text-white border-violet-400/50'
                }`}
                title={
                  isAlreadyInOwningMain
                    ? tr(
                        '左侧当前已处于所属主对话（点击聚焦左侧）',
                        'Left pane is already on owning main conversation'
                      )
                    : tr(
                        '在左侧主窗格一键切换到该 Swarm 所属主对话',
                        'Switch left main pane to owning main conversation'
                      )
                }
              >
                {isAlreadyInOwningMain ? tr('已在主对话', 'In Main') : tr('跳回主对话', 'Jump to Main')}
              </button>
            )}
            {hasSwarmTab && (
              <button
                type="button"
                onClick={() => onSetViewMode('swarm')}
                className="px-2 py-0.5 rounded bg-[#1d2233] hover:bg-[#272e45] text-zinc-200 hover:text-white border border-[#303752] text-[10px] font-medium cursor-pointer transition-colors"
                title={tr('返回 Swarm 面板', 'Back to Swarm panel')}
              >
                {tr('返回 Swarm', 'Swarm')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
