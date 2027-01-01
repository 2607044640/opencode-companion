import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { handleHostApi } from './host-api.mjs'
import {
  applyLoopbackCors,
  createDaemonProxy,
  isAllowedRelayQuotaTarget,
  readBoundedBody,
} from './daemon-proxy.mjs'
import { onBackendModeChange } from './backend-mode.mjs'
import { edgeLaunchArgs, resolveEdgeExecutable, OPENCODE5173_APP_ID } from './pwa-launch.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const execFileAsync = promisify(execFile)

const FOCUS_DEBOUNCE_MS = 200
const RELAY_PRESETS_TTL_MS = 30_000
const MAX_MAP_BYTES = 10 * 1024 * 1024
const MAX_EXPORT_BYTES = 25 * 1024 * 1024
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

function defaultMapPayload() {
  return {
    version: 1,
    global: { camera: { x: 0, y: 0, zoom: 1 }, hotkeys: {} },
    boards: {},
    cards: {},
    groups: {},
    edges: {},
    digests: {},
  }
}

function fetchViaProxy(targetUrl, headers = {}, proxyUrl, signal) {
  return new Promise((resolve, reject) => {
    let aborted = false
    let activeSocket = null
    let activeReq = null
    let activeConnectReq = null

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }

    const onAbort = () => {
      aborted = true
      try { activeSocket?.destroy() } catch {}
      try { activeReq?.destroy() } catch {}
      try { activeConnectReq?.destroy() } catch {}
      reject(new Error('Request aborted'))
    }

    if (signal) {
      if (signal.aborted) return reject(new Error('Request aborted'))
      signal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      const target = new URL(targetUrl)
      const proxy = new URL(proxyUrl)
      const isHttps = target.protocol === 'https:'
      const port = target.port || (isHttps ? 443 : 80)
      const proxyPort = proxy.port ? parseInt(proxy.port, 10) : (proxy.protocol === 'https:' ? 443 : 80)

      const connectReq = http.request({
        host: proxy.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${target.hostname}:${port}`,
      })
      activeConnectReq = connectReq

      connectReq.on('connect', (connectRes, socket) => {
        activeSocket = socket
        if (aborted) {
          socket.destroy()
          cleanup()
          return
        }
        if (connectRes.statusCode !== 200) {
          socket.destroy()
          cleanup()
          return reject(new Error(`Proxy CONNECT failed: ${connectRes.statusCode}`))
        }

        const transport = isHttps ? https : http
        const agent = isHttps ? new https.Agent({ socket }) : new http.Agent({ socket })
        const destroyAgent = () => { try { agent.destroy() } catch {} }
        const req = transport.request(
          {
            host: target.hostname,
            port,
            path: target.pathname + target.search,
            method: 'GET',
            headers: {
              ...headers,
              host: target.hostname,
            },
            agent,
          },
          (response) => {
            const chunks = []
            response.on('data', (chunk) => chunks.push(chunk))
            response.on('end', () => {
              cleanup()
              const buffer = Buffer.concat(chunks)
              resolve({
                status: response.statusCode,
                text: async () => buffer.toString('utf-8'),
              })
            })
          },
        )
        activeReq = req
        req.on('error', (err) => {
          cleanup()
          reject(err)
        })
        req.setTimeout(15000, () => {
          req.destroy(new Error('Proxy request timeout'))
        })
        req.on('close', destroyAgent)
        req.end()
      })

      connectReq.on('error', (err) => {
        cleanup()
        reject(err)
      })
      connectReq.end()
    } catch (err) {
      cleanup()
      reject(err)
    }
  })
}

function getCandidateProxies() {
  const envProxies = [
    process.env.HTTPS_PROXY,
    process.env.ALL_PROXY,
    process.env.HTTP_PROXY,
  ].filter(Boolean)
  const isLinux = process.platform === 'linux'
  const defaults = isLinux
    ? ['http://127.0.0.1:3128', 'http://127.0.0.1:56995', 'http://127.0.0.1:7890']
    : ['http://127.0.0.1:56995', 'http://127.0.0.1:3128', 'http://127.0.0.1:7890']
  return [...new Set([...envProxies, ...defaults])]
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`
  fs.writeFileSync(tmpPath, content)
  fs.renameSync(tmpPath, filePath)
}

export function createHostRouter(options = {}) {
  const rootDir = options.rootDir || __dirname
  const daemonProxy = options.daemonProxy || createDaemonProxy(options.proxyOptions)
  const execFileImpl = options.execFileImpl || execFileAsync
  const fetchImpl = options.fetchImpl || globalThis.fetch

  const unsubscribeMode = onBackendModeChange((evt) => {
    daemonProxy.closeAllSseClients(evt?.phase || 'backend-mode-change')
  })

  let lastFocusTs = 0
  let relayPresetsCache = { at: 0, presets: null }
  let relayPresetsInFlight = null

  function rememberSession(sid) {
    if (!sid) return
    globalThis._activeSessionId = sid
    globalThis._activeSessionTs = Date.now()
    globalThis._lastNavIntent = {
      sessionId: sid,
      timestamp: Date.now(),
    }
  }

  function focusInstalledApp(sessionId) {
    const now = Date.now()
    if (now - lastFocusTs < FOCUS_DEBOUNCE_MS) return
    lastFocusTs = now
    const launcherPy = path.join(rootDir, 'launch_pwa.pyw')
    if (fs.existsSync(launcherPy)) {
      const pythonExe = process.platform === 'win32' ? 'pythonw.exe' : 'python3'
      execFile(pythonExe, [launcherPy, sessionId || ''], { timeout: 4000 }, (err) => {
        if (err) console.error('[host-router] launch_pwa.pyw error:', err.message)
      })
      return
    }
    const edgeExe = resolveEdgeExecutable((candidate) => fs.existsSync(candidate))
    const wslExe = '/mnt/c' + edgeExe.slice(2).replace(/\\/g, '/')
    const executable = fs.existsSync(wslExe) ? wslExe : edgeExe
    const args = edgeLaunchArgs(sessionId, OPENCODE5173_APP_ID, executable)
    execFile(executable, args, { timeout: 4000 }, (err) => {
      if (err) console.error('[host-router] focusInstalledApp launch error:', err.message)
    })
  }

  async function resolveRelayPresetsUncached() {
    let scriptPath = 'C:\\AICore\\skills\\GatewayAPIManager\\scripts\\manage_gateway_channels.py'
    if (!fs.existsSync(scriptPath)) {
      scriptPath = 'C:\\GlobalAIRules\\skills\\GatewayAPIManager\\scripts\\manage_gateway_channels.py'
    }
    let channels = []
    if (fs.existsSync(scriptPath)) {
      try {
        const { stdout } = await execFileImpl('python', [scriptPath, '--json', 'list'], {
          timeout: 10_000,
          windowsHide: true,
          encoding: 'utf8',
        })
        const parsed = JSON.parse(String(stdout || '[]'))
        if (Array.isArray(parsed)) channels = parsed
      } catch {
        channels = []
      }
    }

    const presets = []
    const seenUrls = new Set()
    let hubProviders = []
    const hubFile = path.join(rootDir, 'data', 'relay_hub.json')
    if (fs.existsSync(hubFile)) {
      try {
        const hub = JSON.parse(fs.readFileSync(hubFile, 'utf8'))
        if (Array.isArray(hub.providers)) hubProviders = hub.providers
      } catch {
        hubProviders = []
      }
    }

    const globalRegistryPath = [
      'C:\\AIModelRegistry\\registry.json',
      '/mnt/c/AIModelRegistry/registry.json',
    ].find((p) => fs.existsSync(p))
    let globalBanned = ['tokenshop.homes', 'aimoniker.top', 'autorouter.net', 'gguuai.com', 'once-cf.novai.su']
    if (globalRegistryPath) {
      try {
        const reg = JSON.parse(fs.readFileSync(globalRegistryPath, 'utf8'))
        if (Array.isArray(reg.relays?.banned_domains)) globalBanned = reg.relays.banned_domains
      } catch {}
    }

    const activeChannels = channels.filter((c) => c.status === 1 && c.base_url && c.key)
    for (const c of activeChannels) {
      const cleanBase = c.base_url.replace(/\/+$/, '')
      if (seenUrls.has(cleanBase)) continue
      if (globalBanned.some((b) => cleanBase.includes(b))) continue
      if (cleanBase.includes('tokenshop.homes')) continue
      seenUrls.add(cleanBase)

      let id = `relay_${c.id}`
      if (cleanBase.includes('xn--fiq104an1x80s.com') || cleanBase.includes('ai6666.shop')) id = 'relay_wending'
      else if (cleanBase.includes('llmfree.work')) id = 'relay_llmfree'
      else if (cleanBase.includes('gguuai.com')) id = 'relay_gguu'
      else if (cleanBase.includes('aimoniker.top')) id = 'relay_moniker'
      else if (cleanBase.includes('mcdesign.cn')) id = 'relay_mcdesign'
      else {
        try {
          const u = new URL(cleanBase)
          id = `relay_${u.hostname.replace(/[^a-zA-Z0-9]/g, '_')}`
        } catch {
          id = `relay_${c.id}`
        }
      }

      const modelList = String(c.models || '').split(',').map((m) => m.trim()).filter(Boolean)
      const bound =
        modelList.find((m) => m.toLowerCase() === 'gpt-6.2-sol') ||
        modelList.find((m) => m.toLowerCase() === 'gpt-6.1-sol') ||
        modelList[0] ||
        ''
      let name = c.name || '中转站'
      if (id === 'relay_wending') name = '稳定中转'
      else if (id === 'relay_llmfree') name = 'LLMFree'
      else if (id === 'relay_mcdesign' || cleanBase.includes('mcdesign.cn') || String(c.name || '').includes('mcdesign')) {
        name = '词元超市'
      }
      if (bound && !name.includes('(')) name = `${name} (${bound})`

      presets.push({
        id,
        name,
        baseUrl: cleanBase,
        apiKey: c.key,
        redeemUrl: cleanBase.includes('mcdesign.cn') ? `${cleanBase}/wallet` : `${cleanBase}/redeem`,
        currency: 'USD',
        quotaRate: 500000,
        cnyRate: 7.2,
      })
    }

    for (const h of hubProviders) {
      const cleanBase = String(h.baseUrl || '').replace(/\/+$/, '')
      if (!cleanBase || !h.apiKey) continue
      const existing = presets.find((p) => p.baseUrl === cleanBase)
      if (existing) {
        existing.apiKey = h.apiKey
        if (h.name) existing.name = h.name
        if (h.redeemUrl) existing.redeemUrl = h.redeemUrl
        continue
      }
      seenUrls.add(cleanBase)
      presets.push({
        id: h.id,
        name: h.name,
        baseUrl: cleanBase,
        apiKey: h.apiKey,
        redeemUrl: h.redeemUrl || `${cleanBase}/redeem`,
        currency: h.currency || 'USD',
        quotaRate: h.quotaRate || 500000,
        cnyRate: h.cnyRate || 7.2,
      })
    }

    if (presets.length === 0) {
      presets.push(
        {
          id: 'relay_llmfree',
          name: 'TokenFree (gpt-6.2-sol)',
          baseUrl: 'https://llmfree.work',
          redeemUrl: 'https://llmfree.work/redeem',
          currency: 'USD',
          quotaRate: 500000,
          cnyRate: 7.2,
        },
        {
          id: 'relay_wending',
          name: 'Portdan-GPT6-Astra (gpt-6.2-astra)',
          baseUrl: 'https://xn--fiq104an1x80s.com',
          redeemUrl: 'https://xn--fiq104an1x80s.com/redeem',
          currency: 'USD',
          quotaRate: 500000,
          cnyRate: 7.2,
        },
      )
    }

    return presets
  }

  async function getRelayPresetsCached() {
    const now = Date.now()
    if (relayPresetsCache.presets && now - relayPresetsCache.at < RELAY_PRESETS_TTL_MS) {
      return relayPresetsCache.presets
    }
    if (!relayPresetsInFlight) {
      relayPresetsInFlight = resolveRelayPresetsUncached()
        .then((presets) => {
          relayPresetsCache = { at: Date.now(), presets }
          return presets
        })
        .finally(() => {
          relayPresetsInFlight = null
        })
    }
    return relayPresetsInFlight
  }

  async function handleRequest(req, res) {
    const rawUrl = req.url || '/'
    const reqPath = rawUrl.split('?')[0]

    // 1. Reverse proxy to active OpenCode daemon (:5001 or :5002)
    if (reqPath === '/opencode-proxy' || reqPath.startsWith('/opencode-proxy/')) {
      daemonProxy.handleProxyRequest(req, res)
      return true
    }

    // 2. Host API subsystem (revert, swarm, updater, backend-mode, hooks, file-content, routing, skills, etc.)
    if (reqPath.startsWith('/api/')) {
      const handledByHostApi = await handleHostApi(req, res)
      if (handledByHostApi) return true
    }

    // 3. /api/materialize-attachment (bounded body + atomic write)
    if (reqPath === '/api/materialize-attachment') {
      if (!applyLoopbackCors(req, res, { methods: 'POST, OPTIONS', headers: 'Content-Type' })) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin access denied' })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method not allowed' })
        return true
      }
      try {
        const body = await readBoundedBody(req, MAX_ATTACHMENT_BYTES)
        const { filename, dataUrl } = JSON.parse(body || '{}')
        if (!dataUrl || !filename) {
          sendJson(res, 400, { ok: false, error: 'filename and dataUrl required' })
          return true
        }
        const base64Data = String(dataUrl).replace(/^data:[^;]+;base64,/, '')
        const buffer = Buffer.from(base64Data, 'base64')
        const safeName = path.basename(String(filename)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'image.png'

        const workdir =
          process.platform === 'win32'
            ? path.resolve(rootDir, '..', 'attachments')
            : '/home/workdir/attachments'
        try {
          fs.mkdirSync(workdir, { recursive: true })
          writeFileAtomic(path.join(workdir, safeName), buffer)
          writeFileAtomic(path.join(workdir, 'image.png'), buffer)
        } catch (e) {
          console.warn('[host-router] Could not write attachment to workdir:', e.message)
        }

        const projectDir =
          process.platform === 'win32'
            ? path.resolve(rootDir, '..', 'attachments')
            : '/home/developer/projects/APISpace/attachments'
        if (projectDir !== workdir) {
          try {
            fs.mkdirSync(projectDir, { recursive: true })
            writeFileAtomic(path.join(projectDir, safeName), buffer)
            writeFileAtomic(path.join(projectDir, 'image.png'), buffer)
          } catch (e) {
            console.warn('[host-router] Could not write attachment to APISpace/attachments:', e.message)
          }
        }

        sendJson(res, 200, { ok: true, savedWorkdir: path.join(workdir, safeName) })
      } catch (err) {
        sendJson(res, err?.statusCode || 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    // 4. /api/export-session (bounded body)
    if (reqPath === '/api/export-session') {
      if (!applyLoopbackCors(req, res, { methods: 'POST, OPTIONS', headers: 'Content-Type' })) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin access denied' })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' })
        return true
      }
      try {
        const body = await readBoundedBody(req, MAX_EXPORT_BYTES)
        const { filename, content } = JSON.parse(body || '{}')
        let desktopPath = ''
        if (process.env.USERPROFILE && fs.existsSync(path.join(process.env.USERPROFILE, 'Desktop'))) {
          desktopPath = path.join(process.env.USERPROFILE, 'Desktop')
        } else if (process.env.HOME && fs.existsSync(path.join(process.env.HOME, 'Desktop'))) {
          desktopPath = path.join(process.env.HOME, 'Desktop')
        } else if (fs.existsSync('/mnt/c/Users')) {
          const userDir = process.env.USERNAME ? `/mnt/c/Users/${process.env.USERNAME}/Desktop` : ''
          if (userDir && fs.existsSync(userDir)) desktopPath = userDir
        }
        if (!desktopPath) desktopPath = path.join(rootDir, 'exports')
        fs.mkdirSync(desktopPath, { recursive: true })
        const safeName = String(filename || 'session-export.json').replace(/[/\\:*?"<>|]/g, '_')
        const outFile = path.join(desktopPath, safeName)
        writeFileAtomic(outFile, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
        sendJson(res, 200, { ok: true, path: outFile })
      } catch (err) {
        sendJson(res, err?.statusCode || 500, { error: err instanceof Error ? err.message : String(err) })
      }
      return true
    }

    // 5. PWA focus & navigation intent endpoints
    if (reqPath === '/api/focus-app') {
      if (!applyLoopbackCors(req, res, { methods: 'GET, POST, OPTIONS', headers: '*' })) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin access denied' })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      const parsedUrl = new URL(rawUrl, 'http://127.0.0.1:5173')
      const sid = parsedUrl.searchParams.get('session') || ''
      rememberSession(sid)
      try {
        focusInstalledApp(sid)
      } catch {}
      sendJson(res, 200, { ok: true, session: sid })
      return true
    }

    if (reqPath === '/api/active-session') {
      applyLoopbackCors(req, res, { methods: 'GET, OPTIONS' })
      sendJson(res, 200, { sessionId: globalThis._activeSessionId || null, ts: globalThis._activeSessionTs || 0 })
      return true
    }

    if (reqPath === '/api/navigation-intent' && req.method === 'GET') {
      applyLoopbackCors(req, res, { methods: 'GET, OPTIONS' })
      sendJson(res, 200, { ok: true, intent: globalThis._lastNavIntent || null })
      return true
    }

    // 6. /api/proxy/relay-quota (strict loopback CORS + SSRF guard)
    if (reqPath === '/api/proxy/relay-quota') {
      if (!applyLoopbackCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type, Authorization' })) {
        sendJson(res, 403, { error: 'Cross-origin access denied' })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method not allowed' })
        return true
      }
      const parsedUrl = new URL(rawUrl, `http://${req.headers.host || '127.0.0.1:5173'}`)
      const target = parsedUrl.searchParams.get('target')
      const token = parsedUrl.searchParams.get('token') || req.headers['authorization']

      if (!target) {
        sendJson(res, 400, { error: 'target parameter is required' })
        return true
      }
      if (!isAllowedRelayQuotaTarget(target)) {
        sendJson(res, 403, { error: 'target URL is not allowed by SSRF policy' })
        return true
      }

      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'application/json',
      }
      if (token) {
        headers['Authorization'] = String(token).startsWith('Bearer ') ? String(token) : `Bearer ${token}`
      }

      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 10_000)

      try {
        let upstreamRes
        try {
          upstreamRes = await fetchImpl(target, { method: 'GET', headers, signal: controller.signal })
        } catch (directErr) {
          const proxies = getCandidateProxies()
          let lastErr = directErr
          for (const proxyUrl of proxies) {
            try {
              upstreamRes = await fetchViaProxy(target, headers, proxyUrl, controller.signal)
              break
            } catch (proxyErr) {
              lastErr = proxyErr
            }
          }
          if (!upstreamRes) throw lastErr
        }
        clearTimeout(timeoutId)
        const text = await upstreamRes.text()
        res.writeHead(upstreamRes.status, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(text)
      } catch (err) {
        clearTimeout(timeoutId)
        sendJson(res, 502, { error: err instanceof Error ? err.message : 'Upstream fetch failed' })
      }
      return true
    }

    // 7. /api/relays/presets (strict loopback CORS + async execFile + 30s TTL cache)
    if (reqPath === '/api/relays/presets') {
      if (!applyLoopbackCors(req, res, { methods: 'GET, OPTIONS', headers: 'Content-Type' })) {
        sendJson(res, 403, { ok: false, error: 'Cross-origin access denied', presets: [] })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'method not allowed', presets: [] })
        return true
      }
      try {
        const presets = await getRelayPresetsCached()
        sendJson(res, 200, { ok: true, presets })
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err), presets: [] })
      }
      return true
    }

    // 8. /api/map (atomic write + bounded body + JSON validation, shared across dev & prod)
    if (reqPath === '/api/map') {
      if (!applyLoopbackCors(req, res, { methods: 'GET, PUT, OPTIONS', headers: 'Content-Type' })) {
        sendJson(res, 403, { error: 'Cross-origin access denied' })
        return true
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return true
      }
      const dataDir = path.join(rootDir, 'data')
      const mapFile = path.join(dataDir, 'talk_map.json')
      fs.mkdirSync(dataDir, { recursive: true })

      if (req.method === 'GET') {
        if (fs.existsSync(mapFile)) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          fs.createReadStream(mapFile).pipe(res)
        } else {
          sendJson(res, 200, defaultMapPayload())
        }
        return true
      }

      if (req.method === 'PUT') {
        try {
          const body = await readBoundedBody(req, MAX_MAP_BYTES)
          JSON.parse(body)
          writeFileAtomic(mapFile, body)
          sendJson(res, 200, { ok: true })
        } catch (err) {
          sendJson(res, err?.statusCode || 400, { error: err instanceof Error ? err.message : String(err) })
        }
        return true
      }

      sendJson(res, 405, { error: 'method not allowed' })
      return true
    }

    return false
  }

  return {
    handleRequest,
    rememberSession,
    focusInstalledApp,
    daemonProxy,
    dispose: () => {
      unsubscribeMode()
      daemonProxy.closeAllSseClients('router-dispose')
    },
  }
}
