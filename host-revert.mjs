import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readDaemonAuthHeader } from './daemon-auth.mjs'
import { getActiveBackendMode, getActiveDaemonBaseUrl } from './backend-mode.mjs'

const queues = new Map()
const MAX_BODY = 1024 * 1024
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|rs|go|md|css|html|vue|svelte|json)$/i

function fault(code, details = {}) {
  return Object.assign(new Error(code), { code, ...details })
}

function range(input = {}) {
  const { sessionIds, since } = input
  if (!Array.isArray(sessionIds) || !sessionIds.length || sessionIds.length > 128 ||
      sessionIds.some(s => typeof s !== 'string' || !s || s.length > 256) ||
      !Number.isFinite(since) || since < 0) throw fault('INVALID_REQUEST')
  return { sessionIds: [...new Set(sessionIds)].sort(), since }
}

function sensitive(file, baseDir) {
  let p = file.replaceAll('\\', '/')
  if (baseDir && inside(file, baseDir, path)) {
    p = path.relative(baseDir, file).replaceAll('\\', '/')
  }
  const base = p.split('/').pop()
  return /(?:^|\/)(?:\.env(?:\.[^/]*)?|one-api\.db|api_secrets\.json|relay_hub\.json(?:\.lock)?|APIGatewayData|AppData|\.ssh|\.aws|\.azure|\.git\/hooks|gateway\/logs)(?:\/|$)/i.test(p) ||
    /\.(key|pem|p12|pfx|crt|cer)$/i.test(base) ||
    /secret|credential|password|passwd|private[_-]?key/i.test(base) ||
    (/token/i.test(base) && !SOURCE_EXT.test(base))
}

function windowsPath(file) {
  if (typeof file !== 'string' || !/^[a-z]:[\\/]/i.test(file) || /[\x00-\x1f<>"|?*]/.test(file) ||
      file.slice(2).includes(':')) return false
  const parts = file.slice(3).split(/[\\/]/)
  return parts.length > 0 && parts.every(p => p && p !== '.' && p !== '..' && !/[. ]$/.test(p) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)) &&
    !/^(windows|program files(?: \(x86\))?|programdata|system volume information|\$recycle\.bin|recovery|perflogs)$/i.test(parts[0])
}

function inside(file, root, api = path.win32) {
  const relative = api.relative(root, file)
  return relative !== '' && !api.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${api.sep}`)
}

// Reject links at every existing component, including junctions. Compare real paths
// as well: Windows junction/reparse traversal must never broaden a mounted region.
function physicalPath(file, region) {
  file = path.resolve(file)
  let cursor = path.parse(file).root
  for (const component of file.slice(cursor.length).split(path.sep)) {
    cursor = path.join(cursor, component)
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink()) throw fault('PROTECTED')
    const real = fs.realpathSync.native(cursor)
    const equal = process.platform === 'win32'
      ? real.toLowerCase() === path.resolve(cursor).toLowerCase()
      : real === path.resolve(cursor)
    if (!equal) throw fault('PROTECTED')
  }
  if (!inside(file, region, path)) throw fault('PROTECTED')
}

function defaultDelete(file) {
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    process.platform === 'win32' ? 'C:/scripts/safe_delete_agent.py' : '/mnt/scripts/safe_delete_agent.py', file,
  ], { timeout: 30_000, stdio: 'pipe', windowsHide: true })
}

function lineCounts(before, after) {
  if (before.includes(0) || after.includes(0)) return { additions: null, deletions: null, binary: true }
  const lines = bytes => bytes.length ? bytes.toString('utf8').split('\n').slice(0, bytes.at(-1) === 10 ? -1 : undefined) : []
  const a = lines(before), b = lines(after)
  // Myers edit distance, with a work bound for large unrelated snapshots.
  const frontier = new Map([[1, 0]])
  let work = 0
  for (let distance = 0; distance <= a.length + b.length; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      if (++work > 2_000_000) return { additions: null, deletions: null, diffUnavailable: true }
      let x = k === -distance || (k !== distance && frontier.get(k - 1) < frontier.get(k + 1))
        ? frontier.get(k + 1) : frontier.get(k - 1) + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) { x++; y++ }
      frontier.set(k, x)
      if (x >= a.length && y >= b.length) {
        const common = (a.length + b.length - distance) / 2
        return { additions: b.length - common, deletions: a.length - common }
      }
    }
  }
}

export function resolveRecorderPluginPath({
  mode = getActiveBackendMode(),
  platform = process.platform,
  homedir = os.homedir(),
} = {}) {
  if (mode === 'windows') {
    return path.win32.join(homedir, '.config', 'opencode-win', 'plugins', 'revert-recorder.js')
  }
  return platform === 'win32'
    ? 'C:/AICore/opencode-jail/plugins/revert-recorder.js'
    : '/home/developer/.config/opencode/plugins/revert-recorder.js'
}

export async function checkDaemonStandbyProbe({
  mode = getActiveBackendMode(),
  baseUrl = getActiveDaemonBaseUrl(),
  authHeader = readDaemonAuthHeader(),
  existsSync = fs.existsSync,
  fetchImpl = globalThis.fetch,
  platform = process.platform,
  homedir = os.homedir(),
} = {}) {
  const pluginPath = resolveRecorderPluginPath({ mode, platform, homedir })
  if (!existsSync(pluginPath)) return false
  const headers = {
    Accept: 'application/json',
    ...(authHeader ? { Authorization: authHeader } : {}),
  }
  try {
    const res = await fetchImpl(`${baseUrl}/api/info`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(1500),
    })
    if (res && res.ok) return true
    if (res && res.status === 404) {
      const legacyRes = await fetchImpl(`${baseUrl}/global/health`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(1500),
      })
      return Boolean(legacyRes && legacyRes.ok)
    }
    return false
  } catch {
    return false
  }
}

async function defaultCheckDaemonStandby() {
  return checkDaemonStandbyProbe()
}

export function createRevertService({
  root,
  core,
  validatePath: extraValidator,
  safeDelete = defaultDelete,
  fixtureRoot,
  checkDaemonStandby = false,
  getBackendMode,
}) {
  if (!root || !core) throw fault('INVALID_CONFIGURATION')
  root = path.resolve(root)
  const cas = core.createCAS(root)
  const journal = core.createJournal(root)
  const ledger = core.createJournal(root, 'ledger')
  const journalCountCache = new Map()
  const append = row => ledger.append('host', { ts: Date.now(), ...row })
  const serialize = callback => {
    const next = (queues.get(root) || Promise.resolve()).then(callback)
    const tail = next.catch(() => {})
    queues.set(root, tail)
    void tail.then(() => { if (queues.get(root) === tail) queues.delete(root) })
    return next
  }
  const heartbeat = () => {
    try { return JSON.parse(fs.readFileSync(path.join(root, 'heartbeat.json'), 'utf8')) }
    catch { return {} }
  }
  const validatePath = file => {
    if (typeof file !== 'string') throw fault('PROTECTED')
    const scratch = fixtureRoot ? path.resolve(fixtureRoot) : '/tmp/opencode'
    if (sensitive(file, fixtureRoot ? scratch : undefined)) throw fault('PROTECTED')
    if (path.resolve(file) === root || inside(path.resolve(file), root, path)) throw fault('PROTECTED')
    const fixtureAllowed = fixtureRoot
      ? inside(scratch, os.tmpdir(), path) && path.basename(scratch).startsWith('host-revert-')
      : process.platform !== 'win32'
    if (fixtureAllowed && extraValidator && inside(file, scratch, path)) {
      if (extraValidator(file) !== true) throw fault('PROTECTED')
      if (fs.existsSync(file)) physicalPath(file, scratch)
      else {
        let parent = path.dirname(path.resolve(file))
        while (!fs.existsSync(parent)) parent = path.dirname(parent)
        if (parent !== scratch) physicalPath(parent, scratch)
      }
      return true
    }
    if (!windowsPath(file) || process.platform !== 'win32') throw fault('PROTECTED')
    const mounts = new Map()
    for (const mount of heartbeat().mounts || []) mounts.set(mount.mountPoint, mount)
    const region = [...mounts.values()].filter(m => m.rw === true && typeof m.winRoot === 'string')
      .map(m => m.winRoot).filter(r => /^[a-z]:[\\/]/i.test(r) && inside(file, r))
      .sort((a, b) => b.length - a.length)[0]
    if (!region || (extraValidator && extraValidator(file) !== true)) throw fault('PROTECTED')
    physicalPath(file, region)
    return true
  }
  const read = file => { validatePath(file); return core.readFileState(file) }
  const entriesFor = sessionIds => sessionIds.flatMap(sid => journal.readSession(sid).map(e => ({ ...e, sid })))
  const build = (input, { until = Infinity, raw = false } = {}) => {
    const scope = range(input)
    const entries = entriesFor(scope.sessionIds).filter(e => e.ts >= scope.since && e.ts <= until)
    if (!entries.length) throw fault('NO_RECORD_FOR_TURN')
    const rejected = new Map()
    const plan = core.computePlan({ ...scope, entries, ledger: raw ? [] : ledger.read('host'),
      statFile(file) {
        try { validatePath(file); return fs.existsSync(file) ? read(file) : { exists: false, hash: null } } catch (error) {
          rejected.set(file, error.code || 'PROTECTED')
          return { exists: false, hash: null }
        }
      }, hasBlob: hash => cas.hasBlob(hash) })
    for (const file of plan.files) {
      if (rejected.has(file.win)) Object.assign(file, { status: 'unrestorable', reason: 'protected' })
      if (file.status === 'unrestorable') continue
      try {
        const target = file.existed ? cas.getBlob(file.target) : Buffer.alloc(0)
        const current = read(file.win).bytes || Buffer.alloc(0)
        Object.assign(file, lineCounts(target, current), { size: current.length, targetSize: target.length })
      } catch (error) { Object.assign(file, { status: 'unrestorable', reason: error.code === 'PROTECTED' ? 'protected' : 'blob-corrupt' }) }
    }
    plan.uncovered = { shellCalls: scope.sessionIds.flatMap(sid => journal.read(sid))
      .filter(r => r.t === 'shell-uncovered' && r.ts >= scope.since && r.ts <= until).length }
    plan.planId = core.digest(JSON.stringify({ ...plan, planId: undefined }))
    return plan
  }
  const tombstone = (revertId, file) => {
    for (const id of file.entryIds) append({ t: 'revert', revertId: `${revertId}:${core.digest(id)}`, entryIds: [id] })
  }
  const operationState = rows => {
    const operations = new Map()
    for (const [sequence, row] of rows.entries()) {
      if (row.t === 'operation') operations.set(row.revertId, { ...row, sessionIds: [], files: new Map() })
      const op = operations.get(row.revertId)
      if (!op) continue
      op.sequence = sequence
      if (row.t === 'scope') op.sessionIds.push(row.sid)
      if (row.t === 'backup' || row.t === 'result') op.files.set(row.win, { ...op.files.get(row.win), ...row })
      if (row.t === 'redo-observed' && op.files.has(row.win)) op.files.get(row.win).recoveryObserved = row.observed
      if (row.t === 'undone') op.files.delete(row.win)
      if (row.t === 'redo-complete') op.done = true
    }
    return [...operations.values()]
  }
  return {
    async status() {
      const hb = heartbeat()
      const ts = hb.ts ?? hb.updatedAt ?? hb.timestamp
      const ageSec = Number.isFinite(ts) ? Math.max(0, (Date.now() - ts) / 1000) : null
      let bytes = 0, entries = 0
      const journalDir = path.join(root, 'journal')
      const seenJournals = new Set()
      const scan = directory => {
        if (!fs.existsSync(directory)) return
        for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
          const file = path.join(directory, item.name)
          if (item.isDirectory()) scan(file)
          else if (item.isFile()) {
            const st = fs.statSync(file)
            bytes += st.size
            if (directory === journalDir && item.name.endsWith('.jsonl')) {
              seenJournals.add(file)
              const cached = journalCountCache.get(file)
              if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
                entries += cached.entries
              } else {
                const count = fs.readFileSync(file, 'utf8').split('\n').filter(line => {
                  try { return JSON.parse(line).t === 'pre' } catch { return false }
                }).length
                journalCountCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, entries: count })
                entries += count
              }
            }
          }
        }
      }
      scan(root)
      for (const cachedFile of journalCountCache.keys()) {
        if (!seenJournals.has(cachedFile)) journalCountCache.delete(cachedFile)
      }
      const activeMode = typeof getBackendMode === 'function'
        ? getBackendMode()
        : (checkDaemonStandby === true ? getActiveBackendMode() : null)
      const hbMode = typeof hb.mode === 'string' && hb.mode ? hb.mode : null
      const heartbeatModeMatches = !activeMode || !hbMode || hbMode === activeMode
      const heartbeatFresh = ageSec !== null && ageSec <= 90 && heartbeatModeMatches
      let standby = false
      if (!heartbeatFresh && checkDaemonStandby) {
        standby = typeof checkDaemonStandby === 'function'
          ? Boolean(await checkDaemonStandby(activeMode).catch(() => false))
          : await defaultCheckDaemonStandby()
      }
      const alive = heartbeatFresh || standby
      const state = heartbeatFresh ? 'active' : standby ? 'standby' : 'offline'
      return {
        recorder: {
          alive,
          standby,
          state,
          ageSec,
          version: hb.version ?? null,
          mode: activeMode ?? hbMode ?? null,
          heartbeatMode: hbMode,
        },
        store: { bytes, entries },
        mounts: (hb.mounts || []).filter(m => m.rw).map(m => m.winRoot),
      }
    },
    async preview(input) { return build(input) },
    apply(input) { return serialize(() => {
      const plan = build(input)
      if (typeof input.planId !== 'string' || input.planId !== plan.planId) throw fault('PLAN_STALE', { plan })
      const onConflict = input.onConflict ?? 'abort'
      if (!['abort', 'skip', 'force'].includes(onConflict)) throw fault('INVALID_REQUEST')
      if (onConflict === 'abort' && plan.files.some(file => file.status === 'conflict')) throw fault('CONFLICT')
      const revertId = randomUUID()
      append({ t: 'operation', revertId, since: plan.since })
      for (const sid of plan.sessionIds) append({ t: 'scope', revertId, sid })
      const intents = new Map()
      const result = core.applyPlan(plan, { cas, validatePath, safeDelete, onConflict,
        recordBackup({ entryIds, ...intent }) {
          append({ t: 'backup', revertId, ...intent })
          intents.set(intent.win, intent)
        } })
      for (const file of result.files) {
        const intent = intents.get(file.win)
        let observed
        if (intent && file.outcome === 'failed') {
          try { const state = read(file.win); observed = { hash: state.hash, exists: state.exists } } catch { /* recovery requires explicit force */ }
        }
        if (['ok', 'noop'].includes(file.outcome)) {
          append({ t: 'result', revertId, win: file.win, outcome: file.outcome,
            from: file.from ?? file.current, fromExists: file.fromExists ?? file.currentExists,
            to: file.target, toExists: file.existed })
          tombstone(revertId, file)
        } else if (intent) append({ t: 'result', revertId, win: file.win, outcome: 'failed', observed })
        if (intent) file.intent = intent
        if (file.error) file.error = { code: file.error === 'PLAN_STALE' ? 'PLAN_STALE' : 'WRITE_FAILED' }
        if (file.status === 'unrestorable') file.error = { code: file.reason === 'protected' ? 'PROTECTED' :
          file.reason === 'blob-corrupt' ? 'BLOB_CORRUPT' : 'UNRESTORABLE' }
      }
      return { ...result, revertId }
    }) },
    redo(input = {}) { return serialize(() => {
      // Scope is mandatory: an empty browser request cannot undo another session.
      const { sessionIds } = range({ ...input, since: 0 })
      const rows = ledger.read('host')
      if (input.revertId !== undefined && (typeof input.revertId !== 'string' || !input.revertId || input.revertId.length > 256)) {
        throw fault('INVALID_REQUEST')
      }
      // Ledger position survives restart; scope must never hide a newer operation.
      const pending = operationState(rows).filter(op => !op.done && op.files.size)
        .sort((a, b) => a.sequence - b.sequence)
      if (!pending.some(op => op.sessionIds.some(sid => sessionIds.includes(sid)))) throw fault('NO_RECORD_FOR_TURN')
      const op = pending.at(-1)
      if (!op) throw fault('NO_RECORD_FOR_TURN')
      if (op.sessionIds.length !== sessionIds.length || op.sessionIds.some(s => !sessionIds.includes(s)) ||
          (input.revertId !== undefined && input.revertId !== op.revertId)) throw fault('CONFLICT')
      const files = [...op.files.values()].map(file => {
        let current
        try { current = read(file.win) } catch { return { ...file, status: 'unrestorable', reason: 'protected' } }
        const matches = (hash, exists) => current.hash === hash && current.exists === exists
        const clean = matches(file.to, file.toExists) || matches(file.from, file.fromExists) ||
          (file.outcome === 'failed' && file.observed && matches(file.observed.hash, file.observed.exists)) ||
          (file.recoveryObserved && matches(file.recoveryObserved.hash, file.recoveryObserved.exists))
        return { win: file.win, target: file.from, existed: file.fromExists,
          current: current.hash, currentExists: current.exists, status: clean ? 'ready' : 'conflict', entryIds: [] }
      })
      if (input.onConflict && !['abort', 'skip', 'force'].includes(input.onConflict)) throw fault('INVALID_REQUEST')
      const intents = new Map()
      const result = core.applyPlan({ files }, { cas, validatePath, safeDelete, onConflict: input.onConflict ?? 'abort',
        recordBackup({ entryIds, ...intent }) {
          append({ t: 'redo-backup', revertId: op.revertId, ...intent })
          intents.set(intent.win, intent)
        } })
      for (const file of result.files) {
        if (['ok', 'noop'].includes(file.outcome)) {
          // Every successful file has independent entry tombstones; failed files stay active.
          const entries = entriesFor(op.sessionIds).filter(e => e.win === file.win && e.ts >= op.since)
          for (const entry of entries) append({ t: 'redo', revertId: `${op.revertId}:${core.digest(entry.id)}` })
          append({ t: 'undone', revertId: op.revertId, win: file.win })
        }
        if (intents.has(file.win)) {
          file.intent = intents.get(file.win)
          if (file.outcome === 'failed') {
            try {
              const state = read(file.win)
              append({ t: 'redo-observed', revertId: op.revertId, win: file.win, observed: { hash: state.hash, exists: state.exists } })
            } catch { /* durable redo-backup remains available for explicit recovery */ }
          }
        }
        if (file.error) file.error = { code: 'WRITE_FAILED' }
      }
      if (result.ok) append({ t: 'redo-complete', revertId: op.revertId })
      return { ...result, revertId: op.revertId }
    }) },
    seal(input = {}) { return serialize(() => {
      const { sessionId, userMessageId, since, until } = input
      if (typeof userMessageId !== 'string' || !userMessageId || userMessageId.length > 256 ||
          !Number.isFinite(until) || until < since) throw fault('INVALID_REQUEST')
      range({ sessionIds: [sessionId], since })
      const merged = new Map()
      for (const row of journal.read(sessionId)) {
        if (!Number.isFinite(row.ts) || row.ts > until) continue
        if (row.t === 'pre' && row.ts >= since) merged.set(row.id, {
          ...row, sid: sessionId, completed: false, after: undefined, existsAfter: undefined,
        })
        if (row.t === 'post' && merged.has(row.id)) Object.assign(merged.get(row.id), {
          after: row.after, existsAfter: row.existsAfter, completed: true,
        })
      }
      const bounded = [...merged.values()]
      if (!bounded.length) throw fault('NO_RECORD_FOR_TURN')
      // Summaries come from journal post-images, never today's disk or revert ledger.
      let additions = 0, deletions = 0, files = 0, unrestorable = 0, uncounted = 0
      const groups = new Map()
      for (const entry of bounded) {
        const key = entry.win || entry.jail
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(entry)
      }
      for (const entries of groups.values()) {
        entries.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
        const first = entries[0], last = entries.at(-1)
        if (!last.completed || entries.some(e => e.skip)) { unrestorable++; continue }
        if (first.before === last.after && first.existed === last.existsAfter) continue
        try {
          const before = first.existed ? cas.getBlob(first.before) : Buffer.alloc(0)
          const after = last.existsAfter ? cas.getBlob(last.after) : Buffer.alloc(0)
          const counts = lineCounts(before, after)
          if (counts.additions === null || counts.deletions === null) uncounted++
          additions += counts.additions || 0; deletions += counts.deletions || 0; files++
        } catch { unrestorable++ }
      }
      const uncovered = { shellCalls: journal.read(sessionId)
        .filter(row => row.t === 'shell-uncovered' && row.ts >= since && row.ts <= until).length }
      const summary = { sessionId, userMessageId, since, until, files,
        additions: uncounted ? null : additions, deletions: uncounted ? null : deletions, uncounted, unrestorable, uncovered }
      append({ t: 'seal', ...summary })
      return summary
    }) },
    async turns(input = {}) {
      const sessionId = typeof input === 'string' ? input : input.sessionId
      range({ sessionIds: [sessionId], since: 0 })
      const turns = new Map()
      for (const row of ledger.read('host')) if (row.t === 'seal' && row.sessionId === sessionId) turns.set(row.userMessageId, row)
      return [...turns.values()].sort((a, b) => a.since - b.since)
    },
  }
}

let defaultService
async function loadDefaultService() {
  if (!defaultService) defaultService = (async () => {
    const location = process.env.REVERT_CORE_DIR || (process.platform === 'win32'
      ? 'C:/AICore/opencode-jail/revert-core/index.mjs'
      : '/home/developer/projects/AICore/opencode-jail/revert-core/index.mjs')
    if (!path.isAbsolute(location)) throw fault('INVALID_CONFIGURATION')
    const core = await import(pathToFileURL(location).href)
    const root = process.env.OPENCODE_REVERT_STORE || (
      typeof core.defaultRevertStoreRoot === 'function'
        ? core.defaultRevertStoreRoot()
        : (process.platform === 'win32' ? 'C:/AIRevertData/store' : '/mnt/c/AIRevertData/store')
    )
    const service = createRevertService({ core, root, checkDaemonStandby: true })
    const collect = core.createGC({ root, safeDelete: defaultDelete })
    void collect().catch(() => console.warn('[Revert:GC] Collection deferred'))
    const timer = setInterval(() => { void collect().catch(() => console.warn('[Revert:GC] Collection deferred')) }, 86400000)
    timer.unref()
    return service
  })().catch(error => { defaultService = undefined; throw error })
  return defaultService
}

async function body(req) {
  if (Number(req.headers?.['content-length']) > MAX_BODY) throw fault('BODY_TOO_LARGE')
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += bytes.length
    if (size > MAX_BODY) throw fault('BODY_TOO_LARGE')
    chunks.push(bytes)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (!value || Array.isArray(value) || typeof value !== 'object') throw fault('INVALID_REQUEST')
    return value
  } catch { throw fault('INVALID_REQUEST') }
}

export async function handleRevertApi(req, res, { service } = {}) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const match = /^\/api\/revert\/(status|preview|apply|redo|seal|turns)$/.exec(url.pathname)
  if (!match) return false
  const send = (status, value) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(value))
  }
  try {
    const remote = req.socket?.remoteAddress
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) throw fault('PROTECTED')
    const method = ['status', 'turns'].includes(match[1]) ? 'GET' : 'POST'
    if (req.method !== method) { send(405, { error: { code: 'METHOD_NOT_ALLOWED' } }); return true }
    const input = method === 'POST' ? await body(req) : { sessionId: url.searchParams.get('sessionId') }
    const target = service || await loadDefaultService()
    const result = await target[match[1]](input)
    send(result.ok === false ? 409 : 200, result.ok === false ? { ...result, error: { code: result.code } } : result)
  } catch (error) {
    const code = error.code && /^[A-Z_]+$/.test(error.code) ? error.code : 'STORE_FAILURE'
    send(code === 'BODY_TOO_LARGE' ? 413 : code === 'PROTECTED' ? 403 :
      ['PLAN_STALE', 'CONFLICT', 'NO_RECORD_FOR_TURN'].includes(code) ? 409 : code === 'INVALID_REQUEST' ? 400 : 503,
    { error: { code }, ...(error.plan ? { plan: error.plan } : {}) })
  }
  return true
}
