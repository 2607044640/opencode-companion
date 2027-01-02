import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import type { TextPart, ReasoningPart, ToolPart, FilePart, MessagePart } from '../../types/opencode'
import { COMPANION_REMARK_PLUGINS } from '../../utils/remark-cjk-emphasis'
import { useI18n } from '../../utils/i18n'
import { markdownUrlTransform } from './markdown-links'
import {
  createMarkdownComponents,
  groupMessageParts,
  parseThinkingFromText,
} from './MarkdownRenderers'
import { ToolCard } from './ToolCard'
import { ToolBatchCard } from './ToolBatchCard'
import { ReasoningCard } from './ReasoningCard'
import { ImageThumbnailRow, type LightboxImage } from './ImageLightboxModal'

// Props for rendering ungrouped assistant message parts when WorkedSummaryCard is inactive.
export interface AssistantFallbackPartsProps {
  parts: MessagePart[]
  collapseToolBatch: boolean
  showReasoning: boolean
  isZenMode?: boolean
  markdownComponents: ReturnType<typeof createMarkdownComponents>
  onOpenLightbox: (images: LightboxImage[], index: number) => void
}

// Render fallback assistant tool, reasoning, file, and inline-<think> text parts outside WorkedSummaryCard.
export function AssistantFallbackParts({
  parts,
  collapseToolBatch,
  showReasoning,
  isZenMode,
  markdownComponents,
  onOpenLightbox,
}: AssistantFallbackPartsProps) {
  const { tr } = useI18n()

  return (
    <>
      {groupMessageParts(parts, collapseToolBatch).map((item, idx) => {
        if (item.type === 'tool-batch') {
          return <ToolBatchCard key={`batch_${idx}`} tools={item.tools} />
        }

        const part = item.part

        if (part.type === 'reasoning') {
          if (!showReasoning) return null
          return <ReasoningCard key={part.id} part={part as ReasoningPart} />
        }

        if (part.type === 'tool') {
          return <ToolCard key={part.id} part={part as ToolPart} />
        }

        if (part.type === 'file') {
          const assistantFiles = parts
            .filter((p) => p.type === 'file')
            .map((p) => p as FilePart)
          if (part === assistantFiles[0]) {
            return (
              <ImageThumbnailRow
                key="assistant_files_row"
                images={assistantFiles}
                onOpenLightbox={(imgIdx) => onOpenLightbox(assistantFiles, imgIdx)}
              />
            )
          }
          return null
        }

        if (part.type === 'text') {
          const text = (part as TextPart).text
          if (!text.trim()) return null

          const segments = parseThinkingFromText(text)

          return (
            <div key={part.id} className="space-y-2">
              {segments.map((seg, sIdx) => {
                if (seg.type === 'think') {
                  if (!showReasoning) return null
                  return (
                    <ReasoningCard
                      key={`${part.id}_think_${sIdx}`}
                      title={tr('模型思考过程 (Thinking)', 'Model Thinking Process (Thinking)', 'Denkprozess des Modells (Thinking)')}
                      part={{
                        id: `${part.id}_think_${sIdx}`,
                        sessionID: part.sessionID,
                        messageID: part.messageID,
                        type: 'reasoning',
                        text: seg.content,
                      }}
                    />
                  )
                }

                if (!seg.content.trim()) return null

                return (
                  <div
                    key={`${part.id}_seg_${sIdx}`}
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
                      {seg.content}
                    </ReactMarkdown>
                  </div>
                )
              })}
            </div>
          )
        }

        return null
      })}
    </>
  )
}
