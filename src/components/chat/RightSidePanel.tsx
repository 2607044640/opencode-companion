import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ChevronDown,
  CornerUpLeft,
  FilePlus2,
  GitBranch,
  HelpCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Network,
  Plus,
  Search,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import type {
  Message,
  Project,
  SendPromptOptions,
  Session,
  SessionStatusPayload,
} from '../../types/opencode'
import type { AutoRecoveryState, RevertMode } from '../../hooks/useChatStream'
import { useI18n } from '../../utils/i18n'
import { calculateDropPosition, type DropPosition } from '../../utils/tab-reorder'
import { AntigravityRunningIndicator } from '../common/SessionStatusIndicator'
import { ChatTimeline } from './ChatTimeline'
import { PromptInput } from './PromptInput'
import { TabContextMenu } from '../layout/TabContextMenu'
import {
  clampSidePanelWidth,
  type SidePanelViewMode,
  type SideQuestionThreadRecord,
} from '../../utils/side-panel-tabs'
import type { RevertConflictPolicy } from '../../services/revert-api'

export interface SidePanelDraftRequest {
  text: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  timestamp: number
}

export interface RightSidePanelProps {
  isOpen: boolean
  isMaximized: boolean
  panelWidth: number
  viewMode: SidePanelViewMode
  isActivePane: boolean
  onActivatePane: () => void
  openTabIds: string[]
  activeSideSessionId: string | null
  activeThread: SideQuestionThreadRecord | null
  activeSideSession: Session | null
  threads: SideQuestionThreadRecord[]
  busySessionIds: string[]
  promotingSessionId: string | null
  canReopenClosedTab: boolean
  activeMainSession: Session | null
  projects: Project[]
  sessions: Session[]
  overviewSections: {
    currentConversation: SideQuestionThreadRecord[]
    otherConversations: SideQuestionThreadRecord[]
  }
  // Active Side Question stream props
  sideMessages: Message[]
  sideSessionStatus: SessionStatusPayload
  sideRunKnown: boolean
  sideMessagesLoading: boolean
  sideError: string | null
  sideAutoRecoveryState: AutoRecoveryState | null
  sideIsErrorTerminal: boolean
  sideIsSending: boolean
  sideIsReconcilingIdle: boolean
  sideReverting: boolean
  // Actions
  onToggleMaximize: () => void
  onResizeWidth: (width: number) => void
  onSetViewMode: (mode: SidePanelViewMode) => void
  onSelectTab: (sessionId: string) => void
  onCloseTab: (
    sessionId: string,
    options?: { collapseIfEmpty?: boolean; hasSwarmTab?: boolean }
  ) => void
  onCloseOtherTabs?: (sessionId: string) => void
  onCloseTabsToRight?: (sessionId: string) => void
  onReopenClosedTab: () => void
  onReorderTabs: (sourceId: string, targetId: string, position: DropPosition) => void
  maximizeShortcutLabel?: string
  onRenameThread: (sessionId: string, newTitle: string) => Promise<void> | void
  onAskNewSideQuestion: (
    question: string,
    anchorOverride?: { anchorMessageId?: string; anchorMessagePreview?: string }
  ) => Promise<void> | void
  onSendFollowUp: (text: string, options?: SendPromptOptions) => Promise<boolean> | void
  onAbort: () => Promise<void> | void
  onRetry: () => void
  onRevertToMessage: (
    messageId: string,
    options?: {
      mode?: RevertMode
      planId?: string
      sessionIds?: string[]
      since?: number
      onConflict?: RevertConflictPolicy
    }
  ) => Promise<any>
  onUnrevert: (options?: { filesOnly?: boolean }) => Promise<any>
  onUpdateSideSession: (updates: {
    title?: string
    model?: { id: string; providerID: string }
    agent?: string
  }) => Promise<void> | void
  onPromoteThread: (sessionId: string) => Promise<void> | void
  onDeleteThread: (sessionId: string) => Promise<void> | void
  onShowOrigin: (parentSessionId: string, anchorMessageId?: string) => void
  onSendToMainDraft: (tabTitle: string, answerText: string) => void
  onInjectToMainContext: (parentSessionId: string, tabTitle: string, answerText: string) => void
  draftRequest?: SidePanelDraftRequest | null
  showSwarmTab?: boolean
  isSwarmLive?: boolean
  swarmWorkingCount?: number
  swarmActiveCount?: number
  swarmNode?: React.ReactNode
}

function extractLatestAssistantText(messages: Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m?.info?.role !== 'assistant') continue
    const txt = (m.parts || [])
      .filter((p) => p.type === 'text')
      .map((p) => String((p as { text?: unknown }).text || ''))
      .join('\n')
      .trim()
    if (txt) return txt
  }
  return ''
}

export function RightSidePanel({
  isOpen,
  isMaximized,
  panelWidth,
  viewMode,
  isActivePane,
  onActivatePane,
  openTabIds,
  activeSideSessionId,
  activeThread,
  activeSideSession,
  threads,
  busySessionIds,
  promotingSessionId,
  canReopenClosedTab,
  activeMainSession,
  projects,
  sessions,
  overviewSections,
  sideMessages,
  sideSessionStatus,
  sideRunKnown,
  sideMessagesLoading,
  sideError,
  sideAutoRecoveryState,
  sideIsErrorTerminal,
  sideIsSending,
  sideIsReconcilingIdle,
  sideReverting,
  onToggleMaximize,
  onResizeWidth,
  onSetViewMode,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onReopenClosedTab,
  onReorderTabs,
  maximizeShortcutLabel = 'Ctrl+Shift+M',
  onRenameThread,
  onAskNewSideQuestion,
  onSendFollowUp,
  onAbort,
  onRetry,
  onRevertToMessage,
  onUnrevert,
  onUpdateSideSession,
  onPromoteThread,
  onDeleteThread,
  onShowOrigin,
  onSendToMainDraft,
  onInjectToMainContext,
  draftRequest,
  showSwarmTab = false,
  isSwarmLive = false,
  swarmWorkingCount = 0,
  swarmActiveCount = 0,
  swarmNode,
}: RightSidePanelProps) {
  const { tr } = useI18n()
  const [editingTabId, setEditingTabId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{
    tabId: string
    position: DropPosition
  } | null>(null)
  const [overviewQuery, setOverviewQuery] = useState('')
  const [newQuestionText, setNewQuestionText] = useState('')
  const [pendingAnchor, setPendingAnchor] = useState<{
    anchorMessageId?: string
    anchorMessagePreview?: string
  } | null>(null)
  const [isCreatingNew, setIsCreatingNew] = useState(false)
  const [isSendMainMenuOpen, setIsSendMainMenuOpen] = useState(false)
  const [isResizing, setIsResizing] = useState(false)
  const [wcoRightInsetPx, setWcoRightInsetPx] = useState(0)
  const [tabContextMenu, setTabContextMenu] = useState<{
    tabId: string
    title: string
    x: number
    y: number
  } | null>(null)

  const panelRef = useRef<HTMLElement>(null)
  const newQuestionInputRef = useRef<HTMLTextAreaElement>(null)
  const sendMainMenuRef = useRef<HTMLDivElement>(null)
  const lastDraftTimestampRef = useRef<number>(0)
  const isComposingRef = useRef(false)
  const lastCompositionEndRef = useRef(0)

  useEffect(() => {
    if (!isOpen || !isActivePane) return
    const el = panelRef.current
    if (!el) return
    const activeEl = document.activeElement
    if (!activeEl || !el.contains(activeEl)) {
      el.focus({ preventScroll: true })
    }
  }, [isOpen, isActivePane])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const nav = navigator as Navigator & {
      windowControlsOverlay?: {
        visible?: boolean
        getTitlebarAreaRect?: () => DOMRect
        addEventListener?: (type: string, listener: EventListener) => void
        removeEventListener?: (type: string, listener: EventListener) => void
      }
    }
    const computeInset = () => {
      const wco = nav.windowControlsOverlay
      if (wco?.visible && typeof wco.getTitlebarAreaRect === 'function') {
        const rect = wco.getTitlebarAreaRect()
        const inset = Math.max(0, Math.ceil(window.innerWidth - rect.right))
        setWcoRightInsetPx(inset > 0 ? inset : 220)
        return
      }
      const matchesWco =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: window-controls-overlay)').matches
      setWcoRightInsetPx(matchesWco ? 220 : 0)
    }
    computeInset()
    window.addEventListener('resize', computeInset)
    const wco = nav.windowControlsOverlay
    wco?.addEventListener?.('geometrychange', computeInset)
    return () => {
      window.removeEventListener('resize', computeInset)
      wco?.removeEventListener?.('geometrychange', computeInset)
    }
  }, [isOpen, isMaximized, panelWidth])

  const threadMap = useMemo(() => {
    const map = new Map<string, SideQuestionThreadRecord>()
    for (const t of threads) map.set(t.sessionId, t)
    return map
  }, [threads])

  // Apply incoming Ask /btw highlighted-text prefill when triggered
  useEffect(() => {
    if (!draftRequest || draftRequest.timestamp === lastDraftTimestampRef.current) return
    lastDraftTimestampRef.current = draftRequest.timestamp
    setNewQuestionText(draftRequest.text || '')
    setPendingAnchor(
      draftRequest.anchorMessageId || draftRequest.anchorMessagePreview
        ? {
            anchorMessageId: draftRequest.anchorMessageId,
            anchorMessagePreview: draftRequest.anchorMessagePreview,
          }
        : null
    )
    setTimeout(() => {
      if (newQuestionInputRef.current) {
        newQuestionInputRef.current.focus()
        const len = newQuestionInputRef.current.value.length
        newQuestionInputRef.current.setSelectionRange(len, len)
      }
    }, 30)
  }, [draftRequest])

  useEffect(() => {
    if (!isSendMainMenuOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (sendMainMenuRef.current && !sendMainMenuRef.current.contains(e.target as Node)) {
        setIsSendMainMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [isSendMainMenuOpen])

  // Drag resize splitter handler on the left border
  const handleStartResize = useCallback(
    (e: React.MouseEvent) => {
      if (isMaximized) return
      e.preventDefault()
      setIsResizing(true)

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = clampSidePanelWidth(window.innerWidth - moveEvent.clientX)
        onResizeWidth(nextWidth)
      }
      const onMouseUp = () => {
        setIsResizing(false)
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
      }
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [isMaximized, onResizeWidth]
  )

  const handleCommitRename = useCallback(
    (tabId: string) => {
      const trimmed = editingTitle.trim()
      const currentTitle = threadMap.get(tabId)?.title
      if (trimmed && trimmed !== currentTitle) {
        void onRenameThread(tabId, trimmed)
      }
      setEditingTabId(null)
    },
    [editingTitle, threadMap, onRenameThread]
  )

  const handleCreateFromOverview = useCallback(async () => {
    const trimmed = newQuestionText.trim()
    if (!trimmed || isCreatingNew) return
    setIsCreatingNew(true)
    try {
      await onAskNewSideQuestion(trimmed, pendingAnchor || undefined)
      setNewQuestionText('')
      setPendingAnchor(null)
    } finally {
      setIsCreatingNew(false)
    }
  }, [newQuestionText, isCreatingNew, onAskNewSideQuestion, pendingAnchor])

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

  const isSideBusy = Boolean(
    activeSideSessionId &&
      (sideIsSending ||
        sideIsReconcilingIdle ||
        sideSessionStatus.type === 'busy' ||
        sideSessionStatus.type === 'retry' ||
        busySessionIds.includes(activeSideSessionId))
  )

  const latestAssistantAnswer = useMemo(
    () => extractLatestAssistantText(sideMessages),
    [sideMessages]
  )

  const hasSwarmTab = Boolean(showSwarmTab && swarmNode)
  const isWcoActive = wcoRightInsetPx > 0
  const cssWcoInset = 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))'
  const topStripPaddingRight =
    wcoRightInsetPx > 0 ? `max(${wcoRightInsetPx}px, ${cssWcoInset})` : cssWcoInset

  if (!isOpen) return null

  const maximizeButtonNode = (
    <button
      type="button"
      onClick={onToggleMaximize}
      className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#1a1d26] transition-colors cursor-pointer shrink-0"
      title={
        isMaximized
          ? `${tr('还原右侧边栏宽度', 'Restore Pane')} (${maximizeShortcutLabel})`
          : `${tr('全屏放大右侧边栏', 'Maximize Pane')} (${maximizeShortcutLabel})`
      }
    >
      {isMaximized ? (
        <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
      ) : (
        <Maximize2 className="w-3.5 h-3.5" />
      )}
    </button>
  )

  const swarmTabButtonNode = hasSwarmTab ? (
    <button
      type="button"
      onClick={() => onSetViewMode('swarm')}
      className={`group flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-all shrink-0 border ${
        viewMode === 'swarm'
          ? 'bg-[#1b1f2c] text-zinc-100 border-[#2e354a] shadow-sm'
          : 'bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-[#161822] border-transparent'
      }`}
      title={tr('Swarm 蜂群协作总览 / 留言板 / 成员 / 拓扑 (Ctrl+Shift+G)', 'Swarm Overview / Board / Members / Graph (Ctrl+Shift+G)')}
    >
      <Network
        className={`w-3.5 h-3.5 shrink-0 ${
          swarmWorkingCount > 0
            ? 'text-emerald-400 animate-pulse'
            : isSwarmLive
              ? 'text-amber-400'
              : viewMode === 'swarm'
                ? 'text-amber-300'
                : 'text-zinc-400'
        }`}
      />
      <span className="font-medium">Swarm</span>
      {isSwarmLive && swarmActiveCount > 0 && (
        <span className="px-1 py-0.2 rounded bg-violet-500/20 text-violet-200 text-[10px] font-mono leading-none">
          {swarmWorkingCount > 0 ? `${swarmWorkingCount}/${swarmActiveCount}` : swarmActiveCount}
        </span>
      )}
    </button>
  ) : null

  const scrollableTabsNode = (
    <div
      onWheel={(e) => {
        if (e.deltaY !== 0 && e.currentTarget) {
          e.currentTarget.scrollLeft += e.deltaY
        }
      }}
      className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar"
    >
      {openTabIds.map((tabId) => {
        const thread = threadMap.get(tabId)
        const title = thread?.title || 'Side Question'
        const isActive = viewMode === 'chat' && activeSideSessionId === tabId
        const isRunning = busySessionIds.includes(tabId)
        const isEditing = editingTabId === tabId
        const dropPos = dropTarget?.tabId === tabId ? dropTarget.position : null

        return (
          <div
            key={tabId}
            draggable={!isEditing}
            onDragStart={(e) => {
              if (isEditing) {
                e.preventDefault()
                return
              }
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', tabId)
              setDraggedTabId(tabId)
            }}
            onDragOver={(e) => {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (!draggedTabId || draggedTabId === tabId) return
              const pos = calculateDropPosition(
                e.clientX,
                e.currentTarget.getBoundingClientRect()
              )
              setDropTarget({ tabId, position: pos })
            }}
            onDragLeave={() => {
              if (dropTarget?.tabId === tabId) setDropTarget(null)
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (draggedTabId && draggedTabId !== tabId) {
                const pos = calculateDropPosition(
                  e.clientX,
                  e.currentTarget.getBoundingClientRect()
                )
                onReorderTabs(draggedTabId, tabId, pos)
              }
              setDraggedTabId(null)
              setDropTarget(null)
            }}
            onDragEnd={() => {
              setDraggedTabId(null)
              setDropTarget(null)
            }}
            onClick={() => onSelectTab(tabId)}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setTabContextMenu({
                tabId,
                title,
                x: e.clientX,
                y: e.clientY,
              })
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setEditingTabId(tabId)
              setEditingTitle(title)
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                e.stopPropagation()
                onCloseTab(tabId, { collapseIfEmpty: false, hasSwarmTab })
              }
            }}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
              }
            }}
            className={`group relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-all max-w-[190px] shrink-0 border ${
              dropPos === 'before'
                ? 'border-l-2 border-l-sky-400'
                : dropPos === 'after'
                ? 'border-r-2 border-r-sky-400'
                : ''
            } ${
              isActive
                ? 'bg-[#1b1f2c] text-zinc-100 border-[#2e354a] shadow-sm'
                : 'bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-[#161822] border-transparent'
            }`}
            title={`${title} (${tr('双击重命名 / 中键关闭', 'Double-click to rename / Middle-click to close')})`}
          >
            {isRunning ? (
              <AntigravityRunningIndicator />
            ) : thread?.kind === 'swarm-worker' ? (
              <Network
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-violet-400' : 'text-violet-400/75'
                }`}
              />
            ) : (
              <HelpCircle
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-sky-400' : 'text-zinc-500'
                }`}
              />
            )}

            {isEditing ? (
              <input
                type="text"
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.stopPropagation()
                    handleCommitRename(tabId)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    setEditingTabId(null)
                  }
                }}
                onBlur={() => handleCommitRename(tabId)}
                onClick={(e) => e.stopPropagation()}
                autoFocus
                className="bg-[#0f1115] text-zinc-100 border border-sky-500/60 rounded px-1 py-0.5 text-xs outline-none w-[110px]"
              />
            ) : (
              <span className="truncate font-medium">{title}</span>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCloseTab(tabId, { collapseIfEmpty: false, hasSwarmTab })
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-zinc-700/70 hover:text-zinc-100 text-zinc-400 transition-opacity shrink-0 cursor-pointer"
              title={tr('关闭标签 (Ctrl+W)', 'Close tab (Ctrl+W)')}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )
      })}

      {/* + New Side Question / Overview Toggle */}
      <button
        type="button"
        onClick={() => onSetViewMode(viewMode === 'overview' && activeSideSessionId ? 'chat' : 'overview')}
        className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer flex items-center gap-1 text-xs ${
          viewMode === 'overview'
            ? 'bg-sky-950/60 text-sky-300 border border-sky-700/50'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#1a1d26]'
        }`}
        title={tr('新建 Side Question / 打开列表总览', 'New Side Question / Overview')}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  )

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-right-side-panel="true"
      onPointerDownCapture={onActivatePane}
      onFocusCapture={onActivatePane}
      style={isMaximized ? undefined : { width: `${panelWidth}px` }}
      className={`${
        isMaximized
          ? 'flex-1 w-full min-w-0'
          : 'shrink-0 min-w-[340px] max-w-[85vw]'
      } relative h-full flex flex-col bg-[#0f0f15] border-l ${
        isActivePane ? 'border-l-sky-500/45' : 'border-[#1f1f2c]'
      } text-zinc-100 select-none overflow-hidden outline-none`}
    >
      {/* Left Edge Resize Splitter */}
      {!isMaximized && (
        <div
          onMouseDown={handleStartResize}
          className={`absolute left-0 top-0 bottom-0 w-1.5 z-30 cursor-col-resize transition-colors ${
            isResizing ? 'bg-sky-500/60' : 'hover:bg-sky-500/35'
          }`}
          title={tr('拖拽调整右侧边栏宽度', 'Drag to resize Side Panel width')}
        />
      )}

      {isWcoActive ? (
        <div className="shrink-0 flex flex-col bg-[#0f0f15]">
          {/* Row 1 (WCO Titlebar Level): ONLY 1 Maximize/Restore button + pinned [Swarm], leaving right ~220px clear for Edge OS caption buttons */}
          <div
            style={{ paddingRight: topStripPaddingRight, minHeight: 'env(titlebar-area-height, 40px)' }}
            className={`h-10 border-b border-[#191b27] flex items-center px-2 gap-1.5 shrink-0 ${
              isActivePane ? 'shadow-[inset_0_2px_0_rgba(56,189,248,0.55)]' : ''
            }`}
          >
            {swarmTabButtonNode}
            <span className="ml-auto flex items-center">{maximizeButtonNode}</span>
          </div>

          {/* Row 2 (Full-width Tab Strip below Edge caption bar): zero overlap at any width */}
          <div
            className={`h-10 border-b flex items-center px-2 gap-1.5 shrink-0 transition-colors ${
              isActivePane ? 'border-b-sky-500/45' : 'border-b-[#1f1f2c]'
            }`}
          >
            {scrollableTabsNode}
          </div>
        </div>
      ) : (
        <div
          style={{ paddingRight: topStripPaddingRight }}
          className={`h-12 border-b bg-[#0f0f15] flex items-center px-2 gap-1.5 shrink-0 transition-colors ${
            isActivePane
              ? 'border-b-sky-500/45 shadow-[inset_0_2px_0_rgba(56,189,248,0.55)]'
              : 'border-b-[#1f1f2c]'
          }`}
        >
          {swarmTabButtonNode}
          {scrollableTabsNode}
          <span className="ml-auto flex items-center shrink-0">{maximizeButtonNode}</span>
        </div>
      )}

      {/* Swarm View vs Chat View vs Overview View */}
      {viewMode === 'swarm' && swarmNode ? (
        swarmNode
      ) : viewMode === 'chat' && activeThread && activeSideSession ? (
        <div className="flex-1 flex flex-col min-h-0 bg-[#111219]">
          {/* Active Side Question Subheader (Title + Stop + Send to Main + Promote + Delete + Origin Anchor) */}
          <div className="px-3 py-2 border-b border-[#1f1f2c] bg-[#13141c] flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div
                onDoubleClick={() => {
                  setEditingTabId(activeThread.sessionId)
                  setEditingTitle(activeThread.title)
                }}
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
                      onClick={() => setIsSendMainMenuOpen((p) => !p)}
                      className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#181b25] hover:bg-[#222736] border border-[#2b3144] text-zinc-200 text-[11px] font-medium cursor-pointer transition-colors"
                      title={tr('将本旁路结论同步到主对话（手动UI确认）', 'Send finding back to main conversation')}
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
                            setIsSendMainMenuOpen(false)
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-zinc-200 hover:bg-sky-950/50 hover:text-sky-200 transition-colors cursor-pointer"
                        >
                          <CornerUpLeft className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <div>
                            <div className="font-medium">{tr('引用到主输入框', 'Quote to Main Input')}</div>
                            <div className="text-[10px] text-zinc-400">
                              {tr('填入主对话草稿，由你确认发送', 'Insert into main composer draft')}
                            </div>
                          </div>
                        </button>
                        {activeThread.parentSessionId &&
                          activeThread.parentSessionId !== '__draft__' && (
                            <button
                              type="button"
                              onClick={() => {
                                onInjectToMainContext(
                                  activeThread.parentSessionId,
                                  activeThread.title,
                                  latestAssistantAnswer
                                )
                                setIsSendMainMenuOpen(false)
                              }}
                              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-xs text-zinc-200 hover:bg-emerald-950/40 hover:text-emerald-200 transition-colors cursor-pointer mt-0.5"
                            >
                              <FilePlus2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <div>
                                <div className="font-medium">
                                  {tr('静默写入主上下文', 'Inject Context Silently')}
                                </div>
                                <div className="text-[10px] text-zinc-400">
                                  {tr('noReply 仅附加上下文，不打断主AI', 'Append noReply note without waking AI')}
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
            {activeThread.kind !== 'swarm-worker' &&
              activeThread.parentSessionId &&
              activeThread.parentSessionId !== '__draft__' && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-[#171925] border border-[#242838] text-[11px] text-zinc-400">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GitBranch className="w-3 h-3 text-sky-400 shrink-0" />
                  <span className="truncate">
                    {tr('Started from', 'Started from')}{' '}
                    <span className="text-zinc-200 font-medium">
                      “{activeThread.anchorMessagePreview || activeThread.parentTitle || activeThread.parentSessionId}”
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onShowOrigin(activeThread.parentSessionId, activeThread.anchorMessageId)
                  }
                  className="px-2 py-0.5 rounded bg-[#222638] hover:bg-sky-950/70 text-sky-300 hover:text-sky-100 border border-[#303752] text-[10px] font-medium cursor-pointer transition-colors shrink-0"
                  title={tr('在左侧主对话定位到发起消息', 'Jump left pane to origin conversation & message')}
                >
                  Show
                </button>
              </div>
            )}

            {/* Swarm Worker Origin Jump Bar */}
            {activeThread.kind === 'swarm-worker' && (() => {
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
                            ? tr('左侧当前已处于所属主对话（点击聚焦左侧）', 'Left pane is already on owning main conversation')
                            : tr(
                                '在左侧主窗格一键切换到该 Swarm 所属主对话',
                                'Switch left main pane to owning main conversation'
                              )
                        }
                      >
                        {isAlreadyInOwningMain
                          ? tr('已在主对话', 'In Main')
                          : tr('跳回主对话', 'Jump to Main')}
                      </button>
                    )}
                    {showSwarmTab && swarmNode && (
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
              )
            })()}
          </div>

          {/* Embedded Side Question Timeline */}
          <ChatTimeline
            messages={sideMessages}
            sessionStatus={sideSessionStatus}
            runKnown={sideRunKnown}
            error={sideError}
            autoRecoveryState={sideAutoRecoveryState}
            isErrorTerminal={sideIsErrorTerminal}
            onRetry={onRetry}
            activeSession={activeSideSession}
            onRevertToMessage={onRevertToMessage}
            onUnrevert={onUnrevert}
            isReverting={sideReverting}
            messagesLoading={sideMessagesLoading}
            projects={projects}
            paneScope="side"
            isActivePane={isActivePane}
            onSendToMainDraft={(text) => onSendToMainDraft(activeThread.title, text)}
            onInjectToMainContext={
              activeThread.parentSessionId && activeThread.parentSessionId !== '__draft__'
                ? (text) =>
                    onInjectToMainContext(activeThread.parentSessionId, activeThread.title, text)
                : undefined
            }
          />

          {/* Embedded Side Question Composer */}
          <PromptInput
            activeSessionId={activeSideSession.id}
            activeSession={activeSideSession}
            messages={sideMessages}
            onSend={(text, options) => void onSendFollowUp(text, options)}
            onSideQuestion={(question) => void onAskNewSideQuestion(question)}
            sideQuestionCount={0}
            onAbort={onAbort}
            isBusy={isSideBusy}
            runKnown={sideRunKnown}
            projects={projects}
            sessions={sessions}
            paneScope="side"
            compactSidePanel={true}
            placeholder={tr(
              '继续追问 Side Question（含完整代码工具权限，回复不会自动写入主对话）…',
              'Ask a follow-up in Side Question (full context & tools; isolated from main chat)…'
            )}
            onSelectModel={(model) =>
              void onUpdateSideSession({
                model: { id: model.modelID, providerID: model.providerID },
              })
            }
            onSelectAgent={(agentName) => void onUpdateSideSession({ agent: agentName })}
          />
        </div>
      ) : (
        /* Overview & + New Side Question Panel */
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4 bg-[#111219] select-text">
          {/* New Side Question Quick Composer */}
          <div className="rounded-xl border border-[#242838] bg-[#151722] p-3 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
                <span>{tr('新建 Side Question (/btw)', 'New Side Question (/btw)')}</span>
              </div>
              {activeMainSession && (
                <span className="text-[10px] text-zinc-400 truncate max-w-[200px]" title={activeMainSession.title}>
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
                  onClick={() => setPendingAnchor(null)}
                  className="text-sky-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <textarea
              ref={newQuestionInputRef}
              value={newQuestionText}
              onChange={(e) => setNewQuestionText(e.target.value)}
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
                {tr('Side Questions 总览', 'Side Questions Overview')} ({threads.length})
              </h3>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={overviewQuery}
                onChange={(e) => setOverviewQuery(e.target.value)}
                placeholder={tr('搜索已关闭或运行中的 Side Question…', 'Search closed or active Side Questions…')}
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
      )}

      {tabContextMenu && (
        <TabContextMenu
          tabId={tabContextMenu.tabId}
          sessionTitle={tabContextMenu.title}
          x={tabContextMenu.x}
          y={tabContextMenu.y}
          showPinOption={false}
          showUnreadOption={false}
          onClose={() => setTabContextMenu(null)}
          onCloseTab={(sid) => onCloseTab(sid, { collapseIfEmpty: false, hasSwarmTab })}
          onCloseOtherTabs={(sid) => onCloseOtherTabs?.(sid)}
          onCloseTabsToRight={(sid) => onCloseTabsToRight?.(sid)}
          onReopenClosedTab={onReopenClosedTab}
          canReopen={canReopenClosedTab}
          onRename={(sid) => {
            const targetThread = threadMap.get(sid)
            setEditingTabId(sid)
            setEditingTitle(targetThread?.title || '')
          }}
        />
      )}
    </aside>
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
                        Started from “{item.anchorMessagePreview || item.parentTitle || item.parentSessionId}”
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
