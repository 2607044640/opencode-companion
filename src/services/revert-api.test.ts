import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchRevertJson, resolveRevertScope, RevertApiError } from './revert-api'

test('network failures become typed errors and malformed success is refused', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => { throw new TypeError('network') }
    await assert.rejects(fetchRevertJson('/test'), (e: unknown) => e instanceof RevertApiError && e.code === 'HOST_UNREACHABLE')
    globalThis.fetch = async () => new Response('not json', { status: 200 })
    await assert.rejects(fetchRevertJson('/test'), (e: unknown) => e instanceof RevertApiError && e.code === 'INVALID_RESPONSE')
  } finally { globalThis.fetch = original }
})

test('recursive child scope uses daemon session routes and deduplicates cycles', async () => {
  const original = globalThis.fetch
  const urls: string[] = []
  try {
    globalThis.fetch = async input => {
      const url = String(input); urls.push(url)
      return new Response(JSON.stringify(url.endsWith('/parent/children') ? [{ id: 'child' }] : [{ id: 'parent' }]))
    }
    assert.deepEqual(await resolveRevertScope('parent'), ['parent', 'child'])
    assert.equal(urls.length, 2)
    assert.ok(urls.every(url => !url.includes('/api/session/')))
  } finally { globalThis.fetch = original }
})
