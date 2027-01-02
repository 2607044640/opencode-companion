import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import type { TextPart, ReasoningPart, ToolPart, FilePart, MessagePart } from '../../types/opencode'
import { COMPANION_REMARK_PLUGINS } from '../../utils/remark-cjk-emphasis'
import { useI18n } from '../../utils/i18n'
import { markdownUrlTransform } from './markdown-links'
import { createMarkdownComponents } from './MarkdownRenderers'
import { ToolCard } from './ToolCard'
import { ToolBatchCard } from './ToolBatchCard'
import { ReasoningCard } from './ReasoningCard'
import { ImageThumbnailRow, type LightboxImage } from './ImageLightboxModal'

// Segment produced when splitting inline <think> tags out of assistant text.
export interface ContentSegment {
  type: 'text' | 'think'
  content: string
}

// Split raw assistant text into interleaved plain-text and <think> reasoning segments.
function parseThinkingFromText(rawText: string): ContentSegment[] {
  if (!rawText.includes('<think>') && !rawText.includes('</think>')) {
    return [{ type: 'text', content: rawText }]
  }

  const regex = /<think>([\s\S]*?)(?:<\/think>|$)/gi
  const segments: ContentSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(rawText)) !== null) {
    if (match.index > lastIndex) {
      const before = rawText.slice(lastIndex, match.index)
      if (before.trim()) {
        segments.push({ type: 'text', content: before })
      }
    }
    const thinkContent = match[1]
    if (thinkContent.trim() || rawText.includes('<think>')) {
      segments.push({ type: 'think', content: thinkContent })
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < rawText.length) {
    const after = rawText.slice(lastIndex)
    if (after.trim()) {
      segments.push({ type: 'text', content: after })
    }
  }

  return segments.length > 0 ? segments : [{ type: 'text', content: rawText }]
}

// Grouped render item for fallback assistant message part pipelines.
export type RenderItem =
  | { type: 'single'; part: MessagePart }
  | { type: 'tool-batch'; tools: ToolPart[] }

// Group consecutive tool parts into collapsible batches when collapseToolBatch is enabled.
function groupMessageParts(parts: MessagePart[], collapseToolBatch: boolean): RenderItem[] {
  if (!collapseToolBatch) {
    return parts.map((p) => ({ type: 'single', part: p }))
  }

  const items: RenderItem[] = []
  let currentTools: ToolPart[] = []

  const flushTools = () => {
    if (currentTools.length >= 2) {
      items.push({ type: 'tool-batch', tools: currentTools })
    } else {
      currentTools.forEach((t) => items.push({ type: 'single', part: t }))
    }
    currentTools = []
  }

  for (const part of parts) {
    if (part.type === 'tool') {
      currentTools.push(part as ToolPart)
    } else {
      if (currentTools.length > 0) {
        flushTools()
      }
      items.push({ type: 'single', part })
    }
  }

  if (currentTools.length > 0) {
    flushTools()
  }

  return items
}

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
