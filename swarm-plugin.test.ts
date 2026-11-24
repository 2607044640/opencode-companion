import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  resolveSwarmRoot,
  validateWorkerName,
  expandWorkerNames,
  parseMentions,
  parseScreenshotLines,
  filterBoardMessagesForMember,
  computeWakeTargets,
  detectStall,
  parseModelSpec,
  buildSwarmSystemPrompt,
  SwarmOrchestratorPlugin,
} from '../../AICore/opencode-jail/plugins/z-swarm-orchestrator.js'

const createdTempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  createdTempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of createdTempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore temp cleanup failure
    }
  }
})

describe('z-swarm-orchestrator pure helpers', () => {
  test('resolveSwarmRoot honors OPENCODE_SWARM_DIR and platform defaults', () => {
    assert.equal(resolveSwarmRoot({ OPENCODE_SWARM_DIR: 'C:/CustomSwarm' }, 'win32'), 'C:/CustomSwarm')
    assert.equal(resolveSwarmRoot({ USERPROFILE: 'C:\\Users\\Demo' }, 'win32'), path.join('C:\\Users\\Demo', '.opencode-swarm'))
    assert.equal(resolveSwarmRoot({}, 'linux'), '/mnt/c/Users/26070/.opencode-swarm')
  })

  test('validateWorkerName enforces Antigravity naming constraints', () => {
    assert.equal(validateWorkerName('reviewer-1').ok, true)
    assert.equal(validateWorkerName('worker_a').ok, true)
    assert.equal(validateWorkerName('coordinator').ok, false)
    assert.equal(validateWorkerName('coordinator-1').ok, false)
    assert.equal(validateWorkerName('all').ok, false)
    assert.equal(validateWorkerName('BadName').ok, false)
    assert.equal(validateWorkerName('-bad').ok, false)
    assert.equal(validateWorkerName('a'.repeat(25)).ok, false)
  })

  test('expandWorkerNames handles single, n copies, and tasks slice', () => {
    assert.deepEqual(expandWorkerNames({ name: 'worker' }), [{ name: 'worker', taskSuffix: '' }])
    assert.deepEqual(expandWorkerNames({ name: 'shard', n: 3 }), [
      { name: 'shard-1', taskSuffix: '' },
      { name: 'shard-2', taskSuffix: '' },
      { name: 'shard-3', taskSuffix: '' },
    ])
    assert.deepEqual(expandWorkerNames({ name: 'audit', tasks: ['src/a.ts', 'src/b.ts'] }), [
      { name: 'audit-1', taskSuffix: 'src/a.ts' },
      { name: 'audit-2', taskSuffix: 'src/b.ts' },
    ])
  })

  test('parseMentions extracts @mentions and ignores emails and URLs', () => {
    const text = 'Contact user@example.com or https://example.com/@ignored, then @coordinator and @worker-1 cc @all.'
    assert.deepEqual(parseMentions(text), ['coordinator', 'worker-1', 'all'])
  })

  test('parseScreenshotLines extracts screenshot paths and captions', () => {
    const text = [
      '@coordinator UI verified.',
      'Screenshot: /tmp/opencode/view-1.png | Dark mode header toggle',
      '  Screenshot: C:\\temp\\shot2.jpg | Roster tab populated  ',
    ].join('\n')
    assert.deepEqual(parseScreenshotLines(text), [
      { path: '/tmp/opencode/view-1.png', caption: 'Dark mode header toggle' },
      { path: 'C:\\temp\\shot2.jpg', caption: 'Roster tab populated' },
    ])
  })

  test('filterBoardMessagesForMember enforces channel visibility and seqs/since', () => {
    const messages = [
      { seq: 1, agent: 'coordinator', text: '@worker-a start', channel: 'main' },
      { seq: 2, agent: 'worker-a', text: 'working in backend', channel: 'backend' },
      { seq: 3, agent: 'worker-b', text: 'ping @worker-a check #2', channel: 'frontend' },
      { seq: 4, agent: 'worker-a', text: '@coordinator done' },
    ]
    const workerA = { name: 'worker-a', role: 'worker', channels: ['main', 'backend'] }
    const workerB = { name: 'worker-b', role: 'worker', channels: ['main', 'frontend'] }

    assert.deepEqual(
      filterBoardMessagesForMember(messages, workerA, { since: 0 }).map((m) => m.seq),
      [1, 2, 3, 4],
    )
    assert.deepEqual(
      filterBoardMessagesForMember(messages, workerB, { since: 0 }).map((m) => m.seq),
      [1, 3, 4],
    )
    assert.deepEqual(
      filterBoardMessagesForMember(messages, workerA, { seqs: [2, 99] }).map((m) => m.seq),
      [2],
    )
  })

  test('computeWakeTargets wakes @mentions, @all, and wake_mode=anything members', () => {
    const members = {
      coordinator: { name: 'coordinator', role: 'coordinator', state: 'waiting', wake_mode: 'mentions', channels: ['main'], killed: false },
      alpha: { name: 'alpha', role: 'worker', state: 'waiting', wake_mode: 'mentions', channels: ['main', 'api'], killed: false },
      beta: { name: 'beta', role: 'worker', state: 'waiting', wake_mode: 'anything', channels: ['main'], killed: false },
      gamma: { name: 'gamma', role: 'worker', state: 'killed', wake_mode: 'anything', channels: ['main'], killed: true },
    }
    assert.deepEqual(
      computeWakeTargets({
        members,
        senderName: 'alpha',
        message: { seq: 5, agent: 'alpha', text: '@coordinator result ready', channel: 'main' },
      }),
      ['coordinator', 'beta'],
    )
    assert.deepEqual(
      computeWakeTargets({
        members,
        senderName: 'coordinator',
        message: { seq: 6, agent: 'coordinator', text: 'internal api note', channel: 'api' },
      }),
      [],
    )
  })

  test('detectStall handles working non-stall, done non-stall, unread coordinator, and unanswered mention', () => {
    assert.equal(
      detectStall({
        members: {
          coordinator: { role: 'coordinator', state: 'waiting', last_read_seq: 1 },
          w1: { role: 'worker', state: 'working', last_read_seq: 1 },
        },
        board: [{ seq: 1, agent: 'coordinator', text: '@w1 go' }],
      }),
      null,
    )

    assert.equal(
      detectStall({
        members: {
          coordinator: { role: 'coordinator', state: 'waiting', last_read_seq: 2, last_post_seq: 2 },
          w1: { role: 'worker', state: 'waiting', last_read_seq: 2, last_post_seq: 1 },
        },
        board: [
          { seq: 1, agent: 'w1', text: '@coordinator finished' },
          { seq: 2, agent: 'coordinator', text: '[done] all complete' },
        ],
      }),
      null,
    )

    const unread = detectStall({
      members: {
        coordinator: { role: 'coordinator', state: 'waiting', last_read_seq: 1 },
        w1: { role: 'worker', state: 'waiting', last_read_seq: 2, last_post_seq: 2 },
      },
      board: [
        { seq: 1, agent: 'coordinator', text: '@w1 start' },
        { seq: 2, agent: 'w1', text: 'done without mention' },
      ],
    })
    assert.equal(unread?.target, 'coordinator')
    assert.match(unread?.text || '', /#2/)

    const unanswered = detectStall({
      members: {
        coordinator: { role: 'coordinator', state: 'waiting', last_read_seq: 2, last_post_seq: 2 },
        w1: { role: 'worker', state: 'waiting', last_read_seq: 1, last_post_seq: 0 },
      },
      board: [
        { seq: 1, agent: 'coordinator', text: '@w1 check this' },
        { seq: 2, agent: 'coordinator', text: '@w1 ping again' },
      ],
    })
    assert.equal(unanswered?.target, 'w1')
    assert.match(unanswered?.text || '', /#2/)
  })

  test('parseModelSpec and buildSwarmSystemPrompt handle defaults and roles', () => {
    assert.deepEqual(parseModelSpec('gemini-4-hydrogen-high'), {
      providerID: 'obsidian',
      modelID: 'gemini-4-hydrogen-high',
    })
    assert.deepEqual(parseModelSpec('opencode/big-pickle'), {
      providerID: 'opencode',
      modelID: 'big-pickle',
    })
    assert.match(buildSwarmSystemPrompt({ role: 'coordinator', swarmId: 's1', title: 'Test' }), /<swarm_coordinator/)
    assert.match(
      buildSwarmSystemPrompt({ role: 'worker', memberName: 'alpha', swarmId: 's1', workspaceDir: '/tmp/wt' }),
      /<swarm_worker name="alpha"/,
    )
  })
})

describe('z-swarm-orchestrator plugin integration', () => {
  test('swarm lifecycle: init, add worker, post_message, read_board, swarm_wait, chat.message pinning, and kill', async () => {
    const tempRoot = makeTempDir('swarm-plugin-test-')
    const prevEnv = process.env.OPENCODE_SWARM_DIR
    process.env.OPENCODE_SWARM_DIR = tempRoot

    const fetchCalls: Array<{ url: string; method: string; body: any }> = []
    const origFetch = globalThis.fetch
    let seqSessionCounter = 0

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url)
      const method = (init?.method || 'GET').toUpperCase()
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      fetchCalls.push({ url: urlStr, method, body })

      if (urlStr.endsWith('/session') || urlStr.includes('/session?')) {
        seqSessionCounter += 1
        return new Response(JSON.stringify({ id: `ses_worker_${seqSessionCounter}`, title: body?.title || 'worker' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    try {
      const plugin = await SwarmOrchestratorPlugin({
        directory: tempRoot,
        serverUrl: new URL('http://127.0.0.1:5001'),
      })

      const coordCtx = { sessionID: 'ses_coord_1', directory: tempRoot, agent: 'build' }
      const titleRes = await plugin.tool.swarm.execute({ action: 'title', title: 'Alpha Swarm' }, coordCtx)
      assert.match(titleRes.output, /"titled"/)

      const addRes = await plugin.tool.swarm.execute(
        {
          action: 'add',
          name: 'researcher',
          model: 'obsidian/gemini-4-hydrogen-high',
          workspace: 'inherit',
          brief: 'Inspect docs and report @coordinator',
        },
        coordCtx,
      )
      assert.match(addRes.output, /ses_worker_1/)

      const workerCtx = { sessionID: 'ses_worker_1', directory: tempRoot, agent: 'build' }

      // Verify chat.message enforces pinned_model for non-failover turns
      const msgOutput = { message: { model: { providerID: 'obsidian', modelID: 'grok-4.7' } }, parts: [{ type: 'text', text: 'hi' }] }
      await plugin['chat.message']!({ sessionID: 'ses_worker_1', agent: 'build' } as any, msgOutput as any)
      assert.deepEqual(msgOutput.message.model, { providerID: 'obsidian', modelID: 'gemini-4-hydrogen-high' })

      // Verify failover turn is NOT overwritten back to pinned model
      const failoverOutput = {
        message: { model: { providerID: 'obsidian', modelID: 'gpt-6.2-sol' } },
        parts: [{ type: 'text', text: '[opencode-router] failover continue' }],
      }
      await plugin['chat.message']!({ sessionID: 'ses_worker_1', agent: 'build' } as any, failoverOutput as any)
      assert.deepEqual(failoverOutput.message.model, { providerID: 'obsidian', modelID: 'gpt-6.2-sol' })

      // Verify non-blocking swarm_wait parks cleanly when no newer mentions exist
      const parkRes = await plugin.tool.swarm_wait.execute({ since: 1, mentions_only: true }, workerCtx)
      assert.match(parkRes.output, /"parked"/)

      // Verify worker posting @coordinator wakes waiting coordinator via prompt_async
      await plugin.event!({ event: { type: 'session.idle', properties: { sessionID: 'ses_coord_1' } } as any })
      const postRes = await plugin.tool.post_message.execute({ text: '@coordinator [done] Findings ready' }, workerCtx)
      assert.match(postRes.output, /"coordinator"/)

      // Verify system.transform injects swarm_worker prompt
      const sysOut = { system: [] as string[] }
      await plugin['experimental.chat.system.transform']!({ sessionID: 'ses_worker_1', model: {} as any }, sysOut)
      assert.ok(sysOut.system.some((s) => s.includes('<swarm_worker name="researcher"')))

      // Verify kill marks killed and calls abort
      const killRes = await plugin.tool.swarm.execute({ action: 'kill', name: 'researcher', reason: 'done' }, coordCtx)
      assert.match(killRes.output, /"killed"/)
      assert.ok(fetchCalls.some((c) => c.url.includes('/session/ses_worker_1/abort')))

      await plugin.dispose!()
    } finally {
      globalThis.fetch = origFetch
      if (prevEnv === undefined) delete process.env.OPENCODE_SWARM_DIR
      else process.env.OPENCODE_SWARM_DIR = prevEnv
    }
  })
})
