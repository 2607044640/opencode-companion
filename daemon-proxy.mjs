import http from 'node:http'
import net from 'node:net'
import { getActiveDaemonPort } from './backend-mode.mjs'
import { readDaemonAuthHeader } from './daemon-auth.mjs'

export const DEFAULT_NON_SSE_TIMEOUT_MS = 30_000
export const DEFAULT_SSE_KEEPALIVE_MS = 15_000

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i

export function isAllowedLoopbackOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false
  return LOOPBACK_ORIGIN_RE.test(origin.trim())
}

/**
 * Applies strict loopback-only CORS headers.
 * - Same-origin / non-browser requests (no Origin header): allowed.
 * - Browser requests from http://127.0.0.1:* or http://localhost:*: reflected cleanly.
 * - Cross-origin requests from external sites: rejected (returns false, no ACAO emitted).
 */
export function applyLoopbackCors(req, res, { methods = 'GET, POST, PUT, PATCH, DELETE, OPTIONS', headers = 'Content-Type, Authorization' } = {}) {
  const origin = req?.headers?.origin
  if (!origin) {
    return true
  }
  if (!isAllowedLoopbackOrigin(origin)) {
    return false
  }
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader('Access-Control-Allow-Headers', headers)
  return true
}

function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split('.').map((n) => Number(n))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/**
 * Validates target URLs for /api/proxy/relay-quota to prevent SSRF against local
 * unauthenticated daemons (:5000/:5001/:5002/:5173) or private LAN/metadata IPs.
 * Allows external http(s) relay hosts plus the local New-API gateway on 127.0.0.1:3000.
 */
export function isAllowedRelayQuotaTarget(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80

  // Allow local New-API gateway (:3000) explicitly; block all other loopback ports
  if (hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1') {
    return port === 3000
  }

  if (hostname === '0.0.0.0' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return false
  }

  const ipVer = net.isIP(hostname)
  if (ipVer === 4) {
    return !isPrivateOrBlockedIpv4(hostname)
  }
  if (ipVer === 6) {
    const low = hostname.toLowerCase()
    if (low === '::' || low === '::1' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) {
      return false
    }
  }

  return true
}

export function readBoundedBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let done = false

    const fail = (err) => {
      if (done) return
      done = true
      reject(err)
    }

    req.on('data', (chunk) => {
      if (done) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > maxBytes) {
        const err = new Error(`Payload exceeds limit (${maxBytes} bytes)`)
        err.statusCode = 413
        fail(err)
        return
      }
      chunks.push(buf)
    })

    req.on('end', () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    })

    req.on('error', (err) => fail(err))
  })
}

export function isSseProxyRequest(reqPath, headers = {}) {
  if (
    reqPath === '/opencode-proxy/global/event' ||
    reqPath === '/opencode-proxy/api/event' ||
    reqPath === '/opencode-proxy/event'
  ) {
    return true
  }
  const accept = String(headers?.accept || headers?.Accept || '').toLowerCase()
  return accept.includes('text/event-stream')
}

export function createDaemonProxy(options = {}) {
  const getPort = options.getPort || getActiveDaemonPort
  const readAuth = options.readAuth || readDaemonAuthHeader
  const nonSseTimeoutMs = options.nonSseTimeoutMs ?? DEFAULT_NON_SSE_TIMEOUT_MS
  const sseKeepaliveMs = options.sseKeepaliveMs ?? DEFAULT_SSE_KEEPALIVE_MS
  const httpRequest = options.httpRequest || http.request

  const activeSseClients = new Set()

  function closeAllSseClients(reason = 'reset') {
    const clients = Array.from(activeSseClients)
    for (const entry of clients) {
      try {
        if (!entry.res.writableEnded && !entry.res.destroyed) {
          entry.res.write(`: proxy-closing ${reason}\n\n`)
          entry.res.end()
        }
      } catch {
        // ignore write errors during teardown
      }
      entry.cleanup()
    }
    return clients.length
  }

  function handleProxyRequest(req, res) {
    const rawUrl = req.url || '/'
    const reqPath = rawUrl.split('?')[0]
    const targetPath = rawUrl.replace(/^\/opencode-proxy/, '') || '/'
    const targetPort = getPort()
    const isSse = isSseProxyRequest(reqPath, req.headers)
    const start = Date.now()

    if (!applyLoopbackCors(req, res, {
      methods: 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
      headers: 'Content-Type, Authorization, X-OpenCode-Token, x-opencode-directory, Accept',
    })) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'Cross-origin access denied' }))
      return
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const proxyHeaders = { ...req.headers, host: `127.0.0.1:${targetPort}` }
    delete proxyHeaders['connection']
    delete proxyHeaders['accept-encoding']

    const authHeader = readAuth()
    if (authHeader && !proxyHeaders['authorization']) {
      proxyHeaders['authorization'] = authHeader
    }

    let cleanedUp = false
    let activeUpstreamRes = null
    let keepaliveTimer = null
    let sseEntry = null

    const proxyReq = httpRequest(
      {
        host: '127.0.0.1',
        port: targetPort,
        path: targetPath,
        method: req.method,
        headers: proxyHeaders,
        timeout: isSse ? 0 : nonSseTimeoutMs,
      },
      (upstreamRes) => {
        activeUpstreamRes = upstreamRes
        upstreamRes.on('error', () => {
          cleanup()
          if (!res.writableEnded && !res.destroyed) res.destroy()
        })

        const upstreamStatus = upstreamRes.statusCode || 200
        const upstreamContentType = String(upstreamRes.headers['content-type'] || '').toLowerCase()

        if (isSse) {
          // Guard Bug 2A: NEVER spoof text/event-stream when upstream returns SPA HTML or an HTTP error.
          const isHtmlFallback = upstreamContentType.includes('text/html')
          const isInvalidSse = isHtmlFallback || upstreamStatus >= 400
          if (isInvalidSse) {
            upstreamRes.resume()
            upstreamRes.destroy()
            cleanup()
            const status = isHtmlFallback ? 410 : upstreamStatus
            const code = isHtmlFallback ? 'UPSTREAM_SSE_HTML_FALLBACK' : 'UPSTREAM_SSE_ERROR'
            res.writeHead(status, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-cache, no-store',
            })
            res.end(
              JSON.stringify({
                ok: false,
                code,
                error: isHtmlFallback
                  ? `Upstream SSE path ${targetPath} returned text/html instead of text/event-stream`
                  : `Upstream SSE path ${targetPath} failed with HTTP ${upstreamStatus}`,
              }),
            )
            return
          }

          const responseHeaders = { ...upstreamRes.headers }
          delete responseHeaders['content-length']
          delete responseHeaders['transfer-encoding']
          delete responseHeaders['content-encoding']
          delete responseHeaders['access-control-allow-origin']
          responseHeaders['Content-Type'] = 'text/event-stream; charset=utf-8'
          responseHeaders['Cache-Control'] = 'no-cache, no-transform'
          responseHeaders['Connection'] = 'keep-alive'
          responseHeaders['X-Accel-Buffering'] = 'no'

          res.writeHead(upstreamStatus, responseHeaders)
          if (typeof res.flushHeaders === 'function') res.flushHeaders()

          if (sseKeepaliveMs > 0) {
            keepaliveTimer = setInterval(() => {
              if (res.writableEnded || res.destroyed) {
                cleanup()
                return
              }
              try {
                res.write(': proxy-keepalive\n\n')
              } catch {
                cleanup()
              }
            }, sseKeepaliveMs)
            keepaliveTimer.unref?.()
          }

          sseEntry = { req, res, upstreamRes, proxyReq, cleanup }
          activeSseClients.add(sseEntry)

          upstreamRes.on('end', () => {
            cleanup()
            if (!res.writableEnded && !res.destroyed) res.end()
          })
          upstreamRes.pipe(res)
          console.log(`[opencode-proxy] [SSE] Connected to :${targetPort}${targetPath} (${Date.now() - start}ms)`)
          return
        }

        const responseHeaders = { ...upstreamRes.headers }
        delete responseHeaders['access-control-allow-origin']
        res.writeHead(upstreamStatus, responseHeaders)
        upstreamRes.pipe(res)
        upstreamRes.on('end', () => {
          cleanup()
        })
      },
    )

    function cleanup() {
      if (cleanedUp) return
      cleanedUp = true
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer)
        keepaliveTimer = null
      }
      if (sseEntry) {
        activeSseClients.delete(sseEntry)
        sseEntry = null
      }
      if (activeUpstreamRes && !activeUpstreamRes.destroyed) {
        activeUpstreamRes.destroy()
      }
      if (!proxyReq.destroyed) {
        proxyReq.destroy()
      }
    }

    req.on('aborted', cleanup)
    res.on('close', cleanup)

    proxyReq.on('error', (err) => {
      cleanup()
      console.error(`[opencode-proxy] ${req.method} :${targetPort}${targetPath}:`, err.message)
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: err.message }))
      } else if (!res.writableEnded && !res.destroyed) {
        res.destroy()
      }
    })

    proxyReq.on('timeout', () => {
      console.warn(`[opencode-proxy] Timeout forwarding ${req.method} :${targetPort}${targetPath}`)
      proxyReq.destroy(new Error('Upstream timeout'))
    })

    req.pipe(proxyReq)
  }

  return {
    handleProxyRequest,
    closeAllSseClients,
    getActiveSseCount: () => activeSseClients.size,
  }
}
