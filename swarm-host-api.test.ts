import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { handleSwarmApi } from './swarm-host-api.mjs'
import { handleHostApi } from './host-api.mjs'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore temp cleanup failure
    }
  }
})

async function invokeSwarmApi(
  url: string,
  method: string,
  bodyObj: unknown,
  swarmRoot: string,
  fetchImpl: typeof fetch,
) {
  const req: any =
    bodyObj !== undefined
      ? Object.assign(Readable.from([Buffer.from(JSON.stringify(bodyObj), 'utf8')]), { url, method })
      : { url, method, on: () => {} }

  let status = 0
  let headers: Record<string, string> = {}
  let rawBody: Buffer | string = ''
  const res: any = {
    headersSent: false,
    on: () => {},
    writeHead(s: number, h: Record<string, string> = {}) {
      status = s
      headers = h
      this.headersSent = true
    },
    end(chunk?: Buffer | string) {
      rawBody = chunk ?? ''
    },
  }

  const handled = await handleSwarmApi(req, res, {
    swarmRoot,
    fetchImpl,
    daemonBaseUrl: 'http://127.0.0.1:5001',
  })
  return { handled, status, headers, rawBody }
}

describe('swarm-host-api', () => {
  test('full swarm host lifecycle: start, list, state, post, worker actions, screenshot security', async () => {
    const swarmRoot = makeTempDir('swarm-host-api-test-')
    const daemonCalls: Array<{ url: string; method: string; body: any }> = []
    let workerCounter = 0

    const mockFetch = (async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url)
      const method = (init?.method || 'GET').toUpperCase()
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      daemonCalls.push({ url: urlStr, method, body })

      const parsedUrl = new URL(urlStr)
      if (parsedUrl.pathname === '/session' && method === 'POST') {
        workerCounter += 1
        return new Response(JSON.stringify({ id: `ses_w_${workerCounter}`, title: body?.title || 'worker' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    // 1. start
    const startRes = await invokeSwarmApi(
      '/api/swarm/start',
      'POST',
      {
        sessionId: 'ses_coord_main',
        directory: '/home/developer/projects/APISpace/opencode-companion',
        title: 'UI Swarm',
        initialBrief: 'Split into worker tasks',
      },
      swarmRoot,
      mockFetch,
    )
    assert.equal(startRes.handled, true)
    assert.equal(startRes.status, 200)
    const startJson = JSON.parse(String(startRes.rawBody))
    assert.equal(startJson.found, true)
    assert.equal(startJson.members.title, 'UI Swarm')
    assert.ok(daemonCalls.some((c) => c.url.includes('/session/ses_coord_main/prompt_async')))

    // 2. list
    const listRes = await invokeSwarmApi('/api/swarm/list', 'GET', undefined, swarmRoot, mockFetch)
    assert.equal(listRes.status, 200)
    const listJson = JSON.parse(String(listRes.rawBody))
    assert.equal(listJson.swarms.length, 1)
    assert.equal(listJson.swarms[0].swarmId, 'ses_coord_main')

    // 3. worker add
    const addRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      {
        swarmId: 'ses_coord_main',
        action: 'add',
        name: 'ui-builder',
        model: 'obsidian/gemini-4-hydrogen-high',
        workspace: 'inherit',
        brief: 'Build SwarmDrawerModal',
      },
      swarmRoot,
      mockFetch,
    )
    assert.equal(addRes.status, 200)
    const addJson = JSON.parse(String(addRes.rawBody))
    assert.equal(addJson.worker.session_id, 'ses_w_1')

    // 4. worker model switch
    const modelRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      {
        swarmId: 'ses_coord_main',
        action: 'model',
        name: 'ui-builder',
        model: 'obsidian/claude-sonnet-5-5-high',
      },
      swarmRoot,
      mockFetch,
    )
    assert.equal(modelRes.status, 200)
    const modelJson = JSON.parse(String(modelRes.rawBody))
    assert.equal(modelJson.member.desired_model, 'obsidian/claude-sonnet-5-5-high')

    // 5. worker nudge
    const nudgeRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      { swarmId: 'ses_coord_main', action: 'nudge', name: 'ui-builder' },
      swarmRoot,
      mockFetch,
    )
    assert.equal(nudgeRes.status, 200)

    // 6. post with @mention & Screenshot line
    const pngPath = path.join(swarmRoot, 'shot-1.png')
    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    const postRes = await invokeSwarmApi(
      '/api/swarm/post',
      'POST',
      {
        swarmId: 'ses_coord_main',
        text: `@ui-builder please check\nScreenshot: ${pngPath} | Verified modal`,
      },
      swarmRoot,
      mockFetch,
    )
    assert.equal(postRes.status, 200)
    const postJson = JSON.parse(String(postRes.rawBody))
    assert.deepEqual(postJson.woken, ['ui-builder'])

    // 7. plan update & state fetch by worker sessionId
    const planRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      {
        swarmId: 'ses_coord_main',
        action: 'plan',
        goal: { title: 'Ship Swarm UI', line: 'Add board, roster, and overview.' },
        tasks: { 'ui-builder': 'Build modal' },
        threads: [{ id: 't-ui', title: 'UI', goal: 'Render swarm drawer', tasks: ['ui-builder'] }],
      },
      swarmRoot,
      mockFetch,
    )
    assert.equal(planRes.status, 200)

    const stateRes = await invokeSwarmApi('/api/swarm/state?sessionId=ses_w_1', 'GET', undefined, swarmRoot, mockFetch)
    assert.equal(stateRes.status, 200)
    const stateJson = JSON.parse(String(stateRes.rawBody))
    assert.equal(stateJson.found, true)
    assert.equal(stateJson.plan.goal.title, 'Ship Swarm UI')
    assert.equal(stateJson.screenshots.length, 1)

    // 8. stop and kill
    const stopRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      { swarmId: 'ses_coord_main', action: 'stop', name: 'ui-builder' },
      swarmRoot,
      mockFetch,
    )
    assert.equal(stopRes.status, 200)
    assert.equal(JSON.parse(String(stopRes.rawBody)).member.state, 'stopped')

    const killRes = await invokeSwarmApi(
      '/api/swarm/worker/action',
      'POST',
      { swarmId: 'ses_coord_main', action: 'kill', name: 'ui-builder' },
      swarmRoot,
      mockFetch,
    )
    assert.equal(killRes.status, 200)
    assert.equal(JSON.parse(String(killRes.rawBody)).member.killed, true)

    // 9. screenshot security checks
    const okShot = await invokeSwarmApi(
      `/api/swarm/screenshot?path=${encodeURIComponent(pngPath)}`,
      'GET',
      undefined,
      swarmRoot,
      mockFetch,
    )
    assert.equal(okShot.status, 200)
    assert.equal(okShot.headers['Content-Type'], 'image/png')

    const envShot = await invokeSwarmApi(
      `/api/swarm/screenshot?path=${encodeURIComponent(path.join(swarmRoot, '.env'))}`,
      'GET',
      undefined,
      swarmRoot,
      mockFetch,
    )
    assert.ok(envShot.status === 400 || envShot.status === 403)

    const txtShot = await invokeSwarmApi(
      `/api/swarm/screenshot?path=${encodeURIComponent(path.join(swarmRoot, 'notes.txt'))}`,
      'GET',
      undefined,
      swarmRoot,
      mockFetch,
    )
    assert.ok(txtShot.status === 400 || txtShot.status === 403)

    const traversalShot = await invokeSwarmApi(
      `/api/swarm/screenshot?path=${encodeURIComponent('../../secret.png')}`,
      'GET',
      undefined,
      swarmRoot,
      mockFetch,
    )
    assert.ok(traversalShot.status === 400 || traversalShot.status === 403)
  })

  test('handleHostApi forwards /api/swarm/* routes cleanly', async () => {
    const prev = process.env.OPENCODE_SWARM_DIR
    const tempRoot = makeTempDir('swarm-host-forward-')
    process.env.OPENCODE_SWARM_DIR = tempRoot
    try {
      let bodyData = ''
      const req: any = { url: '/api/swarm/list', method: 'GET', on: () => {} }
      const res: any = {
        statusCode: 0,
        writeHead(s: number) {
          this.statusCode = s
        },
        setHeader: () => {},
        end(d: string) {
          bodyData = d
        },
      }
      const handled = await handleHostApi(req, res)
      assert.equal(handled, true)
      assert.equal(res.statusCode, 200)
      assert.deepEqual(JSON.parse(bodyData), { ok: true, swarms: [] })
    } finally {
      if (prev === undefined) delete process.env.OPENCODE_SWARM_DIR
      else process.env.OPENCODE_SWARM_DIR = prev
    }
  })
})
