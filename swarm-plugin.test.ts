import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const thisDir = path.dirname(fileURLToPath(import.meta.url))
const resolveJailAsset = (relFromAICore: string) => {
  const candidates = [
    path.resolve(thisDir, '../../AICore', relFromAICore),
    path.resolve(thisDir, '../../../AICore', relFromAICore),
    path.resolve('C:/AICore', relFromAICore),
  ]
  return candidates.find((p) => fs.existsSync(p)) || candidates[0]
}
const pluginPath = resolveJailAsset('opencode-jail/plugins/z-swarm-orchestrator.js')
const corePath = resolveJailAsset('opencode-jail/lib/swarm-core.js')
const pluginMod = await import(pathToFileURL(pluginPath).href)
const coreMod = await import(pathToFileURL(corePath).href)
const resolvedMod = pluginMod.SwarmOrchestratorPlugin ? pluginMod : pluginMod.default
const resolvedCore = coreMod.resolveSwarmRoot ? coreMod : coreMod.default
const { SwarmOrchestratorPlugin } = resolvedMod
const {
  resolveSwarmRoot,
  validateWorkerName,
  expandWorkerNames,
  parseMentions,
  parseChannelMentions,
  expandGroupMentionTargets,
  parseScreenshotLines,
  filterBoardMessagesForMember,
  evaluateMessageAddressing,
  buildWakeEnvelope,
  computeWakeTargets,
  detectStall,
  parseModelSpec,
  buildSwarmSystemPrompt,
  SWARM_OPEN_BOARD_LINK,
} = resolvedCore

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

  test('parseMentions and parseChannelMentions extract targets and ignore URLs/emails', () => {
    const text = 'Contact user@example.com or https://example.com/@ignored, then @coordinator and @worker-1 cc @all ask @#parser.'
    assert.deepEqual(parseMentions(text), ['coordinator', 'worker-1', 'all'])
    assert.deepEqual(parseChannelMentions(text), ['parser'])
    assert.deepEqual(expandGroupMentionTargets(['fix', 'worker-1'], {
      'fix-1': { name: 'fix-1', killed: false },
      'fix-2': { name: 'fix-2', killed: false },
      'worker-1': { name: 'worker-1', killed: false },
    }), ['fix-1', 'fix-2', 'worker-1'])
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

  describe('wake routing for Markdown inline mention examples', () => {
    const members = {
      coordinator: { name: 'coordinator', role: 'coordinator', state: 'waiting', wake_mode: 'mentions', channels: ['main'], killed: false },
      'writer-1': { name: 'writer-1', role: 'worker', state: 'waiting', wake_mode: 'mentions', channels: ['main', 'e2e'], killed: false },
      'verifier-1': { name: 'verifier-1', role: 'worker', state: 'waiting', wake_mode: 'mentions', channels: ['main', 'e2e', 'review'], killed: false },
      'investigator-1': { name: 'investigator-1', role: 'worker', state: 'waiting', wake_mode: 'mentions', channels: ['main', 'e2e'], killed: false },
    }
    const cases = [
      { label: 'board #4 handoff with a broadcast example', text: '@writer-1 @coordinator handoff. Resolves mentions, `@all`, and `@#channel`.', wakesVerifier: false },
      { label: 'single-backtick member example', text: 'Example: `@verifier-1`. @writer-1 @coordinator handoff.', wakesVerifier: false },
      { label: 'single-backtick channel example', text: 'Example: `@#review`. @writer-1 @coordinator handoff.', wakesVerifier: false },
      { label: 'double-backtick member example containing a single backtick', text: 'Example: ``literal ` @verifier-1``. @writer-1 @coordinator handoff.', wakesVerifier: false },
      { label: 'double-backtick channel example containing a single backtick', text: 'Example: ``literal ` @#review``. @writer-1 @coordinator handoff.', wakesVerifier: false },
      { label: 'bare member mention after a quoted mention', text: '@writer-1 @coordinator handoff. Example: `@verifier-1`. Please check, @verifier-1.', wakesVerifier: true },
      { label: 'bare channel mention after a quoted mention', text: '@writer-1 @coordinator handoff. Example: `@#review`. Please check, @#review.', wakesVerifier: true },
      { label: 'bare broadcast after a quoted mention', text: '@writer-1 @coordinator handoff. Example: `@all`. Please check, @all.', wakesVerifier: true },
    ]

    for (const { label, text, wakesVerifier } of cases) {
      test(label, () => {
        const message = { seq: 4, agent: 'investigator-1', kind: 'post', channel: 'e2e', text }
        assert.deepEqual(
          computeWakeTargets({ members, senderName: message.agent, message }).sort(),
          wakesVerifier ? ['coordinator', 'verifier-1', 'writer-1'] : ['coordinator', 'writer-1'],
        )
        assert.equal(evaluateMessageAddressing({
          message,
          memberName: 'verifier-1',
          member: members['verifier-1'],
          members,
        }).matched, wakesVerifier)
      })
    }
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
    const coordPrompt = buildSwarmSystemPrompt({ role: 'coordinator', swarmId: 's1', title: 'Test' })
    assert.match(coordPrompt, /<swarm_coordinator/)
    assert.ok(coordPrompt.includes(SWARM_OPEN_BOARD_LINK))
    assert.match(coordPrompt, /swarm\(\{\s*action:\s*"models"\s*\}\)/)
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
      assert.ok(titleRes.output.includes('sidecar://swarm/swarm_board/'))

      const planRes = await plugin.tool.swarm.execute(
        {
          action: 'plan',
          goal: { title: 'Test Swarm Plan', line: 'Research and verify modules.' },
          plan_tasks: { researcher: 'Inspect docs' },
          threads: [{ id: 't1', title: 'Research', goal: 'Docs', tasks: ['researcher'] }],
        },
        coordCtx,
      )
      assert.match(planRes.output, /"planned"/)
      assert.ok(planRes.output.includes('sidecar://swarm/swarm_board/'))

      const chCreateRes = await plugin.tool.swarm.execute(
        { action: 'channel', op: 'create', channel: 'parser', topic: 'Parser module' },
        coordCtx,
      )
      assert.match(chCreateRes.output, /"channel_created"/)

      const addRes = await plugin.tool.swarm.execute(
        {
          action: 'add',
          name: 'researcher',
          model: 'obsidian/gemini-4-hydrogen-high',
          workspace: 'inherit',
          channels: ['parser'],
          brief: 'Inspect docs and report @coordinator',
        },
        coordCtx,
      )
      assert.match(addRes.output, /ses_worker_1/)
      assert.ok(addRes.output.includes('sidecar://swarm/swarm_board/'))

      const workerCtx = { sessionID: 'ses_worker_1', directory: tempRoot, agent: 'build' }

      // Add a numbered group of workers and test @#channel wakeup + group kill
      const groupAddRes = await plugin.tool.swarm.execute(
        {
          action: 'add',
          name: 'fix',
          tasks: ['fix a.ts', 'fix b.ts'],
          brief: 'Fix assigned file',
        },
        coordCtx,
      )
      assert.match(groupAddRes.output, /fix-1/)
      assert.match(groupAddRes.output, /fix-2/)
      await plugin.event!({ event: { type: 'session.idle', properties: { sessionID: 'ses_worker_1' } } as any })
      const channelCallRes = await plugin.tool.post_message.execute(
        { text: 'Ask @#parser for AST schema' },
        coordCtx,
      )
      assert.match(channelCallRes.output, /"researcher"/)

      const statusRes = await plugin.tool.swarm.execute({ action: 'status' }, coordCtx)
      assert.ok(statusRes.output.includes('sidecar://swarm/swarm_board/'))

      const chListRes = await plugin.tool.swarm.execute({ action: 'channel', op: 'list' }, coordCtx)
      assert.match(chListRes.output, /"parser"/)

      const chUnsubRes = await plugin.tool.swarm.execute(
        { action: 'channel', op: 'unsubscribe', channel: 'parser', name: 'researcher' },
        coordCtx,
      )
      assert.match(chUnsubRes.output, /"unsubscribed"/)

      const chArchiveRes = await plugin.tool.swarm.execute(
        { action: 'channel', op: 'archive', channel: 'parser' },
        coordCtx,
      )
      assert.match(chArchiveRes.output, /"channel_archived"/)

      const groupKillRes = await plugin.tool.swarm.execute({ action: 'kill', name: 'fix', reason: 'done' }, coordCtx)
      assert.match(groupKillRes.output, /fix-1/)
      assert.match(groupKillRes.output, /fix-2/)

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

  test('kind=brief isolation, buildWakeEnvelope format, and turnParked guard against trailing session.status:busy', async () => {
    const briefMsg = {
      seq: 3,
      agent: 'coordinator',
      kind: 'brief',
      channel: 'main',
      text: '@verifier-1 Contingency: if fixes are needed, tag @writer-1 or @coordinator.',
    }
    const writerMember = { name: 'writer-1', role: 'worker', state: 'waiting', wake_mode: 'mentions', channels: ['main'], killed: false }
    const verifierMember = { name: 'verifier-1', role: 'worker', state: 'working', wake_mode: 'working', channels: ['main'], killed: false }
    const coordMember = { name: 'coordinator', role: 'coordinator', state: 'waiting', wake_mode: 'mentions', channels: ['main'], killed: false }
    const membersMap = { coordinator: coordMember, 'writer-1': writerMember, 'verifier-1': verifierMember }

    assert.equal(evaluateMessageAddressing({ message: briefMsg, memberName: 'writer-1', member: writerMember, members: membersMap }).matched, false)
    assert.equal(evaluateMessageAddressing({ message: briefMsg, memberName: 'verifier-1', member: verifierMember, members: membersMap }).matched, true)
    assert.deepEqual(computeWakeTargets({ members: membersMap, senderName: 'coordinator', message: briefMsg }), ['verifier-1'])

    assert.equal(
      detectStall({
        members: {
          coordinator: { role: 'coordinator', state: 'waiting', last_read_seq: 3, last_post_seq: 3 },
          'writer-1': { role: 'worker', state: 'waiting', last_read_seq: 2, last_post_seq: 0 },
          'verifier-1': { role: 'worker', state: 'waiting', last_read_seq: 3, last_post_seq: 3 },
        },
        board: [briefMsg],
      })?.target,
      'coordinator',
    )

    const envText = buildWakeEnvelope({
      targetName: 'writer-1',
      seq: 4,
      senderName: 'investigator-1',
      lastReadSeq: 2,
      channel: 'main',
      reason: '@writer-1',
      preview: '@writer-1 [done] Investigation complete; please synthesize result.md now.',
    })
    assert.match(envText, /matched @writer-1/)
    assert.match(envText, /Preview: @writer-1 \[done\] Investigation complete/)
    assert.match(envText, /read_board\(\{ since: 2 \}\)/)

    const tempRoot = makeTempDir('swarm-park-guard-')
    const prevEnv = process.env.OPENCODE_SWARM_DIR
    process.env.OPENCODE_SWARM_DIR = tempRoot
    const promptAsyncCalls: Array<{ url: string; body: any }> = []
    const origFetch = globalThis.fetch
    let seqId = 0

    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url)
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      if (urlStr.endsWith('/session') || urlStr.includes('/session?')) {
        seqId += 1
        return new Response(JSON.stringify({ id: `ses_w_${seqId}` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (urlStr.includes('/prompt_async')) {
        promptAsyncCalls.push({ url: urlStr, body })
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
      const coordCtx = { sessionID: 'ses_coord_guard', directory: tempRoot, agent: 'build' }
      await plugin.tool.swarm.execute({ action: 'add', name: 'writer-1', brief: 'Wait for findings' }, coordCtx)
      await plugin.tool.swarm.execute({ action: 'add', name: 'verifier-1', brief: 'Wait then verify, fallback @writer-1' }, coordCtx)

      const writerCtx = { sessionID: 'ses_w_1', directory: tempRoot, agent: 'build' }
      const verifierCtx = { sessionID: 'ses_w_2', directory: tempRoot, agent: 'build' }

      // writer-1 calls swarm_wait(since: 1) -> #2 is verifier-1's brief mentioning @writer-1 in contingency; MUST park!
      const writerWait = await plugin.tool.swarm_wait.execute({ since: 1, mentions_only: true }, writerCtx)
      assert.match(writerWait.output, /"parked"/)

      // verifier-1 parks too, then receives trailing session.status: busy before session.idle
      const verPark = await plugin.tool.swarm_wait.execute({ since: 2, mentions_only: true }, verifierCtx)
      assert.match(verPark.output, /"parked"/)
      await plugin.event!({ event: { type: 'session.status', properties: { sessionID: 'ses_w_2', status: { type: 'busy' } } } as any })

      // Verify verifier-1 remained waiting/mentions in status (not flipped back to working)
      const statusAfterBusy = await plugin.tool.swarm.execute({ action: 'status' }, coordCtx)
      const parsedStatus = JSON.parse(statusAfterBusy.output)
      assert.equal(parsedStatus.members['verifier-1'].state, 'waiting')
      assert.equal(parsedStatus.members['verifier-1'].wake_mode, 'mentions')

      // Unrelated coordinator post targeting @writer-1 ONLY must not wake verifier-1 before or at idle
      await plugin.tool.post_message.execute({ text: '@writer-1 please begin' }, coordCtx)
      const verCountBeforeIdle = promptAsyncCalls.filter((c) => c.url.includes('ses_w_2')).length
      await plugin.event!({ event: { type: 'session.idle', properties: { sessionID: 'ses_w_2' } } as any })
      const verCountAfterIdle = promptAsyncCalls.filter((c) => c.url.includes('ses_w_2')).length
      assert.equal(verCountAfterIdle, verCountBeforeIdle)

      await plugin.dispose!()
    } finally {
      globalThis.fetch = origFetch
      if (prevEnv === undefined) delete process.env.OPENCODE_SWARM_DIR
      else process.env.OPENCODE_SWARM_DIR = prevEnv
    }
  })
})
