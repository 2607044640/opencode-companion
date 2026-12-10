import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { V2SseTranslator, normalizeV2Message } from './v2-adapter'
import { isExplicitUserAbortError } from './api'
import { normalizeSessionStatus } from '../utils/session-run-state'
import { applyPartUpdatedToMessages } from '../hooks/chat-stream-reducers'
import { groupTimelineMessages } from '../utils/timeline-grouping'
import { isPromotedSideQuestionSeed } from '../utils/side-question-helpers'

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

  it('maps user/superseded interruptions cleanly and keeps session.step.failed non-terminal', () => {
    const translator = new V2SseTranslator()

    const userInterrupted = translator.translate({
      type: 'session.execution.interrupted',
      created: 2000,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_u', reason: 'user' },
    })
    const msgUpd = userInterrupted.find((e) => e.type === 'message.updated')
    const sessErr = userInterrupted.find((e) => e.type === 'session.error')
    assert.ok(msgUpd && sessErr)
    assert.equal(msgUpd.properties.info.error.name, 'UserAbortError')
    assert.equal(isExplicitUserAbortError(sessErr.properties.error), true)

    const superseded = translator.translate({
      type: 'session.execution.interrupted',
      created: 2010,
      data: { sessionID: 'ses_1', assistantMessageID: 'msg_s', reason: 'superseded' },
    })
    assert.equal(superseded.length, 0)

    const stepFailed = translator.translate({
      type: 'session.step.failed',
      created: 2020,
      data: {
        sessionID: 'ses_1',
        assistantMessageID: 'msg_f',
        error: { name: 'APIError', statusCode: 502, message: 'Bad Gateway' },
      },
    })
    assert.equal(stepFailed.some((e) => e.type === 'session.error'), false)
    assert.equal(stepFailed.some((e) => e.type === 'session.idle'), false)
    assert.equal(stepFailed[0].type, 'message.updated')
    assert.equal(stepFailed[0].properties.info.error.statusCode, 502)
  })

  it('filters V2 compaction, system, skill, and daemon synthetic records while preserving promoted Side Question seeds as user turns', () => {
    assert.equal(
      normalizeV2Message(
        {
          id: 'cmp_1',
          type: 'compaction',
          status: 'completed',
          reason: 'auto',
          summary: '## Objective\n- Verify OpenCode version\n## Requirements\n- Resume',
          time: { created: 3000 },
        },
        'ses_1'
      ),
      null
    )

    assert.equal(
      normalizeV2Message(
        {
          id: 'sys_1',
          type: 'system',
          metadata: { notice: 'instructions' },
          text: 'The following skills have changed...',
          time: { created: 3010 },
        },
        'ses_1'
      ),
      null
    )

    assert.equal(
      normalizeV2Message(
        {
          id: 'sk_1',
          type: 'skill',
          text: '<skill>loaded skill</skill>',
          time: { created: 3020 },
        },
        'ses_1'
      ),
      null
    )

    assert.equal(
      normalizeV2Message(
        {
          id: 'syn_restart',
          type: 'synthetic',
          metadata: { notice: 'restart' },
          text: 'The server restarted while you were working. Continue from where you left off without repeating completed work.',
          time: { created: 3030 },
        },
        'ses_1'
      ),
      null
    )

    const promoted = normalizeV2Message(
      {
        id: 'syn_sq',
        type: 'synthetic',
        text: '[Promoted from Side Question — Context Preserved & Full Capabilities Unlocked]\n\nSide Question: hi',
        time: { created: 3040 },
      },
      'ses_1'
    )
    assert.ok(promoted)
    assert.equal(promoted.info.role, 'user')
    assert.equal(isPromotedSideQuestionSeed(promoted), true)
  })

  it('keeps multi-step turns unified across daemon restart, idle, skill-change, and compaction records (ses_dbca11d23ffeup7F2A5drwOVIC regression)', () => {
    const rawV2Messages = [
      { id: 'u1', type: 'user', time: { created: 1000 }, text: 'opencode更新了吗？' },
      {
        id: 'a1',
        type: 'assistant',
        finish: 'tool-calls',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 1100, completed: 2000 },
        content: [{ type: 'tool', id: 'c1', name: 'read', state: { status: 'completed', input: { filePath: 'a.ts' }, output: 'ok' } }],
      },
      {
        id: 'syn1',
        type: 'synthetic',
        metadata: { notice: 'restart' },
        time: { created: 2100 },
        text: 'The server restarted while you were working. Continue from where you left off without repeating completed work.',
      },
      {
        id: 'a2',
        type: 'assistant',
        finish: 'tool-calls',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 2200, completed: 3000 },
        content: [{ type: 'tool', id: 'c2', name: 'bash', state: { status: 'completed', input: { command: 'pwd' }, output: '/tmp' } }],
      },
      {
        id: 'a3',
        type: 'assistant',
        finish: 'stop',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 3100, completed: 3500 },
        content: [{ type: 'text', text: 'Part 1 done.' }],
      },
      { id: 'idle1', type: 'idle', outcome: 'succeeded', time: { created: 3600 } },
      {
        id: 'a4',
        type: 'assistant',
        finish: 'stop',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 3700, completed: 4000 },
        content: [{ type: 'text', text: '# 白话总结\n\n- 完成' }],
      },
      { id: 'idle2', type: 'idle', outcome: 'succeeded', time: { created: 4100 } },
      {
        id: 'sys1',
        type: 'system',
        metadata: { notice: 'instructions' },
        time: { created: 5000 },
        text: 'The following skills have changed. Each entry replaces the previously listed skill with the same id.',
      },
      { id: 'u2', type: 'user', time: { created: 5010 }, text: '[QUESTION_MODE_REPLY] A' },
      {
        id: 'a5',
        type: 'assistant',
        finish: 'tool-calls',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 5100, completed: 6000 },
        content: [{ type: 'tool', id: 'c3', name: 'read', state: { status: 'completed', input: { filePath: 'b.ts' }, output: 'ok' } }],
      },
      {
        id: 'cmp1',
        type: 'compaction',
        status: 'completed',
        reason: 'auto',
        time: { created: 6100 },
        summary: '## Objective\n- Verify OpenCode version',
      },
      {
        id: 'a6',
        type: 'assistant',
        finish: 'stop',
        agent: 'build',
        model: { id: 'gpt-6.2-sol', providerID: 'new-api' },
        time: { created: 6200, completed: 7000 },
        content: [{ type: 'text', text: '罗先生，端到端测试通过了。' }],
      },
      { id: 'idle3', type: 'idle', outcome: 'succeeded', time: { created: 7100 } },
    ]

    const normalized = rawV2Messages
      .map((m) => normalizeV2Message(m, 'ses_dbca11d23ffeup7F2A5drwOVIC'))
      .filter((m): m is NonNullable<typeof m> => Boolean(m))
    const grouped = groupTimelineMessages(normalized)

    assert.deepEqual(
      grouped.map((g) => g.type),
      ['user', 'assistant', 'user', 'assistant']
    )

    const turn1 = grouped[1]
    const turn2 = grouped[3]
    assert.equal(turn1.type, 'assistant')
    assert.equal(turn2.type, 'assistant')
    if (turn1.type === 'assistant') {
      assert.deepEqual(turn1.allMessageIds, ['a1', 'a2', 'a3', 'a4'])
      assert.equal(turn1.compositeMessage.info.time.created, 1100)
      assert.equal(turn1.compositeMessage.info.time.completed, 4000)
      assert.equal(turn1.compositeMessage.parts.filter((p) => p.type === 'tool').length, 2)
    }
    if (turn2.type === 'assistant') {
      assert.deepEqual(turn2.allMessageIds, ['a5', 'a6'])
      assert.equal(turn2.compositeMessage.info.time.created, 5100)
      assert.equal(turn2.compositeMessage.info.time.completed, 7000)
      assert.equal(turn2.compositeMessage.parts.filter((p) => p.type === 'tool').length, 1)
    }
  })

  it('distinguishes session.revert.committed from session.revert.cleared so UI truncates committed turns', () => {
    const translator = new V2SseTranslator()

    const cleared = translator.translate({
      type: 'session.revert.cleared',
      created: 4000,
      data: { sessionID: 'ses_rev_1' },
    })
    assert.equal(cleared.length, 1)
    assert.equal(cleared[0].type, 'session.updated')
    assert.equal(cleared[0].properties.revert, undefined)

    const committed = translator.translate({
      type: 'session.revert.committed',
      created: 4100,
      data: { sessionID: 'ses_rev_1', messageID: 'msg_reverted_1' },
    })
    assert.equal(committed.length, 2)
    assert.equal(committed[0].type, 'session.updated')
    assert.equal(committed[0].properties.revert, undefined)
    assert.equal(committed[1].type, 'session.revert.committed')
    assert.equal(committed[1].properties.sessionID, 'ses_rev_1')
    assert.equal(committed[1].properties.messageID, 'msg_reverted_1')
  })
})
