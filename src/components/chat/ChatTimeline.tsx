import { useRef, useState, useMemo } from 'react'
import { AlertTriangle, Loader2, RotateCcw, ArrowDown } from 'lucide-react'
import type { Message, SessionStatusPayload, Session, Project } from '../../types/opencode'
import { MessageBubble } from './MessageBubble'
import { NewProjectModal } from './NewProjectModal'
import { ConfirmUndoModal } from './ConfirmUndoModal'
import { TimelineQuickJump } from './TimelineQuickJump'
import { TimelineZoomWidget } from './TimelineZoomWidget'
import { SelectionCopyFeedback } from './SelectionCopyFeedback'
import { FindInPageBar } from './FindInPageBar'
import { usePreferences } from '../../utils/preferences'
import { useTimelineZoom } from '../../utils/timeline-zoom'
import { groupTimelineMessages } from '../../utils/timeline-grouping'
import { isPendingSession } from '../../utils/session-workspace'
import { isAbortError } from '../../services/api'
import type { RevertConflictPolicy, RevertMode } from '../../services/revert-api'
import type { PromptAttachment, AutoRecoveryState } from '../../hooks/useChatStream'
import { useTimelineNavigation } from './useTimelineNavigation'
import { useTimelineRevertFlow } from './useTimelineRevertFlow'
import {
  GeneratingBubble,
  TimelineLoadingState,
  TimelineEmptyWorkspace,
} from './TimelineEmptyWorkspace'

interface ChatTimelineProps {
  messages: Message[]
  sessionStatus: SessionStatusPayload
  /** False until the daemon answers. Hide finished, retry, and error chrome. */
  runKnown?: boolean
  error?: string | null
  autoRecoveryState?: AutoRecoveryState | null
  isErrorTerminal?: boolean
  onRetry: () => void
  onPromptSuggestion?: (text: string) => void
  isZenMode?: boolean
  activeSession?: Session | null
  onRevertToMessage?: (
    messageId: string,
    options?: {
      mode?: RevertMode
      planId?: string
      sessionIds?: string[]
      since?: number
      onConflict?: RevertConflictPolicy
    }
  ) => Promise<any>
  onUnrevert?: (options?: { filesOnly?: boolean }) => Promise<any>
  onDraftInject?: (draft: {
    text: string
    attachments?: PromptAttachment[]
    timestamp: number
  }) => void
  onQuote?: (text: string) => void
  isReverting?: boolean
  targetMessageId?: string | null
  onTargetMessageScrolled?: () => void
  isFindOpen?: boolean
  onCloseFind?: () => void
  /** True while the active session transcript is still arriving. */
  messagesLoading?: boolean
  projects?: Project[]
  selectedProjectId?: string | null
  onSelectProject?: (projectId: string | null) => void
  onNewProject?: (name: string, path: string) => Promise<void> | void
  paneScope?: 'main' | 'side'
  isActivePane?: boolean
  onAskSideQuestion?: (text: string, anchorMessageId?: string) => void
  onSendToMainDraft?: (text: string) => void
  onInjectToMainContext?: (text: string) => void
}

export function ChatTimeline({
  messages,
  sessionStatus,
  runKnown = true,
  error,
  autoRecoveryState = null,
  isErrorTerminal = false,
  onRetry,
  onPromptSuggestion,
  isZenMode,
  activeSession,
  onRevertToMessage,
  onUnrevert,
  onDraftInject,
  onQuote,
  isReverting,
  targetMessageId,
  onTargetMessageScrolled,
  isFindOpen,
  onCloseFind,
  messagesLoading = false,
  projects = [],
  selectedProjectId = null,
  onSelectProject,
  onNewProject,
  paneScope = 'main',
  isActivePane = true,
  onAskSideQuestion,
  onSendToMainDraft,
  onInjectToMainContext,
}: ChatTimelineProps) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const { prefs } = usePreferences()
  const { zoomLevel, zoomIn, zoomOut, resetZoom } = useTimelineZoom()
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false)

  const {
    isConfirmUndoOpen,
    confirmTargetMessageId,
    targetMessageTime,
    revertPlan,
    loadingDiff,
    revertError,
    previewFailed,
    recoveryAvailable,
    recoveryLoading,
    handleInitiateRevert,
    handleExecuteRevert,
    handleRecoverFiles,
    handleCloseConfirmUndo,
  } = useTimelineRevertFlow({
    activeSession,
    messages,
    isReverting,
    onRevertToMessage,
    onUnrevert,
    onDraftInject,
  })

  const revertState = activeSession?.revert
  const revertMessageId = revertState?.messageID

  const {
    containerRef,
    showScrollBottom,
    handleScroll,
    handleScrollBottomClick,
    handleScrollToRecentUserMessage,
    handleScrollToNextUserMessage,
    handleScrollToTop,
    handleScrollToAbsoluteBottom,
    handleJumpToUserIndex,
  } = useTimelineNavigation({
    messages,
    sessionStatus,
    currentSessionId: activeSession?.id || null,
    revertMessageId,
    targetMessageId,
    onTargetMessageScrolled,
    isActivePane,
    isConfirmUndoOpen,
    showTimelineZoomWidget: Boolean(prefs.showTimelineZoomWidget),
    zoomIn,
    zoomOut,
  })

  const groupedItems = useMemo(
    () => groupTimelineMessages(messages, revertMessageId),
    [messages, revertMessageId]
  )

  // Find index of the revert boundary message
  const revertIndex = revertMessageId
    ? messages.findIndex((m) => m.info.id === revertMessageId)
    : -1

  // Filter out any turns from the revert boundary onwards
  const visibleMessages = useMemo(
    () => (revertIndex === -1 ? messages : messages.slice(0, revertIndex)),
    [messages, revertIndex]
  )

  const visibleItems = useMemo(() => {
    if (revertIndex === -1) return groupedItems
    return groupedItems.filter((item) => {
      if (item.type === 'user' || item.type === 'system') {
        return item.index < revertIndex
      }
      return item.messages.every((m) => messages.indexOf(m) < revertIndex)
    })
  }, [groupedItems, revertIndex, messages])

  const isLastItemUser =
    visibleItems.length > 0 && visibleItems[visibleItems.length - 1].type === 'user'

  const running = runKnown && (sessionStatus.type === 'busy' || sessionStatus.type === 'retry')
  const showGeneratingCard = running && sessionStatus.type === 'busy' && isLastItemUser

  const lastUserMsg =
    visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1] : null
  const latestUserMessage = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      if (visibleMessages[i].info.role === 'user') return visibleMessages[i]
    }
    return null
  }, [visibleMessages])
  const targetAgent = lastUserMsg?.info?.agent || activeSession?.agent || 'build'
  const targetModelId = lastUserMsg?.info?.modelID || activeSession?.model?.id || ''

  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* In-Page Find Bar (Ctrl+F) */}
      <FindInPageBar
        isOpen={Boolean(isFindOpen)}
        onClose={onCloseFind || (() => {})}
        messages={visibleMessages}
        containerRef={containerRef}
      />

      {/* Floating Right Dialogue Track Navigator Rail (Only icon buttons, long-press enabled, toggleable in settings) */}
      {visibleMessages.length > 0 && (prefs.showTimelineQuickJump ?? true) && !isConfirmUndoOpen && (
        <TimelineQuickJump
          containerRef={containerRef}
          messagesCount={visibleMessages.length}
          onJumpToRecentUser={handleScrollToRecentUserMessage}
          onJumpToTop={handleScrollToTop}
          onJumpToNextUser={handleScrollToNextUserMessage}
          onJumpToAbsoluteBottom={handleScrollToAbsoluteBottom}
          onJumpToUserIndex={handleJumpToUserIndex}
          isZenMode={isZenMode}
        />
      )}

      {/* Floating Timeline Font Zoom Controller Widget */}
      {!isConfirmUndoOpen && Boolean(prefs.showTimelineZoomWidget) && (
        <div
          className={`absolute z-30 pointer-events-none ${isZenMode ? 'bottom-5 right-8' : 'bottom-3 right-8'}`}
        >
          <TimelineZoomWidget
            zoomLevel={zoomLevel}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onResetZoom={resetZoom}
            isZenMode={isZenMode}
          />
        </div>
      )}

      <div
        ref={containerRef}
        data-chat-timeline-container="true"
        onScroll={handleScroll}
        className={`relative flex-1 overflow-y-auto no-scrollbar transition-colors duration-300 px-4 sm:px-6 lg:px-8 py-4 ${
          isZenMode ? 'bg-[#090a0c] sm:py-8' : ''
        }`}
      >
        {visibleItems.length === 0 &&
        !error &&
        (messagesLoading || isPendingSession(activeSession)) ? (
          <TimelineLoadingState sessionTitle={activeSession?.title} />
        ) : visibleItems.length === 0 ? (
          <TimelineEmptyWorkspace
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={onSelectProject}
            onPromptSuggestion={onPromptSuggestion}
            onOpenNewProject={() => setIsNewProjectOpen(true)}
          />
        ) : (
          <div
            style={{
              zoom: prefs.showTimelineZoomWidget && zoomLevel !== 100 ? `${zoomLevel}%` : undefined,
            }}
            className={`mx-auto w-full min-h-full flex flex-col transition-all duration-300 ${
              prefs.conversationWidth === 'narrow'
                ? 'max-w-2xl'
                : prefs.conversationWidth === 'wide'
                  ? 'max-w-6xl'
                  : 'max-w-4xl xl:max-w-5xl'
            } ${isZenMode ? 'space-y-6 pb-36' : 'space-y-4'}`}
          >
            {/* Top adaptive spacer: absorbs free vertical space when messages are fewer than viewport height */}
            <div className="flex-1 min-h-0" />

            {visibleItems.map((item, idx) => {
              const isLastVisibleItem = idx === visibleItems.length - 1
              if (item.type === 'user' || item.type === 'system') {
                return (
                  <MessageBubble
                    key={item.message.info.id}
                    message={item.message}
                    isZenMode={isZenMode}
                    sessionDirectory={activeSession?.directory}
                    onRevertToMessage={handleInitiateRevert}
                    isBusy={running}
                    runKnown={runKnown}
                    isReverting={isReverting}
                    paneScope={paneScope}
                  />
                )
              }

              // Assistant Turn (consolidated single bubble and single Worked for card!)
              const bubbleKey =
                item.allMessageIds && item.allMessageIds.length > 0
                  ? item.allMessageIds[0]
                  : item.primaryMessage.info.id

              return (
                <MessageBubble
                  key={bubbleKey}
                  message={item.compositeMessage}
                  allMessageIds={item.allMessageIds}
                  isZenMode={isZenMode}
                  sessionDirectory={activeSession?.directory}
                  onRevertToMessage={handleInitiateRevert}
                  isBusy={running}
                  runKnown={runKnown}
                  isReverting={isReverting}
                  onRetry={onRetry}
                  showTerminalError={isLastVisibleItem && Boolean(isErrorTerminal)}
                  paneScope={paneScope}
                  onSendToMainDraft={onSendToMainDraft}
                  onInjectToMainContext={onInjectToMainContext}
                />
              )
            })}

            {/* Prominent Model Dialogue Generating Card: Placed directly underneath the user prompt on the left side */}
            {showGeneratingCard && (
              <GeneratingBubble
                agent={targetAgent}
                modelID={targetModelId}
                isZenMode={isZenMode}
              />
            )}

            {/* Non-Destructive Automatic Recovery Status Indicator (Attempt <= 5) */}
            {runKnown &&
              !isErrorTerminal &&
              (Boolean(autoRecoveryState) || sessionStatus.type === 'retry') && (
                <div className="max-w-4xl mx-auto my-3 px-4">
                  <div className="rounded-lg bg-[#14171d] border border-sky-800/40 p-3 flex items-center justify-between gap-3 shadow-sm">
                    <div className="flex items-center gap-2.5">
                      <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                      <span className="text-xs text-zinc-300 font-medium">
                        {autoRecoveryState?.mode === 'retry' ||
                        (!autoRecoveryState && sessionStatus.type === 'retry')
                          ? `正在自动重试当前轮次 (第 ${autoRecoveryState?.attempt || sessionStatus.attempt || 1}/${autoRecoveryState?.max || 5} 次)…`
                          : `连接波动，正在自动发送 go on 继续生成 (第 ${autoRecoveryState?.attempt || 1}/${autoRecoveryState?.max || 5} 次)…`}
                      </span>
                    </div>
                  </div>
                </div>
              )}

            {/* Terminal Error Banner (Only shown after 5 automatic recovery attempts fail or on fatal non-retryable error; never exposes a destructive retry button) */}
            {runKnown && isErrorTerminal && Boolean(error) && !isAbortError(error) && (
              <div className="max-w-4xl mx-auto my-4 px-4">
                <div className="relative overflow-hidden rounded-lg bg-[#1a1315] border border-rose-900/40 p-3.5 flex items-center justify-between gap-4 shadow-md">
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-rose-600" />

                  <div className="flex items-center gap-3 pl-2">
                    <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                    <div className="text-xs text-rose-200">
                      <span className="font-medium">{error}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {latestUserMessage && onRevertToMessage && (
                      <button
                        onClick={() => handleInitiateRevert(latestUserMessage.info.id)}
                        disabled={isReverting}
                        className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white text-xs font-medium rounded transition-colors flex items-center gap-1.5 shadow-sm border border-zinc-700 disabled:opacity-50"
                        title="撤回此轮提示词与更改"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>撤回此轮</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div ref={bottomRef} className={isZenMode ? 'h-6' : 'h-2'} />
          </div>
        )}
      </div>

      {/* Official OpenCode Confirm Undo Modal */}
      <ConfirmUndoModal
        isOpen={isConfirmUndoOpen}
        onClose={handleCloseConfirmUndo}
        onConfirm={handleExecuteRevert}
        targetMessageId={confirmTargetMessageId || undefined}
        targetMessageTime={targetMessageTime}
        plan={revertPlan}
        loading={loadingDiff}
        isReverting={isReverting}
        error={revertError}
        previewFailed={previewFailed}
        recoveryAvailable={recoveryAvailable}
        recoveryLoading={recoveryLoading}
        onRecover={handleRecoverFiles}
      />

      {/* Floating Scroll to Bottom Button (Antigravity Style: Centered circular button with down arrow) */}
      {showScrollBottom && (
        <button
          type="button"
          onClick={handleScrollBottomClick}
          className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 w-8 h-8 rounded-full bg-[#181824]/90 hover:bg-[#242438] border border-[#2e2e46] text-zinc-300 hover:text-white flex items-center justify-center shadow-2xl cursor-pointer transition-all active:scale-90 backdrop-blur-md animate-in fade-in zoom-in-95 duration-150"
          title="滚动到底部"
          aria-label="滚动到底部"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}

      {/* Text Selection Floating Copy & 1s Feedback Popover */}
      <SelectionCopyFeedback
        containerRef={containerRef}
        durationMs={1000}
        sessionId={activeSession?.id}
        onQuote={onQuote}
        paneScope={paneScope}
        onAskSideQuestion={onAskSideQuestion}
      />

      {/* New Project Modal on Timeline */}
      <NewProjectModal
        isOpen={isNewProjectOpen}
        onClose={() => setIsNewProjectOpen(false)}
        onConfirm={async (name, path) => {
          if (onNewProject) {
            await onNewProject(name, path)
          }
          setIsNewProjectOpen(false)
        }}
      />
    </div>
  )
}
