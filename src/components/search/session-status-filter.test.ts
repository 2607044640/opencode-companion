import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  filterSessionsByStatus,
  toggleSearchStatusFilter,
} from './session-status-filter.ts'

describe('session-status-filter', () => {
  const sampleSessions = [
    { id: 'ses_1', title: 'One' },
    { id: 'ses_2', title: 'Two' },
    { id: 'ses_3', title: 'Three' },
    { id: 'ses_4', title: 'Four' },
  ]

  it('toggles status filter cleanly between all, unread, and archived', () => {
    assert.equal(toggleSearchStatusFilter('all', 'unread'), 'unread')
    assert.equal(toggleSearchStatusFilter('unread', 'unread'), 'all')
    assert.equal(toggleSearchStatusFilter('unread', 'archived'), 'archived')
    assert.equal(toggleSearchStatusFilter('archived', 'archived'), 'all')
  })

  it('hides archived sessions by default when statusFilter is all', () => {
    const result = filterSessionsByStatus(sampleSessions, 'all', ['ses_2'], ['ses_3'])
    assert.deepEqual(
      result.map((s) => s.id),
      ['ses_1', 'ses_2', 'ses_4']
    )
  })

  it('filters strictly to non-archived unread sessions when statusFilter is unread', () => {
    const result = filterSessionsByStatus(sampleSessions, 'unread', ['ses_2', 'ses_3', 'ses_4'], ['ses_3'])
    assert.deepEqual(
      result.map((s) => s.id),
      ['ses_2', 'ses_4']
    )
    assert.deepEqual(filterSessionsByStatus(sampleSessions, 'unread', undefined, []), [])
  })

  it('filters strictly to archived sessions when statusFilter is archived', () => {
    const result = filterSessionsByStatus(sampleSessions, 'archived', ['ses_2'], ['ses_1', 'ses_3'])
    assert.deepEqual(
      result.map((s) => s.id),
      ['ses_1', 'ses_3']
    )
  })
})
