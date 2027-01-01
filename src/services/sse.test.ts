import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { GlobalEventStreamManager, type ConnectionChangePayload } from './sse'

function makeControlledStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      controller = ctrl
    },
  })
  return {
    stream,
    push: (text: string) => controller.enqueue(encoder.encode(text)),
    close: () => {
      try {
        controller.close()
      } catch {}
    },
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('RealtimeHub (GlobalEventStreamManager) Bug 2 resilience', () => {
  test('Bug 2A: rejects 410/HTML on /global/event and auto-switches to V2 /api/event', async () => {
    const requestedUrls: string[] = []
    let mode: 'v1' | 'v2' = 'v1'
    const v2Stream = makeControlledStream()

    const hub = new GlobalEventStreamManager({
      enableBrowserHub: false,
      resolveBaseUrl: () => 'http://127.0.0.1:5176/opencode-proxy',
      getMode: () => mode,
      detectMode: async (force?: boolean) => {
        if (force) mode = 'v2'
        return mode
      },
      retryBaseMs: 20,
      heartbeatTimeoutMs: 5_000,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url.endsWith('/global/event')) {
          return new Response(JSON.stringify({ ok: false, code: 'UPSTREAM_SSE_HTML_FALLBACK' }), {
            status: 410,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(v2Stream.stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }) as typeof fetch,
    })

    const receivedDeltas: string[] = []
    hub.onPartDelta((d) => receivedDeltas.push(d.delta))

    try {
      hub.connect()
      await wait(120)

      assert.equal(hub.isConnected, true)
      assert.equal(requestedUrls[0], 'http://127.0.0.1:5176/opencode-proxy/global/event')
      assert.equal(requestedUrls[1], 'http://127.0.0.1:5176/opencode-proxy/api/event')

      v2Stream.push(
        'data: {"type":"session.text.delta","data":{"sessionID":"ses_1","assistantMessageID":"msg_1","ordinal":0,"delta":"hello"}}\n\n',
      )
      await wait(30)
      assert.deepEqual(receivedDeltas, ['hello'])
    } finally {
      v2Stream.close()
      hub.destroy()
    }
  })

  test('Bug 2B: heartbeat watchdog aborts silent half-open stream, reconnects, and emits reconnected=true', async () => {
    let connectCount = 0
    const streams = [makeControlledStream(), makeControlledStream()]
    const changes: ConnectionChangePayload[] = []

    let stream1Beat: ReturnType<typeof setInterval> | null = null
    const hub = new GlobalEventStreamManager({
      enableBrowserHub: false,
      resolveBaseUrl: () => 'http://127.0.0.1:5176/opencode-proxy',
      getMode: () => 'v2',
      detectMode: async () => 'v2',
      heartbeatTimeoutMs: 90,
      heartbeatCheckMs: 25,
      retryBaseMs: 20,
      fetchImpl: (async () => {
        const idx = Math.min(connectCount, streams.length - 1)
        connectCount += 1
        if (idx === 1 && !stream1Beat) {
          stream1Beat = setInterval(() => {
            try {
              streams[1].push(': heartbeat\n\n')
            } catch {}
          }, 35)
        }
        return new Response(streams[idx].stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }) as typeof fetch,
    })

    hub.onConnectionChange((c) => changes.push(c))

    try {
      hub.connect()
      await wait(30)
      assert.equal(hub.isConnected, true)
      assert.equal(connectCount, 1)

      // Stream 0 goes completely silent past 90ms -> watchdog must abort & reconnect to Stream 1
      await wait(220)
      assert.ok(connectCount >= 2, `Expected reconnect after silence, got connectCount=${connectCount}`)
      assert.equal(hub.isConnected, true)
      assert.ok(
        changes.some((c) => c.connected === true && c.reconnected === true),
        `Expected reconnected=true event, got ${JSON.stringify(changes)}`,
      )
    } finally {
      if (stream1Beat) clearInterval(stream1Beat)
      streams.forEach((s) => s.close())
      hub.destroy()
    }
  })

  test('Bug 2B: SSE : heartbeat / : proxy-keepalive comments prevent false watchdog reconnects', async () => {
    let connectCount = 0
    const stream = makeControlledStream()

    const hub = new GlobalEventStreamManager({
      enableBrowserHub: false,
      resolveBaseUrl: () => 'http://127.0.0.1:5176/opencode-proxy',
      getMode: () => 'v2',
      detectMode: async () => 'v2',
      heartbeatTimeoutMs: 120,
      heartbeatCheckMs: 30,
      retryBaseMs: 20,
      fetchImpl: (async () => {
        connectCount += 1
        return new Response(stream.stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }) as typeof fetch,
    })

    try {
      hub.connect()
      await wait(30)
      for (let i = 0; i < 4; i++) {
        stream.push(': proxy-keepalive\n\n')
        await wait(50)
      }
      assert.equal(connectCount, 1, 'Healthy keepalive comments must keep single stream alive')
      assert.equal(hub.isConnected, true)
    } finally {
      stream.close()
      hub.destroy()
    }
  })
})
