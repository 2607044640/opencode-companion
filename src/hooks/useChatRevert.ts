import { useState, useCallback, useRef, type MutableRefObject } from 'react'
import type { Message, Session, SessionStatusPayload } from '../types/opencode'
import { api } from '../services/api'
import {
  applyRevertPlan,
  redoRevert,
  resolveRevertScope,
  RevertApiError,
  type RevertRequestOptions,
} from '../services/revert-api'
import { isRunningStatus } from '../utils/session-run-state'
import type { AutoRecoveryState } from './useChatStream'
import { markUserStop } from './stop-registry'

export interface UseChatRevertDeps {
  sessionId: string | null
  sessionDir?: string
  messagesRef: MutableRefObject<Message[]>
  sessionBusyRef: MutableRefObject<boolean>
  sessionStatusRef: MutableRefObject<SessionStatusPayload>
  userAbortedRef: MutableRefObject<boolean>
  revertingRef: MutableRefObject<boolean>
  clearAutoRecoveryTimer: () => void
  setAutoRecoveryState: (val: AutoRecoveryState | null) => void
  commitTerminalError: (val: boolean) => void
  commitSessionStatus: (next: SessionStatusPayload, known?: boolean) => void
  setError: (err: string | null) => void
  loadSessionData: (id: string, opts?: { fresh?: boolean; preserveIdle?: boolean }) => Promise<void>
  onSessionUpdate?: (sessionId: string, patch: Partial<Session>) => void
  onRevertBoundaryChange?: (boundaryMessageId: string | null) => void
  onUnrevertStart?: () => void
  onUnrevertEnd?: () => void
  invalidatePendingLoads?: () => void
  clearPendingOptimisticId?: () => void
}

export function useChatRevert({
  sessionId,
  sessionBusyRef,
  sessionStatusRef,
  userAbortedRef,
  revertingRef,
  clearAutoRecoveryTimer,
  setAutoRecoveryState,
  commitTerminalError,
  commitSessionStatus,
  setError,
  loadSessionData,
  onSessionUpdate,
  onRevertBoundaryChange,
  onUnrevertStart,
  onUnrevertEnd,
  invalidatePendingLoads,
  clearPendingOptimisticId,
}: UseChatRevertDeps) {
  const [reverting, setReverting] = useState<boolean>(false)
  const operationsRef = useRef(new Map<string, { revertId: string; sessionIds: string[] }>())

  const revertToMessage = useCallback(
    async (
      messageId: string,
      options?: RevertRequestOptions
    ) => {
      if (!sessionId || !messageId) {
        return { ok: false, error: 'INVALID_REQUEST', code: 'INVALID_REQUEST' }
      }
      clearAutoRecoveryTimer()
      setAutoRecoveryState(null)
      commitTerminalError(false)
      invalidatePendingLoads?.()
      revertingRef.current = true
      setReverting(true)

      let didAbort = false
      if (sessionBusyRef.current || isRunningStatus(sessionStatusRef.current)) {
        console.log('[Revert:Hook] Active prompt/retry in flight during revert, aborting session first:', sessionId)
        userAbortedRef.current = true
        markUserStop(sessionId)
        try {
          await api.abortSession(sessionId)
          didAbort = true
        } catch {
          revertingRef.current = false
          setReverting(false)
          return { ok: false, error: 'ABORT_FAILED', code: 'ABORT_FAILED' }
        }
        sessionBusyRef.current = false
        commitSessionStatus({ type: 'idle' })
        setError(null)
      }

      try {
        const mode = options?.mode || 'both'
        if (mode === 'summarize') {
          await api.summarizeSession(sessionId)
          await loadSessionData(sessionId)
          return { ok: true }
        }

        if (mode === 'conversation_only') {
          try {
            const updated = await api.revertSession(sessionId, messageId, { files: false, partID: options?.partID })
            const nextRevert = updated.revert || { messageID: messageId }
            clearPendingOptimisticId?.()
            onRevertBoundaryChange?.(nextRevert.messageID)
            onSessionUpdate?.(sessionId, { revert: nextRevert })
            await loadSessionData(sessionId, { fresh: true, preserveIdle: didAbort })
            return { ok: true, session: updated }
          } catch (convErr) {
            console.error('[Revert:Hook] conversation_only revert failed:', convErr)
            return { ok: false, error: 'CONVERSATION_FAILED', code: 'CONVERSATION_FAILED' }
          }
        }

        if (!options?.planId || !options.sessionIds?.length || typeof options.since !== 'number' || !Number.isFinite(options.since)) {
          return { ok: false, error: 'PREVIEW_REQUIRED', code: 'PREVIEW_REQUIRED' }
        }

        let revertId: string | undefined
        if (options.planId !== 'noop') {
          const since = options.since
          let applied
          try {
            applied = await applyRevertPlan({ planId: options.planId, sessionIds: options.sessionIds, since }, options.onConflict || 'abort')
          } catch (error) {
            const code = error instanceof RevertApiError ? error.code : 'REVERT_FAILED'
            return { ok: false, error: code, code, recoveryAvailable: true }
          }
          revertId = applied.revertId
          if (applied.revertId) operationsRef.current.set(sessionId, {
            revertId: applied.revertId,
            sessionIds: [...options.sessionIds],
          })
          if (!applied.ok) {
            return {
              ...applied,
              error: applied.code || 'APPLY_FAILED',
              ...(applied.revertId ? { recoveryAvailable: true } : {}),
            }
          }
        }
        if (mode === 'code_only') return { ok: true, ...(revertId ? { revertId } : {}) }

        try {
          const updated = await api.revertSession(sessionId, messageId, { files: false, partID: options?.partID })
          const nextRevert = updated.revert || { messageID: messageId }
          clearPendingOptimisticId?.()
          onRevertBoundaryChange?.(nextRevert.messageID)
          onSessionUpdate?.(sessionId, { revert: nextRevert })
          await loadSessionData(sessionId, { fresh: true, preserveIdle: didAbort })
          return { ok: true, session: updated, ...(revertId ? { revertId } : {}) }
        } catch (convErr) {
          console.error('[Revert:Hook] conversation revert failed after file rollback:', convErr)
          return {
            ok: false,
            error: 'CONVERSATION_FAILED_AFTER_FILES',
            code: 'CONVERSATION_FAILED_AFTER_FILES',
            recoveryAvailable: Boolean(revertId),
            ...(revertId ? { revertId } : {}),
          }
        }
      } catch (err) {
        const code = err instanceof RevertApiError ? err.code : 'REVERT_FAILED'
        return { ok: false, error: code, code }
      } finally {
        revertingRef.current = false
        setReverting(false)
      }
    },
    [
      sessionId,
      loadSessionData,
      onSessionUpdate,
      clearAutoRecoveryTimer,
      commitSessionStatus,
      commitTerminalError,
      invalidatePendingLoads,
      clearPendingOptimisticId,
      onRevertBoundaryChange,
      revertingRef,
      sessionBusyRef,
      sessionStatusRef,
      setAutoRecoveryState,
      setError,
      userAbortedRef,
    ]
  )

  const unrevert = useCallback(async (options?: Pick<RevertRequestOptions, 'revertId' | 'sessionIds' | 'onConflict'> & { filesOnly?: boolean }) => {
      if (!sessionId) return { ok: false, error: 'INVALID_REQUEST', code: 'INVALID_REQUEST' }
      clearAutoRecoveryTimer()
      invalidatePendingLoads?.()
      onUnrevertStart?.()
      revertingRef.current = true
      setReverting(true)
      let didAbort = false
      if (sessionBusyRef.current || isRunningStatus(sessionStatusRef.current)) {
        try {
          userAbortedRef.current = true
          markUserStop(sessionId)
          await api.abortSession(sessionId)
          didAbort = true
          sessionBusyRef.current = false
          commitSessionStatus({ type: 'idle' })
          setError(null)
        } catch {
          onUnrevertEnd?.()
          revertingRef.current = false
          setReverting(false)
          return { ok: false, error: 'ABORT_FAILED', code: 'ABORT_FAILED' }
        }
      }
      try {
        try {
          const operation = operationsRef.current.get(sessionId)
          const redo = await redoRevert(options?.sessionIds || operation?.sessionIds || await resolveRevertScope(sessionId),
            options?.onConflict || 'abort', options?.revertId ?? operation?.revertId)
          if (!redo.ok) {
            if (options?.filesOnly || options?.revertId !== undefined || operation) {
              return { ...redo, error: redo.code || 'REDO_FAILED' }
            }
          } else {
            operationsRef.current.delete(sessionId)
          }
        } catch (err) {
          const code = err instanceof RevertApiError ? err.code : 'REDO_FAILED'
          const allowConversationUnrevert =
            !options?.filesOnly &&
            options?.revertId === undefined &&
            !operationsRef.current.has(sessionId) &&
            (code === 'NO_RECORD_FOR_TURN' || code === 'CONFLICT')
          if (!allowConversationUnrevert) {
            return { ok: false, error: code, code }
          }
        }
       if (options?.filesOnly) {
         await loadSessionData(sessionId, { fresh: true, preserveIdle: didAbort })
         return { ok: true }
       }
       const updatedSession = await api.unrevertSession(sessionId)
      onRevertBoundaryChange?.(null)
      onSessionUpdate?.(sessionId, { revert: undefined })
      await loadSessionData(sessionId, { fresh: true, preserveIdle: didAbort })
      return { ok: true, session: updatedSession }
    } catch (err) {
      console.error('Failed to unrevert session:', err)
      const code = err instanceof RevertApiError ? err.code : 'REVERT_FAILED'
      return { ok: false, error: code, code }
    } finally {
      onUnrevertEnd?.()
      revertingRef.current = false
      setReverting(false)
    }
  }, [
    sessionId,
    loadSessionData,
    onSessionUpdate,
    onRevertBoundaryChange,
    onUnrevertStart,
    onUnrevertEnd,
    invalidatePendingLoads,
    clearAutoRecoveryTimer,
    commitSessionStatus,
    sessionBusyRef,
    sessionStatusRef,
    setError,
    userAbortedRef,
    revertingRef,
  ])

  return {
    reverting,
    revertToMessage,
    unrevert,
  }
}
