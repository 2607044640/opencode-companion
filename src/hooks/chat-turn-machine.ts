// Pure ChatTurnMachine: deterministic phase transitions, fast desync probing,
// deferred-idle capture, and reconnect reconciliation decisions for useChatStream.

import type { Message, SessionStatusPayload } from '../types/opencode'
import { isRunningStatus } from '../utils/session-run-state'
import { GO_ON_SILENCE_MS } from './go-on-fuse'

export type ChatTurnPhase = 'idle' | 'sending' | 'streaming' | 'reconciling' | 'error'

/**
 * If a turn is active (sending/streaming) and zero SSE delta/part/message events
 * have arrived within 5s, perform a lightweight non-destructive sync probe
 * (GET /api/session/active + /message) so a dropped SSE frame never leaves the UI
 * frozen waiting for F5.
 */
export const FAST_DESYNC_PROBE_MS = 5_000

/** Minimum spacing between consecutive non-destructive sync probes while busy. */
export const FAST_DESYNC_PROBE_COOLDOWN_MS = 5_000

export interface ChatTurnState {
  readonly phase: ChatTurnPhase
  readonly sending: boolean
  readonly deferredIdleWhileSending: boolean
  readonly lastSseContentAt: number
  readonly lastSyncProbeAt: number
  readonly lastSendAt: number
}

export function createInitialChatTurnState(): ChatTurnState {
  return {
    phase: 'idle',
    sending: false,
    deferredIdleWhileSending: false,
    lastSseContentAt: 0,
    lastSyncProbeAt: 0,
    lastSendAt: 0,
  }
}

export type ChatTurnEvent =
  | { readonly type: 'RESET' }
  | { readonly type: 'SEND_START'; readonly now: number }
  | { readonly type: 'SEND_HTTP_OK'; readonly now: number }
  | { readonly type: 'SEND_HTTP_FAIL'; readonly now: number }
  | { readonly type: 'SSE_CONTENT'; readonly now: number }
  | { readonly type: 'SSE_STATUS'; readonly status: SessionStatusPayload; readonly now: number }
  | { readonly type: 'SSE_IDLE'; readonly now: number }
  | { readonly type: 'SSE_ERROR'; readonly now: number }
  | { readonly type: 'RECONCILE_START' }
  | { readonly type: 'RECONCILE_DONE'; readonly stillRunning: boolean }
  | { readonly type: 'SYNC_PROBE_STARTED'; readonly now: number }

export function reduceChatTurnState(state: ChatTurnState, event: ChatTurnEvent): ChatTurnState {
  switch (event.type) {
    case 'RESET':
      return createInitialChatTurnState()

    case 'SEND_START':
      return {
        ...state,
        phase: 'sending',
        sending: true,
        deferredIdleWhileSending: false,
        lastSendAt: event.now,
        lastSyncProbeAt: 0,
      }

    case 'SEND_HTTP_OK':
      return {
        ...state,
        phase: state.deferredIdleWhileSending ? 'reconciling' : 'streaming',
        sending: false,
      }

    case 'SEND_HTTP_FAIL':
      return {
        ...state,
        phase: 'error',
        sending: false,
        deferredIdleWhileSending: false,
      }

    case 'SSE_CONTENT':
      return {
        ...state,
        phase: state.sending ? 'sending' : 'streaming',
        lastSseContentAt: event.now,
      }

    case 'SSE_STATUS':
      if (isRunningStatus(event.status)) {
        return {
          ...state,
          phase: state.sending ? 'sending' : 'streaming',
          deferredIdleWhileSending: false,
        }
      }
      if (state.sending) {
        // Bug 2E fix: capture fast-finish idle instead of discarding it forever
        return {
          ...state,
          deferredIdleWhileSending: true,
        }
      }
      return {
        ...state,
        phase: 'idle',
      }

    case 'SSE_IDLE':
      if (state.sending) {
        return {
          ...state,
          deferredIdleWhileSending: true,
        }
      }
      return {
        ...state,
        phase: 'idle',
      }

    case 'SSE_ERROR':
      return {
        ...state,
        phase: 'error',
        sending: false,
        deferredIdleWhileSending: false,
      }

    case 'RECONCILE_START':
      return {
        ...state,
        phase: 'reconciling',
        deferredIdleWhileSending: false,
      }

    case 'RECONCILE_DONE':
      return {
        ...state,
        phase: event.stillRunning ? 'streaming' : 'idle',
      }

    case 'SYNC_PROBE_STARTED':
      return {
        ...state,
        lastSyncProbeAt: event.now,
      }
  }
}

export interface WatchdogDecisionInput {
  readonly now: number
  readonly runKnown: boolean
  readonly sessionStatus: SessionStatusPayload
  readonly isSending: boolean
  readonly isReverting: boolean
  readonly isUserStopped: boolean
  readonly isErrorTerminal: boolean
  readonly goOnInFlight: boolean
  readonly lastActivityAt: number
  readonly lastSseContentAt: number
  readonly lastSendAt: number
  readonly lastSyncProbeAt: number
  readonly messages: readonly Message[]
}

export type WatchdogDecision =
  | { readonly action: 'noop' }
  | { readonly action: 'fast_sync_probe'; readonly reason: 'no_sse_after_send' | 'quiet_while_busy' }
  | { readonly action: 'stall_check'; readonly reason: 'silence_threshold' }
  | { readonly action: 'idle_recovery_check' }

/**
 * Pure watchdog policy evaluated every 5s:
 * 1. When busy/streaming:
 *    - If silent >= GO_ON_SILENCE_MS (90s), run full stall check (may abort genuine backend hang).
 *    - If no SSE delta/part arrived for >= FAST_DESYNC_PROBE_MS (5s) after send/last content
 *      and cooldown elapsed, run a non-destructive fast sync probe so dropped SSE frames self-heal
 *      in ~5s instead of waiting 90s or requiring F5.
 * 2. When idle:
 *    - After 15s of quiet, allow idle recovery check (empty-turn retry / go-on fuse).
 */
export function decideWatchdogAction(input: WatchdogDecisionInput): WatchdogDecision {
  if (
    input.goOnInFlight ||
    input.isUserStopped ||
    input.isReverting ||
    input.isSending ||
    input.isErrorTerminal ||
    !input.runKnown
  ) {
    return { action: 'noop' }
  }

  const baseActivity = input.lastActivityAt || input.now
  const quietFor = input.now - baseActivity

  if (!isRunningStatus(input.sessionStatus)) {
    if (quietFor >= 15_000) {
      return { action: 'idle_recovery_check' }
    }
    return { action: 'noop' }
  }

  if (quietFor >= GO_ON_SILENCE_MS) {
    return { action: 'stall_check', reason: 'silence_threshold' }
  }

  const lastFreshContent = Math.max(input.lastSseContentAt, input.lastSendAt)
  const contentQuietFor = lastFreshContent > 0 ? input.now - lastFreshContent : quietFor
  const sinceLastProbe = input.lastSyncProbeAt > 0 ? input.now - input.lastSyncProbeAt : Infinity

  if (
    contentQuietFor >= FAST_DESYNC_PROBE_MS &&
    sinceLastProbe >= FAST_DESYNC_PROBE_COOLDOWN_MS
  ) {
    const hasReceivedAnySseSinceSend = input.lastSseContentAt > input.lastSendAt
    return {
      action: 'fast_sync_probe',
      reason: hasReceivedAnySseSinceSend ? 'quiet_while_busy' : 'no_sse_after_send',
    }
  }

  return { action: 'noop' }
}

/**
 * Determines whether an SSE `connection.change` event should trigger an immediate
 * background history + status reconciliation for the active session.
 */
export function shouldReconcileOnConnectionChange(input: {
  readonly connected: boolean
  readonly reconnected?: boolean
  readonly activeSessionId: string | null
  readonly isReverting: boolean
}): boolean {
  if (!input.connected || !input.reconnected) return false
  if (!input.activeSessionId || input.activeSessionId === '__draft__') return false
  if (input.isReverting) return false
  return true
}
