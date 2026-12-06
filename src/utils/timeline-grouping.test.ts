import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { Message } from '../types/opencode'
import { groupTimelineMessages } from './timeline-grouping'

describe('Timeline Grouping Unit Tests', () => {
  test('groups contiguous assistant messages following a user message', () => {
    const messages: Message[] = [
      {
        info: {
          id: 'u1',
          sessionID: 'ses_1',
          role: 'user',
          time: { created: 1000 },
        },
        parts: [{ id: 'p_u1', sessionID: 'ses_1', messageID: 'u1', type: 'text', text: 'Hello' }],
      },
      {
        info: {
          id: 'a1',
          sessionID: 'ses_1',
          role: 'assistant',
          agent: 'Sisyphus',
          modelID: 'grok-4.6',
          time: { created: 2000, completed: 5000 },
          tokens: { input: 100, output: 50, reasoning: 20, cache: { read: 0, write: 0 } },
        },
        parts: [
          { id: 't1', sessionID: 'ses_1', messageID: 'a1', type: 'tool', tool: 'read' },
          { id: 'txt1', sessionID: 'ses_1', messageID: 'a1', type: 'text', text: 'Inspecting...' },
        ],
      },
      {
        info: {
          id: 'a2',
          sessionID: 'ses_1',
          role: 'assistant',
          agent: 'Sisyphus',
          modelID: 'grok-4.6',
          time: { created: 5000, completed: 8000 },
          tokens: { input: 150, output: 80, reasoning: 30, cache: { read: 0, write: 0 } },
        },
        parts: [
          { id: 't2', sessionID: 'ses_1', messageID: 'a2', type: 'tool', tool: 'write' },
          { id: 'txt2', sessionID: 'ses_1', messageID: 'a2', type: 'text', text: 'Done.' },
        ],
      },
    ]

    const grouped = groupTimelineMessages(messages)
    assert.equal(grouped.length, 2)
    assert.equal(grouped[0].type, 'user')
    assert.equal(grouped[1].type, 'assistant')

    const asst = grouped[1]
    if (asst.type === 'assistant') {
      assert.equal(asst.messages.length, 2)
      assert.deepEqual(asst.allMessageIds, ['a1', 'a2'])
      assert.equal(asst.primaryMessage.info.id, 'a2')
      assert.equal(asst.compositeMessage.parts.length, 4)
      assert.equal(asst.compositeMessage.info.time.created, 2000)
      assert.equal(asst.compositeMessage.info.time.completed, 8000)
      assert.equal(asst.compositeMessage.info.tokens?.input, 250)
      assert.equal(asst.compositeMessage.info.tokens?.output, 130)
      assert.equal(asst.compositeMessage.info.tokens?.reasoning, 50)
    }
  })

  test('keeps separate assistant turns when separated by user turns', () => {
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 1 } },
        parts: [],
      },
      {
        info: { id: 'a1', sessionID: 's', role: 'assistant', time: { created: 2 } },
        parts: [],
      },
      {
        info: { id: 'u2', sessionID: 's', role: 'user', time: { created: 3 } },
        parts: [],
      },
      {
        info: { id: 'a2', sessionID: 's', role: 'assistant', time: { created: 4 } },
        parts: [],
      },
    ]

    const grouped = groupTimelineMessages(messages)
    assert.equal(grouped.length, 4)
    assert.equal(grouped[0].type, 'user')
    assert.equal(grouped[1].type, 'assistant')
    assert.equal(grouped[2].type, 'user')
    assert.equal(grouped[3].type, 'assistant')
  })

  test('skips internal system messages without splitting contiguous assistant turns', () => {
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 1 } },
        parts: [{ id: 'p_u1', sessionID: 's', messageID: 'u1', type: 'text', text: 'Run' }],
      },
      {
        info: { id: 'a1', sessionID: 's', role: 'assistant', time: { created: 2, completed: 3 } },
        parts: [{ id: 't1', sessionID: 's', messageID: 'a1', type: 'tool', tool: 'read' }],
      },
      {
        info: { id: 'sys1', sessionID: 's', role: 'system', time: { created: 4 } },
        parts: [{ id: 'p_sys', sessionID: 's', messageID: 'sys1', type: 'text', text: 'Restarted' }],
      },
      {
        info: { id: 'a2', sessionID: 's', role: 'assistant', time: { created: 5, completed: 6 } },
        parts: [{ id: 'p_a2', sessionID: 's', messageID: 'a2', type: 'text', text: 'Finished' }],
      },
    ]

    const grouped = groupTimelineMessages(messages)
    assert.equal(grouped.length, 2)
    assert.equal(grouped[0].type, 'user')
    assert.equal(grouped[1].type, 'assistant')
    if (grouped[1].type === 'assistant') {
      assert.deepEqual(grouped[1].allMessageIds, ['a1', 'a2'])
      assert.equal(grouped[1].compositeMessage.parts.length, 2)
    }
  })

  test('flushes and splits assistant messages at revert boundary', () => {
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 1 } },
        parts: [],
      },
      {
        info: { id: 'a1', sessionID: 's', role: 'assistant', time: { created: 2 } },
        parts: [],
      },
      {
        info: { id: 'a2', sessionID: 's', role: 'assistant', time: { created: 3 } },
        parts: [],
      },
    ]

    // If a1 is the revert boundary, a1 and a2 should not be fused into a single bubble
    const grouped = groupTimelineMessages(messages, 'a1')
    assert.equal(grouped.length, 3)
    assert.equal(grouped[0].type, 'user')
    assert.equal(grouped[1].type, 'assistant')
    if (grouped[1].type === 'assistant') {
      assert.deepEqual(grouped[1].allMessageIds, ['a1'])
    }
    assert.equal(grouped[2].type, 'assistant')
    if (grouped[2].type === 'assistant') {
      assert.deepEqual(grouped[2].allMessageIds, ['a2'])
    }
  })

  test('omits completed assistant turns with 0 parts and no error (matches official OpenCode)', () => {
    // Exact scenario from session ses_e77597f02ffew3npv9wZuzkk4p
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 100 } },
        parts: [{ id: 'p1', sessionID: 's', messageID: 'u1', type: 'text', text: '这是一个测试2' }],
      },
      {
        info: { id: 'a1', sessionID: 's', role: 'assistant', time: { created: 110, completed: 200 } },
        parts: [], // empty aborted turn without error
      },
      {
        info: { id: 'u2', sessionID: 's', role: 'user', time: { created: 210 } },
        parts: [{ id: 'p2', sessionID: 's', messageID: 'u2', type: 'text', text: '这是一个测试1' }],
      },
      {
        info: { id: 'u3', sessionID: 's', role: 'user', time: { created: 300 } },
        parts: [{ id: 'p3', sessionID: 's', messageID: 'u3', type: 'text', text: '这是一个测试3' }],
      },
      {
        info: { id: 'a2', sessionID: 's', role: 'assistant', time: { created: 310, completed: 500 } },
        parts: [{ id: 'p4', sessionID: 's', messageID: 'a2', type: 'text', text: '收到，测试3。' }],
      },
    ]

    const grouped = groupTimelineMessages(messages)
    // a1 must be dropped, leaving 3 user turns followed by 1 assistant turn
    assert.equal(grouped.length, 4)
    assert.equal(grouped[0].type, 'user')
    assert.equal((grouped[0] as any).message.info.id, 'u1')
    assert.equal(grouped[1].type, 'user')
    assert.equal((grouped[1] as any).message.info.id, 'u2')
    assert.equal(grouped[2].type, 'user')
    assert.equal((grouped[2] as any).message.info.id, 'u3')
    assert.equal(grouped[3].type, 'assistant')
    assert.equal((grouped[3] as any).primaryMessage.info.id, 'a2')
  })

  test('splits assistant turn cleanly when revert boundary targets a later assistant message', () => {
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 1 } },
        parts: [{ id: 'p_u1', sessionID: 's', messageID: 'u1', type: 'text', text: 'Go' }],
      },
      {
        info: { id: 'a1', sessionID: 's', role: 'assistant', time: { created: 2, completed: 3 } },
        parts: [{ id: 'p_a1', sessionID: 's', messageID: 'a1', type: 'text', text: 'Step 1' }],
      },
      {
        info: { id: 'a2', sessionID: 's', role: 'assistant', time: { created: 4, completed: 5 } },
        parts: [{ id: 'p_a2', sessionID: 's', messageID: 'a2', type: 'text', text: 'Step 2' }],
      },
    ]

    const grouped = groupTimelineMessages(messages, 'a2')
    assert.equal(grouped.length, 3)
    assert.equal(grouped[1].type, 'assistant')
    assert.equal(grouped[2].type, 'assistant')
    if (grouped[1].type === 'assistant') {
      assert.deepEqual(grouped[1].allMessageIds, ['a1'])
    }
    if (grouped[2].type === 'assistant') {
      assert.deepEqual(grouped[2].allMessageIds, ['a2'])
    }
  })

  test('preserves agent and model attribution from earlier assistant messages when trailing step omits them', () => {
    const messages: Message[] = [
      {
        info: { id: 'u1', sessionID: 's', role: 'user', time: { created: 1 } },
        parts: [{ id: 'p_u1', sessionID: 's', messageID: 'u1', type: 'text', text: 'Check' }],
      },
      {
        info: {
          id: 'a1',
          sessionID: 's',
          role: 'assistant',
          agent: 'build',
          modelID: 'gpt-6.2-sol',
          providerID: 'new-api',
          model: { providerID: 'new-api', modelID: 'gpt-6.2-sol' },
          time: { created: 100, completed: 200 },
        },
        parts: [{ id: 'p_a1', sessionID: 's', messageID: 'a1', type: 'tool', tool: 'read' }],
      },
      {
        info: {
          id: 'a2',
          sessionID: 's',
          role: 'assistant',
          finish: 'stop',
          time: { created: 210, completed: 300 },
        },
        parts: [{ id: 'p_a2', sessionID: 's', messageID: 'a2', type: 'text', text: 'Done' }],
      },
    ]

    const grouped = groupTimelineMessages(messages)
    assert.equal(grouped.length, 2)
    assert.equal(grouped[1].type, 'assistant')
    if (grouped[1].type === 'assistant') {
      assert.equal(grouped[1].compositeMessage.info.agent, 'build')
      assert.equal(grouped[1].compositeMessage.info.modelID, 'gpt-6.2-sol')
      assert.equal(grouped[1].compositeMessage.info.providerID, 'new-api')
      assert.deepEqual(grouped[1].compositeMessage.info.model, {
        providerID: 'new-api',
        modelID: 'gpt-6.2-sol',
      })
    }
  })
})
