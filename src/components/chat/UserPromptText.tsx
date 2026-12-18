import type { ClipboardEvent } from 'react'
import type { ParsedQuoteItem } from '../../utils/quote'
import {
  formatQuoteInlinePreview,
  QUOTE_OPEN_ICON_PATH,
  serializeDomNodesToText,
} from '../../utils/quote-composer'

interface UserPromptTextProps {
  text: string
  quotes?: ParsedQuoteItem[]
  onPastedClick?: (pastedId: string) => void
  onQuoteClick?: (quote: ParsedQuoteItem) => void
}

/**
 * Renders user prompt text with clickable Antigravity-style inline @[Quote] chips
 * and Claude-style [Here, user inserted pN text] buttons. Intercepts native Copy only
 * when the selection spans an inline quote chip so the clipboard receives exact canonical
 * `@[Quote]` tags rather than dropped or truncated preview labels.
 */
export function UserPromptText({
  text,
  quotes,
  onPastedClick,
  onQuoteClick,
}: UserPromptTextProps) {
  if (!text || (!text.includes('@[Quote') && !text.includes('[Here, user inserted'))) {
    return <>{text}</>
  }

  const handleCopy = (e: ClipboardEvent<HTMLSpanElement>) => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return
    const fragment = sel.getRangeAt(0).cloneContents()
    if (!fragment.querySelector('[data-quote-tag]')) return

    const canonical = serializeDomNodesToText(fragment)
    if (canonical) {
      e.preventDefault()
      e.clipboardData.setData('text/plain', canonical)
    }
  }

  const parts = text.split(/(@\[Quote(?:\s+\d+)?\]|\[Here,\s*user\s+inserted\s+p\d+\s+text\])/gi)
  return (
    <span onCopy={handleCopy}>
      {parts.map((part, i) => {
        if (/^@\[Quote(?:\s+\d+)?\]$/i.test(part)) {
          const matched = quotes?.find((q) => q.tag.toLowerCase() === part.toLowerCase())
          if (matched) {
            const preview = formatQuoteInlinePreview(matched.content)
            return (
              <button
                key={i}
                type="button"
                data-quote-tag={matched.tag}
                onClick={(e) => {
                  e.stopPropagation()
                  onQuoteClick?.(matched)
                }}
                className="inline-flex items-center gap-1 px-1.5 py-[1px] mx-0.5 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 align-baseline text-[13px] leading-snug max-w-[280px] cursor-pointer select-none transition-colors"
                title={`${matched.tag} (${matched.lineCount} 行, ${matched.charCount} 字) — 点击查看引用详情`}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                  className="w-3 h-3 text-sky-400 shrink-0"
                >
                  <path d={QUOTE_OPEN_ICON_PATH} />
                </svg>
                <span className="truncate">{preview || part}</span>
              </button>
            )
          }
          return (
            <span
              key={i}
              data-quote-tag={part}
              className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono bg-sky-950/80 border border-sky-700/80 text-sky-300 font-semibold align-baseline mx-0.5 shadow-xs"
            >
              {part}
            </span>
          )
        }

        const matchPasted = part.match(/^\[Here,\s*user\s+inserted\s+(p\d+)\s+text\]$/i)
        if (matchPasted) {
          const pid = matchPasted[1].toLowerCase()
          return (
            <button
              key={i}
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onPastedClick?.(pid)
              }}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono bg-emerald-950/80 border border-emerald-600/70 text-emerald-300 hover:text-emerald-100 hover:bg-emerald-900/90 transition-colors align-baseline mx-0.5 shadow-xs cursor-pointer group select-none"
              title={`点击查看 ${pid} 文本内容 / Click to view ${pid}`}
            >
              <span>{part}</span>
            </button>
          )
        }

        return part
      })}
    </span>
  )
}
