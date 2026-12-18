import type { PromptAttachment } from '../types/opencode'
import {
  DEFAULT_QUOTE_ID,
  extractQuoteTagsFromText,
  formatQuoteTag,
  isQuoteAttachment,
  type ParsedQuoteItem,
} from './quote'

export type ComposerSegment =
  | { type: 'text'; text: string }
  | { type: 'quote'; quoteId: string; tag: string; attachment: PromptAttachment }

export interface DomNodeLike {
  nodeType: number
  textContent: string | null
  nodeName?: string
  childNodes?: ArrayLike<DomNodeLike>
  getAttribute?(name: string): string | null
  contains?(other: DomNodeLike | null): boolean
}

/**
 * Shared Antigravity-style opening left double-quote (❝) SVG path (24x24 viewBox)
 * used identically by ComposerEditor and UserPromptText.
 */
export const QUOTE_OPEN_ICON_PATH =
  'M10 17H6a2 2 0 0 1-2-2v-4a4 4 0 0 1 4-4h1v2H8a2 2 0 0 0-2 2v1h4a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2Zm10 0h-4a2 2 0 0 1-2-2v-4a4 4 0 0 1 4-4h1v2h-1a2 2 0 0 0-2 2v1h4a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2Z'

export function resolveQuoteAttachmentId(att: PromptAttachment): string {
  return (att.pastedId || att.name || DEFAULT_QUOTE_ID).trim() || DEFAULT_QUOTE_ID
}

export function getQuoteAttachmentKey(att: PromptAttachment, fallbackIdx = 0): string {
  return att.id || att.pastedId || `att_${fallbackIdx}`
}

/**
 * Formats a single-line compact visual preview for an Antigravity-style inline quote chip.
 * Strips paired inline Markdown syntax (bold, strikethrough, inline code, link URLs) ONLY for
 * the short chip label — the underlying attachment `content` stays 100% verbatim for LLM & Copy.
 */
export function formatQuoteInlinePreview(content: string, maxChars = 48): string {
  const cleaned = (content || '')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+)/gm, '')
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, maxChars).trimEnd()}…`
}

/**
 * Builds a stable comparison signature for active quote attachments so the rich editor
 * only re-renders its DOM when quote entries or their preview text actually change.
 */
export function buildQuoteAttachmentSignature(
  attachments: ReadonlyArray<PromptAttachment>
): string {
  return attachments
    .filter(isQuoteAttachment)
    .map(
      (att, idx) =>
        `${getQuoteAttachmentKey(att, idx)}:${resolveQuoteAttachmentId(att)}:${att.content || ''}`
    )
    .join('\u0001')
}

/**
 * Splits composer text into plain text runs and inline quote chip segments for any
 * @[Quote] / @[Quote N] tag that has a matching quote attachment.
 */
export function buildComposerSegments(
  text: string,
  attachments: ReadonlyArray<PromptAttachment>
): ComposerSegment[] {
  if (!text) return []

  const quoteByTag = new Map<string, { quoteId: string; tag: string; attachment: PromptAttachment }>()
  for (const att of attachments) {
    if (!isQuoteAttachment(att)) continue
    const quoteId = resolveQuoteAttachmentId(att)
    const tag = formatQuoteTag(quoteId)
    const lowerTag = tag.toLowerCase()
    if (!quoteByTag.has(lowerTag)) {
      quoteByTag.set(lowerTag, { quoteId, tag, attachment: att })
    }
  }

  if (quoteByTag.size === 0 || !text.includes('@[Quote')) {
    return [{ type: 'text', text }]
  }

  const segments: ComposerSegment[] = []
  const parts = text.split(/(@\[Quote(?:\s+\d+)?\])/gi)

  const pushText = (chunk: string) => {
    if (!chunk) return
    const last = segments[segments.length - 1]
    if (last && last.type === 'text') {
      last.text += chunk
    } else {
      segments.push({ type: 'text', text: chunk })
    }
  }

  for (const part of parts) {
    if (!part) continue
    const matched = quoteByTag.get(part.toLowerCase())
    if (matched) {
      segments.push({
        type: 'quote',
        quoteId: matched.quoteId,
        tag: part,
        attachment: matched.attachment,
      })
    } else {
      pushText(part)
    }
  }

  return segments
}

/**
 * Returns any quote attachment whose @[Quote] tag is absent from `text` (used as a
 * zero-data-loss fallback in PromptAttachmentBar).
 */
export function findOrphanQuoteAttachments(
  text: string,
  attachments: ReadonlyArray<PromptAttachment>
): PromptAttachment[] {
  const presentIds = new Set(extractQuoteTagsFromText(text || '').map((id) => id.toLowerCase()))
  return attachments.filter((att) => {
    if (!isQuoteAttachment(att)) return false
    const quoteId = resolveQuoteAttachmentId(att).toLowerCase()
    return !presentIds.has(quoteId)
  })
}

/**
 * Returns parsed quote items from a sent message whose @[Quote] tag is absent from
 * `displayText` (only those fallback quotes need a separate QuoteCard in MessageBubble).
 */
export function findOrphanParsedQuotes(
  displayText: string,
  quotes: ReadonlyArray<ParsedQuoteItem>
): ParsedQuoteItem[] {
  const presentIds = new Set(
    extractQuoteTagsFromText(displayText || '').map((id) => id.toLowerCase())
  )
  return quotes.filter((q) => !presentIds.has(q.quoteId.toLowerCase()))
}

/**
 * Removes quote attachments whose @[Quote] tag was previously in `prevText` and has now
 * been removed from `nextText` (e.g., via Backspace, Delete, or cut/select-replace).
 */
export function pruneRemovedQuoteAttachments(
  prevText: string,
  nextText: string,
  attachments: ReadonlyArray<PromptAttachment>
): PromptAttachment[] {
  if (attachments.length === 0) return attachments as PromptAttachment[]
  const prevIds = new Set(extractQuoteTagsFromText(prevText || '').map((id) => id.toLowerCase()))
  if (prevIds.size === 0) return attachments as PromptAttachment[]

  const nextIds = new Set(extractQuoteTagsFromText(nextText || '').map((id) => id.toLowerCase()))
  let changed = false

  const filtered = attachments.filter((att) => {
    if (!isQuoteAttachment(att)) return true
    const quoteId = resolveQuoteAttachmentId(att).toLowerCase()
    if (prevIds.has(quoteId) && !nextIds.has(quoteId)) {
      changed = true
      return false
    }
    return true
  })

  return changed ? filtered : (attachments as PromptAttachment[])
}

/**
 * Deletes `[start, end)` from `text` and collapses a redundant double horizontal space
 * left behind when an inline quote chip sat between two spaces.
 */
export function deleteQuoteRangeCleanly(
  text: string,
  start: number,
  end: number
): { newText: string; newCursor: number } {
  const before = text.slice(0, start)
  const after = text.slice(end)
  if (before.endsWith(' ') && after.startsWith(' ')) {
    return { newText: `${before}${after.slice(1)}`, newCursor: start }
  }
  return { newText: `${before}${after}`, newCursor: start }
}

/**
 * Removes all occurrences of `quoteTag` from `text` cleanly, collapsing redundant
 * adjacent spaces without disturbing newlines, and computes the caret position.
 */
export function removeQuoteTagFromText(
  text: string,
  quoteTag: string
): { newText: string; newCursor: number } {
  if (!text || !quoteTag) return { newText: text || '', newCursor: (text || '').length }
  const escaped = quoteTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(escaped, 'gi')
  const firstMatch = regex.exec(text)
  if (!firstMatch) {
    return { newText: text, newCursor: text.length }
  }

  const firstIdx = firstMatch.index
  let nextText = text.replace(regex, '')

  if (
    firstIdx > 0 &&
    firstIdx < nextText.length &&
    nextText[firstIdx - 1] === ' ' &&
    nextText[firstIdx] === ' '
  ) {
    nextText = nextText.slice(0, firstIdx) + nextText.slice(firstIdx + 1)
  } else if (firstIdx === 0 && nextText.startsWith(' ')) {
    nextText = nextText.slice(1)
  } else if (firstIdx >= nextText.length && nextText.endsWith(' ')) {
    nextText = nextText.slice(0, -1)
  }

  const newCursor = Math.max(0, Math.min(firstIdx, nextText.length))
  return { newText: nextText, newCursor }
}

/**
 * Finds an inline quote tag immediately adjacent to a collapsed caret for atomic
 * Backspace (backward) or Delete (forward) removal.
 */
export function findAdjacentQuoteTagForDeletion(
  text: string,
  cursor: number,
  direction: 'backward' | 'forward',
  attachments: ReadonlyArray<PromptAttachment>
): { start: number; end: number; key: string; tag: string } | null {
  if (!text || !text.includes('@[Quote')) return null

  const quoteKeyByTag = new Map<string, string>()
  attachments.forEach((att, idx) => {
    if (!isQuoteAttachment(att)) return
    const tag = formatQuoteTag(resolveQuoteAttachmentId(att)).toLowerCase()
    if (!quoteKeyByTag.has(tag)) {
      quoteKeyByTag.set(tag, getQuoteAttachmentKey(att, idx))
    }
  })
  if (quoteKeyByTag.size === 0) return null

  const regex = /@\[(Quote(?:\s+\d+)?)\]/gi
  let m: RegExpExecArray | null
  while ((m = regex.exec(text)) !== null) {
    const tag = m[0]
    const key = quoteKeyByTag.get(tag.toLowerCase())
    if (!key) continue
    const start = m.index
    const end = start + tag.length
    if (direction === 'backward' && end === cursor) {
      return { start, end, key, tag }
    }
    if (direction === 'forward' && start === cursor) {
      return { start, end, key, tag }
    }
  }

  return null
}

/**
 * Expands a quote tag inline inside `text` with its full content when the user clicks
 * "Inline to Input" in PastedContentModal.
 */
export function inlineQuoteAttachmentInText(
  text: string,
  quoteTag: string,
  content: string
): string {
  const escaped = quoteTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(escaped, 'i')
  if (regex.test(text)) {
    return text.replace(regex, () => content)
  }
  return text.trim() ? `${text}\n${content}` : content
}

const BLOCK_TAG_NAMES = new Set(['DIV', 'P', 'LI', 'BLOCKQUOTE'])

function sanitizeDomText(raw: string): string {
  return raw.replace(/\u200B/g, '').replace(/\u00A0/g, ' ')
}

function isBrElement(node: DomNodeLike | undefined): boolean {
  return Boolean(node && node.nodeType === 1 && (node.nodeName || '').toUpperCase() === 'BR')
}

function isEmptyPlaceholderBlock(node: DomNodeLike): boolean {
  if (node.nodeType !== 1 || !BLOCK_TAG_NAMES.has((node.nodeName || '').toUpperCase())) {
    return false
  }
  const kids = node.childNodes
  if (!kids || kids.length === 0) return true
  if (kids.length === 1 && isBrElement(kids[0])) return true
  return false
}

function isSingleEmptyEditorPlaceholder(nodes: ArrayLike<DomNodeLike>): boolean {
  if (nodes.length !== 1) return false
  const only = nodes[0]
  return isBrElement(only) || isEmptyPlaceholderBlock(only)
}

function serializeChildList(nodes: ArrayLike<DomNodeLike>, insideBlock = false): string {
  let out = ''
  const len = nodes.length

  for (let i = 0; i < len; i++) {
    const node = nodes[i]
    if (!node) continue

    if (node.nodeType === 3) {
      out += sanitizeDomText(node.textContent || '')
      continue
    }

    if (node.nodeType !== 1) continue

    const quoteTag = node.getAttribute?.('data-quote-tag')
    if (quoteTag) {
      out += quoteTag
      continue
    }

    const tagName = (node.nodeName || '').toUpperCase()
    if (tagName === 'BR') {
      if (node.getAttribute?.('data-sentinel') === 'true') {
        continue
      }
      // Inside a non-empty browser block (e.g. <div>text<br></div>), a trailing <br> is a
      // Chromium line-end placeholder, not an extra newline.
      if (insideBlock && i === len - 1 && out.length > 0) {
        continue
      }
      out += '\n'
      continue
    }

    if (BLOCK_TAG_NAMES.has(tagName)) {
      if (out.length > 0 && !out.endsWith('\n')) {
        out += '\n'
      }
      if (isEmptyPlaceholderBlock(node)) {
        if (i < len - 1) {
          out += '\n'
        }
      } else {
        const inner = node.childNodes ? serializeChildList(node.childNodes, true) : ''
        out += inner
        if (i < len - 1 && !out.endsWith('\n')) {
          out += '\n'
        }
      }
    } else if (node.childNodes) {
      out += serializeChildList(node.childNodes, insideBlock)
    }
  }

  return out
}

/**
 * Serializes a contentEditable composer DOM tree back into canonical prompt text
 * (restoring data-quote-tag attributes to @[Quote], <br> elements to '\n', and treating
 * Chromium's lone trailing <br> / <div><br></div> placeholder as empty string '').
 */
export function serializeDomNodesToText(root: DomNodeLike | null | undefined): string {
  if (!root || !root.childNodes || root.childNodes.length === 0) return ''
  if (isSingleEmptyEditorPlaceholder(root.childNodes)) return ''
  return serializeChildList(root.childNodes, false)
}

/**
 * Computes the canonical text offset corresponding to a DOM `(targetNode, targetOffset)` point
 * using the exact same block/BR/quote-chip rules as `serializeDomNodesToText`.
 */
export function computeDomOffsetFromPoint(
  root: DomNodeLike | null | undefined,
  targetNode: DomNodeLike | null | undefined,
  targetOffset: number
): number {
  if (!root || !root.childNodes || !targetNode) return 0
  if (isSingleEmptyEditorPlaceholder(root.childNodes)) return 0

  let out = ''
  let found = false

  function walk(parent: DomNodeLike, insideBlock: boolean): boolean {
    const children = parent.childNodes
    const len = children ? children.length : 0

    for (let i = 0; i < len; i++) {
      if (parent === targetNode && targetOffset === i) {
        found = true
        return true
      }

      const child = children![i]
      if (!child) continue

      if (child.nodeType === 3) {
        const raw = child.textContent || ''
        if (child === targetNode) {
          const clamped = Math.max(0, Math.min(targetOffset, raw.length))
          out += sanitizeDomText(raw.slice(0, clamped))
          found = true
          return true
        }
        out += sanitizeDomText(raw)
        continue
      }

      if (child.nodeType !== 1) continue

      const quoteTag = child.getAttribute?.('data-quote-tag')
      if (quoteTag) {
        if (child === targetNode || child.contains?.(targetNode!)) {
          if (child === targetNode && targetOffset === 0) {
            found = true
            return true
          }
          out += quoteTag
          found = true
          return true
        }
        out += quoteTag
        continue
      }

      const tagName = (child.nodeName || '').toUpperCase()
      if (tagName === 'BR') {
        if (child === targetNode) {
          found = true
          return true
        }
        if (child.getAttribute?.('data-sentinel') === 'true') {
          continue
        }
        if (insideBlock && i === len - 1 && out.length > 0) {
          continue
        }
        out += '\n'
        continue
      }

      if (BLOCK_TAG_NAMES.has(tagName)) {
        if (out.length > 0 && !out.endsWith('\n')) {
          out += '\n'
        }
        if (isEmptyPlaceholderBlock(child)) {
          if (child === targetNode || child.contains?.(targetNode!)) {
            found = true
            return true
          }
          if (i < len - 1) {
            out += '\n'
          }
        } else {
          if (walk(child, true)) return true
          if (i < len - 1 && !out.endsWith('\n')) {
            out += '\n'
          }
        }
      } else if (walk(child, insideBlock)) {
        return true
      }
    }

    if (parent === targetNode && targetOffset >= len) {
      found = true
      return true
    }
    return false
  }

  walk(root, false)
  return found ? out.length : out.length
}
