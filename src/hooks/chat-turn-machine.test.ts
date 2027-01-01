import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FAST_DESYNC_PROBE_MS,
  createInitialChatTurnState,
  decideWatchdogAction,
  reduceChatTurnState,
  shouldReconcileOnConnectionChange,
} from './chat-turn-machine'

describe('ChatTurnMachine pure state transitions & Bug 2E desync guard', () => {
  test('captures fast-finish SSE_IDLE arriving while HTTP POST /prompt is still in flight', () => {
    let state = createInitialChatTurnState()
    state = reduceChatTurnState(state, { type: 'SEND_START', now: 1000 })
    assert.equal(state.phase, 'sending')
    assert.equal(state.sending, true)

    // Daemon completes and broadcasts idle before fetch POST resolves
    state = reduceChatTurnState(state, { type: 'SSE_IDLE', now: 1120 })
    assert.equal(state.deferredIdleWhileSending, true)
    assert.equal(state.phase, 'sending')

    // Once POST /prompt resolves, machine transitions directly to reconciling instead of staying stuck busy
    state = reduceChatTurnState(state, { type: 'SEND_HTTP_OK', now: 1150 })
    assert.equal(state.sending, false)
    assert.equal(state.phase, 'reconciling')
    assert.equal(state.deferredIdleWhileSending, true)
  })

  test('triggers fast_sync_probe after 5s with zero SSE content instead of waiting 90s for F5', () => {
    const decisionEarly = decideWatchdogAction({
      now: 4000,
      runKnown: true,
      sessionStatus: { type: 'busy' },
      isSending: false,
      isReverting: false,
      isUserStopped: false,
      isErrorTerminal: false,
      goOnInFlight: false,
      lastActivityAt: 1000,
      lastSseContentAt: 0,
      lastSendAt: 1000,
      lastSyncProbeAt: 0,
      messages: [],
    })
    assert.equal(decisionEarly.action, 'noop')

    const decisionAfter5s = decideWatchdogAction({
      now: 1000 + FAST_DESYNC_PROBE_MS,
      runKnown: true,
      sessionStatus: { type: 'busy' },
      isSending: false,
      isReverting: false,
      isUserStopped: false,
      isErrorTerminal: false,
      goOnInFlight: false,
      lastActivityAt: 1000,
      lastSseContentAt: 0,
      lastSendAt: 1000,
      lastSyncProbeAt: 0,
      messages: [],
    })
    assert.deepEqual(decisionAfter5s, {
      action: 'fast_sync_probe',
      reason: 'no_sse_after_send',
    })
  })

  test('escalates to full stall_check only after 90s silence threshold', () => {
    const decision = decideWatchdogAction({
      now: 100_000,
      runKnown: true,
      sessionStatus: { type: 'busy' },
      isSending: false,
      isReverting: false,
      isUserStopped: false,
      isErrorTerminal: false,
      goOnInFlight: false,
      lastActivityAt: 5_000,
      lastSseContentAt: 5_000,
      lastSendAt: 1_000,
      lastSyncProbeAt: 99_000,
      messages: [],
    })
    assert.deepEqual(decision, { action: 'stall_check', reason: 'silence_threshold' })
  })

  test('triggers reconnect reconciliation only on real reconnect for non-draft active session', () => {
    assert.equal(
      shouldReconcileOnConnectionChange({
        connected: true,
        reconnected: true,
        activeSessionId: 'ses_abc',
        isReverting: false,
      }),
      true,
    )
    assert.equal(
      shouldReconcileOnConnectionChange({
        connected: true,
        reconnected: false,
        activeSessionId: 'ses_abc',
        isReverting: false,
      }),
      false,
    )
    assert.equal(
      shouldReconcileOnConnectionChange({
        connected: true,
        reconnected: true,
        activeSessionId: '__draft__',
        isReverting: false,
      }),
      false,
    )
    assert.equal(
      shouldReconcileOnConnectionChange({
        connected: false,
        reconnected: false,
        activeSessionId: 'ses_abc',
        isReverting: false,
      }),
      false,
    )
  })
})
