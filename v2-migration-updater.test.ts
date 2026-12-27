import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  buildV2PromptPayload,
  joinV2ConfigDocs,
  joinV2ProvidersAndModels,
  normalizeV2Message,
  normalizeV2Project,
  V2SseTranslator,
} from './src/services/v2-adapter'
import { deriveUpdateBannerPresentation } from './src/components/layout/OpencodeUpdateBanner'
import { formatBasicAuthHeader, getDaemonSecret } from './daemon-auth.mjs'
import { _resetBackendModeForTests, reconcileStartupDefaultMode, switchBackendMode } from './backend-mode.mjs'
import {
  checkAndUpdateOpencode,
  compareSemver,
  loadUpdaterStatus,
  windowsPathToWsl,
} from './opencode-updater.mjs'

describe('V2 adapter & SSE translator', () => {
  test('normalizes V2 canonical project and joins provider/model tables', () => {
    const p = normalizeV2Project({ id: 'prj_1', canonical: '/home/developer/projects/APISpace', time: { created: 100, updated: 200 } })
    assert.equal(p.worktree, '/home/developer/projects/APISpace')

    const joined = joinV2ProvidersAndModels(
      [{ id: 'obsidian', name: 'Obsidian' }],
      [{ id: 'gpt-6.2-sol', modelID: 'gpt-6.2-sol', providerID: 'obsidian', name: 'GPT 6.2 Sol' }],
    )
    assert.equal(joined.length, 1)
    assert.equal(joined[0].models['gpt-6.2-sol'].name, 'GPT 6.2 Sol')

    const cfg = joinV2ConfigDocs([{ type: 'document', info: { default_agent: 'build' } }])
    assert.equal((cfg as any).default_agent, 'build')
  })

  test('normalizes V2 flat assistant & user messages with tool states', () => {
    const userMsg = normalizeV2Message({
      type: 'user',
      id: 'msg_u1',
      sessionID: 'ses_1',
      text: 'check file',
      files: [{ uri: 'file:///tmp/a.png', source: { type: 'uri', uri: 'file:///tmp/a.png' }, mime: 'image/png', name: 'a.png' }],
      time: { created: 10 },
    })
    assert.ok(userMsg)
    assert.equal(userMsg.info.role, 'user')
    assert.equal(userMsg.parts.length, 2)
    assert.equal(userMsg.parts[0].type, 'file')

    const asstMsg = normalizeV2Message({
      type: 'assistant',
      id: 'msg_a1',
      sessionID: 'ses_1',
      agent: 'build',
      model: { id: 'gpt-6.2-sol', providerID: 'obsidian' },
      time: { created: 20, completed: 30 },
      content: [
        { type: 'text', text: 'Working...' },
        {
          type: 'tool',
          id: 'call_1',
          name: 'bash',
          state: {
            status: 'completed',
            input: { command: 'ls' },
            content: [{ type: 'text', text: 'ok.txt' }],
          },
        },
      ],
    })
    assert.ok(asstMsg)
    assert.equal(asstMsg.info.modelID, 'gpt-6.2-sol')
    assert.equal((asstMsg.parts[1] as any).tool, 'bash')
    assert.equal((asstMsg.parts[1] as any).state.output, 'ok.txt')

    const promptBody = buildV2PromptPayload(
      [{ type: 'text', text: 'hello' }, { type: 'file', url: 'data:image/png;base64,abc', filename: 'x.png', mime: 'image/png' } as any],
    )
    assert.equal(promptBody.text, 'hello')
    assert.equal((promptBody as any).agents, undefined)
    assert.equal(promptBody.files?.[0]?.source?.type, 'inline')
  })

  test('V2SseTranslator maps tool name across input.started -> called -> success & text delta', () => {
    const t = new V2SseTranslator()
    const started = t.translate({
      type: 'session.text.started',
      created: 100,
      data: { sessionID: 's1', assistantMessageID: 'm1', ordinal: 0 },
    })
    assert.ok(started.some((e) => e.type === 'message.part.updated'))

    const delta = t.translate({
      type: 'session.text.delta',
      created: 101,
      data: { sessionID: 's1', assistantMessageID: 'm1', ordinal: 0, delta: 'Hi' },
    })
    const deltaEvt = delta.find((e) => e.type === 'message.part.delta')
    assert.equal(deltaEvt?.properties?.delta, 'Hi')

    t.translate({
      type: 'session.tool.input.started',
      created: 102,
      data: { sessionID: 's1', assistantMessageID: 'm1', id: 'tc_1', name: 'read' },
    })
    const success = t.translate({
      type: 'session.tool.success',
      created: 103,
      data: {
        sessionID: 's1',
        assistantMessageID: 'm1',
        id: 'tc_1',
        content: [{ type: 'text', text: 'file body' }],
      },
    })
    const toolUpdated = success.find((e) => e.type === 'message.part.updated')
    assert.equal(toolUpdated?.properties?.part?.tool, 'read')
    assert.equal(toolUpdated?.properties?.part?.state?.status, 'completed')
    assert.equal(toolUpdated?.properties?.part?.state?.output, 'file body')
  })
})

describe('Daemon auth & OpenCode auto-updater', () => {
  test('a forced WSL update cannot run while the Windows backend is active', async (t) => {
    t.after(_resetBackendModeForTests)
    await switchBackendMode('windows', {
      windowsOnly: true,
      readAuth: () => '',
      fetchImpl: async () => new Response('{}'),
    })
    let touchedRegistry = false
    await assert.rejects(checkAndUpdateOpencode({
      force: true,
      configPath: path.join(os.tmpdir(), `nonexistent-oc-config-${crypto.randomUUID()}.json`),
      statusPath: path.join(os.tmpdir(), `oc-blocked-upd-${crypto.randomUUID()}.json`),
      fetchImpl: async () => {
        touchedRegistry = true
        return new Response('{}')
      },
    }), { statusCode: 409 })
    assert.equal(touchedRegistry, false)
  })

  test('WSL updater is blocked while reconcileStartupDefaultMode is still running', async (t) => {
    t.after(_resetBackendModeForTests)
    let releaseSync!: () => void
    const syncGate = new Promise<void>((r) => {
      releaseSync = r
    })
    const reconcilePromise = reconcileStartupDefaultMode({
      exec: async (_cmd: string, args: string[]) => {
        if (args.some((a) => a.includes('sync_shared_db.py'))) await syncGate
        return { stdout: '', stderr: '' }
      },
      fetchImpl: async () => ({ ok: false }) as any,
      readAuth: () => '',
      fs: { existsSync: () => false, readFileSync: () => '', unlinkSync: () => {} },
    })

    // Allow reconcileStartupDefaultMode to enter syncSharedDbForMode
    await new Promise((r) => setTimeout(r, 20))
    let touchedRegistry = false
    await assert.rejects(checkAndUpdateOpencode({
      force: true,
      configPath: path.join(os.tmpdir(), `nonexistent-oc-config-${crypto.randomUUID()}.json`),
      statusPath: path.join(os.tmpdir(), `oc-blocked-reconcile-${crypto.randomUUID()}.json`),
      fetchImpl: async () => {
        touchedRegistry = true
        return new Response('{}')
      },
    }), { statusCode: 409 })
    assert.equal(touchedRegistry, false)

    releaseSync()
    const status = await reconcilePromise
    assert.equal(status.switching, false)
    assert.equal(status.mode, 'linux')
  })

  test('compareSemver & Basic auth formatting', () => {
    assert.equal(compareSemver('2.4.4', '1.19.5'), 1)
    assert.equal(compareSemver('v2.4.4', '2.4.4'), 0)
    assert.equal(compareSemver('2.4.4-beta.1', '2.4.4'), -1)

    const auth = formatBasicAuthHeader('secret123', 'opencode')
    assert.equal(auth, `Basic ${Buffer.from('opencode:secret123').toString('base64')}`)
    assert.equal(getDaemonSecret({ env: { OPENCODE_PASSWORD: 'abc' }, secretPath: '' }), 'abc')
  })

  test('updater records loud error state cleanly when registry fails & banner exposes it', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-upd-test-'))
    const statusPath = path.join(tmpDir, 'status.json')
    const configPath = path.join(tmpDir, 'config.json')
    try {
      const result = await checkAndUpdateOpencode({
        statusPath,
        configPath,
        registryUrl: 'http://127.0.0.1:59998/fail-test',
        fetchImpl: async () => new Response('upstream bad gateway', { status: 502 }),
      })
      assert.equal(result.state, 'error')
      assert.equal(result.error.phase, 'check_registry')
      assert.equal(result.error.code, 'REGISTRY_UNREACHABLE')
      assert.match(result.error.message, /HTTP 502|Failed/)

      const persisted = loadUpdaterStatus({ statusPath, configPath })
      assert.equal(persisted.state, 'error')
      assert.equal(deriveUpdateBannerPresentation(persisted, null, null), 'error')
      assert.equal(deriveUpdateBannerPresentation(persisted, persisted.error.occurredAt, null), 'none')
      assert.equal(deriveUpdateBannerPresentation(persisted, 'older-ts', null), 'error')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('updater upgrades when outdated and verifies checksum + installFn', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-upd-ok-'))
    const statusPath = path.join(tmpDir, 'status.json')
    const configPath = path.join(tmpDir, 'config.json')
    const cacheDir = path.join(tmpDir, 'cache')
    const secretPath = path.join(tmpDir, '.secret')
    fs.writeFileSync(secretPath, 'test-secret\n', 'utf8')

    const fakeCli = Buffer.from('fake-cli-tgz')
    const cliIntegrity = `sha512-${crypto.createHash('sha512').update(fakeCli).digest('base64')}`

    try {
      const res = await checkAndUpdateOpencode({
        statusPath,
        configPath,
        cacheDir,
        secretPath,
        registryUrl: 'https://registry.npmjs.org/@opencode/cli/latest',
        fetchImpl: async (url: string | URL) => {
          const u = String(url)
          if (u.endsWith('/@opencode/cli/latest')) {
            return new Response(
              JSON.stringify({
                version: '2.4.4',
                dist: { tarball: 'https://registry.npmjs.org/cli-2.4.4.tgz', integrity: cliIntegrity },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          if (u.endsWith('/cli-2.4.4.tgz')) {
            return new Response(fakeCli, { status: 200 })
          }
          if (u.endsWith('/global/health')) {
            return new Response(JSON.stringify({ healthy: true, version: '1.19.5' }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response('not found', { status: 404 })
        },
        execAsync: async () => ({
          stdout: 'VER=1.19.5\nEXEC=ExecStart=/usr/bin/opencode web --port 5001 --hostname 0.0.0.0\n',
          stderr: '',
        }),
        installFn: async ({ targetVersion }: { targetVersion: string }) => {
          await assert.rejects(switchBackendMode('windows', { windowsOnly: false }), { statusCode: 409 })
          return { daemonVersion: targetVersion, pluginCount: 10 }
        },
      })

      assert.equal(res.state, 'updated')
      assert.equal(res.currentVersion, '2.4.4')
      assert.equal(res.daemonVersion, '2.4.4')
      assert.equal(res.error, null)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('windowsPathToWsl maps mounted workspace cache paths without relying on /mnt/c', () => {
    assert.equal(
      windowsPathToWsl('C:\\APISpace\\opencode-companion\\data\\opencode-cache\\cli-2.4.6.tgz'),
      '/home/developer/projects/APISpace/opencode-companion/data/opencode-cache/cli-2.4.6.tgz',
    )
    assert.equal(
      windowsPathToWsl('C:\\scripts\\safe_delete_agent.py'),
      '/mnt/scripts/safe_delete_agent.py',
    )
  })
})
