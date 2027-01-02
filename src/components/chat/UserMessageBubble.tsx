import { useState, useMemo, useCallback, useEffect } from 'react'
import {
  Copy,
  Check,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Undo2,
  MessageSquare,
} from 'lucide-react'
import type { Message, FilePart } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import { evaluatePromptCollapsing } from './quick-jump'
import { useHalfLineClipper } from '../../utils/half-line-cut'
import {
  getDialogueExpandedState,
  setDialogueExpandedState,
} from '../../utils/dialogue-collapse-cache'
import { ImageLightboxModal, ImageThumbnailRow, type LightboxImage } from './ImageLightboxModal'
import { PastedSnippetCard } from './PastedSnippetCard'
import { PastedContentModal } from './PastedContentModal'
import { QuoteCard } from './QuoteCard'
import { parsePastedSnippetsFromText, type ParsedPastedSnippet } from '../../utils/pasted-snippets'
import { parseQuotesFromText, type ParsedQuoteItem } from '../../utils/quote'
import { findOrphanParsedQuotes } from '../../utils/quote-composer'
import { UserPromptText } from './UserPromptText'
import {
  parseReferencedConversationsFromText,
  type ParsedReferencedConversation,
} from '../../utils/conversation-mention'
import { recordCopiedUserInput } from '../../utils/copied-user-input'
import { RevertTurnSummary } from './RevertTurnSummary'
import { formatAbsoluteUserTime, formatUserMessageTime } from '../../utils/time'

// Props for rendering a single user message bubble with collapsing, attachments, and modals.
export interface UserMessageBubbleProps {
  message: Message
  fullText: string
  agentName?: string
  modelName?: string
  isZenMode?: boolean
  autoCollapsePrompt: boolean
  promptCharThreshold: number
  promptLineThreshold: number
  onRevertToMessage?: (messageId: string) => void
  isRevertPoint?: boolean
  isReverted?: boolean
  isBusy?: boolean
  isReverting?: boolean
  paneScope?: 'main' | 'side'
}

// Render a user message bubble with half-line collapsing, snippet/quote pills, thumbnails, and viewer modals.
export function UserMessageBubble({
  message,
  fullText,
  agentName: _agentName,
  modelName: _modelName,
  isZenMode,
  autoCollapsePrompt,
  promptCharThreshold,
  promptLineThreshold,
  onRevertToMessage,
  isRevertPoint,
  isReverted,
  isBusy,
  isReverting,
  paneScope = 'main',
}: UserMessageBubbleProps) {
  const { t, tr } = useI18n()
  const [copied, setCopied] = useState(false)
  const [activePastedSnippet, setActivePastedSnippet] = useState<ParsedPastedSnippet | null>(null)
  const [activeReferencedConv, setActiveReferencedConv] = useState<ParsedReferencedConversation | null>(null)
  const [activeQuote, setActiveQuote] = useState<ParsedQuoteItem | null>(null)

  const { snippets: pastedSnippets, cleanText: displayTextAfterPasted } = useMemo(
    () => parsePastedSnippetsFromText(fullText),
    [fullText]
  )

  const { quotes, cleanText: displayTextAfterQuotes } = useMemo(
    () => parseQuotesFromText(displayTextAfterPasted),
    [displayTextAfterPasted]
  )

  const { references: referencedConversations, cleanText: displayText } = useMemo(
    () => parseReferencedConversationsFromText(displayTextAfterQuotes),
    [displayTextAfterQuotes]
  )
  const orphanQuotes = useMemo(
    () => findOrphanParsedQuotes(displayText, quotes),
    [displayText, quotes]
  )

  const handleOpenPastedSnippetById = useCallback(
    (pid: string) => {
      const match = pastedSnippets.find((s) => s.pastedId.toLowerCase() === pid.toLowerCase())
      if (match) {
        setActivePastedSnippet(match)
      }
    },
    [pastedSnippets]
  )

  const { isCollapsible, defaultCollapsed } = useMemo(
    () =>
      evaluatePromptCollapsing(displayText, {
        autoCollapsePrompt,
        promptCharThreshold,
        promptLineThreshold,
      }),
    [displayText, autoCollapsePrompt, promptCharThreshold, promptLineThreshold]
  )

  const [isExpanded, setIsExpanded] = useState(() => {
    return getDialogueExpandedState(message.info.id, undefined, !defaultCollapsed)
  })

  const userClipper = useHalfLineClipper({
    targetLineIndex: 4,
    fallbackHeight: isZenMode ? 91 : 84,
    isCollapsed: isCollapsible && !isExpanded,
  })

  useEffect(() => {
    const handleExpandAll = () => {
      setIsExpanded(true)
      setDialogueExpandedState(message.info.id, true)
    }
    const handleCollapseAll = () => {
      if (isCollapsible) {
        setIsExpanded(false)
        setDialogueExpandedState(message.info.id, false)
      }
    }
    const handleToggle = (e: Event) => {
      const custom = e as CustomEvent<{ messageId?: string }>
      if (custom.detail?.messageId === message.info.id && isCollapsible) {
        setIsExpanded((prev) => {
          const next = !prev
          setDialogueExpandedState(message.info.id, next)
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
  }, [isCollapsible, message.info.id])

  const [lightboxImages, setLightboxImages] = useState<LightboxImage[]>([])
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)

  const handleOpenLightbox = useCallback((images: LightboxImage[], index: number) => {
    setLightboxImages(images)
    setLightboxIndex(index)
    setIsLightboxOpen(true)
  }, [])

  const fileParts = message.parts
    .filter((p) => p.type === 'file')
    .map((p) => p as FilePart)
  const promptPreviewText = fullText.trim()
    ? fullText
    : fileParts.length > 0
    ? `[${fileParts.length} ${tr('个附件/图片', 'attachments/images', 'Anhänge/Bilder')}]`
    : ''

  const handleCopy = () => {
    const textToCopy = displayText.trim()
      ? displayText
      : fullText.trim()
      ? fullText
      : promptPreviewText

    navigator.clipboard.writeText(textToCopy)
    recordCopiedUserInput({
      message,
      displayText,
      fullText,
      copiedText: textToCopy,
    })
    setCopied(true)
    setTimeout(() => setCopied(false), 1000)
  }

  const createdTime = message.info.time?.created
  const formattedTime = formatUserMessageTime(createdTime)

  return (
    <div
      data-message-role="user"
      data-prompt-preview={promptPreviewText}
      data-created-time={createdTime || ''}
      data-message-id={message.info.id}
      data-collapsible={isCollapsible ? 'true' : 'false'}
      data-expanded={isExpanded ? 'true' : 'false'}
      id={`${paneScope === 'side' ? 'side_msg_' : 'msg_'}${message.info.id}`}
      className="w-full my-3 flex flex-col items-end"
    >
      {/* User Message: Frameless style matching AI response, auto-sized, capped at ~2/3 width */}
      <div
        className={`w-fit max-w-[88%] sm:max-w-[75%] lg:max-w-[67%] text-zinc-100 transition-all break-words select-text ${
          isZenMode
            ? 'text-[15px] leading-relaxed py-1.5 px-0.5'
            : 'text-sm leading-relaxed py-1 px-0.5'
        }`}
      >
        {/* Attached Images (Square Thumbnails in a Row - matching Image 2 & 3) */}
        {fileParts.length > 0 && (
          <div className="mb-2">
            <ImageThumbnailRow
              images={fileParts}
              onOpenLightbox={(idx) => handleOpenLightbox(fileParts, idx)}
            />
          </div>
        )}

        {/* Orphan Quoted Text Cards (fallback only if @[Quote] is absent from displayText) */}
        {orphanQuotes.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2 mb-2">
            {orphanQuotes.map((q) => (
              <QuoteCard
                key={q.id}
                quoteId={q.quoteId}
                content={q.content}
                compact
                onClick={() => setActiveQuote(q)}
              />
            ))}
          </div>
        )}

        {/* Pasted Text Snippet Cards (p1, p2 - Claude Web style) */}
        {pastedSnippets.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2 mb-2">
            {pastedSnippets.map((snippet) => (
              <PastedSnippetCard
                key={snippet.id}
                pastedId={snippet.pastedId}
                content={snippet.content}
                compact
                onClick={() => setActivePastedSnippet(snippet)}
              />
            ))}
          </div>
        )}

        {/* Mounted Referenced Conversation Cards (@conversation) */}
        {referencedConversations.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2 mb-2">
            {referencedConversations.map((ref) => (
              <button
                key={ref.sessionId}
                type="button"
                onClick={() => setActiveReferencedConv(ref)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-950/40 hover:bg-sky-900/60 border border-sky-800/60 text-sky-300 text-xs transition-colors cursor-pointer select-none shadow-sm"
                title={ref.directory ? `工作区: ${ref.directory}` : ref.title}
              >
                <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="font-medium truncate max-w-[240px]">{ref.title}</span>
                <span className="text-[10px] text-sky-400/80 font-mono">(@conversation)</span>
              </button>
            ))}
          </div>
        )}

        {/* Prompt Text with Auto-Collapse & Right-Side Adaptive Long Button */}
        {displayText && (
          <div className="flex items-stretch gap-2 w-full">
            <div className="flex-1 min-w-0 relative">
              <div
                ref={userClipper.containerRef}
                style={{
                  maxHeight:
                    isCollapsible && !isExpanded
                      ? `${userClipper.effectiveHeight}px`
                      : undefined,
                }}
                onClick={
                  isCollapsible && !isExpanded
                    ? () => {
                        setIsExpanded(true)
                        setDialogueExpandedState(message.info.id, true)
                      }
                    : undefined
                }
                className={`whitespace-pre-wrap leading-relaxed text-zinc-100 transition-all ${
                  isCollapsible && !isExpanded ? 'overflow-hidden cursor-pointer' : ''
                }`}
                title={
                  isCollapsible && !isExpanded
                    ? tr('点击展开完整提示词', 'Click to expand full prompt', 'Klicken, um vollständigen Prompt anzuzeigen')
                    : undefined
                }
              >
                <UserPromptText
                  text={displayText}
                  quotes={quotes}
                  onPastedClick={handleOpenPastedSnippetById}
                  onQuoteClick={setActiveQuote}
                />
              </div>
            </div>

            {/* Right Side Vertical Strip Button for Human Inputs (User Messages) */}
            {isCollapsible && (
              <button
                type="button"
                onClick={() => {
                  setIsExpanded((prev) => {
                    const next = !prev
                    setDialogueExpandedState(message.info.id, next)
                    return next
                  })
                }}
                className="group/side-btn flex items-center justify-center w-3 hover:w-3.5 shrink-0 self-stretch rounded-full py-1 cursor-pointer select-none focus:outline-none transition-all"
                title={isExpanded ? tr('点击收起提示词', 'Click to collapse prompt', 'Prompt einklappen') : tr('点击展开完整提示词', 'Click to expand full prompt', 'Prompt ausklappen')}
                aria-label={isExpanded ? tr('收起提示词', 'Collapse prompt') : tr('展开提示词', 'Expand prompt')}
              >
                <div className="w-1.5 group-hover/side-btn:w-2.5 h-full rounded-full bg-zinc-800/60 group-hover/side-btn:bg-zinc-700/90 border border-zinc-700/40 group-hover/side-btn:border-zinc-500/70 transition-all duration-150 flex items-center justify-center shadow-sm">
                  {isExpanded ? (
                    <ChevronUp className="w-2.5 h-2.5 text-zinc-500 group-hover/side-btn:text-zinc-200 transition-colors" />
                  ) : (
                    <ChevronDown className="w-2.5 h-2.5 text-zinc-500 group-hover/side-btn:text-zinc-200 transition-colors" />
                  )}
                </div>
              </button>
            )}
          </div>
        )}
      </div>

      <RevertTurnSummary sessionId={message.info.sessionID} userMessageId={message.info.id} />

      {/* User Message Footer (Matches official Antigravity screenshot): Time / Copy / Undo */}
      <div className="flex items-center justify-end gap-2 mt-1.5 text-[11px] text-zinc-400 select-none pr-1">
        {isReverted && (
          <span className="px-1.5 py-0.2 rounded bg-zinc-800 border border-zinc-700 text-[9px] font-mono text-zinc-400">
            {t.chat.revertedBadge}
          </span>
        )}

        {formattedTime && (
          <span
            className="text-[10px] text-zinc-500 hover:text-zinc-300 font-mono tracking-tight cursor-default transition-colors"
            title={createdTime ? formatAbsoluteUserTime(createdTime) : undefined}
          >
            {formattedTime}
          </span>
        )}

        <button
          type="button"
          onClick={handleCopy}
          className="hover:text-zinc-200 transition-colors p-1 rounded hover:bg-zinc-800 text-zinc-400 cursor-pointer"
          title={tr('复制提示词', 'Copy prompt', 'Prompt kopieren')}
          aria-label={tr('复制提示词', 'Copy prompt', 'Prompt kopieren')}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        </button>

        {onRevertToMessage && (
          <button
            type="button"
            onClick={() => onRevertToMessage(message.info.id)}
            disabled={isBusy || isReverting || isReverted}
            className={`p-1 rounded transition-all group/undo relative cursor-pointer ${
              isBusy || isReverting || isReverted
                ? 'opacity-30 cursor-not-allowed text-zinc-600'
                : 'text-zinc-400 hover:text-sky-300 hover:bg-sky-950/50'
            }`}
            title={t.chat.undoUpToThisPoint}
            aria-label={t.chat.undoUpToThisPoint}
          >
            {isReverting ? (
              <RotateCcw className="w-3.5 h-3.5 animate-spin text-sky-400" />
            ) : (
              <Undo2 className="w-3.5 h-3.5 transition-transform group-hover/undo:-rotate-12" />
            )}
          </button>
        )}
      </div>

      {/* Checkpoint Divider if this message is the revert boundary */}
      {isRevertPoint && (
        <div className="w-full self-center flex items-center gap-2 my-3 select-none text-[11px] text-sky-400/80 font-mono">
          <div className="h-px bg-sky-500/30 flex-1" />
          <span className="flex items-center gap-1.5 bg-sky-950/60 border border-sky-800/50 px-2.5 py-0.5 rounded-full text-sky-300 shadow-sm">
            <RotateCcw className="w-3 h-3 text-sky-400" />
            {t.chat.revertDivider}
          </span>
          <div className="h-px bg-sky-500/30 flex-1" />
        </div>
      )}

      {/* Lightbox Preview Modal (Image 3) */}
      {isLightboxOpen && (
        <ImageLightboxModal
          isOpen={isLightboxOpen}
          onClose={() => setIsLightboxOpen(false)}
          images={lightboxImages}
          initialIndex={lightboxIndex}
        />
      )}

      {/* Pasted Snippet Viewer Modal (Image 3 FileViewModal style) */}
      {activePastedSnippet && (
        <PastedContentModal
          isOpen={true}
          pastedId={activePastedSnippet.pastedId}
          content={activePastedSnippet.content}
          onClose={() => setActivePastedSnippet(null)}
        />
      )}

      {/* Referenced Conversation Viewer Modal */}
      {activeReferencedConv && (
        <PastedContentModal
          isOpen={true}
          pastedId={`@conversation: ${activeReferencedConv.title}`}
          content={activeReferencedConv.content}
          onClose={() => setActiveReferencedConv(null)}
        />
      )}

      {/* Quoted Text Viewer Modal */}
      {activeQuote && (
        <PastedContentModal
          isOpen={true}
          pastedId={activeQuote.tag}
          content={activeQuote.content}
          onClose={() => setActiveQuote(null)}
        />
      )}
    </div>
  )
}
