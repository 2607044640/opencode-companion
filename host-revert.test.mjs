import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import {
  checkDaemonStandbyProbe,
  createRevertService,
  handleRevertApi,
  resolveRecorderPluginPath,
} from './host-revert.mjs'

const core = await import(pathToFileURL(process.env.REVERT_CORE_DIR ||
  (process.platform === 'win32' ? 'C:/AICore/opencode-jail/revert-core/index.mjs' : '/home/developer/projects/AICore/opencode-jail/revert-core/index.mjs')).href)

function fixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'host-revert-'))
  // Scratch is retained for inspection; cleanup is owned by safe_delete, not unlink.
  const root = path.join(directory, 'store')
  const cas = core.createCAS(root)
  const journal = core.createJournal(root)
  const ledger = core.createJournal(root, 'ledger')
  const options = { root, core, fixtureRoot: directory, validatePath: file => file.startsWith(directory + path.sep),
    safeDelete: file => fs.renameSync(file, file + '.recycled'), ...overrides }
  const service = createRevertService(options)
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'heartbeat.json'), JSON.stringify({ ts: Date.now(), version: 2, mounts: [] }))
  const record = ({ sid = 'a', name = 'file.txt', before = 'before\n', after = 'after\n', ts = 100,
    id = `${sid}:${name}:${ts}`, skip = null } = {}) => {
    const win = path.join(directory, name)
    fs.mkdirSync(path.dirname(win), { recursive: true })
    if (after !== null) fs.writeFileSync(win, after)
    const pre = { v: 2, t: 'pre', id, sid, win, jail: win, ts, seq: 0, existed: before !== null,
      before: before === null ? null : cas.putBlob(Buffer.from(before)), skip }
    journal.append(sid, pre)
    journal.append(sid, { t: 'post', id, ts: ts + 1, after: after === null ? null : cas.putBlob(Buffer.from(after)), existsAfter: after !== null })
    return win
  }
  return { directory, root, cas, journal, ledger, service, record, reload: () => createRevertService(options) }
}

async function apply(service, sessionIds = ['a'], since = 100, extra = {}) {
  const plan = await service.preview({ sessionIds, since })
  return service.apply({ sessionIds, since, planId: plan.planId, ...extra })
}

async function request(service, action, input, { method = 'POST', remote = '127.0.0.1', chunks, headers = {} } = {}) {
  const req = Readable.from(chunks || [JSON.stringify(input || {})])
  req.url = `/api/revert/${action}`
  req.method = method
  req.headers = headers
  req.socket = { remoteAddress: remote }
  const res = { setHeader() {}, end(text) { this.value = JSON.parse(text) } }
  const handled = await handleRevertApi(req, res, { service })
  return { handled, status: res.statusCode, value: res.value }
}

test('restores bytes in-place, preserves hard links, persists redo across service reload', async t => {
  const f = fixture(t)
  const win = f.record({ before: 'old\r\n', after: 'new\r\n' })
  const link = path.join(f.directory, 'hardlink.txt')
  fs.linkSync(win, link)
  const result = await apply(f.service)
  assert.equal(result.ok, true)
  assert.equal(fs.readFileSync(win, 'utf8'), 'old\r\n')
  assert.equal(fs.readFileSync(link, 'utf8'), 'old\r\n')
  assert.equal(fs.statSync(win).nlink, 2)
  assert.equal((await f.service.preview({ sessionIds: ['a'], since: 100 })).files.length, 0)
  assert.equal((await f.reload().redo({ sessionIds: ['a'] })).ok, true)
  assert.equal(fs.readFileSync(link, 'utf8'), 'new\r\n')
  assert.equal((await f.service.preview({ sessionIds: ['a'], since: 100 })).files.length, 1)
  const rows = f.ledger.read('host')
  assert.ok(rows.findIndex(r => r.t === 'backup') < rows.findIndex(r => r.t === 'result'))
  assert.equal(f.ledger.read('a').length, 0)
})

test('creation uses injected safe delete and redo recreates binary bytes', async t => {
  const f = fixture(t)
  const win = f.record({ before: null, after: Buffer.from([0, 255, 1]) })
  assert.equal((await apply(f.service)).ok, true)
  assert.equal(fs.existsSync(win), false)
  assert.equal(fs.existsSync(win + '.recycled'), true)
  assert.equal((await f.service.redo({ sessionIds: ['a'] })).ok, true)
  assert.deepEqual(fs.readFileSync(win), Buffer.from([0, 255, 1]))
})

test('stale plan is rejected before backup or writes; browser paths are ignored', async t => {
  const f = fixture(t)
  const win = f.record()
  const plan = await f.service.preview({ sessionIds: ['a'], since: 100, paths: ['/etc/passwd'] })
  fs.writeFileSync(win, 'manual edit')
  await assert.rejects(f.service.apply({ sessionIds: ['a'], since: 100, planId: plan.planId,
    path: '/etc/passwd', onConflict: 'force' }), e => e.code === 'PLAN_STALE' && e.plan.files[0].status === 'conflict')
  assert.equal(f.ledger.read('host').length, 0)
  assert.equal(fs.readFileSync(win, 'utf8'), 'manual edit')
  assert.equal((await apply(f.service, ['a'], 100, { onConflict: 'force' })).ok, true)
  await f.service.redo({ sessionIds: ['a'] })
  assert.equal(fs.readFileSync(win, 'utf8'), 'manual edit')
})

test('redo is global LIFO and cannot skip unrelated operations after reload', async t => {
  const f = fixture(t)
  const a = f.record({ sid: 'a', name: 'a.txt' })
  const first = await apply(f.service)
  const b = f.record({ sid: 'b', name: 'b.txt' })
  const middle = await apply(f.service, ['b'])
  const c = f.record({ sid: 'a', name: 'c.txt', ts: 200 })
  const last = await apply(f.service, ['a'], 200)
  await assert.rejects(f.service.redo({ sessionIds: ['a'], revertId: first.revertId }), { code: 'CONFLICT' })
  assert.equal((await f.service.redo({ sessionIds: ['a'] })).revertId, last.revertId)
  assert.equal(fs.readFileSync(c, 'utf8'), 'after\n')
  assert.equal(fs.readFileSync(b, 'utf8'), 'before\n')
  await assert.rejects(f.reload().redo({ sessionIds: ['a'] }), { code: 'CONFLICT' })
  assert.equal(fs.readFileSync(a, 'utf8'), 'before\n')
  assert.equal((await f.reload().redo({ sessionIds: ['b'], revertId: middle.revertId })).ok, true)
  await f.reload().redo({ sessionIds: ['a'], revertId: first.revertId })
  assert.equal(fs.readFileSync(a, 'utf8'), 'after\n')
  assert.equal(fs.readFileSync(b, 'utf8'), 'after\n')
  await assert.rejects(f.service.redo({}), { code: 'INVALID_REQUEST' })
})

test('parent and child operations require the complete scope for redo', async t => {
  const f = fixture(t)
  f.record({ sid: 'parent', name: 'parent.txt' })
  f.record({ sid: 'child', name: 'child.txt' })
  assert.equal((await apply(f.service, ['parent', 'child'])).ok, true)
  await assert.rejects(f.service.redo({ sessionIds: ['parent'] }), { code: 'CONFLICT' })
  await assert.rejects(f.service.redo({ sessionIds: ['parent', 'child', 'other'] }), { code: 'CONFLICT' })
  assert.equal((await f.service.redo({ sessionIds: ['parent', 'child'] })).ok, true)
})

test('unrelated pending file operations do not block a conversation-only session', async t => {
  const f = fixture(t)
  f.record({ sid: 'other', name: 'other.txt' })
  await apply(f.service, ['other'])
  await assert.rejects(f.reload().redo({ sessionIds: ['conversation-only'] }), { code: 'NO_RECORD_FOR_TURN' })
  assert.equal((await f.service.redo({ sessionIds: ['other'] })).ok, true)
})

test('newer child-only revert blocks parent redo across restart until explicitly redone', async t => {
  const f = fixture(t)
  const parent = f.record({ sid: 'parent', name: 'parent.txt' })
  f.record({ sid: 'child', name: 'child.txt' })
  const first = await apply(f.service, ['parent', 'child'])
  const child = f.record({ sid: 'child', name: 'new-child.txt', ts: 200 })
  const last = await apply(f.reload(), ['child'], 200)
  const denied = await request(f.reload(), 'redo', { sessionIds: ['parent', 'child'] })
  assert.equal(denied.status, 409)
  assert.equal(denied.value.error.code, 'CONFLICT')
  assert.equal(fs.readFileSync(parent, 'utf8'), 'before\n')
  assert.equal(fs.readFileSync(child, 'utf8'), 'before\n')
  await assert.rejects(f.reload().redo({ sessionIds: ['child'], revertId: first.revertId }), { code: 'CONFLICT' })
  assert.equal((await f.reload().redo({ sessionIds: ['child'], revertId: last.revertId })).ok, true)
  assert.equal((await f.reload().redo({ sessionIds: ['child', 'parent'], revertId: first.revertId })).ok, true)
  assert.equal(fs.readFileSync(parent, 'utf8'), 'after\n')
  assert.equal(fs.readFileSync(child, 'utf8'), 'after\n')
})

test('abort conflicts return typed API errors without creating an outstanding operation', async t => {
  const f = fixture(t)
  const win = f.record()
  fs.writeFileSync(win, 'external')
  const plan = await f.service.preview({ sessionIds: ['a'], since: 100 })
  const result = await request(f.service, 'apply', { sessionIds: ['a'], since: 100, planId: plan.planId })
  assert.equal(result.status, 409)
  assert.equal(result.value.error.code, 'CONFLICT')
  assert.equal(fs.readFileSync(win, 'utf8'), 'external')
  assert.equal(f.ledger.read('host').length, 0)
})

test('successful noops are tombstoned; failed writes retain durable recoverable intents', async t => {
  let ledger, failedFile
  const f = fixture(t, { safeDelete(file) {
    const rows = ledger.read('host')
    assert.ok(rows.some(r => r.t === 'backup' && r.win === file))
    fs.writeFileSync(file, 'partial write')
    failedFile = file
    throw new Error('simulated write failure')
  } })
  ledger = f.ledger
  const noop = f.record({ name: 'noop.txt' })
  fs.writeFileSync(noop, 'before\n')
  f.record({ name: 'failed.txt', before: null, after: 'created' })
  const good = f.record({ name: 'good.txt' })
  const result = await apply(f.service)
  assert.equal(result.code, 'PARTIAL_FAILURE')
  const failed = result.files.find(r => r.outcome === 'failed')
  assert.equal(failed.intent.from, core.digest('created'))
  assert.equal(fs.readFileSync(good, 'utf8'), 'before\n')
  const plan = await f.service.preview({ sessionIds: ['a'], since: 100 })
  assert.deepEqual(plan.files.map(r => r.win), [failedFile])
  assert.equal((await f.reload().redo({ sessionIds: ['a'] })).ok, true)
  assert.equal(fs.readFileSync(failedFile, 'utf8'), 'created')
  assert.equal(fs.readFileSync(good, 'utf8'), 'after\n')
})

test('crash after backup intent can be recovered without a result row', async t => {
  const f = fixture(t)
  const win = f.record()
  const from = f.cas.putBlob(Buffer.from('after\n'))
  const to = f.cas.putBlob(Buffer.from('before\n'))
  f.ledger.append('host', { t: 'operation', revertId: 'crashed', since: 100 })
  f.ledger.append('host', { t: 'scope', revertId: 'crashed', sid: 'a' })
  f.ledger.append('host', { t: 'backup', revertId: 'crashed', win, from, fromExists: true, to, toExists: true })
  fs.writeFileSync(win, 'before\n')
  assert.equal((await f.reload().redo({ sessionIds: ['a'] })).ok, true)
  assert.equal(fs.readFileSync(win, 'utf8'), 'after\n')
})

test('incomplete newer operation blocks older redo and last ledger position determines ordering', async t => {
  const f = fixture(t)
  const olderFile = f.record({ name: 'older.txt' })
  const older = await apply(f.service)
  const win = f.record({ sid: 'child', name: 'child.txt' })
  const from = f.cas.putBlob(Buffer.from('after\n'))
  const to = f.cas.putBlob(Buffer.from('before\n'))
  f.ledger.append('host', { t: 'operation', revertId: 'crashed', since: 100 })
  f.ledger.append('host', { t: 'scope', revertId: 'crashed', sid: 'child' })
  f.ledger.append('host', { t: 'backup', revertId: 'crashed', win, from, fromExists: true, to, toExists: true })
  fs.writeFileSync(win, 'before\n')
  await assert.rejects(f.reload().redo({ sessionIds: ['a'], revertId: older.revertId }), { code: 'CONFLICT' })
  assert.equal(fs.readFileSync(olderFile, 'utf8'), 'before\n')
  // A later recovery observation belongs to the older operation, not Map insertion order.
  f.ledger.append('host', { t: 'redo-observed', revertId: older.revertId, win: olderFile,
    observed: { hash: to, exists: true } })
  await assert.rejects(f.reload().redo({ sessionIds: ['child'], revertId: 'crashed' }), { code: 'CONFLICT' })
  assert.equal((await f.reload().redo({ sessionIds: ['a'], revertId: older.revertId })).ok, true)
  assert.equal((await f.reload().redo({ sessionIds: ['child'], revertId: 'crashed' })).ok, true)
  assert.equal(fs.readFileSync(win, 'utf8'), 'after\n')
})

test('redo refuses external changes, supports retry after one successful file', async t => {
  const f = fixture(t)
  const a = f.record({ name: 'a.txt' })
  f.record({ name: 'b.txt' })
  await apply(f.service)
  fs.writeFileSync(a, 'external')
  assert.equal((await f.service.redo({ sessionIds: ['a'] })).code, 'CONFLICT')
  assert.equal(fs.readFileSync(a, 'utf8'), 'external')
  assert.equal((await f.service.redo({ sessionIds: ['a'], onConflict: 'skip' })).code, 'PARTIAL_FAILURE')
  fs.writeFileSync(a, 'before\n')
  assert.equal((await f.reload().redo({ sessionIds: ['a'] })).ok, true)
})

test('mutations serialize across service instances sharing a store', async t => {
  const f = fixture(t)
  f.record()
  const plan = await f.service.preview({ sessionIds: ['a'], since: 100 })
  const results = await Promise.allSettled([
    f.service.apply({ sessionIds: ['a'], since: 100, planId: plan.planId }),
    f.reload().apply({ sessionIds: ['a'], since: 100, planId: plan.planId }),
  ])
  assert.equal(results[0].value.ok, true)
  assert.equal(results[1].reason.code, 'PLAN_STALE')
  const [redo, seal] = await Promise.all([
    f.service.redo({ sessionIds: ['a'] }),
    f.reload().seal({ sessionId: 'a', userMessageId: 'u', since: 100, until: 150 }),
  ])
  assert.equal(redo.ok, true)
  assert.equal(seal.files, 1)
})

test('sensitive targets and symlink ancestors are blocked even with fixture injection', async t => {
  for (const name of ['.env', 'a.pem', 'credentials.json', 'token.txt', 'gateway/logs/output.txt',
    '.ssh/id_rsa', '.aws/config', '.azure/config', 'AppData/config.json', 'APIGatewayData/data.txt']) {
    const f = fixture(t)
    const win = f.record({ name })
    const plan = await f.service.preview({ sessionIds: ['a'], since: 100 })
    assert.equal(plan.files[0].reason, 'protected', name)
    assert.equal((await apply(f.service, ['a'], 100, { onConflict: 'force' })).ok, false)
    assert.equal(fs.readFileSync(win, 'utf8'), 'after\n')
  }
  const f = fixture(t)
  const win = f.record({ name: 'target/file.txt' })
  fs.symlinkSync(path.join(f.directory, 'target'), path.join(f.directory, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  const entry = f.journal.readSession('a')[0]
  f.journal.append('escape', { ...entry, t: 'pre', sid: 'escape', id: 'escape', win: path.join(f.directory, 'link/file.txt') })
  assert.equal((await f.service.preview({ sessionIds: ['escape'], since: 100 })).files[0].reason, 'protected')
  assert.equal(fs.readFileSync(win, 'utf8'), 'after\n')
})

test('production rejects POSIX, device, traversal and Windows system paths', async t => {
  const f = fixture(t)
  const production = createRevertService({ root: f.root, core })
  for (const [index, win] of ['/tmp/opencode/unsafe.txt', 'C:/Windows/test.txt', 'C:/Program Files/test.txt',
    'C:/Users/me/AppData/x.txt', 'C:/repo/../x.txt', '\\\\server\\share\\x', 'C:/repo/a:stream'].entries()) {
    const sid = `bad${index}`
    f.journal.append(sid, { t: 'pre', id: sid, sid, win, ts: 100, seq: 0, existed: false, before: null })
    f.journal.append(sid, { t: 'post', id: sid, ts: 101, after: f.cas.putBlob(Buffer.from('after')), existsAfter: true })
    assert.equal((await production.preview({ sessionIds: [sid], since: 100 })).files[0].reason, 'protected')
  }
})

test('missing/corrupt blobs cannot be forced and unrecorded turns are distinguished', async t => {
  const f = fixture(t)
  await assert.rejects(f.service.preview({ sessionIds: ['missing'], since: 100 }), { code: 'NO_RECORD_FOR_TURN' })
  f.record()
  const entry = f.journal.readSession('a')[0]
  fs.writeFileSync(path.join(f.root, 'blobs', entry.before.slice(0, 2), entry.before.slice(2)), 'corrupt')
  assert.equal((await f.service.preview({ sessionIds: ['a'], since: 100 })).files[0].reason, 'blob-corrupt')
  assert.equal((await apply(f.service, ['a'], 100, { onConflict: 'force' })).ok, false)
})

test('seal ignores tombstones and later disk changes, uses bounded journal images, counts uncovered shell', async t => {
  const f = fixture(t)
  const win = f.record()
  f.record({ name: 'later.txt', ts: 300 })
  for (const ts of [50, 125, 350]) f.journal.append('a', { t: 'shell-uncovered', call: String(ts), ts })
  assert.equal((await f.service.preview({ sessionIds: ['a'], since: 100 })).uncovered.shellCalls, 2)
  await apply(f.service)
  fs.writeFileSync(win, 'unrelated\nextra\nlines\n')
  const summary = await f.service.seal({ sessionId: 'a', userMessageId: 'u1', since: 100, until: 200 })
  assert.equal(summary.files, 1)
  assert.equal(summary.additions, 1)
  assert.equal(summary.deletions, 1)
  assert.equal(summary.uncovered.shellCalls, 1)
  assert.equal(fs.readFileSync(win, 'utf8'), 'unrelated\nextra\nlines\n')
  await f.service.seal({ sessionId: 'a', userMessageId: 'u1', since: 100, until: 200 })
  assert.equal((await f.reload().turns({ sessionId: 'a' })).length, 1)
})

test('status reports recorder offline after 90 seconds without disabling recorded recovery', async t => {
  const f = fixture(t)
  f.record()
  assert.equal((await f.service.status()).recorder.alive, true)
  fs.writeFileSync(path.join(f.root, 'heartbeat.json'), JSON.stringify({ ts: Date.now() - 91_000 }))
  const status = await f.service.status()
  assert.equal(status.recorder.alive, false)
  assert.equal(status.store.entries, 1)
  assert.ok(status.store.bytes > 0)
  assert.equal((await apply(f.service)).ok, true)
})

test('seal excludes post records beyond until and never reads restore targets', async t => {
  const f = fixture(t)
  f.record()
  const entry = f.journal.readSession('a')[0]
  f.journal.append('pending', { ...entry, t: 'pre', id: 'pending', sid: 'pending', ts: 150 })
  f.journal.append('pending', { t: 'post', id: 'pending', ts: 250, after: entry.after, existsAfter: true })
  const early = await f.service.seal({ sessionId: 'pending', userMessageId: 'early', since: 100, until: 200 })
  assert.equal(early.files, 0)
  assert.equal(early.unrestorable, 1)
  const late = await f.service.seal({ sessionId: 'pending', userMessageId: 'late', since: 100, until: 300 })
  assert.equal(late.files, 1)
  f.journal.append('unsafe', { ...entry, t: 'pre', id: 'unsafe', sid: 'unsafe', win: '/etc/shadow' })
  f.journal.append('unsafe', { t: 'post', id: 'unsafe', ts: 101, after: entry.after, existsAfter: true })
  assert.equal((await f.service.seal({ sessionId: 'unsafe', userMessageId: 'u', since: 100, until: 200 })).files, 1)
})

test('restore cannot overwrite its own store, and ordered line diff counts moved lines', async t => {
  const f = fixture(t)
  f.record({ name: 'store/target.txt' })
  assert.equal((await f.service.preview({ sessionIds: ['a'], since: 100 })).files[0].reason, 'protected')
  f.record({ sid: 'diff', name: 'diff.txt', before: 'one\ntwo\n', after: 'two\none\n' })
  const plan = await f.service.preview({ sessionIds: ['diff'], since: 100 })
  assert.equal(plan.files[0].additions, 1)
  assert.equal(plan.files[0].deletions, 1)
})

test('API enforces loopback, body bound, methods and typed errors; all six endpoints dispatch', async t => {
  const f = fixture(t)
  f.record()
  assert.equal((await request(f.service, 'status', {}, { method: 'GET' })).status, 200)
  assert.equal((await request(f.service, 'status', {}, { method: 'GET', remote: '192.0.2.1' })).status, 403)
  assert.equal((await request(f.service, 'status', {})).status, 405)
  assert.equal((await request(f.service, 'preview', {}, { chunks: ['{broken'] })).status, 400)
  assert.equal((await request(f.service, 'preview', {}, { chunks: [' '.repeat(1024 * 1024 + 1)] })).status, 413)
  const missing = await request(f.service, 'preview', { sessionIds: ['absent'], since: 0 })
  assert.equal(missing.value.error.code, 'NO_RECORD_FOR_TURN')
  const preview = await request(f.service, 'preview', { sessionIds: ['a'], since: 100, filePath: '/etc/passwd' })
  assert.equal(preview.status, 200)
  const result = await request(f.service, 'apply', { sessionIds: ['a'], since: 100, planId: preview.value.planId })
  assert.equal(result.value.ok, true)
  assert.equal((await request(f.service, 'redo', { sessionIds: ['a'] })).value.ok, true)
  assert.equal((await request(f.service, 'seal', { sessionId: 'a', userMessageId: 'u', since: 100, until: 200 })).status, 200)
  assert.equal((await request(f.service, 'turns?sessionId=a', {}, { method: 'GET' })).value.length, 1)
  assert.equal((await request(f.service, 'other', {})).handled, false)
})

test('status caches journal line counts across polls, updates on change, and handles daemon standby check', async t => {
  let daemonHealthy = true
  const f = fixture(t, { checkDaemonStandby: async () => daemonHealthy })
  f.record({ sid: 'cache-a', name: 'one.txt', ts: 100 })
  const first = await f.service.status()
  assert.equal(first.recorder.state, 'active')
  assert.equal(first.recorder.standby, false)
  assert.equal(first.store.entries, 1)

  f.record({ sid: 'cache-b', name: 'two.txt', ts: 200 })
  const second = await f.service.status()
  assert.equal(second.store.entries, 2)

  fs.writeFileSync(path.join(f.root, 'heartbeat.json'), JSON.stringify({ ts: Date.now() - 120_000, version: 2 }))
  const standbyStatus = await f.service.status()
  assert.equal(standbyStatus.recorder.alive, true)
  assert.equal(standbyStatus.recorder.standby, true)
  assert.equal(standbyStatus.recorder.state, 'standby')

  daemonHealthy = false
  const offlineStatus = await f.service.status()
  assert.equal(offlineStatus.recorder.alive, false)
  assert.equal(offlineStatus.recorder.standby, false)
  assert.equal(offlineStatus.recorder.state, 'offline')
})

test('dual-mode standby probe checks active mode plugin path and probes /api/info with V1 404 fallback', async () => {
  assert.equal(
    resolveRecorderPluginPath({ mode: 'windows', platform: 'win32', homedir: 'C:\\Users\\demo' }),
    'C:\\Users\\demo\\.config\\opencode-win\\plugins\\revert-recorder.js',
  )
  assert.equal(
    resolveRecorderPluginPath({ mode: 'linux', platform: 'win32', homedir: 'C:\\Users\\demo' }),
    'C:/AICore/opencode-jail/plugins/revert-recorder.js',
  )

  const seenUrls = []
  const okV2 = await checkDaemonStandbyProbe({
    mode: 'windows',
    baseUrl: 'http://127.0.0.1:5002',
    authHeader: 'Basic dGVzdA==',
    platform: 'win32',
    homedir: 'C:\\Users\\demo',
    existsSync: (p) => p.endsWith('opencode-win\\plugins\\revert-recorder.js'),
    fetchImpl: async (url) => {
      seenUrls.push(url)
      return { ok: true, status: 200 }
    },
  })
  assert.equal(okV2, true)
  assert.deepEqual(seenUrls, ['http://127.0.0.1:5002/api/info'])

  const missingPlugin = await checkDaemonStandbyProbe({
    mode: 'windows',
    baseUrl: 'http://127.0.0.1:5002',
    existsSync: () => false,
    fetchImpl: async () => { throw new Error('should not fetch when plugin missing') },
  })
  assert.equal(missingPlugin, false)

  const fallbackUrls = []
  const okLegacy = await checkDaemonStandbyProbe({
    mode: 'linux',
    baseUrl: 'http://127.0.0.1:5001',
    existsSync: () => true,
    fetchImpl: async (url) => {
      fallbackUrls.push(url)
      if (url.endsWith('/api/info')) return { ok: false, status: 404 }
      return { ok: true, status: 200 }
    },
  })
  assert.equal(okLegacy, true)
  assert.deepEqual(fallbackUrls, ['http://127.0.0.1:5001/api/info', 'http://127.0.0.1:5001/global/health'])
})

test('status does not treat a fresh heartbeat from the inactive backend mode as active', async t => {
  let activeMode = 'linux'
  let standbyModeSeen = null
  let standbyOk = true
  const f = fixture(t, {
    getBackendMode: () => activeMode,
    checkDaemonStandby: async (mode) => {
      standbyModeSeen = mode
      return standbyOk
    },
  })
  fs.writeFileSync(path.join(f.root, 'heartbeat.json'), JSON.stringify({
    ts: Date.now(),
    version: 2,
    mode: 'linux',
    mounts: [],
  }))

  const linuxActive = await f.service.status()
  assert.equal(linuxActive.recorder.state, 'active')
  assert.equal(linuxActive.recorder.mode, 'linux')
  assert.equal(linuxActive.recorder.heartbeatMode, 'linux')

  // Switching to windows while heartbeat.json still holds a fresh linux heartbeat must probe windows standby
  activeMode = 'windows'
  const winStandby = await f.service.status()
  assert.equal(standbyModeSeen, 'windows')
  assert.equal(winStandby.recorder.state, 'standby')
  assert.equal(winStandby.recorder.alive, true)
  assert.equal(winStandby.recorder.mode, 'windows')
  assert.equal(winStandby.recorder.heartbeatMode, 'linux')

  standbyOk = false
  const winOffline = await f.service.status()
  assert.equal(winOffline.recorder.state, 'offline')
  assert.equal(winOffline.recorder.alive, false)
})

test('end-to-end Windows V2 recorder hooks integrate with host-revert preview, apply, and redo', async t => {
  if (process.platform !== 'win32') return
  const recorderMod = await import(pathToFileURL('C:/AICore/opencode-jail/revert-core/recorder.mjs').href)
  const scratchBase = path.resolve('C:\\APISpace\\temp\\host-revert-e2e')
  fs.mkdirSync(scratchBase, { recursive: true })
  const dir = fs.mkdtempSync(path.join(scratchBase, 'win-'))
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })

  const store = path.join(dir, 'store')
  const targetFile = path.join(dir, 'demo.txt')
  fs.writeFileSync(targetFile, 'original-win\r\n')

  const hooks = {}
  const dispose = await recorderMod.setupRecorder({
    location: { directory: dir },
    tool: {
      hook: async (name, cb) => {
        hooks[name] = cb
        return { dispose: async () => {} }
      },
    },
    event: { subscribe: async function* () {} },
  }, { root: store, mode: 'windows', noTimer: true })
  t.after(async () => { await dispose?.() })

  const beforeTs = Date.now() - 10
  await hooks['execute.before']({
    sessionID: 'win-e2e-s1',
    id: 'call-win-1',
    tool: 'edit',
    input: { filePath: targetFile },
  })
  fs.writeFileSync(targetFile, 'edited-by-ai\r\n')
  await hooks['execute.after']({ sessionID: 'win-e2e-s1', id: 'call-win-1' })

  // Use production-like createRevertService (NO fixtureRoot!) so real heartbeat mounts + windowsPath + physicalPath run
  const service = createRevertService({
    root: store,
    core,
    safeDelete: file => fs.renameSync(file, `${file}.recycled`),
    getBackendMode: () => 'windows',
  })

  const status = await service.status()
  assert.equal(status.recorder.alive, true)
  assert.equal(status.recorder.state, 'active')
  assert.equal(status.recorder.mode, 'windows')
  assert.ok(status.mounts.includes('C:\\'))

  const plan = await service.preview({ sessionIds: ['win-e2e-s1'], since: beforeTs })
  assert.equal(plan.files.length, 1)
  assert.equal(plan.files[0].status, 'ready')

  const applied = await service.apply({ sessionIds: ['win-e2e-s1'], since: beforeTs, planId: plan.planId })
  assert.equal(applied.ok, true)
  assert.equal(fs.readFileSync(targetFile, 'utf8'), 'original-win\r\n')

  const redone = await service.redo({ sessionIds: ['win-e2e-s1'] })
  assert.equal(redone.ok, true)
  assert.equal(fs.readFileSync(targetFile, 'utf8'), 'edited-by-ai\r\n')
})
