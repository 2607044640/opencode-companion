import { useState, useCallback, useRef, type MutableRefObject } from 'react'
import type { Message, Session, SessionStatusPayload } from '../types/opencode'
import { api } from '../services/api'
import {
  applyRevertPlan,
  previewRevert,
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
  loadSessionData: (id: string) => Promise<void>
  onSessionUpdate?: (sessionId: string, patch: Partial<Session>) => void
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
}: UseChatRevertDeps) {
  const [reverting, setReverting] = useState<boolean>(false)
  const operationsRef = useRef(new Map<string, { revertId: string; sessionIds: string[] }>())

  const revertToMessage = useCallback(
    async (
      messageId: string,
      options?: RevertRequestOptions
    ) => {
      if (!sessionId) {
        return { ok: false, error: 'INVALID_REQUEST', code: 'INVALID_REQUEST' }
      }
      clearAutoRecoveryTimer()
      setAutoRecoveryState(null)
      commitTerminalError(false)
      revertingRef.current = true
      setReverting(true)

      if (sessionBusyRef.current || isRunningStatus(sessionStatusRef.current)) {
        console.log('[Revert:Hook] Active prompt/retry in flight during revert, aborting session first:', sessionId)
        userAbortedRef.current = true
        markUserStop(sessionId)
        try {
          await api.abortSession(sessionId)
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
            onSessionUpdate?.(sessionId, { revert: updated.revert || { messageID: messageId } })
            await loadSessionData(sessionId)
            return { ok: true, session: updated }
          } catch {
            return { ok: false, error: 'CONVERSATION_FAILED', code: 'CONVERSATION_FAILED' }
          }
        }

        if (!options?.planId || !options.sessionIds?.length || typeof options.since !== 'number' || !Number.isFinite(options.since)) {
          return { ok: false, error: 'PREVIEW_REQUIRED', code: 'PREVIEW_REQUIRED' }
        }

        const since = options.since
        const freshPlan = await previewRevert(sessionId, since)
        const expectedIds = [...options.sessionIds].sort()
        const actualIds = [...freshPlan.sessionIds].sort()
        if (freshPlan.planId !== options.planId || expectedIds.length !== actualIds.length ||
            expectedIds.some((id, index) => id !== actualIds[index])) {
          return { ok: false, error: 'PLAN_STALE', code: 'PLAN_STALE' }
        }

        let applied
        try {
          applied = await applyRevertPlan({ planId: options.planId, sessionIds: options.sessionIds, since }, options.onConflict || 'abort')
        } catch (error) {
          const code = error instanceof RevertApiError ? error.code : 'REVERT_FAILED'
          return { ok: false, error: code, code, recoveryAvailable: true }
        }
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
        if (mode === 'code_only') return { ok: true, revertId: applied.revertId }

        try {
          const updated = await api.revertSession(sessionId, messageId, { files: false, partID: options?.partID })
          onSessionUpdate?.(sessionId, { revert: updated.revert || { messageID: messageId } })
          await loadSessionData(sessionId)
          return { ok: true, session: updated, revertId: applied.revertId }
        } catch {
          return {
            ok: false,
            error: 'CONVERSATION_FAILED_AFTER_FILES',
            code: 'CONVERSATION_FAILED_AFTER_FILES',
            recoveryAvailable: true,
            revertId: applied.revertId,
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
      revertingRef.current = true
      setReverting(true)
      if (sessionBusyRef.current || isRunningStatus(sessionStatusRef.current)) {
        try {
          userAbortedRef.current = true
          markUserStop(sessionId)
          await api.abortSession(sessionId)
          sessionBusyRef.current = false
          commitSessionStatus({ type: 'idle' })
          setError(null)
        } catch {
          revertingRef.current = false
          setReverting(false)
          return { ok: false, error: 'ABORT_FAILED', code: 'ABORT_FAILED' }
        }
      }
      try {
      {
        try {
          const operation = operationsRef.current.get(sessionId)
          const redo = await redoRevert(options?.sessionIds || operation?.sessionIds || await resolveRevertScope(sessionId),
            options?.onConflict || 'abort', options?.revertId ?? operation?.revertId)
          if (!redo.ok) return { ...redo, error: redo.code || 'REDO_FAILED' }
          operationsRef.current.delete(sessionId)
        } catch (err) {
          if (!(err instanceof RevertApiError) || err.code !== 'NO_RECORD_FOR_TURN' ||
              options?.revertId !== undefined || operationsRef.current.has(sessionId)) {
            const code = err instanceof RevertApiError ? err.code : 'REDO_FAILED'
            return { ok: false, error: code, code }
          }
        }
      }
       if (options?.filesOnly) {
         await loadSessionData(sessionId)
         return { ok: true }
       }
       const updatedSession = await api.unrevertSession(sessionId)
      onSessionUpdate?.(sessionId, { revert: undefined })
      await loadSessionData(sessionId)
      return { ok: true, session: updatedSession }
    } catch (err) {
      console.error('Failed to unrevert session:', err)
      const code = err instanceof RevertApiError ? err.code : 'REVERT_FAILED'
      return { ok: false, error: code, code }
    } finally {
      revertingRef.current = false
      setReverting(false)
    }
  }, [sessionId, loadSessionData, onSessionUpdate, clearAutoRecoveryTimer, revertingRef])

  return {
    reverting,
    revertToMessage,
    unrevert,
  }
}
