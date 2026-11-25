import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPromotedSwarmWorkerTitle,
  buildSwarmWorkerDisplayTitle,
  isSwarmWorkerSession,
  parseBoardTokens,
  extractChannelMentions,
  computeEffectiveMemberState,
  extractUniqueChannels,
  formatRelativeSwarmTime,
  computeSwarmProgress,
  buildSwarmMentionGraph,
} from './swarm-helpers.ts'

describe('swarm-helpers', () => {
  test('isSwarmWorkerSession isolates workers while preserving coordinator and regular sessions', () => {
    assert.equal(isSwarmWorkerSession({ id: 's1', title: 'Main chat', metadata: {} }), false)
    assert.equal(
      isSwarmWorkerSession({ id: 's2', title: 'Coord', metadata: { swarmRole: 'coordinator', swarmMember: 'coordinator' } }),
      false,
    )
    assert.equal(
      isSwarmWorkerSession({ id: 's3', title: 'Some fork', metadata: { swarmRole: 'worker', swarmMember: 'worker-1' } }),
      true,
    )
    assert.equal(
      isSwarmWorkerSession({ id: 's4', title: '[Swarm:reviewer] Audit', metadata: {} }),
      true,
    )
    assert.equal(
      isSwarmWorkerSession({
        id: 's5',
        title: 'Live E2E · @reviewer',
        metadata: { swarmRole: 'worker', swarmMember: 'reviewer', swarmPromoted: true },
      }),
      false,
    )
  })

  test('buildSwarmWorkerDisplayTitle and buildPromotedSwarmWorkerTitle build clean composite titles', () => {
    assert.equal(
      buildSwarmWorkerDisplayTitle({
        memberName: 'investigator-1',
        swarmTitle: 'Live E2E Swarm Check',
      }),
      '@investigator-1 · Live E2E Swarm Check',
    )
    assert.equal(
      buildSwarmWorkerDisplayTitle({
        memberName: 'writer-1',
        swarmTitle: '[Swarm:writer-1] Live E2E',
        taskSummary: 'Write result.md',
      }),
      '@writer-1 · Write result.md',
    )
    assert.equal(
      buildPromotedSwarmWorkerTitle({
        memberName: 'investigator-1',
        mainSessionTitle: 'Swarm Live E2E Test & Review',
        taskSummary: 'Inspect exports',
      }),
      'Swarm Live E2E Test & Review · @investigator-1 (Inspect exports)',
    )
  })

  test('parseBoardTokens highlights @mentions and #seq references', () => {
    const segs = parseBoardTokens('@coordinator fixed #12 and #3, email foo@bar.com ignored')
    assert.deepEqual(
      segs.filter((s) => s.kind !== 'text'),
      [
        { kind: 'mention', value: '@coordinator', mentionName: 'coordinator' },
        { kind: 'seq', value: '#12', refSeq: 12 },
        { kind: 'seq', value: '#3', refSeq: 3 },
      ],
    )
  })

  test('computeEffectiveMemberState prioritizes killed then busySessionIds', () => {
    assert.equal(
      computeEffectiveMemberState(
        { session_id: 's1', killed: true, desired_state: 'KILLED', phase: 'KILLED', state: 'working' },
        ['s1'],
      ),
      'killed',
    )
    assert.equal(
      computeEffectiveMemberState(
        { session_id: 's1', killed: false, desired_state: 'RUNNING', phase: 'RUNNING', state: 'waiting' },
        ['s1'],
      ),
      'working',
    )
    assert.equal(
      computeEffectiveMemberState(
        { session_id: 's1', killed: false, desired_state: 'RUNNING', phase: 'RUNNING', state: 'stopped' },
        [],
      ),
      'stopped',
    )
  })

  test('extractUniqueChannels returns all, main, then sorted custom channels', () => {
    const channels = extractUniqueChannels(
      [
        { seq: 1, agent: 'a', text: 'hi', time: '', request_id: '1', channel: 'ui' },
        { seq: 2, agent: 'b', text: 'yo', time: '', request_id: '2' },
      ],
      {
        a: { channels: ['main', 'api'] } as any,
      },
    )
    assert.deepEqual(channels, ['all', 'main', 'api', 'ui'])
  })

  test('formatRelativeSwarmTime formats seconds, minutes, and hours', () => {
    const now = Date.parse('2026-11-24T12:00:00Z')
    assert.equal(formatRelativeSwarmTime('2026-11-24T11:59:30Z', now), '30s')
    assert.equal(formatRelativeSwarmTime('2026-11-24T11:45:00Z', now), '15m')
    assert.equal(formatRelativeSwarmTime('2026-11-24T09:00:00Z', now), '3h')
  })

  test('computeSwarmProgress and buildSwarmMentionGraph compute threads, [done] counts, and replay edges', () => {
    const members: any[] = [
      { name: 'coordinator', role: 'coordinator', state: 'waiting', killed: false, channels: ['main'] },
      { name: 'parser', role: 'worker', state: 'waiting', killed: false, channels: ['main', 'core'] },
      { name: 'verifier', role: 'worker', state: 'working', killed: false, channels: ['main'] },
      { name: 'monitor', role: 'worker', state: 'waiting', killed: false, channels: ['main'] },
    ]
    const board: any[] = [
      { seq: 1, agent: 'coordinator', text: '@parser parse AST', time: '2026-11-24 10:00:00', request_id: 'r1' },
      { seq: 2, agent: 'parser', text: '@verifier [done] ready in #1', time: '2026-11-24 10:01:00', request_id: 'r2' },
      { seq: 3, agent: 'coordinator', text: 'ping @#core', time: '2026-11-24 10:02:00', request_id: 'r3' },
    ]

    assert.deepEqual(extractChannelMentions('ping @#core and @#ui'), ['core', 'ui'])

    const prog = computeSwarmProgress(members, board, null)
    assert.equal(prog.totalCount, 2)
    assert.equal(prog.doneCount, 1)
    assert.equal(prog.threads.length, 1)
    assert.equal(prog.threads[0].title, 'Tasks')
    assert.equal(prog.threads[0].done, 1)
    assert.equal(prog.threads[0].total, 2)

    const graphStep2 = buildSwarmMentionGraph(members, board, 2)
    assert.equal(graphStep2.clampedStep, 2)
    assert.equal(graphStep2.edges.length, 2)
    assert.ok(graphStep2.edges.some((e) => e.from === 'coordinator' && e.to === 'parser' && e.count === 1))
    assert.ok(graphStep2.edges.some((e) => e.from === 'parser' && e.to === 'verifier' && e.count === 1))

    const graphFull = buildSwarmMentionGraph(members, board)
    assert.equal(graphFull.clampedStep, 3)
    const coordToParser = graphFull.edges.find((e) => e.from === 'coordinator' && e.to === 'parser')
    assert.equal(coordToParser?.count, 2)
  })
})
