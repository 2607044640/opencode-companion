import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizePermissionRequest,
  normalizePermissionList,
  upsertPermission,
  removePermission,
  describePermission,
} from './permission-requests'

const raw = {
  id: 'per_1',
  sessionID: 'ses_1',
  permission: 'bash',
  patterns: ['python clash_ctl.py status'],
  always: ['python *'],
  metadata: { a: 1 },
}

test('normalizePermissionRequest accepts a daemon payload', () => {
  const p = normalizePermissionRequest(raw)
  assert.equal(p?.id, 'per_1')
  assert.equal(p?.permission, 'bash')
  assert.deepEqual(p?.patterns, ['python clash_ctl.py status'])
  assert.deepEqual(p?.always, ['python *'])
})

test('normalizePermissionRequest rejects malformed input', () => {
  assert.equal(normalizePermissionRequest(null), null)
  assert.equal(normalizePermissionRequest({ permission: 'bash' }), null)
  assert.equal(normalizePermissionRequest({ id: 'x' }), null)
  const p = normalizePermissionRequest({ id: 'x', permission: 'edit', patterns: [1, 'a'], metadata: [] })
  assert.deepEqual(p?.patterns, ['a'])
  assert.deepEqual(p?.metadata, {})
})

test('normalizePermissionList handles arrays, items wrapper and junk', () => {
  assert.equal(normalizePermissionList([raw, { bad: true }]).length, 1)
  assert.equal(normalizePermissionList({ items: [raw] }).length, 1)
  assert.equal(normalizePermissionList({ data: [raw] }).length, 1)
  assert.deepEqual(normalizePermissionList(undefined), [])
})

test('normalizePermissionRequest accepts V2 action/resources/save payload', () => {
  const v2 = {
    id: 'per_v2',
    sessionID: 'ses_v2',
    action: 'shell',
    resources: ['echo hi'],
    save: ['echo *'],
  }
  const p = normalizePermissionRequest(v2)
  assert.equal(p?.id, 'per_v2')
  assert.equal(p?.sessionID, 'ses_v2')
  assert.equal(p?.permission, 'shell')
  assert.deepEqual(p?.patterns, ['echo hi'])
  assert.deepEqual(p?.always, ['echo *'])
  assert.equal(describePermission(p!), 'echo hi')
})

test('upsert replaces by id and remove drops it', () => {
  const a = normalizePermissionRequest(raw)!
  const b = { ...a, id: 'per_2' }
  let list = upsertPermission([], a)
  list = upsertPermission(list, b)
  list = upsertPermission(list, { ...a, permission: 'edit' })
  assert.equal(list.length, 2)
  assert.equal(list[0].permission, 'edit')
  assert.deepEqual(removePermission(list, 'per_1').map((p) => p.id), ['per_2'])
  assert.equal(removePermission(list, 'nope').length, 2)
})

test('describePermission falls back to metadata then kind', () => {
  assert.equal(describePermission(normalizePermissionRequest(raw)!), 'python clash_ctl.py status')
  assert.equal(
    describePermission({ id: 'a', sessionID: '', permission: 'bash', patterns: [], always: [], metadata: { command: 'ls' } }),
    'ls'
  )
  assert.equal(
    describePermission({ id: 'a', sessionID: '', permission: 'edit', patterns: [], always: [], metadata: {} }),
    'edit'
  )
})
