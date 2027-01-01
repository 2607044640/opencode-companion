import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {
  createDaemonProxy,
  isAllowedLoopbackOrigin,
  isAllowedRelayQuotaTarget,
} from './daemon-proxy.mjs'
import { createHostRouter } from './host-router.mjs'

function listenEphemeral(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve(typeof addr === 'object' && addr ? addr.port : 0)
    })
  })
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

describe('daemon-proxy security & Bug 2 SSE hardening', () => {
  test('isAllowedLoopbackOrigin accepts loopback origins and blocks external origins', () => {
    assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:5173'), true)
    assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1:5176'), true)
    assert.equal(isAllowedLoopbackOrigin('http://localhost:5173'), true)
    assert.equal(isAllowedLoopbackOrigin('https://evil.example.com'), false)
    assert.equal(isAllowedLoopbackOrigin('http://127.0.0.1.evil.com'), false)
    assert.equal(isAllowedLoopbackOrigin(''), false)
  })

  test('isAllowedRelayQuotaTarget blocks SSRF to local daemons & private IPs while allowing relays + :3000 gateway', () => {
    assert.equal(isAllowedRelayQuotaTarget('https://llmfree.work/api/user/self'), true)
    assert.equal(isAllowedRelayQuotaTarget('http://127.0.0.1:3000/api/status'), true)
    assert.equal(isAllowedRelayQuotaTarget('http://127.0.0.1:5001/session'), false)
    assert.equal(isAllowedRelayQuotaTarget('http://127.0.0.1:5002/api/session'), false)
    assert.equal(isAllowedRelayQuotaTarget('http://127.0.0.1:5173/api/relays/presets'), false)
    assert.equal(isAllowedRelayQuotaTarget('http://169.254.169.254/latest/meta-data/'), false)
    assert.equal(isAllowedRelayQuotaTarget('http://192.168.1.10/admin'), false)
    assert.equal(isAllowedRelayQuotaTarget('http://10.0.0.5/secret'), false)
    assert.equal(isAllowedRelayQuotaTarget('file:///etc/passwd'), false)
  })

  test('Bug 2A: SSE proxy rejects HTML SPA fallback with 410 JSON instead of spoofing text/event-stream', async () => {
    const mockUpstream = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><body>SPA</body></html>')
    })
    const upstreamPort = await listenEphemeral(mockUpstream)
    const proxy = createDaemonProxy({
      getPort: () => upstreamPort,
      readAuth: () => '',
      sseKeepaliveMs: 0,
    })
    const proxyServer = http.createServer((req, res) => proxy.handleProxyRequest(req, res))
    const proxyPort = await listenEphemeral(proxyServer)

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/opencode-proxy/global/event`, {
        headers: { Accept: 'text/event-stream' },
      })
      assert.equal(res.status, 410)
      assert.match(res.headers.get('content-type') || '', /application\/json/)
      const body = (await res.json()) as any
      assert.equal(body.ok, false)
      assert.equal(body.code, 'UPSTREAM_SSE_HTML_FALLBACK')
      assert.equal(proxy.getActiveSseCount(), 0)
    } finally {
      await closeServer(proxyServer)
      await closeServer(mockUpstream)
    }
  })

  test('Bug 2C: SSE proxy emits keepalive and closes active streams immediately on closeAllSseClients', async () => {
    const mockUpstream = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write('data: {"type":"server.connected","data":{}}\n\n')
    })
    const upstreamPort = await listenEphemeral(mockUpstream)
    const proxy = createDaemonProxy({
      getPort: () => upstreamPort,
      readAuth: () => '',
      sseKeepaliveMs: 40,
    })
    const proxyServer = http.createServer((req, res) => proxy.handleProxyRequest(req, res))
    const proxyPort = await listenEphemeral(proxyServer)

    try {
      const res = await fetch(`http://127.0.0.1:${proxyPort}/opencode-proxy/api/event`, {
        headers: { Accept: 'text/event-stream' },
      })
      assert.equal(res.status, 200)
      assert.match(res.headers.get('content-type') || '', /text\/event-stream/)

      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let seen = ''

      while (!seen.includes(': proxy-keepalive')) {
        const chunk = await reader.read()
        if (chunk.done) break
        seen += decoder.decode(chunk.value, { stream: true })
      }
      assert.ok(seen.includes('server.connected'))
      assert.ok(seen.includes(': proxy-keepalive'))
      assert.equal(proxy.getActiveSseCount(), 1)

      const closed = proxy.closeAllSseClients('mode-switch')
      assert.equal(closed, 1)

      // Stream must end promptly after closeAllSseClients
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        seen += decoder.decode(chunk.value, { stream: true })
      }
      assert.ok(seen.includes(': proxy-closing mode-switch'))
      assert.equal(proxy.getActiveSseCount(), 0)
    } finally {
      await closeServer(proxyServer)
      await closeServer(mockUpstream)
    }
  })

  test('host-router blocks cross-origin requests to /api/relays/presets and /api/proxy/relay-quota', async () => {
    let execCalls = 0
    const router = createHostRouter({
      execFileImpl: async () => {
        execCalls += 1
        return { stdout: '[]', stderr: '' }
      },
    })
    const server = http.createServer((req, res) => {
      void router.handleRequest(req, res).then((handled) => {
        if (!handled) {
          res.writeHead(404)
          res.end()
        }
      })
    })
    const port = await listenEphemeral(server)

    try {
      const evilRes = await fetch(`http://127.0.0.1:${port}/api/relays/presets`, {
        headers: { Origin: 'https://evil.example' },
      })
      assert.equal(evilRes.status, 403)
      assert.equal(evilRes.headers.get('access-control-allow-origin'), null)

      const ssrfRes = await fetch(
        `http://127.0.0.1:${port}/api/proxy/relay-quota?target=${encodeURIComponent('http://127.0.0.1:5002/api/info')}`,
      )
      assert.equal(ssrfRes.status, 403)

      // Loopback origin works and caches async execFile results
      const ok1 = await fetch(`http://127.0.0.1:${port}/api/relays/presets`, {
        headers: { Origin: 'http://127.0.0.1:5176' },
      })
      assert.equal(ok1.status, 200)
      assert.equal(ok1.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5176')

      const ok2 = await fetch(`http://127.0.0.1:${port}/api/relays/presets`, {
        headers: { Origin: 'http://127.0.0.1:5176' },
      })
      assert.equal(ok2.status, 200)
      assert.ok(execCalls <= 1, `Expected cached presets (<=1 execFile call), got ${execCalls}`)
    } finally {
      router.dispose()
      await closeServer(server)
    }
  })
})
