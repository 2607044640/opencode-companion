import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import { extractFileTarget, markdownUrlTransform } from './markdown-links'
import { COMPANION_REMARK_PLUGINS } from '../../utils/remark-cjk-emphasis'
import rehypeHighlight from 'rehype-highlight'
import {
  Copy,
  Check,
  Clock,
  Coins,
  Cpu,
  ChevronDown,
  ChevronUp,
  Loader2,
  CornerUpLeft,
  FilePlus2,
} from 'lucide-react'
import type { Message, TextPart } from '../../types/opencode'
import { extractRelayErrorMessage, isAbortError } from '../../services/api'
import { WorkedSummaryCard } from './WorkedSummaryCard'
import { FileViewModal } from './FileViewModal'
import { partitionAssistantTurn, type ExploreItem } from '../../utils/worked-summary'
import { emptyAssistantChrome } from '../../utils/session-run-state'
import { usePreferences } from '../../utils/preferences'
import { useI18n } from '../../utils/i18n'
import { useHalfLineClipper } from '../../utils/half-line-cut'
import {
  getDialogueExpandedState,
  setDialogueExpandedState,
} from '../../utils/dialogue-collapse-cache'
import { ImageLightboxModal, ImageThumbnailRow, type LightboxImage } from './ImageLightboxModal'
import { cleanRawPath } from '../../utils/path-resolver'
import { findBestMatchingFileInGroups, normalizeFilePath } from '../../utils/file-matcher'
import { formatAbsoluteUserTime, formatUserMessageTime } from '../../utils/time'
import {
  createMarkdownComponents,
  formatTokens,
  getAgentBadge,
} from './MarkdownRenderers'
import { UserMessageBubble } from './UserMessageBubble'
import { AssistantEmptyStateCard, AssistantErrorCallout } from './AssistantEmptyStates'
import { AssistantFallbackParts } from './AssistantFallbackParts'

export {
  formatAbsoluteUserTime,
  formatUserMessageTime,
  markdownUrlTransform,
  extractFileTarget,
  getAgentBadge,
  createMarkdownComponents,
}

interface MessageBubbleProps {
  message: Message
  allMessageIds?: string[]
  onRetry?: () => void
  isZenMode?: boolean
  sessionDirectory?: string
  onRevertToMessage?: (messageId: string) => void
  isRevertPoint?: boolean
  isReverted?: boolean
  isBusy?: boolean
  isReverting?: boolean
  /** False until the daemon answers. Hide the finished duration and the live pill. */
  runKnown?: boolean
  /** True only when automatic recovery is exhausted (>5 attempts or fatal error). Suppresses inline error UI otherwise. */
  showTerminalError?: boolean
  paneScope?: 'main' | 'side'
  onSendToMainDraft?: (text: string) => void
  onInjectToMainContext?: (text: string) => void
}

export function MessageBubble({
  message,
  allMessageIds,
  onRetry: _onRetry,
  isZenMode,
  sessionDirectory,
  onRevertToMessage,
  isRevertPoint,
  isReverted,
  isBusy,
  isReverting,
  runKnown = true,
  showTerminalError = false,
  paneScope = 'main',
  onSendToMainDraft,
  onInjectToMainContext,
}: MessageBubbleProps) {
  const { prefs } = usePreferences()
  const { t, tr } = useI18n()
  const [copied, setCopied] = useState(false)
  const [injectedFeedback, setInjectedFeedback] = useState(false)
  const autoCollapseResponse = prefs.autoCollapseResponse ?? true
  const [isReportExpanded, setIsReportExpanded] = useState(() => {
    return getDialogueExpandedState(message.info.id, allMessageIds, !autoCollapseResponse)
  })
  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([])
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)

  const handleOpenLightbox = useCallback((images: LightboxImage[], index: number) => {
    setLightboxImages(images)
    setLightboxIndex(index)
    setIsLightboxOpen(true)
  }, [])
  const isUser = message.info.role === 'user'

  const turn = useMemo(
    () => partitionAssistantTurn(message.parts, message.info, Date.now(), isBusy),
    [message.parts, message.info, isBusy]
  )

  const answerFullText = useMemo(
    () => turn.answerParts.map((p) => p.text).join('\n\n'),
    [turn.answerParts]
  )
  const answerCharCount = answerFullText.length
  const answerLineCount = answerFullText ? answerFullText.split('\n').length : 0
  const isAnswerCollapsible =
    (answerCharCount > 200 ||
      answerLineCount > 4 ||
      answerCharCount > prefs.promptCharThreshold ||
      answerLineCount > prefs.promptLineThreshold) &&
    !turn.isLive

  const assistantClipper = useHalfLineClipper({
    targetLineIndex: isZenMode ? 6 : 5,
    fallbackHeight: isZenMode ? 144 : 124,
    isCollapsed: isAnswerCollapsible && !isReportExpanded,
  })

  // Keep assistant response expanded when it freshly completes generation (prevents auto-collapsing right upon finish)
  const wasLiveRef = useRef(turn.isLive)
  useEffect(() => {
    if (wasLiveRef.current && !turn.isLive) {
      setIsReportExpanded(true)
      setDialogueExpandedState(message.info.id, true, allMessageIds)
    }
    wasLiveRef.current = turn.isLive
  }, [turn.isLive, message.info.id, allMessageIds])

  useEffect(() => {
    const handleExpandAll = () => {
      setIsReportExpanded(true)
      setDialogueExpandedState(message.info.id, true, allMessageIds)
    }
    const handleCollapseAll = () => {
      if (isAnswerCollapsible) {
        setIsReportExpanded(false)
        setDialogueExpandedState(message.info.id, false, allMessageIds)
      }
    }
    const handleToggle = (e: Event) => {
      const custom = e as CustomEvent<{ messageId?: string; allMessageIds?: string[] }>
      const targetId = custom.detail?.messageId
      const targetAll = custom.detail?.allMessageIds
      const isTarget =
        targetId === message.info.id ||
        (targetAll && targetAll.includes(message.info.id)) ||
        (allMessageIds && targetId && allMessageIds.includes(targetId))
      if (isTarget && isAnswerCollapsible) {
        setIsReportExpanded((prev) => {
          const next = !prev
          setDialogueExpandedState(message.info.id, next, allMessageIds)
          return next
        })
      }
    }
    window.addEventListener('opencode-expand-all-dialogues', handleExpandAll)
    window.addEventListener('opencode-collapse-all-dialogues', handleCollapseAll)
    window.addEventListener('opencode-toggle-dialogue', handleToggle)
    return () => {
      window.removeEventListener('opencode-expand-all-dialogues', handleExpandAll)
      window.removeEventListener('opencode-collapse-all-dialogues', handleCollapseAll)
      window.removeEventListener('opencode-toggle-dialogue', handleToggle)
    }
  }, [isAnswerCollapsible, message.info.id, allMessageIds])

  const [activeFileModalItem, setActiveFileModalItem] = useState<ExploreItem | null>(null)

  const handleOpenFileModal = useCallback((targetPath: string) => {
    // 1. Smart multi-source match against current turn groups (explore, edit, command)
    const match = findBestMatchingFileInGroups(targetPath, turn.groups)

    const resolvedPath = match.fullPath || normalizeFilePath(targetPath) || cleanRawPath(targetPath)

    const item: ExploreItem = {
      partId: `file_modal_${Date.now()}`,
      tool: 'read',
      pathOrQuery: targetPath,
      fullPath: resolvedPath,
      kind: 'file',
      status: 'completed',
      output: match.content,
    }

    setActiveFileModalItem(item)
  }, [turn.groups])

  const markdownComponents = useMemo(
    () => createMarkdownComponents(isZenMode, handleOpenFileModal),
    [isZenMode, handleOpenFileModal]
  )

  const rawTextParts = message.parts
    .filter((p) => p.type === 'text')
    .map((p) => (p as TextPart).text)

  const fullText = (
    isUser ? Array.from(new Set(rawTextParts)) : rawTextParts
  ).join('\n\n')

  const handleCopy = () => {
    navigator.clipboard.writeText(fullText)
    setCopied(true)
    setTimeout(() => setCopied(false), 1000)
  }

  // Exact per-message agent attribution (resolving cross-validation feedback)
  const agentName = message.info.agent || message.info.mode || ''
  const modelName = message.info.modelID || message.info.model?.modelID || ''
  const providerName = message.info.providerID || message.info.model?.providerID || ''
  const badge = getAgentBadge(agentName)

  // Duration metrics if timestamps exist
  let durationStr = ''
  if (message.info.time.created && message.info.time.completed) {
    const diff = (message.info.time.completed - message.info.time.created) / 1000
    if (diff > 0) {
      durationStr = `${diff.toFixed(1)}s`
    }
  }

  const assistantCreatedTime = message.info.time?.created
  const assistantCompletedTime = message.info.time?.completed
  const assistantTime = assistantCompletedTime || assistantCreatedTime
  const formattedAssistantTime = formatUserMessageTime(assistantTime)

  const tokens = message.info.tokens
  const isAborted =
    message.info.finish === 'abort' ||
    isAbortError(message.info.error)
  const errorMessage =
    showTerminalError && !isAborted && message.info.error
      ? extractRelayErrorMessage(message.info.error)
      : null
  const isExplicitlyDone =
    Boolean(message.info.time.completed) ||
    Boolean(message.info.finish) ||
    Boolean(message.info.error)

  // Empty shell: confirming / loading / thinking / interrupted.
  // Interrupted needs a terminal signal. Age is not a signal — daemon
  // time.created is seconds, so comparing it to Date.now() is always stale.
  const emptyChrome =
    message.parts.length === 0
      ? emptyAssistantChrome({
          runKnown,
          isBusy: Boolean(isBusy),
          isLive: turn.isLive,
          explicitlyDone: isExplicitlyDone,
        })
      : null

  const isTurnGenerating = runKnown && (isBusy || turn.isLive)
  const showAssistantFooter = Boolean(fullText.trim() || (!isTurnGenerating && formattedAssistantTime))

  if (message.info.role === 'system') {
    return null
  }

  // OpenCode official SSOT alignment:
  // If an assistant message has no parts, no relay error, and is explicitly completed,
  // do not render an empty bubble or false interrupted warning (matches official OpenCode).
  if (
    !isUser &&
    message.parts.length === 0 &&
    !errorMessage &&
    !isTurnGenerating &&
    !isBusy &&
    isExplicitlyDone
  ) {
    return null
  }

  if (isUser) {
    return (
      <UserMessageBubble
        message={message}
        fullText={fullText}
        agentName={agentName}
        modelName={modelName}
        isZenMode={isZenMode}
        autoCollapsePrompt={prefs.autoCollapsePrompt}
        promptCharThreshold={prefs.promptCharThreshold}
        promptLineThreshold={prefs.promptLineThreshold}
        onRevertToMessage={onRevertToMessage}
        isRevertPoint={isRevertPoint}
        isReverted={isReverted}
        isBusy={isBusy}
        isReverting={isReverting}
        paneScope={paneScope}
      />
    )
  }

  const idPrefix = paneScope === 'side' ? 'side_msg_' : 'msg_'

  return (
    <div
      data-message-role="assistant"
      data-message-id={message.info.id}
      data-collapsible={isAnswerCollapsible ? 'true' : 'false'}
      data-expanded={isReportExpanded ? 'true' : 'false'}
      id={`${idPrefix}${message.info.id}`}
      className={`group/assistant w-full my-4 ${isZenMode ? 'my-6' : ''}`}
    >
      {allMessageIds &&
        allMessageIds
          .filter((id) => id !== message.info.id)
          .map((id) => (
            <span key={id} id={`${idPrefix}${id}`} data-message-id={id} className="sr-only" />
          ))}
      <div
        className={`w-full transition-all ${
          isZenMode
            ? 'py-3 px-1'
            : 'py-2 px-1'
        }`}
      >
        {/* Assistant Header: Per-message actual author & model badges */}
        <div className="flex flex-wrap items-center justify-between pb-1.5 mb-2.5 text-xs text-zinc-400 gap-2">
          {/* Left: Real Author Agent & Model Badges */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Agent Badge - Borderless & no text label */}
            <div
              className={`w-5 h-5 rounded flex items-center justify-center text-[10px] font-bold ${badge.bg}`}
              title={`Agent: ${badge.label}`}
            >
              {badge.initial}
            </div>
            {isReverted && (
              <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-[9px] font-mono text-zinc-400">
                {t.chat.revertedBadge}
              </span>
            )}

            {/* Model Pill - Borderless & without provider suffix */}
            {modelName && (
              <span
                className="flex items-center gap-1 text-[10px] font-mono text-zinc-400 select-none"
                title={providerName ? `Provider: ${providerName} | Model: ${modelName}` : `Model: ${modelName}`}
              >
                <Cpu className="w-2.5 h-2.5 text-zinc-500" />
                <span>{modelName}</span>
              </span>
            )}

            {!runKnown && (
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-zinc-900 border border-zinc-700 text-[11px] text-zinc-300 font-medium">
                <Loader2 className="w-3 h-3 animate-spin text-zinc-400" />
                <span>{tr('正在确认状态…', 'Checking status…', 'Status wird geprüft…')}</span>
              </span>
            )}

            {/* Live Generating Pill */}
            {isTurnGenerating && (
              <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-950/60 border border-sky-600/50 text-[11px] text-sky-200 font-medium animate-pulse shadow-sm shadow-sky-900/30">
                <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
                <span>{tr('生成中…', 'Generating…', 'Generieren…')}</span>
              </span>
            )}

            {/* Duration Tag (Only shown if no Worked bar is rendered and not generating) - Borderless & revealed on hover */}
            {runKnown && !isTurnGenerating && !turn.hasWork && durationStr && (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-500 opacity-0 group-hover/assistant:opacity-100 transition-opacity duration-150 select-none"
                title="Response elapsed time"
              >
                <Clock className="w-2.5 h-2.5 text-zinc-500" />
                <span>{durationStr}</span>
              </span>
            )}

            {/* Message Tokens Pill - Borderless & Revealed on hover */}
            {tokens && (tokens.output > 0 || tokens.input > 0) && (
              <span
                className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono text-zinc-500 opacity-0 group-hover/assistant:opacity-100 transition-opacity duration-150 select-none"
                title={`Input: ${tokens.input} | Output: ${tokens.output} | Reasoning: ${tokens.reasoning}`}
              >
                <Coins className="w-2.5 h-2.5 text-zinc-500" />
                <span>
                  {formatTokens(tokens.output)} out
                  {tokens.reasoning > 0 ? ` (${formatTokens(tokens.reasoning)} r)` : ''}
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Message Parts Pipeline */}
        <div className={`space-y-3 leading-relaxed transition-all ${isZenMode ? 'text-[15px] text-zinc-100' : 'text-sm text-zinc-200'}`}>
          {/* Top Antigravity-Style Collapsible Tool Calling & Thinking Bar */}
          {turn.hasWork && (
            <WorkedSummaryCard turn={turn} messageId={message.info.id} isBusy={isBusy} runKnown={runKnown} />
          )}

          {/* Assistant Attached Images (Square Thumbnails in a Row) */}
          {turn.fileParts.length > 0 && (
            <ImageThumbnailRow
              images={turn.fileParts}
              onOpenLightbox={(idx) => handleOpenLightbox(turn.fileParts, idx)}
            />
          )}

          {/* Main Response Markdown Surface with Right-Side Adaptive Button */}
          {turn.answerParts.length > 0 ? (
            <div className="mt-2.5 flex items-stretch gap-2 w-full">
              {/* Response Markdown Content */}
              <div className="flex-1 min-w-0 relative">
                <div
                  ref={assistantClipper.containerRef}
                  style={{
                    maxHeight:
                      isAnswerCollapsible && !isReportExpanded
                        ? `${assistantClipper.effectiveHeight}px`
                        : undefined,
                  }}
                  onClick={
                    isAnswerCollapsible && !isReportExpanded
                      ? () => {
                          setIsReportExpanded(true)
                          setDialogueExpandedState(message.info.id, true, allMessageIds)
                        }
                      : undefined
                  }
                  className={`space-y-3 transition-all ${
                    isAnswerCollapsible && !isReportExpanded
                      ? 'overflow-hidden cursor-pointer'
                      : ''
                  }`}
                  title={
                    isAnswerCollapsible && !isReportExpanded
                      ? tr('点击展开完整回答', 'Click to expand full response', 'Klicken, um vollständige Antwort anzuzeigen')
                      : undefined
                  }
                >
                  {turn.answerParts.map((part) => {
                    const text = part.text
                    if (!text.trim()) return null

                    return (
                      <div
                        key={part.id}
                        className={`prose prose-invert max-w-none transition-all ${
                          isZenMode
                            ? 'text-[15px] sm:text-base leading-relaxed text-[var(--md-body,#D8E4F2)] prose-p:leading-relaxed prose-pre:my-3'
                            : 'text-sm text-[var(--md-body,#D8E4F2)]'
                        }`}
                      >
                        <ReactMarkdown
                          remarkPlugins={COMPANION_REMARK_PLUGINS}
                          rehypePlugins={[rehypeHighlight]}
                          urlTransform={markdownUrlTransform}
                          components={markdownComponents}
                        >
                          {text}
                        </ReactMarkdown>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Right Side Vertical Strip Button for AI Responses */}
              {isAnswerCollapsible && (
                <button
                  type="button"
                  onClick={() => {
                    setIsReportExpanded((prev) => {
                      const next = !prev
                      setDialogueExpandedState(message.info.id, next, allMessageIds)
                      return next
                    })
                  }}
                  className="group/side-btn flex items-center justify-center w-3 hover:w-3.5 shrink-0 self-stretch rounded-full py-1 cursor-pointer select-none focus:outline-none transition-all"
                  title={isReportExpanded ? tr('点击收起回答', 'Click to collapse response', 'Antwort einklappen') : tr('点击展开完整回答', 'Click to expand full response', 'Vollständige Antwort anzeigen')}
                  aria-label={isReportExpanded ? tr('收起回答', 'Collapse response') : tr('展开完整回答', 'Expand response')}
                >
                  <div className="w-1.5 group-hover/side-btn:w-2.5 h-full rounded-full bg-zinc-800/60 group-hover/side-btn:bg-zinc-700/90 border border-zinc-700/40 group-hover/side-btn:border-zinc-500/70 transition-all duration-150 flex items-center justify-center shadow-sm">
                    {isReportExpanded ? (
                      <ChevronUp className="w-2.5 h-2.5 text-zinc-500 group-hover/side-btn:text-zinc-200 transition-colors" />
                    ) : (
                      <ChevronDown className="w-2.5 h-2.5 text-zinc-500 group-hover/side-btn:text-zinc-200 transition-colors" />
                    )}
                  </div>
                </button>
              )}
            </div>
          ) : !turn.hasWork && (
            // Fallback for turns without any tools or reasoning and no text yet (e.g. initial empty/loading/thinking states)
            <>
              {message.parts.length === 0 && !errorMessage && (
                <AssistantEmptyStateCard
                  emptyChrome={emptyChrome}
                  showTerminalError={showTerminalError}
                />
              )}
              <AssistantFallbackParts
                parts={message.parts}
                collapseToolBatch={prefs.collapseToolBatch}
                showReasoning={prefs.showReasoning}
                isZenMode={isZenMode}
                markdownComponents={markdownComponents}
                onOpenLightbox={handleOpenLightbox}
              />
            </>
          )}

          {/* Render Terminal Relay Error Callout ONLY after automatic recovery is exhausted */}
          {showTerminalError && errorMessage && (
            <AssistantErrorCallout errorMessage={errorMessage} />
          )}
        </div>

        {/* Assistant Message Footer: Time / Copy (Matches Figure 2 style at dialogue bottom) */}
        {showAssistantFooter && (
          <div className="flex items-center justify-end gap-2 mt-1.5 text-[11px] text-zinc-400 select-none pr-1">
            {formattedAssistantTime && (
              <span
                className="text-[10px] text-zinc-500 hover:text-zinc-300 font-mono tracking-tight cursor-default transition-colors"
                title={assistantTime ? formatAbsoluteUserTime(assistantTime) : undefined}
              >
                {formattedAssistantTime}
              </span>
            )}

            {paneScope === 'side' && fullText && onSendToMainDraft && (
              <button
                type="button"
                onClick={() => onSendToMainDraft(fullText)}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#181c26] hover:bg-sky-950/60 border border-[#2a3142] hover:border-sky-500/40 text-zinc-300 hover:text-sky-200 text-[10px] transition-colors cursor-pointer"
                title={tr('引用此回复到主对话输入框', 'Quote reply to main input draft')}
              >
                <CornerUpLeft className="w-3 h-3 text-sky-400" />
                <span>{tr('引用到主输入框', 'Send to Main Draft')}</span>
              </button>
            )}

            {paneScope === 'side' && fullText && onInjectToMainContext && (
              <button
                type="button"
                onClick={() => {
                  onInjectToMainContext(fullText)
                  setInjectedFeedback(true)
                  setTimeout(() => setInjectedFeedback(false), 1500)
                }}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#181c26] hover:bg-emerald-950/50 border border-[#2a3142] hover:border-emerald-500/40 text-zinc-300 hover:text-emerald-200 text-[10px] transition-colors cursor-pointer"
                title={tr('静默写入主对话上下文（不自动触发主对话AI回复）', 'Inject quietly into main conversation context (no auto reply)')}
              >
                {injectedFeedback ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <FilePlus2 className="w-3 h-3 text-emerald-400" />
                )}
                <span>{injectedFeedback ? tr('已写入主上下文', 'Injected') : tr('写入主上下文', 'Inject to Main')}</span>
              </button>
            )}

            {fullText && (
              <button
                type="button"
                onClick={handleCopy}
                className="hover:text-zinc-200 transition-colors p-1 rounded hover:bg-zinc-800 text-zinc-400 cursor-pointer"
                title={tr('复制回答', 'Copy response', 'Antwort kopieren')}
                aria-label={tr('复制回答', 'Copy response', 'Antwort kopieren')}
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Lightbox Preview Modal (Image 3) */}
      {isLightboxOpen && (
        <ImageLightboxModal
          isOpen={isLightboxOpen}
          onClose={() => setIsLightboxOpen(false)}
          images={lightboxImages}
          initialIndex={lightboxIndex}
        />
      )}

      {/* File Viewer Modal (Floating UI from Markdown Links) */}
      {activeFileModalItem && (
        <FileViewModal
          item={activeFileModalItem}
          directory={sessionDirectory}
          onClose={() => setActiveFileModalItem(null)}
        />
      )}
    </div>
  )
}
