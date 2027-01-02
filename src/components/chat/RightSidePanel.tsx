import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Message,
  Project,
  SendPromptOptions,
  Session,
  SessionStatusPayload,
} from '../../types/opencode'
import type { AutoRecoveryState, RevertMode } from '../../hooks/useChatStream'
import { useI18n } from '../../utils/i18n'
import type { DropPosition } from '../../utils/tab-reorder'
import { ChatTimeline } from './ChatTimeline'
import { PromptInput } from './PromptInput'
import { SidePanelTabStrip } from './SidePanelTabStrip'
import { SidePanelThreadHeader } from './SidePanelThreadHeader'
import {
  SidePanelOverview,
  type SidePanelDraftRequest,
  type SidePanelPendingAnchor,
} from './SidePanelOverview'
import {
  clampSidePanelWidth,
  type SidePanelViewMode,
  type SideQuestionThreadRecord,
} from '../../utils/side-panel-tabs'
import type { RevertConflictPolicy } from '../../services/revert-api'

export type { SidePanelDraftRequest }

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
  const [editingTab, setEditingTab] = useState<{ id: string; title: string } | null>(null)
  const [isResizing, setIsResizing] = useState(false)
  const [overviewQuery, setOverviewQuery] = useState('')
  const [newQuestionText, setNewQuestionText] = useState('')
  const [pendingAnchor, setPendingAnchor] = useState<SidePanelPendingAnchor | null>(null)
  const [draftFocusNonce, setDraftFocusNonce] = useState(0)

  const panelRef = useRef<HTMLElement>(null)
  const lastDraftTimestampRef = useRef<number>(0)
  const lastFocusedDraftNonceRef = useRef<number>(0)
  const resizeCleanupRef = useRef<(() => void) | null>(null)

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
    if (!isOpen || isMaximized) {
      resizeCleanupRef.current?.()
      resizeCleanupRef.current = null
    }
  }, [isOpen, isMaximized])

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.()
      resizeCleanupRef.current = null
    }
  }, [])

  // Apply incoming Ask /btw highlighted-text prefill while preserving unsubmitted draft state across view switches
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
    setDraftFocusNonce((n) => n + 1)
  }, [draftRequest])

  const threadMap = useMemo(() => {
    const map = new Map<string, SideQuestionThreadRecord>()
    for (const t of threads) map.set(t.sessionId, t)
    return map
  }, [threads])

  // Drag resize splitter handler on the left border
  const handleStartResize = useCallback(
    (e: React.MouseEvent) => {
      if (isMaximized) return
      e.preventDefault()
      resizeCleanupRef.current?.()
      setIsResizing(true)

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = clampSidePanelWidth(window.innerWidth - moveEvent.clientX)
        onResizeWidth(nextWidth)
      }
      const onMouseUp = () => {
        setIsResizing(false)
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
        if (resizeCleanupRef.current === onMouseUp) {
          resizeCleanupRef.current = null
        }
      }
      resizeCleanupRef.current = onMouseUp
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [isMaximized, onResizeWidth]
  )

  const handleStartRename = useCallback((tabId: string, currentTitle: string) => {
    setEditingTab({ id: tabId, title: currentTitle })
  }, [])

  const handleChangeEditingTitle = useCallback((title: string) => {
    setEditingTab((prev) => (prev ? { ...prev, title } : null))
  }, [])

  const handleCommitRename = useCallback(
    (tabId: string) => {
      const trimmed = (editingTab?.id === tabId ? editingTab.title : '').trim()
      const currentTitle = threadMap.get(tabId)?.title
      if (trimmed && trimmed !== currentTitle) {
        void onRenameThread(tabId, trimmed)
      }
      setEditingTab(null)
    },
    [editingTab, threadMap, onRenameThread]
  )

  const handleCancelRename = useCallback(() => {
    setEditingTab(null)
  }, [])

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

  if (!isOpen) return null

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-right-side-panel="true"
      onPointerDownCapture={onActivatePane}
      onFocusCapture={onActivatePane}
      style={isMaximized ? undefined : { width: `${panelWidth}px` }}
      className={`${
        isMaximized ? 'flex-1 w-full min-w-0' : 'shrink-0 min-w-[340px] max-w-[85vw]'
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

      <SidePanelTabStrip
        isOpen={isOpen}
        isMaximized={isMaximized}
        panelWidth={panelWidth}
        isActivePane={isActivePane}
        viewMode={viewMode}
        openTabIds={openTabIds}
        activeSideSessionId={activeSideSessionId}
        threadMap={threadMap}
        busySessionIds={busySessionIds}
        canReopenClosedTab={canReopenClosedTab}
        hasSwarmTab={hasSwarmTab}
        isSwarmLive={isSwarmLive}
        swarmWorkingCount={swarmWorkingCount}
        swarmActiveCount={swarmActiveCount}
        maximizeShortcutLabel={maximizeShortcutLabel}
        editingTab={editingTab}
        onStartRename={handleStartRename}
        onChangeEditingTitle={handleChangeEditingTitle}
        onCommitRename={handleCommitRename}
        onCancelRename={handleCancelRename}
        onToggleMaximize={onToggleMaximize}
        onSetViewMode={onSetViewMode}
        onSelectTab={onSelectTab}
        onCloseTab={onCloseTab}
        onCloseOtherTabs={onCloseOtherTabs}
        onCloseTabsToRight={onCloseTabsToRight}
        onReopenClosedTab={onReopenClosedTab}
        onReorderTabs={onReorderTabs}
      />

      {/* Swarm View vs Chat View vs Overview View */}
      {viewMode === 'swarm' && swarmNode ? (
        swarmNode
      ) : viewMode === 'chat' && activeThread && activeSideSession ? (
        <div className="flex-1 flex flex-col min-h-0 bg-[#111219]">
          <SidePanelThreadHeader
            activeThread={activeThread}
            activeMainSession={activeMainSession}
            sessions={sessions}
            isSideBusy={isSideBusy}
            promotingSessionId={promotingSessionId}
            latestAssistantAnswer={latestAssistantAnswer}
            hasSwarmTab={hasSwarmTab}
            onStartRename={handleStartRename}
            onAbort={onAbort}
            onSendToMainDraft={onSendToMainDraft}
            onInjectToMainContext={onInjectToMainContext}
            onPromoteThread={onPromoteThread}
            onDeleteThread={onDeleteThread}
            onShowOrigin={onShowOrigin}
            onSetViewMode={onSetViewMode}
          />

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
        <SidePanelOverview
          activeMainSession={activeMainSession}
          threadsCount={threads.length}
          openTabIds={openTabIds}
          busySessionIds={busySessionIds}
          promotingSessionId={promotingSessionId}
          overviewSections={overviewSections}
          overviewQuery={overviewQuery}
          onChangeOverviewQuery={setOverviewQuery}
          newQuestionText={newQuestionText}
          onChangeNewQuestionText={setNewQuestionText}
          pendingAnchor={pendingAnchor}
          onClearPendingAnchor={() => setPendingAnchor(null)}
          draftFocusNonce={draftFocusNonce}
          lastFocusedDraftNonceRef={lastFocusedDraftNonceRef}
          onAskNewSideQuestion={onAskNewSideQuestion}
          onSelectTab={onSelectTab}
          onPromoteThread={onPromoteThread}
          onDeleteThread={onDeleteThread}
          onShowOrigin={onShowOrigin}
        />
      )}
    </aside>
  )
}
