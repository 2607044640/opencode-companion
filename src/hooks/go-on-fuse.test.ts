import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Message, TodoItem } from '../types/opencode'
import { isExplicitUserAbortError } from '../services/api'
import { decideGoOn, GO_ON_MAX_PER_TURN, GO_ON_SILENCE_MS, type GoOnClock } from './go-on-fuse'

function assistant(overrides: {
  finish?: string
  error?: Message['info']['error']
  parts?: Message['parts']
}): Message {
  return {
    info: {
      id: 'msg_a',
      sessionID: 'ses_1',
      role: 'assistant',
      time: { created: 1 },
      finish: overrides.finish,
      error: overrides.error,
    },
    parts: overrides.parts ?? [{ id: 'p1', sessionID: 'ses_1', messageID: 'msg_a', type: 'text', text: 'partial' }],
  }
}

function clock(overrides: Partial<GoOnClock> = {}): GoOnClock {
  return {
    lastActivityAt: 0,
    now: 1_000,
    runKnown: true,
    daemonIdle: true,
    userAborted: false,
    sentThisTurn: 0,
    messages: [assistant({ finish: 'stop' })],
    todos: [],
    ...overrides,
  }
}

const openTodo: TodoItem = { id: 't1', title: 'still open', status: 'pending' }

describe('decideGoOn', () => {
  it('does not nudge a clean stop, even when a todo is still open', () => {
    const verdict = decideGoOn(clock({ todos: [openTodo] }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'model_finished' })
  })

  it('does not treat a 3 second pause as death', () => {
    const verdict = decideGoOn(clock({
      daemonIdle: false,
      now: 3_000,
      messages: [assistant({})],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'still_running' })
  })

  it('never nudges while the daemon still says busy, even after long reasoning silence (>90s)', () => {
    const verdict = decideGoOn(clock({
      daemonIdle: false,
      now: GO_ON_SILENCE_MS * 2,
      messages: [assistant({})],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'still_running' })
  })

  it('does not stack another go on when a go on user message is already at the tail awaiting response', () => {
    const verdict = decideGoOn(clock({
      daemonIdle: true,
      messages: [
        {
          info: { id: 'u1', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
          parts: [{ id: 'up1', sessionID: 'ses_1', messageID: 'u1', type: 'text', text: 'do work' }],
        },
        assistant({ finish: 'tool-calls' }),
        {
          info: { id: 'u2', sessionID: 'ses_1', role: 'user', time: { created: 2 } },
          parts: [{ id: 'up2', sessionID: 'ses_1', messageID: 'u2', type: 'text', text: 'go on' }],
        },
      ],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'still_running' })
  })

  it('nudges when the relay attached an error and the turn is idle', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({
        finish: 'error',
        error: { name: 'APIError', data: { message: '504 Gateway Timeout', statusCode: 504 } },
      })],
    }))
    assert.deepEqual(verdict, { act: 'send', reason: 'relay_error' })
  })

  it('nudges a length cut that idle already closed', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({ finish: 'length' })],
    }))
    assert.deepEqual(verdict, { act: 'send', reason: 'cut_finish' })
  })

  it('nudges an idle turn whose tool never finished', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({
        parts: [{
          id: 'tool_1',
          sessionID: 'ses_1',
          messageID: 'msg_a',
          type: 'tool',
          tool: 'bash',
          state: { status: 'running' },
        }],
      })],
    }))
    assert.deepEqual(verdict, { act: 'send', reason: 'open_tool' })
  })

  it('does not nudge a user abort or a question waiting on the user', () => {
    assert.equal(decideGoOn(clock({ userAborted: true })).reason, 'user_abort')
    const asking = decideGoOn(clock({
      messages: [assistant({
        parts: [{
          id: 'tool_q',
          sessionID: 'ses_1',
          messageID: 'msg_a',
          type: 'tool',
          tool: 'question',
          state: { status: 'running' },
        }],
      })],
    }))
    assert.deepEqual(asking, { act: 'wait', reason: 'user_question' })
  })

  it('stops after the per-turn cap (5)', () => {
    assert.equal(GO_ON_MAX_PER_TURN, 5)
    const verdict = decideGoOn(clock({
      sentThisTurn: GO_ON_MAX_PER_TURN,
      messages: [assistant({
        error: { name: 'APIError', data: { message: '502' } },
      })],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'cap' })
  })

  it('returns empty_turn when assistant has 0 output so empty-turn retry handles it instead of go on', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({
        finish: 'error',
        error: { name: 'APIError', data: { message: '502 Bad Gateway' } },
        parts: [],
      })],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'empty_turn' })
  })

  it('refuses go on on fatal non-retryable errors', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({
        finish: 'error',
        error: { name: 'APIError', data: { message: 'context_length_exceeded' } },
      })],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'fatal_error' })
  })

  it('nudges with go on when a non-user system abort happens after partial output', () => {
    const verdict = decideGoOn(clock({
      userAborted: false,
      messages: [assistant({
        finish: 'abort',
        parts: [{ id: 'p1', sessionID: 'ses_1', messageID: 'msg_a', type: 'text', text: 'already wrote half the file' }],
      })],
    }))
    assert.deepEqual(verdict, { act: 'send', reason: 'relay_error' })
  })

  it('does not invent a nudge before status is known', () => {
    const verdict = decideGoOn(clock({
      runKnown: false,
      daemonIdle: false,
      now: GO_ON_SILENCE_MS * 2,
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'status_unknown' })
  })

  it('leaves a settled idle with no finish alone, todos or not', () => {
    const verdict = decideGoOn(clock({
      messages: [assistant({})],
      todos: [openTodo],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'settled' })
  })

  it('does not loop sending go on when finish is stop without error even if turn had prior go on and empty tail assistant', () => {
    const verdict = decideGoOn(clock({
      messages: [
        {
          info: { id: 'u1', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
          parts: [{ id: 'up1', sessionID: 'ses_1', messageID: 'u1', type: 'text', text: 'start' }],
        },
        assistant({ finish: 'length' }),
        {
          info: { id: 'u2', sessionID: 'ses_1', role: 'user', time: { created: 2 } },
          parts: [{ id: 'up2', sessionID: 'ses_1', messageID: 'u2', type: 'text', text: 'go on' }],
        },
        assistant({ finish: 'stop', parts: [] }),
      ],
    }))
    assert.deepEqual(verdict, { act: 'wait', reason: 'model_finished' })
  })

  it('nudges with go on when backend emits generic MessageAbortedError without userAborted', () => {
    const verdict = decideGoOn(clock({
      userAborted: false,
      messages: [
        assistant({
          finish: 'tool-calls',
          parts: [{ id: 'p0', sessionID: 'ses_1', messageID: 'msg_a', type: 'text', text: 'partial progress' }],
        }),
        assistant({
          finish: undefined,
          error: { name: 'MessageAbortedError', data: { message: 'The operation was aborted' } },
          parts: [{ id: 's1', sessionID: 'ses_1', messageID: 'msg_a', type: 'step-start' } as any],
        }),
      ],
    }))
    assert.deepEqual(verdict, { act: 'send', reason: 'relay_error' })
  })

  it('nudges with go on when assistant stops mid-turn with finish undefined and only step-start / tool / whitespace parts (ses_e47e7d1abffeZYqY3Jlc36sTVa)', () => {
    const emptyTailAfterTools = decideGoOn(clock({
      userAborted: false,
      messages: [
        {
          info: { id: 'u1', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
          parts: [{ id: 'up1', sessionID: 'ses_1', messageID: 'u1', type: 'text', text: 'optimize assetvault' }],
        },
        assistant({
          finish: 'tool-calls',
          parts: [
            { id: 't0', sessionID: 'ses_1', messageID: 'msg_a', type: 'text', text: ' ' },
            {
              id: 'tool_1',
              sessionID: 'ses_1',
              messageID: 'msg_a',
              type: 'tool',
              tool: 'grep',
              state: { status: 'completed', input: { pattern: 'foo' } },
            } as any,
          ],
        }),
        assistant({
          finish: undefined,
          parts: [
            { id: 's1', sessionID: 'ses_1', messageID: 'msg_a', type: 'step-start' } as any,
            { id: 's2', sessionID: 'ses_1', messageID: 'msg_a', type: 'step-start' } as any,
          ],
        }),
      ],
    }))
    assert.deepEqual(emptyTailAfterTools, { act: 'send', reason: 'relay_error' })

    const toolOnlyWithoutAnswer = decideGoOn(clock({
      userAborted: false,
      messages: [
        {
          info: { id: 'u1', sessionID: 'ses_1', role: 'user', time: { created: 1 } },
          parts: [{ id: 'up1', sessionID: 'ses_1', messageID: 'u1', type: 'text', text: 'optimize assetvault' }],
        },
        assistant({
          finish: undefined,
          parts: [
            { id: 't0', sessionID: 'ses_1', messageID: 'msg_a', type: 'text', text: ' ' },
            {
              id: 'tool_1',
              sessionID: 'ses_1',
              messageID: 'msg_a',
              type: 'tool',
              tool: 'grep',
              state: { status: 'completed', input: { pattern: 'foo' } },
            } as any,
          ],
        }),
      ],
    }))
    assert.deepEqual(toolOnlyWithoutAnswer, { act: 'send', reason: 'cut_finish' })
  })

  it('stops auto go on when autoSendGoOn is disabled even on relay errors or cut finishes', () => {
    const onCut = decideGoOn(clock({
      autoSendGoOn: false,
      messages: [assistant({ finish: 'length' })],
    }))
    assert.deepEqual(onCut, { act: 'wait', reason: 'disabled_by_user' })

    const onRelayError = decideGoOn(clock({
      autoSendGoOn: false,
      sessionError: { name: 'APIError', statusCode: 502, message: 'Bad Gateway' },
      messages: [assistant({ finish: undefined })],
    }))
    assert.deepEqual(onRelayError, { act: 'wait', reason: 'disabled_by_user' })
  })

  it('passes sessionError through decideGoOn guards without bypassing question, running, fatal, or user abort checks', () => {
    const qVerdict = decideGoOn(clock({
      sessionError: { name: 'APIError', message: 'stream glitch' },
      messages: [
        assistant({
          finish: undefined,
          parts: [
            {
              id: 'q1',
              sessionID: 'ses_1',
              messageID: 'msg_a',
              type: 'tool',
              tool: 'question',
              state: { status: 'running', input: {} },
            } as any,
          ],
        }),
      ],
    }))
    assert.deepEqual(qVerdict, { act: 'wait', reason: 'user_question' })

    const fatalVerdict = decideGoOn(clock({
      sessionError: { name: 'APIError', message: 'context_length_exceeded' },
      messages: [assistant({ finish: undefined })],
    }))
    assert.deepEqual(fatalVerdict, { act: 'wait', reason: 'fatal_error' })

    assert.equal(isExplicitUserAbortError({ name: 'Aborted', message: 'user' }), true)
    const userAbortVerdict = decideGoOn(clock({
      sessionError: { name: 'Aborted', message: 'user' },
      messages: [assistant({ finish: 'abort' })],
    }))
    assert.deepEqual(userAbortVerdict, { act: 'wait', reason: 'user_abort' })
  })
})
