// Extracted async sync/probe/reconnect helpers for useChatStream so the hook
// stays concise and focused on React state wiring.

import type { FilePart, Message, PromptAttachment, SessionStatusPayload, TextPart } from '../types/opencode'
import { api, getDaemonApiMode } from '../services/api'
import { isRunningStatus } from '../utils/session-run-state'
import { reconcileHistoryWithOptimistic } from '../utils/prompt-parts'
import { collectRetryDeletionIds, messageProgressSignature } from './chat-stream-reducers'
import { classifyEmptyIdleFuse, inspectCurrentTurnRecovery } from './empty-idle-fuse'
import { GO_ON_TEXT } from './go-on-fuse'
import { maybeCommitGitCheckpoint } from '../utils/maybe-git-checkpoint'
import { RevertApiError, sealRevertTurn } from '../services/revert-api'
import { markSystemAbort } from './stop-registry'

export interface SyncProbeContext {
  readonly activeId: string
  readonly activeDir?: string
  readonly probeEpoch: number
  readonly isCurrent: () => boolean
  readonly getMessages: () => Message[]
  readonly applyMessages: (next: Message[]) => void
  readonly commitStatus: (status: SessionStatusPayload) => void
  readonly onSseContent: () => void
  readonly reconcileIdle: (activeId: string, opts: { markCleanWhenWasBusy: boolean }) => void
}

/** Reconciles transcript & status immediately after RealtimeHub reconnects (Bug 2E). */
export async function runReconnectSync(
  ctx: SyncProbeContext & { readonly wasBusy: () => boolean }
): Promise<void> {
  const [status, freshHistory] = await Promise.all([
    api.getSessionStatus(ctx.activeId, ctx.activeDir),
    api.getMessages(ctx.activeId, { fresh: true }).catch(() => null),
  ])
  if (!ctx.isCurrent()) return
  if (freshHistory) {
    ctx.applyMessages(reconcileHistoryWithOptimistic(freshHistory, ctx.getMessages()))
  }
  if (status) {
    const busyBefore = ctx.wasBusy()
    ctx.commitStatus(status)
    if (!isRunningStatus(status) && busyBefore) {
      ctx.reconcileIdle(ctx.activeId, { markCleanWhenWasBusy: true })
    }
  }
}

/** Non-destructive 5s desync probe (Bug 2E): heals dropped SSE frames without aborting. */
export async function runFastSyncProbe(
  ctx: SyncProbeContext & { readonly lastSendTimestamp: () => number }
): Promise<void> {
  const [status, freshHistory] = await Promise.all([
    api.getSessionStatus(ctx.activeId, ctx.activeDir),
    api.getMessages(ctx.activeId, { fresh: true }).catch(() => null),
  ])
  if (!ctx.isCurrent()) return
  if (freshHistory) {
    const prevSig = messageProgressSignature(ctx.getMessages())
    const nextSig = messageProgressSignature(freshHistory)
    if (nextSig !== prevSig) {
      ctx.applyMessages(reconcileHistoryWithOptimistic(freshHistory, ctx.getMessages()))
      ctx.onSseContent()
    }
  }
  if (status && !isRunningStatus(status)) {
    const isRecentSend = Date.now() - ctx.lastSendTimestamp() < 2500
    if (!isRecentSend) {
      ctx.commitStatus(status)
      ctx.reconcileIdle(ctx.activeId, { markCleanWhenWasBusy: true })
    }
  }
}

/** Full >=90s silence stall check: aborts genuine backend hangs after 2 consecutive stalls. */
export async function runStallSilenceCheck(
  ctx: SyncProbeContext & {
    readonly askedAt: number
    readonly getLastActivityAt: () => number
    readonly setLastActivityAt: (ts: number) => void
    readonly getStallCount: () => number
    readonly setStallCount: (n: number) => void
  }
): Promise<void> {
  const [status, freshHistory] = await Promise.all([
    api.getSessionStatus(ctx.activeId, ctx.activeDir),
    api.getMessages(ctx.activeId, { fresh: true }).catch(() => null),
  ])
  if (!status || !ctx.isCurrent()) return
  if (ctx.getLastActivityAt() !== ctx.askedAt) return

  ctx.commitStatus(status)
  if (!isRunningStatus(status)) {
    ctx.setStallCount(0)
    ctx.reconcileIdle(ctx.activeId, { markCleanWhenWasBusy: true })
    return
  }

  const prevSig = messageProgressSignature(ctx.getMessages())
  const nextSig = freshHistory ? messageProgressSignature(freshHistory) : prevSig
  if (freshHistory && nextSig !== prevSig) {
    ctx.applyMessages(reconcileHistoryWithOptimistic(freshHistory, ctx.getMessages()))
    ctx.setStallCount(0)
    ctx.setLastActivityAt(Date.now())
    ctx.onSseContent()
    return
  }

  const checkMsgs = freshHistory || ctx.getMessages()
  const lastMsg = checkMsgs[checkMsgs.length - 1]
  const toolRunning =
    lastMsg?.info.role === 'assistant' &&
    lastMsg.parts.some((p) => p.type === 'tool' && (p as any).state?.status === 'running')
  if (toolRunning || status.type === 'retry') {
    ctx.setStallCount(0)
    ctx.setLastActivityAt(Date.now())
    return
  }

  const nextCount = ctx.getStallCount() + 1
  ctx.setStallCount(nextCount)
  if (nextCount >= 2) {
    ctx.setStallCount(0)
    ctx.setLastActivityAt(Date.now())
    markSystemAbort(ctx.activeId)
    void api
      .abortSession(ctx.activeId)
      .catch(() => {})
      .finally(() => {
        if (!ctx.isCurrent()) return
        ctx.commitStatus({ type: 'idle' })
        ctx.reconcileIdle(ctx.activeId, { markCleanWhenWasBusy: true })
      })
    return
  }
  ctx.setLastActivityAt(Date.now())
}

/**
 * Cleans up an empty failed turn on the daemon (V2 stage revert / V1 message delete)
 * and extracts the original user prompt text + attachments ready for resend.
 */
export async function prepareEmptyTurnRetry(
  sessionId: string,
  msgs: readonly Message[],
  lastUserIndex: number
): Promise<{
  readonly allRemovedIds: Set<string>
  readonly text: string
  readonly attachments: PromptAttachment[]
  readonly agent?: string
  readonly model?: { providerID: string; modelID: string }
}> {
  const lastUserMsg = msgs[lastUserIndex]
  await api.abortSession(sessionId).catch(() => {})

  const freshHistory = await api.getMessages(sessionId, { fresh: true }).catch(() => null)
  const { assistantIdsToDelete, userIdsToDelete, allRemovedIds } = collectRetryDeletionIds(
    msgs,
    lastUserIndex,
    freshHistory
  )

  if (getDaemonApiMode() === 'v2') {
    await api.revertSession(sessionId, lastUserMsg.info.id, { files: false }).catch(() => {})
  } else {
    for (const aId of assistantIdsToDelete) {
      try {
        await api.deleteMessage(sessionId, aId)
      } catch (err) {
        console.warn(`[Retry] Failed to delete assistant message ${aId}:`, err)
      }
    }
    for (const uId of userIdsToDelete) {
      try {
        await api.deleteMessage(sessionId, uId)
      } catch (err) {
        console.warn(`[Retry] Failed to delete user message ${uId}:`, err)
      }
    }
  }

  const textParts = lastUserMsg.parts.filter((p) => p.type === 'text') as TextPart[]
  const fileParts = lastUserMsg.parts.filter((p) => p.type === 'file') as FilePart[]
  const text = textParts.map((p) => p.text).join('\n')
  const attachments: PromptAttachment[] = fileParts.map((f) => ({
    id: f.id,
    name: f.filename,
    mime: f.mime,
    url: f.url,
  }))

  return {
    allRemovedIds,
    text,
    attachments,
    agent: lastUserMsg.info.agent,
    model: lastUserMsg.info.model
      ? {
          providerID: lastUserMsg.info.model.providerID,
          modelID: lastUserMsg.info.model.modelID,
        }
      : undefined,
  }
}

/**
 * Seals the host revert turn and triggers git checkpoint + clean turn-end notification
 * once per assistant completion.
 */
export function runCleanIdleTurnEffects(input: {
  readonly activeId: string
  readonly targetMsgs: Message[]
  readonly mergedOpts: {
    commitCheckpointOnCleanAssistant?: boolean
    markCleanWhenWasBusy?: boolean
  }
  readonly precomputedFuseKind?: string
  readonly lastCleanTurnMsgIdRef: { current: string | null }
  readonly noteTurnEnd: (kind: 'clean' | 'error' | 'user') => void
}): void {
  const { activeId, targetMsgs, mergedOpts, precomputedFuseKind, lastCleanTurnMsgIdRef, noteTurnEnd } = input
  const latest = targetMsgs[targetMsgs.length - 1]
  const turnMsgId = latest?.info.id || '__empty__'
  const turnInfo = inspectCurrentTurnRecovery(targetMsgs, GO_ON_TEXT)
  const fallbackUserTurn = [...targetMsgs].reverse().find((message) => message.info.role === 'user')
  const userTurn = turnInfo.rootUserMessage || fallbackUserTurn

  if (userTurn && lastCleanTurnMsgIdRef.current !== turnMsgId) {
    void sealRevertTurn({
      sessionId: activeId,
      userMessageId: userTurn.info.id,
      since: userTurn.info.time.created,
      until: Date.now(),
    })
      .then(() => {
        window.dispatchEvent(
          new CustomEvent('opencode-revert-turn-sealed', { detail: { sessionId: activeId } })
        )
      })
      .catch((error) => {
        if (error instanceof RevertApiError && error.code === 'NO_RECORD_FOR_TURN') return
        console.warn('[Revert:Seal]', error instanceof Error ? error.message : 'STORE_FAILURE')
      })
  }

  if (mergedOpts.commitCheckpointOnCleanAssistant) {
    const fuseKind =
      precomputedFuseKind ?? classifyEmptyIdleFuse({ lastMessage: latest, userAborted: false }).kind
    if (fuseKind === 'none' && latest?.info.role === 'assistant' && !latest.info.error) {
      if (lastCleanTurnMsgIdRef.current !== turnMsgId) {
        lastCleanTurnMsgIdRef.current = turnMsgId
        void maybeCommitGitCheckpoint(activeId, targetMsgs)
        noteTurnEnd('clean')
      }
    }
  } else if (mergedOpts.markCleanWhenWasBusy) {
    if (lastCleanTurnMsgIdRef.current !== turnMsgId) {
      lastCleanTurnMsgIdRef.current = turnMsgId
      noteTurnEnd('clean')
    }
  }
}
