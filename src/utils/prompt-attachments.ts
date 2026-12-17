import type { FilePart, Message, PromptAttachment, TextPart } from '../types/opencode'
import {
  createPastedAttachment,
  isImageAttachment,
  isPastedAttachment,
  parsePastedSnippetsFromText,
  type ParsedPastedSnippet,
} from './pasted-snippets'
import {
  isQuoteAttachment,
  parseQuotesFromText,
  QUOTE_MIME,
  type ParsedQuoteItem,
} from './quote'

let attachmentIdCounter = 0

/** Generates a collision-free attachment ID even when multiple items are created in the same millisecond. */
export function createAttachmentId(prefix: string = 'att'): string {
  attachmentIdCounter += 1
  return `${prefix}_${Date.now()}_${attachmentIdCounter}_${Math.random().toString(36).slice(2, 6)}`
}

/** Creates a canonical image/file PromptAttachment with guaranteed unique ID and image kind when applicable. */
export function createImageAttachment(params: {
  id?: string
  name?: string
  mime?: string
  url: string
}): PromptAttachment {
  const mime = params.mime || 'image/png'
  const isImage = typeof mime === 'string' && mime.startsWith('image/')
  return {
    id: params.id && params.id.trim() ? params.id : createAttachmentId('img'),
    name: params.name || 'image.png',
    mime,
    url: params.url,
    ...(isImage ? { kind: 'image' as const } : {}),
  }
}

/**
 * Ensures every PromptAttachment in a list has a distinct, non-empty `id` so React keys and
 * individual `×` removal buttons never collide or delete sibling items.
 * Preserves existing valid objects untouched unless `id` is missing/duplicate (or `inferKind` is requested).
 */
export function normalizePromptAttachments(
  attachments?: ReadonlyArray<PromptAttachment> | null,
  options?: { inferKind?: boolean }
): PromptAttachment[] {
  if (!attachments || attachments.length === 0) return []

  const seenIds = new Set<string>()
  return attachments.map((att) => {
    const rawId = typeof att.id === 'string' ? att.id.trim() : ''
    const hasUniqueId = Boolean(rawId) && !seenIds.has(rawId)

    let nextId = rawId
    if (!hasUniqueId) {
      const prefix = isQuoteAttachment(att)
        ? 'quote'
        : isPastedAttachment(att)
          ? 'paste'
          : isImageAttachment(att)
            ? 'img'
            : 'att'
      nextId = createAttachmentId(prefix)
    }
    seenIds.add(nextId)

    const inferredKind =
      options?.inferKind && !att.kind
        ? isQuoteAttachment(att)
          ? ('quote' as const)
          : isPastedAttachment(att)
            ? ('pasted' as const)
            : isImageAttachment(att)
              ? ('image' as const)
              : undefined
        : undefined

    if (hasUniqueId && !inferredKind) {
      return att
    }

    return {
      ...att,
      id: nextId,
      ...(inferredKind ? { kind: inferredKind } : {}),
    }
  })
}

export interface ExtractedUserMessageDraft {
  text: string
  attachments: PromptAttachment[]
  pastedSnippets: ParsedPastedSnippet[]
  quotes: ParsedQuoteItem[]
  imageAttachments: PromptAttachment[]
  pastedAttachments: PromptAttachment[]
  quoteAttachments: PromptAttachment[]
}

export interface ExtractUserMessageDraftOptions {
  /** Separator used when joining multiple TextParts (default `'\n'`). */
  textJoiner?: string
  /** Fallback text when `message` has no TextParts. */
  fallbackFullText?: string
  /** Ordering of restored attachment families (default `'files-first'`). */
  attachmentOrder?: 'files-first' | 'pasted-first'
  /** Default filename when a FilePart omits `filename`. */
  defaultFilename?: (index: number) => string
}

/**
 * Single source of truth for reconstructing editable composer text and attachments
 * (images/files, pasted snippets `p1..pN`, and `@[Quote]` blocks) from a user Message.
 */
export function extractUserMessageDraft(
  message?: Message | null,
  options?: ExtractUserMessageDraftOptions
): ExtractedUserMessageDraft {
  const textJoiner = options?.textJoiner ?? '\n'
  const attachmentOrder = options?.attachmentOrder ?? 'files-first'
  const defaultFilename = options?.defaultFilename ?? (() => 'attachment')

  const textParts = message
    ? message.parts.filter((p): p is TextPart => p.type === 'text')
    : []
  const fileParts = message
    ? message.parts.filter((p): p is FilePart => p.type === 'file')
    : []

  const rawJoined =
    textParts.length > 0
      ? textParts.map((p) => p.text).join(textJoiner).trim()
      : (options?.fallbackFullText || '').trim()

  const { snippets: pastedSnippets, cleanText: textAfterPasted } =
    parsePastedSnippetsFromText(rawJoined)
  const { quotes, cleanText } = parseQuotesFromText(textAfterPasted)

  const seenFileIds = new Set<string>()
  const imageAttachments: PromptAttachment[] = fileParts.map((f, idx) => {
    const rawId = typeof f.id === 'string' ? f.id.trim() : ''
    const id = rawId && !seenFileIds.has(rawId) ? rawId : createAttachmentId(`draft_img_${idx}`)
    seenFileIds.add(id)
    const mime = f.mime || 'image/png'
    return {
      id,
      name: f.filename || defaultFilename(idx),
      mime,
      url: f.url,
      ...(typeof mime === 'string' && mime.startsWith('image/') ? { kind: 'image' as const } : {}),
    }
  })

  const pastedAttachments: PromptAttachment[] = []
  for (const s of pastedSnippets) {
    pastedAttachments.push(createPastedAttachment(s.content, pastedAttachments, s.pastedId))
  }

  const quoteAttachments: PromptAttachment[] = quotes.map((q) => ({
    id: createAttachmentId('quote'),
    pastedId: q.quoteId,
    name: q.quoteId,
    mime: QUOTE_MIME,
    url: '',
    content: q.content,
    kind: 'quote',
  }))

  const ordered =
    attachmentOrder === 'pasted-first'
      ? [...pastedAttachments, ...imageAttachments, ...quoteAttachments]
      : [...imageAttachments, ...pastedAttachments, ...quoteAttachments]

  return {
    text: cleanText,
    attachments: normalizePromptAttachments(ordered),
    pastedSnippets,
    quotes,
    imageAttachments,
    pastedAttachments,
    quoteAttachments,
  }
}
