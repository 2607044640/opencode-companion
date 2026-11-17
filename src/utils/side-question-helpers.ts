import type { Message, PermissionRule } from '../types/opencode'
import { safeSliceFront, stripDispatchEnvelope } from '../components/chat/quick-jump'

export interface SideQuestionAnchor {
  anchorMessageId?: string
  anchorMessagePreview?: string
  branchTailMessageId?: string
}

/**
 * Permission ruleset applied to unpromoted Side Question shadow sessions so
 * file mutations, shell commands, subagent spawns, and interactive prompts
 * are blocked at the daemon boundary before promotion.
 */
export const SIDE_QUESTION_PERMISSION_RULES: readonly PermissionRule[] = [
  { permission: 'edit', pattern: '*', action: 'deny' },
  { permission: 'write', pattern: '*', action: 'deny' },
  { permission: 'apply_patch', pattern: '*', action: 'deny' },
  { permission: 'bash', pattern: '*', action: 'deny' },
  { permission: 'task', pattern: '*', action: 'deny' },
  { permission: 'todowrite', pattern: '*', action: 'deny' },
  { permission: 'question', pattern: '*', action: 'deny' },
  { permission: 'external_directory', pattern: '*', action: 'deny' },
] as const

/**
 * Tool override map passed on Side Question prompt_async calls so mutating
 * tools are hidden from the model's callable tool schema while read-only
 * inspection remains available.
 */
export const SIDE_QUESTION_DISABLED_TOOLS: Readonly<Record<string, boolean>> = {
  edit: false,
  write: false,
  apply_patch: false,
  bash: false,
  task: false,
  todowrite: false,
  question: false,
  router_set: false,
} as const

function extractMessagePlainText(msg: Message): string {
  const raw = (msg.parts || [])
    .filter((p) => p.type === 'text')
    .map((p) => String((p as { text?: unknown }).text || ''))
    .join('\n')
    .trim()
  if (!raw) return ''
  return msg.info?.role === 'user' ? stripDispatchEnvelope(raw) : raw
}

/**
 * Extracts the origin message anchor ("Started from ...") and the exact tail
 * message ID at branch time for deterministic post-promote forking.
 */
export function extractSideQuestionAnchor(messages?: Message[]): SideQuestionAnchor {
  if (!messages || messages.length === 0) {
    return {
      anchorMessageId: undefined,
      anchorMessagePreview: undefined,
      branchTailMessageId: undefined,
    }
  }

  const branchTailMessageId = messages[messages.length - 1]?.info?.id

  let anchorMsg: Message | undefined
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.info?.role === 'user') {
      anchorMsg = messages[i]
      break
    }
  }
  if (!anchorMsg) {
    anchorMsg = messages[messages.length - 1]
  }

  const anchorMessageId = anchorMsg?.info?.id
  const plainText = anchorMsg ? extractMessagePlainText(anchorMsg) : ''
  const singleLine = plainText.replace(/\s+/g, ' ').trim()

  let anchorMessagePreview: string | undefined
  if (singleLine) {
    anchorMessagePreview =
      singleLine.length > 96 ? `${safeSliceFront(singleLine, 95)}…` : singleLine
  } else if (anchorMsg?.parts?.some((p) => p.type === 'file')) {
    anchorMessagePreview = '[Attachment]'
  }

  return {
    anchorMessageId,
    anchorMessagePreview,
    branchTailMessageId,
  }
}

/**
 * OpenCode daemon POST /session/{id}/fork with `{ messageID }` copies messages
 * strictly BEFORE `messageID` (`< messageID`). To include the branch tail turn
 * inclusively, pass the next message ID after it, or omit `messageID` if the
 * branch tail is still the last message in the parent session.
 */
export function resolveForkCutoffMessageId(
  parentMessages: Message[],
  branchTailMessageId?: string,
  anchorMessageId?: string
): string | undefined {
  if (!parentMessages || parentMessages.length === 0) return undefined

  if (branchTailMessageId) {
    const tailIdx = parentMessages.findIndex((m) => m.info?.id === branchTailMessageId)
    if (tailIdx >= 0) {
      return tailIdx + 1 < parentMessages.length
        ? parentMessages[tailIdx + 1]?.info?.id
        : undefined
    }
  }

  if (anchorMessageId) {
    const anchorIdx = parentMessages.findIndex((m) => m.info?.id === anchorMessageId)
    if (anchorIdx >= 0) {
      let endIdx = anchorIdx
      while (
        endIdx + 1 < parentMessages.length &&
        parentMessages[endIdx + 1]?.info?.role !== 'user'
      ) {
        endIdx += 1
      }
      return endIdx + 1 < parentMessages.length
        ? parentMessages[endIdx + 1]?.info?.id
        : undefined
    }
  }

  return undefined
}

/**
 * Formats the Side Question prompt with recent read-only conversation context
 * and an explicit non-editing directive.
 */
export function buildSideQuestionPrompt(question: string, contextMessages?: Message[]): string {
  let contextBlock = ''
  if (contextMessages && contextMessages.length > 0) {
    const recent = contextMessages.slice(-8)
    const textParts = recent
      .map((m) => {
        const role = m.info.role === 'user' ? 'User' : 'Assistant'
        const txt = extractMessagePlainText(m)
        return txt ? `${role}: ${txt.slice(0, 1200)}` : ''
      })
      .filter(Boolean)

    if (textParts.length > 0) {
      contextBlock = `\n\n[Active Conversation Context (Read-only reference)]:\n${textParts.join(
        '\n\n'
      )}\n[End of Context]\n`
    }
  }

  return `[Side Question - Read-only Q&A mode: do NOT modify files, run mutating shell commands, or start tasks. Answer concisely and directly without interrupting the user's main task.]${contextBlock}\nQuestion: ${question}`
}

/**
 * Formats the promoted Side Question Q&A record seeded into a freshly forked
 * full-capability conversation via `noReply: true`.
 */
export function buildPromotedSideQuestionSeed(item: {
  question: string
  thought?: string
  answer?: string
}): string {
  const cleanQuestion = String(item.question || '').trim()
  const cleanAnswer = String(item.answer || '').trim()
  const sections: string[] = [
    '[Promoted from Side Question — Context Preserved & Full Capabilities Unlocked]',
    `**Side Question**: ${cleanQuestion}`,
  ]

  if (cleanAnswer) {
    sections.push(`**Side Question Answer**:\n${cleanAnswer}`)
  } else if (item.thought?.trim()) {
    sections.push(`**Side Question Notes**:\n${item.thought.trim()}`)
  }

  return sections.join('\n\n')
}

/**
 * Produces a clean promoted conversation title free of `[Side Question]` or `/btw`
 * prefixes so the session appears as a first-class conversation in the sidebar.
 */
export function buildPromotedSessionTitle(question: string): string {
  const cleaned = String(question || '')
    .replace(/^\[Side Question\]\s*/i, '')
    .replace(/^\/btw\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) return 'Promoted Side Question'
  return cleaned.length > 44 ? `${safeSliceFront(cleaned, 44).trimEnd()}...` : cleaned
}
