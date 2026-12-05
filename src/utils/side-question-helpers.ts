import type { Message, PermissionRule, SendPromptOptions, Session } from '../types/opencode'
import { safeSliceFront, stripDispatchEnvelope } from '../components/chat/quick-jump'

export const PROMOTED_SIDE_QUESTION_SEED_PREFIX = '[Promoted from Side Question'
export const SIDE_QUESTION_TITLE_PREFIX = '[Side Question]'
export const KNOWN_SIDE_QUESTION_IDS_STORAGE_KEY = 'opencode_known_side_question_ids_v1'

interface InFlightForkEntry {
  token: string
  directory?: string
  startedAt: number
}

const inFlightForks: InFlightForkEntry[] = []
const memoryKnownSideQuestionIds = new Set<string>()
const IN_FLIGHT_FORK_TTL_MS = 10_000

export function getKnownSideQuestionSessionIds(): Set<string> {
  const merged = new Set<string>(memoryKnownSideQuestionIds)
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(KNOWN_SIDE_QUESTION_IDS_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === 'string' && id.trim()) merged.add(id)
          }
        }
      }
    }
  } catch {
    // ignore storage read error
  }
  return merged
}

function persistKnownSideQuestionIds(ids: Set<string>): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(KNOWN_SIDE_QUESTION_IDS_STORAGE_KEY, JSON.stringify(Array.from(ids)))
    }
  } catch {
    // ignore storage write error
  }
}

export function markKnownSideQuestionSession(sessionId: string): void {
  if (!sessionId) return
  memoryKnownSideQuestionIds.add(sessionId)
  const ids = getKnownSideQuestionSessionIds()
  ids.add(sessionId)
  persistKnownSideQuestionIds(ids)
}

export function unmarkKnownSideQuestionSession(sessionId: string): void {
  if (!sessionId) return
  memoryKnownSideQuestionIds.delete(sessionId)
  const ids = getKnownSideQuestionSessionIds()
  if (ids.delete(sessionId)) {
    persistKnownSideQuestionIds(ids)
  }
}

export function beginInFlightSideQuestionFork(directory?: string): string {
  const token = `sq_fork_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  inFlightForks.push({ token, directory, startedAt: Date.now() })
  return token
}

export function endInFlightSideQuestionFork(token: string): void {
  for (let i = inFlightForks.length - 1; i >= 0; i--) {
    if (inFlightForks[i].token === token) {
      inFlightForks.splice(i, 1)
    }
  }
}

export function isWithinInFlightSideQuestionFork(directory?: string, now = Date.now()): boolean {
  for (let i = inFlightForks.length - 1; i >= 0; i--) {
    if (now - inFlightForks[i].startedAt > IN_FLIGHT_FORK_TTL_MS) {
      inFlightForks.splice(i, 1)
    }
  }
  if (inFlightForks.length === 0) return false
  if (!directory) return true
  const normTarget = directory.replace(/\\/g, '/').toLowerCase()
  return inFlightForks.some((entry) => {
    if (!entry.directory) return true
    return entry.directory.replace(/\\/g, '/').toLowerCase() === normTarget
  })
}

/**
 * Canonical filter for hiding unpromoted Side Question sessions from left project trees,
 * top main tabs, Quick Search, and Session Board until explicitly promoted.
 */
export function isUnpromotedSideQuestionSession(
  session: Pick<Session, 'id' | 'title' | 'metadata'> | null | undefined,
  extraSideQuestionIds?: ReadonlySet<string>
): boolean {
  if (!session || typeof session !== 'object') return false
  if (session.metadata?.sideQuestion === true) return true
  if (extraSideQuestionIds?.has(session.id)) return true
  if (typeof session.title === 'string' && session.title.startsWith(SIDE_QUESTION_TITLE_PREFIX)) {
    return true
  }
  if (session.metadata?.sideQuestion === false) return false
  return getKnownSideQuestionSessionIds().has(session.id)
}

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
  patch: false,
  apply_patch: false,
  bash: false,
  shell: false,
  execute: false,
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
 * full-capability conversation via `noReply: true`. Uses plain labels so
 * UserMessageBubble renders cleanly without raw Markdown asterisks.
 */
export function buildPromotedSideQuestionSeed(item: {
  question: string
  thought?: string
  answer?: string
}): string {
  const cleanQuestion = String(item.question || '').trim()
  const cleanAnswer = String(item.answer || '').trim()
  const sections: string[] = [
    `${PROMOTED_SIDE_QUESTION_SEED_PREFIX} — Context Preserved & Full Capabilities Unlocked]`,
    `Side Question: ${cleanQuestion}`,
  ]

  if (cleanAnswer) {
    sections.push(`Answer:\n${cleanAnswer}`)
  } else if (item.thought?.trim()) {
    sections.push(`Notes:\n${item.thought.trim()}`)
  }

  return sections.join('\n\n')
}

export function isPromotedSideQuestionSeed(msg?: Message | null): boolean {
  if (!msg || msg.info?.role !== 'user') return false
  const text = (msg.parts || [])
    .filter((p) => p.type === 'text')
    .map((p) => String((p as { text?: unknown }).text || ''))
    .join('\n')
    .trim()
  return text.startsWith(PROMOTED_SIDE_QUESTION_SEED_PREFIX)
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

export interface PromoteSideQuestionTarget {
  id: string
  sessionID: string
  parentSessionId: string
  anchorMessageId?: string
  branchTailMessageId?: string
  question: string
  thought?: string
  answer?: string
}

export interface PromoteSideQuestionDeps {
  getMessages: (sessionID: string, opts?: { fresh?: boolean }) => Promise<Message[]>
  forkSession: (
    sessionID: string,
    options?: { messageID?: string; directory?: string }
  ) => Promise<Session>
  createSession: (params?: {
    title?: string
    agent?: string
    directory?: string
    model?: { id: string; providerID: string; variant?: string }
  }) => Promise<Session>
  updateSession: (
    sessionID: string,
    updates: { title?: string; directory?: string }
  ) => Promise<Session>
  switchSessionAgent: (sessionID: string, agentName: string) => Promise<void>
  switchSessionModel: (
    sessionID: string,
    model: { id: string; providerID: string; variant?: string }
  ) => Promise<void>
  seedPromotedMessage: (
    sessionID: string,
    input: string,
    options?: SendPromptOptions
  ) => Promise<void>
}

/**
 * Forks the parent conversation up to `branchTailMessageId` inclusive (or falls
 * back to `createSession` only when the parent truly has 0 messages or is `__draft__`),
 * unlocks full `build` capabilities + model, and seeds the Side Question Q&A via `noReply`.
 * Propagates `getMessages` / `forkSession` failures so callers preserve the Side Question.
 */
export async function promoteSideQuestionFlow(
  target: PromoteSideQuestionTarget,
  options: {
    directory?: string
    model?: { providerID: string; modelID: string }
  },
  deps: PromoteSideQuestionDeps
): Promise<Session> {
  const promotedTitle = buildPromotedSessionTitle(target.question)
  const targetDir = options.directory || '/home/developer/projects/APISpace'
  const modelRef = options.model
  const hasRealParent = Boolean(target.parentSessionId && target.parentSessionId !== '__draft__')

  let promotedSession: Session | null = null
  if (hasRealParent) {
    const parentMsgs = await deps.getMessages(target.parentSessionId, { fresh: true })
    if (parentMsgs.length > 0) {
      const cutoffId = resolveForkCutoffMessageId(
        parentMsgs,
        target.branchTailMessageId,
        target.anchorMessageId
      )
      promotedSession = await deps.forkSession(target.parentSessionId, {
        messageID: cutoffId,
        directory: targetDir,
      })
    }
  }

  if (!promotedSession) {
    promotedSession = await deps.createSession({
      title: promotedTitle,
      agent: 'build',
      directory: targetDir,
      model: modelRef ? { id: modelRef.modelID, providerID: modelRef.providerID } : undefined,
    })
  }

  const updatedSession = await deps
    .updateSession(promotedSession.id, {
      title: promotedTitle,
      directory: targetDir,
    })
    .catch(() => promotedSession!)

  await deps.switchSessionAgent(promotedSession.id, 'build').catch(() => {})
  if (modelRef) {
    await deps
      .switchSessionModel(promotedSession.id, {
        id: modelRef.modelID,
        providerID: modelRef.providerID,
      })
      .catch(() => {})
  }

  const seedText = buildPromotedSideQuestionSeed({
    question: target.question,
    thought: target.thought,
    answer: target.answer,
  })
  if (seedText.trim()) {
    await deps.seedPromotedMessage(promotedSession.id, seedText, {
      agent: 'build',
      model: modelRef ? { providerID: modelRef.providerID, modelID: modelRef.modelID } : undefined,
    })
    await deps.getMessages(promotedSession.id, { fresh: true }).catch(() => [])
  }

  return {
    ...updatedSession,
    title: promotedTitle,
    agent: 'build',
    model: modelRef
      ? { id: modelRef.modelID, providerID: modelRef.providerID }
      : updatedSession.model,
  }
}

export function buildSideQuestionTabTitle(input: string, fallback = 'Side Question'): string {
  const cleaned = String(input || '')
    .replace(/^\[Side Question\]\s*/i, '')
    .replace(/^\/btw\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return cleaned.length > 36 ? `${safeSliceFront(cleaned, 36).trimEnd()}...` : cleaned
}

export function buildSideQuestionSessionTitle(input: string): string {
  return `${SIDE_QUESTION_TITLE_PREFIX} ${buildSideQuestionTabTitle(input)}`
}

/**
 * Antigravity v2.32.0+ soft-constraint AI system instruction adapted for OpenCode Companion.
 * Keeps all tools/capabilities unlocked if explicitly requested, while informing the model
 * that it is answering a forked Side Question whose results do not auto-write to Main.
 */
export function buildAntigravitySideQuestionSystemPrompt(ctx: {
  parentSessionId?: string
  parentTitle?: string
  anchorMessagePreview?: string
}): string {
  const hasRealParent = Boolean(ctx.parentSessionId && ctx.parentSessionId !== '__draft__')
  const parentLabel = ctx.parentTitle?.trim()
    ? `"${ctx.parentTitle.trim()}" (${ctx.parentSessionId})`
    : hasRealParent
    ? `session ${ctx.parentSessionId}`
    : 'a new conversation'
  const anchorLine = ctx.anchorMessagePreview?.trim()
    ? `\n- Branched from message: "${ctx.anchorMessagePreview.trim()}"`
    : ''

  return [
    `[Side Question (/btw) Context]`,
    `You are answering a Side Question — an independent side conversation forked from main conversation ${parentLabel}.${anchorLine}`,
    `- You share the same codebase, files, tools, model, and conversation history up to the fork point as the main conversation.`,
    `- Your messages, tool outputs, and changes in this Side Question are isolated and will NOT automatically be written back to the main conversation.`,
    `- By default, act like an Antigravity side question (soft read-only preference): answer clearly and concisely using read, search, or external context, and avoid editing files, changing workspace/external state, or spawning subagents/background tasks UNLESS the user explicitly asks you to do so inside this side thread.`,
  ].join('\n')
}

export function formatSideQuestionSendToMainDraft(tabTitle: string, answerText: string): string {
  const cleanTitle = buildSideQuestionTabTitle(tabTitle, 'Side Question')
  const body = String(answerText || '').trim()
  if (!body) return ''
  return `[From Side Question: ${cleanTitle}]\n${body}\n\n`
}

export function formatSideQuestionInjectToMainContext(tabTitle: string, answerText: string): string {
  const cleanTitle = buildSideQuestionTabTitle(tabTitle, 'Side Question')
  const body = String(answerText || '').trim()
  if (!body) return ''
  return `[Side Question Context Note — "${cleanTitle}"]\nThe following finding was brought over from a forked Side Question for context (no automatic AI reply was triggered):\n\n${body}`
}

export interface InPlacePromoteSideQuestionDeps {
  updateSession: (
    sessionID: string,
    updates: {
      title?: string
      directory?: string
      metadata?: Record<string, unknown>
    }
  ) => Promise<Session>
  switchSessionAgent: (sessionID: string, agentName: string) => Promise<void>
}

/**
 * Promotes an already-forked Antigravity Side Question session in place so its full
 * conversation history stays intact while becoming a first-class conversation in the left list.
 */
export async function promoteSideQuestionInPlaceFlow(
  target: {
    sessionId: string
    title: string
    directory?: string
    existingMetadata?: Record<string, unknown>
  },
  deps: InPlacePromoteSideQuestionDeps
): Promise<Session> {
  unmarkKnownSideQuestionSession(target.sessionId)
  const promotedTitle = buildPromotedSessionTitle(target.title)
  const nextMetadata: Record<string, unknown> = {
    ...(target.existingMetadata || {}),
    sideQuestion: false,
    promotedAt: Date.now(),
  }

  const updated = await deps.updateSession(target.sessionId, {
    title: promotedTitle,
    directory: target.directory,
    metadata: nextMetadata,
  })
  await deps.switchSessionAgent(target.sessionId, 'build').catch(() => {})

  return {
    ...updated,
    title: promotedTitle,
    agent: updated.agent || 'build',
    metadata: nextMetadata,
  }
}
