import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { V2SseTranslator, normalizeV2Message } from './v2-adapter'
import { normalizeSessionStatus } from '../utils/session-run-state'
import { applyPartUpdatedToMessages } from '../hooks/chat-stream-reducers'

describe('V2 normalization and SSE translation', () => {
  it('filters V2 idle and control records fail-closed instead of creating unfinished assistant bubbles', () => {
    assert.equal(normalizeV2Message({ id: 'x1', type: 'idle', outcome: 'succeeded' }, 'ses_1'), null)
    assert.equal(normalizeV2Message({ id: 'x2', type: 'location-switched' }, 'ses_1'), null)
    assert.equal(normalizeV2Message({ id: 'x3', type: 'unknown-future-record' }, 'ses_1'), null)

    const shellMsg = normalizeV2Message(
      {
        id: 'sh1',
        type: 'shell',
        command: 'echo hi',
        output: { output: 'hi\n', cursor: 3, size: 3, truncated: false },
      },
      'ses_1'
    )
    assert.ok(shellMsg)
    assert.equal(shellMsg.info.role, 'assistant')
    assert.equal(shellMsg.info.finish, 'stop')
    assert.match((shellMsg.parts[0] as any).text, /\$ echo hi\nhi/)

    const userMsg = normalizeV2Message(
      {
        id: 'u1',
        type: 'user',
        text: 'look',
        files: [{ mime: 'image/png', name: 'a.png', data: 'iVBORw0K' }],
      },
      'ses_1'
    )
    assert.ok(userMsg)
    assert.equal((userMsg.parts[0] as any).url, 'data:image/png;base64,iVBORw0K')
  })

  it('normalizes V2 running status to busy', () => {
    assert.deepEqual(normalizeSessionStatus({ type: 'running' }), { type: 'busy' })
    assert.deepEqual(normalizeSessionStatus({ type: 'busy' }), { type: 'busy' })
    assert.deepEqual(normalizeSessionStatus({ type: 'idle' }), { type: 'idle' })
  })

  it('emits top-level sessionID, reasoning field, preserved reasoning text, and tool timings', () => {
    const translator = new V2SseTranslator()
    const started = translator.translate({
      type: 'session.step.started',
      created: 1000,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_1', agent: 'build' },
    })
    assert.equal(started.length, 1)
    assert.equal(started[0].type, 'message.updated')
    assert.equal(started[0].properties.sessionID, 'ses_1')

    const rsnDelta = translator.translate({
      type: 'session.reasoning.delta',
      created: 1005,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_1', ordinal: 0, delta: 'thinking...' },
    })
    assert.equal(rsnDelta[0].properties.field, 'reasoning')

    const rsnEnded = translator.translate({
      type: 'session.reasoning.ended',
      created: 1010,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_1', ordinal: 0 },
    })
    assert.equal(rsnEnded[0].properties.sessionID, 'ses_1')
    assert.equal(rsnEnded[0].properties.part.text, undefined)

    // Reducing reasoning.ended without text onto existing reasoning part must keep deltas intact
    const merged = applyPartUpdatedToMessages(
      [
        {
          info: { id: 'msg_1', sessionID: 'ses_1', role: 'assistant', time: { created: 1000 } },
          parts: [
            {
              id: rsnEnded[0].properties.part.id,
              sessionID: 'ses_1',
              messageID: 'msg_1',
              type: 'reasoning',
              text: 'thinking...',
              time: { start: 1000 },
            },
          ],
        },
      ],
      rsnEnded[0].properties.part,
      'ses_1',
      null
    )
    assert.equal((merged[0].parts[0] as any).text, 'thinking...')
    assert.equal((merged[0].parts[0] as any).time.end, 1010)

    const inbox = translator.translate({
      type: 'session.inbox.enqueued',
      created: 1020,
      data: { sessionID: 'ses_1', inboxID: 'inb_1', item: { type: 'user', text: 'hello' } },
    })
    assert.equal(inbox[0].type, 'message.updated')
    assert.equal(inbox[0].properties.sessionID, 'ses_1')
    assert.equal(inbox[0].properties.info.role, 'user')

    translator.translate({
      type: 'session.tool.called',
      created: 1030,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_1', id: 'call_1', name: 'shell', input: { command: 'ls' } },
    })
    const toolDone = translator.translate({
      type: 'session.tool.success',
      created: 1050,
      data: {
        sessionID: 'ses_1',
        assistantMessageID: 'msg_1',
        id: 'call_1',
        content: [{ type: 'text', text: 'ok' }],
        metadata: { title: 'Run ls' },
      },
    })
    assert.equal(toolDone[0].properties.sessionID, 'ses_1')
    assert.equal(toolDone[0].properties.part.tool, 'shell')
    assert.equal(toolDone[0].properties.part.state.status, 'completed')
    assert.equal(toolDone[0].properties.part.state.title, 'Run ls')
    assert.deepEqual(toolDone[0].properties.part.state.time, { start: 1030, end: 1050 })
  })
})
