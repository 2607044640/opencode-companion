import type {
  Message,
  MessagePart,
  MessagePartInput,
  PromptAttachment,
  FilePart,
  TextPart,
  SessionModel,
} from '../types/opencode'
import {
  isPastedAttachment,
  serializePromptWithPastedSnippets,
} from './pasted-snippets'
import {
  isQuoteAttachment,
  serializePromptWithQuotes,
} from './quote'

/**
 * Builds canonical MessagePartInput[] payload for OpenCode backend.
 * Single source of truth for converting prompt text and attachments.
 */
export function buildPromptParts(
  input: string | MessagePartInput[],
  attachments?: PromptAttachment[]
): MessagePartInput[] {
  const parts: MessagePartInput[] = []

  if (typeof input === 'string') {
    if (attachments && attachments.length > 0) {
      for (const att of attachments) {
        if (!isPastedAttachment(att) && !isQuoteAttachment(att) && att.url) {
          parts.push({
            type: 'file',
            mime: att.mime || 'image/png',
            filename: att.name || 'image.png',
            url: att.url,
          })
        }
      }
    }
    const withPasted = serializePromptWithPastedSnippets(input, attachments)
    const serializedText = serializePromptWithQuotes(withPasted, attachments)
    const trimmed = serializedText.trim()
    if (trimmed) {
      parts.push({ type: 'text', text: trimmed })
    } else if (parts.length === 0) {
      parts.push({ type: 'text', text: input })
    }
    return parts
  }

  // Input is already MessagePartInput[] — count-aware matching preserves multiple identical
  // attachments while staying idempotent when parts were already assembled once.
  const combined = [...input]
  if (attachments && attachments.length > 0) {
    const existingFileUrlCounts = new Map<string, number>()
    for (const part of combined) {
      if (part.type === 'file' && typeof (part as any).url === 'string') {
        const url = (part as any).url as string
        existingFileUrlCounts.set(url, (existingFileUrlCounts.get(url) || 0) + 1)
      }
    }
    const toPrepend: MessagePartInput[] = []
    for (const att of attachments) {
      if (isPastedAttachment(att) || isQuoteAttachment(att) || !att.url) continue
      const remainingExisting = existingFileUrlCounts.get(att.url) || 0
      if (remainingExisting > 0) {
        existingFileUrlCounts.set(att.url, remainingExisting - 1)
      } else {
        toPrepend.push({
          type: 'file',
          mime: att.mime || 'image/png',
          filename: att.name || 'image.png',
          url: att.url,
        })
      }
    }
    if (toPrepend.length > 0) {
      combined.unshift(...toPrepend)
    }
  }
  return combined
}

export interface BuildOptimisticMessageParams {
  sessionId: string
  text: string
  attachments?: PromptAttachment[]
  agent?: string
  model?: { providerID: string; modelID: string } | SessionModel
}

/**
 * Builds an optimistic user message containing optimistic file and text parts
 * to display immediately in the chat timeline while backend requests are in-flight.
 */
export function buildOptimisticMessage(params: {
  sessionId: string
  text: string
  attachments?: PromptAttachment[]
  agent?: string
  model?: any
}): Message {
  const userMsgId = `usr_${Date.now()}`
  const optimisticParts: MessagePart[] = []

  if (params.attachments && params.attachments.length > 0) {
    params.attachments.forEach((att, idx) => {
      if (isPastedAttachment(att) || isQuoteAttachment(att) || !att.url) return
      optimisticParts.push({
        id: `prt_${Date.now()}_att_${idx}`,
        sessionID: params.sessionId,
        messageID: userMsgId,
        type: 'file',
        mime: att.mime || 'image/png',
        filename: att.name || 'image.png',
        url: att.url,
        isOptimistic: true,
      } as FilePart)
    })
  }

  const withPasted = serializePromptWithPastedSnippets(params.text, params.attachments)
  const serializedText = serializePromptWithQuotes(withPasted, params.attachments)
  const trimmedText = serializedText.trim()
  if (trimmedText) {
    optimisticParts.push({
      id: `prt_${Date.now()}_txt`,
      sessionID: params.sessionId,
      messageID: userMsgId,
      type: 'text',
      text: trimmedText,
      isOptimistic: true,
    } as TextPart)
  }

  return {
    info: {
      id: userMsgId,
      sessionID: params.sessionId,
      role: 'user',
      time: { created: Date.now() },
      ...(params.agent ? { agent: params.agent } : {}),
      ...(params.model ? { model: params.model } : {}),
    },
    parts: optimisticParts,
  }
}

function extractUserMessageText(msg: Message): string {
  return msg.parts
    .filter((pt): pt is TextPart => pt.type === 'text')
    .map((pt) => pt.text)
    .join('\n')
    .trim()
}

function collectInFlightUnmatchedMessages(
  prev: readonly Message[],
  historyIds: ReadonlySet<string>,
  matchedPrevMessageIds: ReadonlySet<string>
): Message[] {
  const inFlightUnmatched: Message[] = []
  let seenUnmatchedInFlight = false

  for (const prevMsg of prev) {
    if (!historyIds.has(prevMsg.info.id) && !matchedPrevMessageIds.has(prevMsg.info.id)) {
      const isOptimisticUser =
        prevMsg.info.role === 'user' &&
        (prevMsg.info.id.startsWith('usr_') ||
          prevMsg.parts.some((pt) => Boolean((pt as any).isOptimistic)))

      if (isOptimisticUser || seenUnmatchedInFlight) {
        seenUnmatchedInFlight = true
        inFlightUnmatched.push(prevMsg)
      }
    }
  }

  return inFlightUnmatched
}

/**
 * Resolves session message history against previous local state.
 * Prevents wiping active optimistic parts if backend history has not yet materialized them.
 *
 * CRITICAL INVARIANTS:
 * 1. File parts from an older historical turn MUST NEVER be leaked into a subsequent user message turn.
 * 2. Unsettled in-flight optimistic prompts in `prev` that have NOT yet been committed/returned by the
 *    backend MUST BE PRESERVED and appended, never silently dropped (fixes "Send Now" prompt disappearing bug).
 * 3. Settled historical messages absent from backend `history` (including when `history` is `[]` after
 *    reverting/committing all turns) MUST NOT be resurrected from `prev`.
 * 4. Once backend history catches up with the matching user prompt, optimistic parts are merged and the
 *    optimistic client-side message is consumed without duplicating turns.
 */
export function reconcileHistoryWithOptimistic(
  history: Message[],
  prev: Message[]
): Message[] {
  // When backend history is empty, preserve ONLY unsettled in-flight optimistic turns — never settled deleted turns.
  if (history.length === 0 && prev.length > 0) {
    return collectInFlightUnmatchedMessages(prev, new Set(), new Set())
  }

  if (history.length === 0 || prev.length === 0) {
    return history
  }

  // Identify only candidate messages in `prev` that contain active optimistic file parts.
  // Historical settled messages (whose ID is already in backend history and have no optimistic parts)
  // must NEVER donate their file parts to any other message.
  const historyIds = new Set(history.map((h) => h.info.id))

  interface PendingOptimisticFileDonor {
    donorMsg: Message
    fileParts: FilePart[]
    text: string
  }

  const optimisticDonors: PendingOptimisticFileDonor[] = []

  for (const prevMsg of prev) {
    if (prevMsg.info.role !== 'user') continue

    // A message is a donor only if it has file parts marked as optimistic,
    // OR if its message ID is not yet in backend history (i.e. in-flight client-generated ID)
    const isUnsettled = !historyIds.has(prevMsg.info.id)
    const fileParts = prevMsg.parts.filter(
      (pt): pt is FilePart =>
        pt.type === 'file' && (Boolean((pt as any).isOptimistic) || isUnsettled)
    )

    if (fileParts.length > 0) {
      optimisticDonors.push({
        donorMsg: prevMsg,
        fileParts,
        text: extractUserMessageText(prevMsg),
      })
    }
  }

  // Track which unsettled messages from `prev` were matched to a backend history message
  const matchedDonorIndices = new Set<number>()
  const matchedPrevMessageIds = new Set<string>()

  // Mark all prev messages whose IDs already exist in history as matched
  for (const prevMsg of prev) {
    if (historyIds.has(prevMsg.info.id)) {
      matchedPrevMessageIds.add(prevMsg.info.id)
    }
  }

  const reconciledHistory = history.map((hMsg) => {
    if (hMsg.info.role !== 'user') return hMsg

    // If backend message already has file parts populated, no reconciliation needed
    const hasFiles = hMsg.parts.some((pt) => pt.type === 'file')
    const hText = extractUserMessageText(hMsg)

    // Find the matching donor:
    // 1. Direct ID match (if prev optimistic message had the same ID)
    // 2. Or text content match for an unsettled optimistic message
    let matchedDonorIdx = -1

    for (let i = 0; i < optimisticDonors.length; i++) {
      if (matchedDonorIndices.has(i)) continue
      const donor = optimisticDonors[i]

      if (donor.donorMsg.info.id === hMsg.info.id) {
        matchedDonorIdx = i
        break
      }

      // If donor is unsettled (client temporary ID), match on exact text
      // (or both empty for image-only prompts)
      if (
        !historyIds.has(donor.donorMsg.info.id) &&
        donor.text === hText
      ) {
        matchedDonorIdx = i
        break
      }
    }

    if (matchedDonorIdx >= 0) {
      matchedDonorIndices.add(matchedDonorIdx)
      const donor = optimisticDonors[matchedDonorIdx]
      matchedPrevMessageIds.add(donor.donorMsg.info.id)

      if (!hasFiles) {
        return {
          ...hMsg,
          parts: [
            ...donor.fileParts.map((fp) => ({ ...fp, messageID: hMsg.info.id })),
            ...hMsg.parts,
          ],
        }
      }
    } else {
      // Also match text-only unsettled messages in prev so they are marked as consumed
      for (const prevMsg of prev) {
        if (
          prevMsg.info.role === 'user' &&
          !historyIds.has(prevMsg.info.id) &&
          !matchedPrevMessageIds.has(prevMsg.info.id) &&
          extractUserMessageText(prevMsg) === hText
        ) {
          matchedPrevMessageIds.add(prevMsg.info.id)
          break
        }
      }
    }

    return hMsg
  })

  // Identify in-flight optimistic messages in `prev` that backend history does not yet contain
  // (e.g. prompt_async in-flight or history fetched right when prior turn was aborted).
  // These MUST NOT be dropped; otherwise the user's prompt disappears from the UI!
  const inFlightUnmatched = collectInFlightUnmatchedMessages(prev, historyIds, matchedPrevMessageIds)

  if (inFlightUnmatched.length > 0) {
    return [...reconciledHistory, ...inFlightUnmatched]
  }

  return reconciledHistory
}
