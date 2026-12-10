import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isSensitiveGitPath, resolveRollbackDiskPath } from './host-api.mjs'
import { readDaemonAuthHeader } from './daemon-auth.mjs'
import { getActiveDaemonBaseUrl } from './backend-mode.mjs'

const MAX_BODY_BYTES = 1_000_000
const WORKER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/
const RESERVED_WORKER_NAMES = new Set(['all', 'coordinator', 'user', 'system', 'monitor'])
const SCREENSHOT_LINE_RE = /^\s*Screenshot:\s*(.+?)\s*\|\s*(.+?)\s*$/gm
const IMAGE_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
})

export function resolveSwarmRoot(env = process.env) {
  const override = env && typeof env.OPENCODE_SWARM_DIR === 'string' ? env.OPENCODE_SWARM_DIR.trim() : ''
  if (override) return override
  return path.join(os.homedir(), '.opencode-swarm')
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(JSON.stringify(data))
}

function sendOptions(res) {
  res.writeHead(204, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end()
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true })
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf8')
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function atomicWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath))
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function readBoardJsonl(boardPath) {
  try {
    if (!fs.existsSync(boardPath)) return []
    const raw = fs.readFileSync(boardPath, 'utf8')
    const out = []
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed && typeof parsed === 'object' && typeof parsed.seq === 'number') {
          out.push(parsed)
        }
      } catch {
        // skip malformed line
      }
    }
    out.sort((a, b) => a.seq - b.seq)
    return out
  } catch {
    return []
  }
}

function parseMentions(text) {
  if (typeof text !== 'string' || !text) return []
  const scrubbed = text.replace(/https?:\/\/\S+/gi, ' ')
  const found = []
  const seen = new Set()
  const re = /(?:^|[^A-Za-z0-9_.+-])@([a-z0-9][a-z0-9_-]{0,23})(?=$|[^a-z0-9_-])/g
  let m
  while ((m = re.exec(scrubbed)) !== null) {
    const token = m[1].toLowerCase()
    if (!seen.has(token)) {
      seen.add(token)
      found.push(token)
    }
  }
  return found
}

function parseModelSpec(modelStr, defaultProvider = 'obsidian') {
  if (!modelStr) return null
  if (typeof modelStr === 'object' && modelStr.modelID) {
    return {
      providerID: String(modelStr.providerID || defaultProvider).trim(),
      modelID: String(modelStr.modelID).trim(),
    }
  }
  if (typeof modelStr !== 'string') return null
  const trimmed = modelStr.trim()
  if (!trimmed) return null
  const slash = trimmed.indexOf('/')
  if (slash <= 0) return { providerID: defaultProvider, modelID: trimmed }
  const providerID = trimmed.slice(0, slash).trim()
  const modelID = trimmed.slice(slash + 1).trim()
  if (!providerID || !modelID) return null
  return { providerID, modelID }
}

function formatModelId(spec) {
  if (!spec) return ''
  if (typeof spec === 'string') return spec
  if (spec.providerID && spec.modelID) return `${spec.providerID}/${spec.modelID}`
  return spec.modelID || ''
}

function extractScreenshotsFromBoard(board) {
  const screenshots = []
  for (const msg of board) {
    if (!msg || typeof msg.text !== 'string') continue
    const re = new RegExp(SCREENSHOT_LINE_RE.source, 'gm')
    let m
    while ((m = re.exec(msg.text)) !== null) {
      const rawPath = (m[1] || '').trim()
      const caption = (m[2] || '').trim()
      if (rawPath) {
        screenshots.push({
          seq: msg.seq,
          agent: msg.agent,
          time: msg.time || '',
          path: rawPath,
          caption,
        })
      }
    }
  }
  return screenshots
}

function sanitizeSwarmId(rawId) {
  const id = String(rawId || '').trim()
  if (!id || id.includes('..') || id.includes('/') || id.includes('\\')) return ''
  return id
}

function resolveSwarmIdFromKey(swarmRoot, key) {
  const clean = sanitizeSwarmId(key)
  if (!clean) return ''
  const direct = path.join(swarmRoot, clean, 'swarm.json')
  if (fs.existsSync(direct)) return clean
  const idx = readJsonSafe(path.join(swarmRoot, 'session-index.json'), {}) || {}
  const hit = idx[clean]
  if (hit && hit.swarm_id) {
    const target = path.join(swarmRoot, sanitizeSwarmId(hit.swarm_id), 'swarm.json')
    if (fs.existsSync(target)) return sanitizeSwarmId(hit.swarm_id)
  }
  return ''
}

export function listSwarms(swarmRoot = resolveSwarmRoot()) {
  if (!fs.existsSync(swarmRoot)) return []
  let entries = []
  try {
    entries = fs.readdirSync(swarmRoot, { withFileTypes: true })
  } catch {
    return []
  }

  const out = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(swarmRoot, entry.name)
    const swarm = readJsonSafe(path.join(dir, 'swarm.json'))
    if (!swarm || !swarm.swarm_id) continue
    const membersData = readJsonSafe(path.join(dir, 'members.json'), { title: 'Swarm', members: {} })
    const plan = readJsonSafe(path.join(dir, 'plan.json'))
    const board = readBoardJsonl(path.join(dir, 'board.jsonl'))
    const membersList = Object.values((membersData && membersData.members) || {})
    const activeCount = membersList.filter((m) => m && !m.killed && m.desired_state !== 'KILLED').length
    const workingCount = membersList.filter((m) => m && !m.killed && m.state === 'working').length

    out.push({
      swarmId: swarm.swarm_id,
      title: (membersData && membersData.title) || 'OpenCode Swarm',
      coordinatorSessionId: swarm.coordinator_session_id || swarm.swarm_id,
      directory: swarm.directory || '',
      memberCount: membersList.length,
      activeCount,
      workingCount,
      boardHead: board.length > 0 ? board[board.length - 1].seq : 0,
      hasPlan: Boolean(plan && plan.goal),
      createdAt: swarm.created_at || '',
      updatedAt: swarm.updated_at || swarm.created_at || '',
    })
  }

  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return out
}

export function loadSwarmState(swarmIdOrSessionId, swarmRoot = resolveSwarmRoot()) {
  const swarmId = resolveSwarmIdFromKey(swarmRoot, swarmIdOrSessionId)
  if (!swarmId) {
    return {
      ok: true,
      found: false,
      swarm: null,
      members: null,
      plan: null,
      board: [],
      screenshots: [],
    }
  }
  const dir = path.join(swarmRoot, swarmId)
  const swarm = readJsonSafe(path.join(dir, 'swarm.json'))
  const members = readJsonSafe(path.join(dir, 'members.json'))
  const plan = readJsonSafe(path.join(dir, 'plan.json'))
  const board = readBoardJsonl(path.join(dir, 'board.jsonl'))
  const screenshots = extractScreenshotsFromBoard(board)

  return {
    ok: true,
    found: Boolean(swarm),
    swarm,
    members,
    plan,
    board,
    screenshots,
  }
}

function appendBoardRecord(swarmRoot, swarmId, { agent, text, kind = 'post', channel }) {
  const dir = path.join(swarmRoot, swarmId)
  ensureDir(dir)
  const boardFile = path.join(dir, 'board.jsonl')
  const existing = readBoardJsonl(boardFile)
  const maxSeq = existing.length > 0 ? Number(existing[existing.length - 1].seq) || 0 : 0
  const record = {
    seq: maxSeq + 1,
    agent,
    text: String(text || ''),
    time: formatLocalTimestamp(),
    request_id: crypto.randomUUID(),
    kind,
    ...(channel && channel !== 'main' ? { channel } : {}),
  }
  fs.appendFileSync(boardFile, `${JSON.stringify(record)}\n`, 'utf8')
  const swarmFile = path.join(dir, 'swarm.json')
  const swarm = readJsonSafe(swarmFile)
  if (swarm) {
    swarm.updated_at = new Date().toISOString()
    atomicWriteJson(swarmFile, swarm)
  }
  return record
}

function updateSessionIndex(swarmRoot, sessionId, swarmId, memberName) {
  const indexFile = path.join(swarmRoot, 'session-index.json')
  const idx = readJsonSafe(indexFile, {}) || {}
  idx[sessionId] = { swarm_id: swarmId, member_name: memberName }
  atomicWriteJson(indexFile, idx)
}

const daemonModeCache = new Map()

async function detectDaemonApiMode(fetchImpl, daemonBaseUrl, authHeader) {
  const cached = daemonModeCache.get(daemonBaseUrl)
  if (cached && Date.now() - cached.checkedAt < 10_000) {
    return cached.mode
  }
  try {
    const res = await fetchImpl(new URL('/api/info', daemonBaseUrl).toString(), {
      method: 'GET',
      headers: authHeader ? { Authorization: authHeader } : undefined,
      signal: AbortSignal.timeout(2500),
    })
    if (res) {
      const ct = res.headers?.get?.('content-type') || ''
      if (res.ok && ct.toLowerCase().includes('json')) {
        const payload = await res.json().catch(() => null)
        if (payload && typeof payload.version === 'string' && !payload.version.startsWith('1.')) {
          daemonModeCache.set(daemonBaseUrl, { mode: 'v2', checkedAt: Date.now() })
          return 'v2'
        }
      }
      daemonModeCache.set(daemonBaseUrl, { mode: 'v1', checkedAt: Date.now() })
      return 'v1'
    }
  } catch {
    // Transient network error: return fallback without poisoning the mode cache
  }
  return 'v1'
}

function mapV1CallToV2(pathname, query, body) {
  let nextPath = pathname
  const nextQuery = { ...query }
  let nextBody = body

  if (nextQuery.directory) {
    nextQuery['location[directory]'] = nextQuery.directory
    delete nextQuery.directory
  }

  if (pathname === '/session') {
    nextPath = '/api/session'
    if (body && typeof body === 'object') {
      const { parentID, ...rest } = body
      nextBody = {
        ...rest,
        ...(nextQuery['location[directory]'] ? { location: { directory: nextQuery['location[directory]'] } } : {}),
        metadata: {
          ...(rest.metadata && typeof rest.metadata === 'object' ? rest.metadata : {}),
          ...(parentID ? { parentID } : {}),
        },
      }
    }
  } else {
    const promptMatch = pathname.match(/^\/session\/([^/]+)\/prompt_async$/)
    const abortMatch = pathname.match(/^\/session\/([^/]+)\/abort$/)
    if (promptMatch) {
      nextPath = `/api/session/${promptMatch[1]}/prompt`
      if (body && typeof body === 'object') {
        const text = Array.isArray(body.parts)
          ? body.parts
              .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
              .map((p) => p.text)
              .join('\n')
          : typeof body.text === 'string'
            ? body.text
            : ''
        nextBody = {
          text,
        }
      }
    } else if (abortMatch) {
      nextPath = `/api/session/${abortMatch[1]}/interrupt`
    }
  }

  return { pathname: nextPath, query: nextQuery, body: nextBody }
}

async function daemonRequest(fetchImpl, daemonBaseUrl, pathname, { method = 'GET', query = {}, body } = {}) {
  const authHeader = readDaemonAuthHeader()
  const useBuiltinFetch = !fetchImpl || fetchImpl === globalThis.fetch
  const mode = useBuiltinFetch ? await detectDaemonApiMode(fetchImpl, daemonBaseUrl, authHeader) : 'v1'

  if (mode === 'v2') {
    const promptMatch = pathname.match(/^\/session\/([^/]+)\/prompt_async$/)
    if (promptMatch) {
      if (body?.agent) {
        await daemonRequest(fetchImpl, daemonBaseUrl, `/api/session/${promptMatch[1]}/agent`, {
          method: 'POST',
          body: { agent: body.agent },
        }).catch(() => {})
      }
      if (body?.model?.modelID && body?.model?.providerID) {
        await daemonRequest(fetchImpl, daemonBaseUrl, `/api/session/${promptMatch[1]}/model`, {
          method: 'POST',
          body: { model: { id: body.model.modelID, providerID: body.model.providerID } },
        }).catch(() => {})
      }
    }
  }

  const mapped = mode === 'v2' ? mapV1CallToV2(pathname, query, body) : { pathname, query, body }
  const url = new URL(mapped.pathname, daemonBaseUrl)
  for (const [k, v] of Object.entries(mapped.query)) {
    if (v !== undefined && v !== null && String(v) !== '') {
      url.searchParams.set(k, String(v))
    }
  }
  const headers = {}
  if (authHeader) headers['Authorization'] = authHeader
  if (mapped.body !== undefined) headers['Content-Type'] = 'application/json'

  const res = await fetchImpl(url.toString(), {
    method,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: mapped.body !== undefined ? JSON.stringify(mapped.body) : undefined,
    signal: AbortSignal.timeout(15000),
  })
  const text = await res.text()
  let parsed = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!res.ok) {
    const msg =
      (parsed && typeof parsed === 'object' && (parsed.error?.message || parsed.error || parsed.message)) ||
      (typeof parsed === 'string' ? parsed : res.statusText)
    throw new Error(`Daemon ${method} ${url.pathname} failed (${res.status}): ${msg}`)
  }
  if (mode === 'v2' && parsed && typeof parsed === 'object' && 'data' in parsed && !Array.isArray(parsed)) {
    return parsed.data
  }
  return parsed
}

function resolveScreenshotDiskPath(rawPath, swarmRoot) {
  if (!rawPath || typeof rawPath !== 'string') return { ok: false, status: 400, error: 'path is required' }
  const normalized = rawPath.trim()
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    return { ok: false, status: 403, error: 'invalid screenshot path' }
  }
  if (isSensitiveGitPath(normalized)) {
    return { ok: false, status: 403, error: 'blocked sensitive path' }
  }
  const ext = path.extname(normalized).toLowerCase()
  if (!IMAGE_MIME_BY_EXT[ext]) {
    return { ok: false, status: 400, error: 'unsupported screenshot extension' }
  }

  const rollbackResolved = resolveRollbackDiskPath(normalized)
  if (rollbackResolved && fs.existsSync(rollbackResolved)) {
    return { ok: true, diskPath: rollbackResolved, mime: IMAGE_MIME_BY_EXT[ext] }
  }

  let candidate = normalized
  const mntMatch = /^\/mnt\/([a-zA-Z])\/(.*)$/.exec(normalized.replace(/\\/g, '/'))
  if (mntMatch) {
    candidate = `${mntMatch[1].toUpperCase()}:/${mntMatch[2]}`
  }
  const resolved = path.resolve(candidate)
  const resolvedPosix = resolved.replace(/\\/g, '/')
  if (isSensitiveGitPath(resolvedPosix)) {
    return { ok: false, status: 403, error: 'blocked sensitive path' }
  }

  const allowedBases = [
    path.resolve(swarmRoot),
    path.resolve(os.tmpdir()),
    path.resolve(path.join(os.homedir(), '.gemini', 'antigravity', 'brain')),
    path.resolve(path.join(os.homedir(), '.opencode-swarm')),
  ]
  const isInsideAllowed = allowedBases.some((base) => {
    const baseLower = base.toLowerCase()
    const candLower = resolved.toLowerCase()
    return candLower === baseLower || candLower.startsWith(baseLower + path.sep.toLowerCase())
  })
  if (!isInsideAllowed) {
    return { ok: false, status: 403, error: 'screenshot path outside allowed locations' }
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, status: 404, error: 'screenshot file not found' }
  }
  return { ok: true, diskPath: resolved, mime: IMAGE_MIME_BY_EXT[ext] }
}

export async function handleSwarmApi(req, res, deps = {}) {
  const rawUrl = req.url || ''
  const queryAt = rawUrl.indexOf('?')
  const url = queryAt >= 0 ? rawUrl.slice(0, queryAt) : rawUrl
  if (!url.startsWith('/api/swarm/')) {
    return false
  }

  if (req.method === 'OPTIONS') {
    sendOptions(res)
    return true
  }

  const query = new URLSearchParams(queryAt >= 0 ? rawUrl.slice(queryAt + 1) : '')
  const swarmRoot = deps.swarmRoot || resolveSwarmRoot()
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const daemonBaseUrl = deps.daemonBaseUrl || getActiveDaemonBaseUrl()

  if (url === '/api/swarm/list') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return true
    }
    sendJson(res, 200, { ok: true, swarms: listSwarms(swarmRoot) })
    return true
  }

  if (url === '/api/swarm/state') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return true
    }
    const key = query.get('swarmId') || query.get('sessionId') || ''
    if (!key) {
      sendJson(res, 400, { ok: false, error: 'swarmId or sessionId query param is required' })
      return true
    }
    sendJson(res, 200, loadSwarmState(key, swarmRoot))
    return true
  }

  if (url === '/api/swarm/screenshot') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return true
    }
    const rawPath = query.get('path') || ''
    const resolved = resolveScreenshotDiskPath(rawPath, swarmRoot)
    if (!resolved.ok) {
      sendJson(res, resolved.status || 400, { ok: false, error: resolved.error })
      return true
    }
    try {
      const bytes = fs.readFileSync(resolved.diskPath)
      res.writeHead(200, {
        'Content-Type': resolved.mime,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(bytes)
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  if (url === '/api/swarm/events') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return true
    }
    const filterSwarmId = sanitizeSwarmId(query.get('swarmId') || '')
    ensureDir(swarmRoot)

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    })
    res.write(': connected\n\n')

    const watchers = []
    let debounceTimer = null
    let closed = false

    const emitChange = (changedSwarmId) => {
      if (closed) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        if (closed) return
        const payload = JSON.stringify({ swarmId: changedSwarmId || filterSwarmId || '*', ts: Date.now() })
        try {
          res.write(`event: swarm.changed\ndata: ${payload}\n\n`)
        } catch {
          cleanup()
        }
      }, 150)
    }

    try {
      watchers.push(
        fs.watch(swarmRoot, { persistent: false }, (_eventType, filename) => {
          const name = filename ? String(filename) : ''
          if (!filterSwarmId || !name || name === filterSwarmId || name === 'session-index.json') {
            emitChange(filterSwarmId || name)
          }
        }),
      )
      if (filterSwarmId) {
        const subDir = path.join(swarmRoot, filterSwarmId)
        if (fs.existsSync(subDir)) {
          watchers.push(
            fs.watch(subDir, { persistent: false }, () => {
              emitChange(filterSwarmId)
            }),
          )
        }
      }
    } catch {
      // fs.watch fallback to ping-only if unavailable
    }

    const pingTimer = setInterval(() => {
      if (!closed) {
        try {
          res.write(': ping\n\n')
        } catch {
          cleanup()
        }
      }
    }, 20000)

    const cleanup = () => {
      if (closed) return
      closed = true
      clearInterval(pingTimer)
      if (debounceTimer) clearTimeout(debounceTimer)
      for (const w of watchers) {
        try {
          w.close()
        } catch {
          // ignore
        }
      }
    }

    req.on('close', cleanup)
    res.on('close', cleanup)
    return true
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method not allowed' })
    return true
  }

  try {
    const raw = await readBody(req)
    const body = raw ? JSON.parse(raw) : {}

    if (url === '/api/swarm/start') {
      const sessionId = sanitizeSwarmId(body.sessionId || '')
      if (!sessionId) {
        sendJson(res, 400, { ok: false, error: 'sessionId is required' })
        return true
      }
      const swarmId = sessionId
      const dir = path.join(swarmRoot, swarmId)
      ensureDir(dir)
      const nowIso = new Date().toISOString()
      const directory = typeof body.directory === 'string' ? body.directory.trim() : ''
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'OpenCode Swarm'

      const swarmFile = path.join(dir, 'swarm.json')
      let swarm = readJsonSafe(swarmFile)
      if (!swarm) {
        swarm = {
          version: 1,
          backend: 'opencode-local',
          swarm_id: swarmId,
          coordinator_session_id: sessionId,
          directory,
          created_at: nowIso,
          updated_at: nowIso,
        }
        atomicWriteJson(swarmFile, swarm)
      }

      const membersFile = path.join(dir, 'members.json')
      let membersData = readJsonSafe(membersFile)
      if (!membersData) {
        membersData = {
          title,
          monitor: {
            enabled: true,
            interval_seconds: 180,
            dormant: false,
            idle_ticks: 0,
            last_alert_key: '',
            repeat_count: 0,
          },
          members: {
            coordinator: {
              name: 'coordinator',
              session_id: sessionId,
              role: 'coordinator',
              desired_state: 'RUNNING',
              phase: 'RUNNING',
              state: 'waiting',
              killed: false,
              model: '',
              desired_model: '',
              applied_model: '',
              pinned_model: null,
              workspace_mode: 'inherit',
              workspace_dir: directory,
              wake_mode: 'mentions',
              wait_since: 0,
              last_read_seq: 0,
              last_nudged_seq: 0,
              last_post_seq: 0,
              last_post_time: '',
              channels: ['main'],
              created_at: nowIso,
              updated_at: nowIso,
            },
          },
        }
        atomicWriteJson(membersFile, membersData)
      } else if (body.title && body.title.trim()) {
        membersData.title = body.title.trim()
        atomicWriteJson(membersFile, membersData)
      }

      updateSessionIndex(swarmRoot, sessionId, swarmId, 'coordinator')

      const initialBrief = typeof body.initialBrief === 'string' ? body.initialBrief.trim() : ''
      if (initialBrief) {
        const post = appendBoardRecord(swarmRoot, swarmId, {
          agent: 'user',
          text: `@coordinator ${initialBrief}`,
          kind: 'user',
        })
        const promptText = `[swarm] Swarm "${membersData.title}" initialized (#${post.seq}).\nGoal from user:\n${initialBrief}\n\nUse swarm({ action: "plan", ... }), swarm({ action: "add", ... }), post_message, read_board, and swarm_wait to coordinate.`
        const parsedModel = parseModelSpec(body.model)
        await daemonRequest(fetchImpl, daemonBaseUrl, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
          method: 'POST',
          query: directory ? { directory } : {},
          body: {
            parts: [{ type: 'text', text: promptText }],
            agent: typeof body.agent === 'string' && body.agent.trim() ? body.agent.trim() : 'build',
            ...(parsedModel ? { model: parsedModel } : {}),
          },
        })
      }

      sendJson(res, 200, loadSwarmState(swarmId, swarmRoot))
      return true
    }

    if (url === '/api/swarm/post') {
      const swarmId = resolveSwarmIdFromKey(swarmRoot, body.swarmId || body.sessionId || '')
      if (!swarmId) {
        sendJson(res, 404, { ok: false, error: 'Swarm not found' })
        return true
      }
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required' })
        return true
      }
      const channel = typeof body.channel === 'string' && body.channel.trim() ? body.channel.trim() : 'main'
      const record = appendBoardRecord(swarmRoot, swarmId, {
        agent: 'user',
        text,
        kind: 'user',
        channel,
      })

      const membersFile = path.join(swarmRoot, swarmId, 'members.json')
      const membersData = readJsonSafe(membersFile, { members: {} })
      const members = (membersData && membersData.members) || {}
      const mentions = parseMentions(text)
      const explicitTarget = typeof body.target === 'string' ? body.target.trim().toLowerCase() : ''
      const wakeSet = new Set()

      if (explicitTarget && members[explicitTarget]) {
        wakeSet.add(explicitTarget)
      } else {
        for (const [name, m] of Object.entries(members)) {
          if (!m || m.killed || m.desired_state === 'KILLED') continue
          if (mentions.includes(name) || mentions.includes('all') || m.wake_mode === 'anything') {
            wakeSet.add(name)
          }
        }
        if (wakeSet.size === 0 && members.coordinator && !members.coordinator.killed) {
          wakeSet.add('coordinator')
        }
      }

      const woken = []
      const wakeErrors = []
      for (const targetName of wakeSet) {
        const m = members[targetName]
        if (!m || !m.session_id || m.killed) continue
        const prompt = `[swarm] New user board message #${record.seq}${channel !== 'main' ? ` in #${channel}` : ''}: "${text}"\nCall read_board({ since: ${Number(m.last_read_seq) || 0} }) and respond as ${targetName}.`
        try {
          await daemonRequest(fetchImpl, daemonBaseUrl, `/session/${encodeURIComponent(m.session_id)}/prompt_async`, {
            method: 'POST',
            query: m.workspace_dir ? { directory: m.workspace_dir } : {},
            body: {
              parts: [{ type: 'text', text: prompt }],
              agent: 'build',
              ...(m.pinned_model ? { model: m.pinned_model } : {}),
            },
          })
          m.last_nudged_seq = Math.max(Number(m.last_nudged_seq) || 0, record.seq)
          m.state = 'working'
          m.updated_at = new Date().toISOString()
          woken.push(targetName)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          console.error(`[swarm-host-api] failed waking ${targetName}:`, msg)
          wakeErrors.push({ target: targetName, error: msg })
        }
      }
      if (woken.length > 0) {
        atomicWriteJson(membersFile, membersData)
      }

      sendJson(res, 200, { ok: true, message: record, woken, ...(wakeErrors.length > 0 ? { wakeErrors } : {}) })
      return true
    }

    if (url === '/api/swarm/worker/action') {
      const swarmId = resolveSwarmIdFromKey(swarmRoot, body.swarmId || body.sessionId || '')
      if (!swarmId) {
        sendJson(res, 404, { ok: false, error: 'Swarm not found' })
        return true
      }
      const action = typeof body.action === 'string' ? body.action.trim() : ''
      const dir = path.join(swarmRoot, swarmId)
      const swarm = readJsonSafe(path.join(dir, 'swarm.json'))
      const membersFile = path.join(dir, 'members.json')
      const membersData = readJsonSafe(membersFile, { title: 'Swarm', members: {} })

      if (action === 'plan') {
        const goal = body.goal && typeof body.goal === 'object' ? body.goal : null
        if (!goal || !goal.title) {
          sendJson(res, 400, { ok: false, error: 'goal.title is required' })
          return true
        }
        const plan = {
          goal: { title: String(goal.title).trim(), line: String(goal.line || '').trim() },
          tasks: body.tasks && typeof body.tasks === 'object' ? body.tasks : {},
          threads: Array.isArray(body.threads) ? body.threads : [],
          updated_at: new Date().toISOString(),
        }
        atomicWriteJson(path.join(dir, 'plan.json'), plan)
        sendJson(res, 200, { ok: true, plan })
        return true
      }

      if (action === 'add') {
        const rawName = typeof body.name === 'string' ? body.name.trim() : ''
        if (!rawName || RESERVED_WORKER_NAMES.has(rawName) || rawName.startsWith('coordinator-') || !WORKER_NAME_RE.test(rawName)) {
          sendJson(res, 400, { ok: false, error: `Invalid worker name: '${rawName}'` })
          return true
        }
        if (membersData.members[rawName] && !membersData.members[rawName].killed) {
          sendJson(res, 409, { ok: false, error: `Worker '${rawName}' already exists` })
          return true
        }
        const brief = typeof body.brief === 'string' ? body.brief.trim() : ''
        if (!brief) {
          sendJson(res, 400, { ok: false, error: 'brief is required' })
          return true
        }
        const workspaceMode = body.workspace === 'share' || body.workspace === 'branch' ? body.workspace : 'inherit'
        const workspaceDir = (swarm && swarm.directory) || ''
        const pinnedModel = parseModelSpec(body.model)
        const workerTitle = `[Swarm:${rawName}] ${membersData.title || 'Swarm'}`
        const metadata = {
          swarmId,
          swarmMember: rawName,
          swarmRole: 'worker',
          workspaceMode,
          workspaceDir,
          ...(pinnedModel ? { pinnedModel } : {}),
          sideQuestion: false,
        }

        const created = await daemonRequest(fetchImpl, daemonBaseUrl, '/session', {
          method: 'POST',
          query: workspaceDir ? { directory: workspaceDir } : {},
          body: {
            parentID: swarm.coordinator_session_id,
            title: workerTitle,
            agent: 'build',
            metadata,
          },
        })

        if (!created || !created.id) {
          sendJson(res, 502, { ok: false, error: 'Daemon did not return worker session id' })
          return true
        }

        if (pinnedModel) {
          await daemonRequest(fetchImpl, daemonBaseUrl, `/api/session/${encodeURIComponent(created.id)}/model`, {
            method: 'POST',
            body: { model: { id: pinnedModel.modelID, providerID: pinnedModel.providerID } },
          }).catch(() => {})
        }

        const briefPost = appendBoardRecord(swarmRoot, swarmId, {
          agent: 'user',
          text: `@${rawName} ${brief}`,
          kind: 'brief',
        })
        const nowIso = new Date().toISOString()
        membersData.members[rawName] = {
          name: rawName,
          session_id: created.id,
          role: 'worker',
          added_by: 'user',
          desired_state: 'RUNNING',
          phase: 'RUNNING',
          state: 'working',
          killed: false,
          model: formatModelId(pinnedModel),
          desired_model: formatModelId(pinnedModel),
          applied_model: formatModelId(pinnedModel),
          pinned_model: pinnedModel,
          workspace_mode: workspaceMode,
          workspace_dir: workspaceDir,
          wake_mode: 'working',
          wait_since: Math.max(0, briefPost.seq - 1),
          last_read_seq: 0,
          last_nudged_seq: briefPost.seq,
          last_post_seq: 0,
          last_post_time: '',
          channels: ['main'],
          created_at: nowIso,
          updated_at: nowIso,
        }
        atomicWriteJson(membersFile, membersData)
        updateSessionIndex(swarmRoot, created.id, swarmId, rawName)

        const starterMsg = `[swarm] You have been added to Swarm "${membersData.title}" as worker "${rawName}".\nAssignment (#${briefPost.seq}):\n${brief}\n\nPost updates to @coordinator via post_message and park with swarm_wait when waiting.`
        let promptError = ''
        try {
          await daemonRequest(fetchImpl, daemonBaseUrl, `/session/${encodeURIComponent(created.id)}/prompt_async`, {
            method: 'POST',
            query: workspaceDir ? { directory: workspaceDir } : {},
            body: {
              parts: [{ type: 'text', text: starterMsg }],
              agent: 'build',
              ...(pinnedModel ? { model: pinnedModel } : {}),
            },
          })
        } catch (err) {
          promptError = err instanceof Error ? err.message : String(err)
          console.error(`[swarm-host-api] failed sending starter prompt to ${rawName}:`, promptError)
        }

        sendJson(res, 200, {
          ok: true,
          worker: membersData.members[rawName],
          message: briefPost,
          ...(promptError ? { promptError } : {}),
        })
        return true
      }

      const memberName = typeof body.name === 'string' ? body.name.trim() : ''
      const member = membersData.members && membersData.members[memberName]
      if (!member) {
        sendJson(res, 404, { ok: false, error: `Member '${memberName}' not found` })
        return true
      }

      if (action === 'model') {
        const parsedModel = parseModelSpec(body.model)
        if (!parsedModel) {
          sendJson(res, 400, { ok: false, error: 'Valid model is required' })
          return true
        }
        member.pinned_model = parsedModel
        member.desired_model = formatModelId(parsedModel)
        member.model = formatModelId(parsedModel)
        member.updated_at = new Date().toISOString()
        await daemonRequest(fetchImpl, daemonBaseUrl, `/api/session/${encodeURIComponent(member.session_id)}/model`, {
          method: 'POST',
          body: { model: { id: parsedModel.modelID, providerID: parsedModel.providerID } },
        }).catch(() => {})
        const note = appendBoardRecord(swarmRoot, swarmId, {
          agent: 'user',
          text: `@${memberName} [model] switched to ${member.desired_model}`,
          kind: 'system',
        })
        atomicWriteJson(membersFile, membersData)
        sendJson(res, 200, { ok: true, member, message: note })
        return true
      }

      if (action === 'nudge') {
        const prompt = `[swarm] [nudge] Please check read_board({ since: ${Number(member.last_read_seq) || 0} }) and post your status or call swarm_wait.`
        await daemonRequest(fetchImpl, daemonBaseUrl, `/session/${encodeURIComponent(member.session_id)}/prompt_async`, {
          method: 'POST',
          query: member.workspace_dir ? { directory: member.workspace_dir } : {},
          body: {
            parts: [{ type: 'text', text: prompt }],
            agent: 'build',
            ...(member.pinned_model ? { model: member.pinned_model } : {}),
          },
        })
        member.state = 'working'
        member.updated_at = new Date().toISOString()
        atomicWriteJson(membersFile, membersData)
        sendJson(res, 200, { ok: true, member })
        return true
      }

      if (action === 'stop' || action === 'kill') {
        if (action === 'kill' && (memberName === 'coordinator' || member.role === 'coordinator')) {
          sendJson(res, 400, { ok: false, error: 'Cannot kill coordinator' })
          return true
        }
        await daemonRequest(fetchImpl, daemonBaseUrl, `/session/${encodeURIComponent(member.session_id)}/abort`, {
          method: 'POST',
          query: member.workspace_dir ? { directory: member.workspace_dir } : {},
        }).catch(() => {})
        if (action === 'stop') {
          member.state = 'stopped'
          member.wake_mode = 'mentions'
          member.updated_at = new Date().toISOString()
          const note = appendBoardRecord(swarmRoot, swarmId, {
            agent: 'user',
            text: `[stopped] ${memberName}`,
            kind: 'system',
          })
          atomicWriteJson(membersFile, membersData)
          sendJson(res, 200, { ok: true, member, message: note })
          return true
        }
        member.killed = true
        member.desired_state = 'KILLED'
        member.phase = 'KILLED'
        member.state = 'killed'
        member.wake_mode = 'working'
        member.updated_at = new Date().toISOString()
        const note = appendBoardRecord(swarmRoot, swarmId, {
          agent: 'user',
          text: `[killed] ${memberName}`,
          kind: 'system',
        })
        atomicWriteJson(membersFile, membersData)
        sendJson(res, 200, { ok: true, member, message: note })
        return true
      }

      sendJson(res, 400, { ok: false, error: `Unsupported worker action: ${action}` })
      return true
    }

    sendJson(res, 404, { ok: false, error: 'unknown swarm endpoint' })
    return true
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    return true
  }
}
