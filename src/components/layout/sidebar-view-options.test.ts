import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SIDEBAR_VIEW_OPTIONS,
  filterSidebarSessions,
  getSidebarViewOptions,
  hasActiveSidebarViewFilter,
  saveSidebarViewOptions,
  sortSidebarSessions,
} from './sidebar-view-options.ts'

describe('sidebar-view-options', () => {
  const sessions = [
    { id: 's1', title: 'Beta', time: { created: 100, updated: 300 } },
    { id: 's2', title: 'Alpha', time: { created: 400, updated: 400 } },
    { id: 's3', title: 'Gamma', time: { created: 200, updated: 500 } },
  ]

  it('hides archived sessions by default and shows only archived when archivedOnly is true', () => {
    const normal = filterSidebarSessions(
      sessions,
      { archivedOnly: false, onlyUnread: false },
      ['s2'],
      ['s1']
    )
    assert.deepEqual(normal.map((s) => s.id), ['s1', 's3'])

    const archivedOnly = filterSidebarSessions(
      sessions,
      { archivedOnly: true, onlyUnread: false },
      ['s2'],
      ['s1']
    )
    assert.deepEqual(archivedOnly.map((s) => s.id), ['s2'])

    const unreadAndArchived = filterSidebarSessions(
      sessions,
      { archivedOnly: true, onlyUnread: true },
      ['s2', 's3'],
      ['s3']
    )
    assert.deepEqual(unreadAndArchived.map((s) => s.id), ['s3'])
  })

  it('sorts sessions by updated, created, and title', () => {
    assert.deepEqual(
      sortSidebarSessions(sessions, 'updated').map((s) => s.id),
      ['s3', 's2', 's1']
    )
    assert.deepEqual(
      sortSidebarSessions(sessions, 'created').map((s) => s.id),
      ['s2', 's3', 's1']
    )
    assert.deepEqual(
      sortSidebarSessions(sessions, 'title').map((s) => s.id),
      ['s2', 's1', 's3']
    )
  })

  it('persists and normalizes view options', () => {
    const store: Record<string, string> = {}
    const storage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = String(v)
      },
    } as Storage

    assert.equal(hasActiveSidebarViewFilter(DEFAULT_SIDEBAR_VIEW_OPTIONS), false)
    const saved = saveSidebarViewOptions(
      { ...DEFAULT_SIDEBAR_VIEW_OPTIONS, archivedOnly: true, showWorktreeSubtitle: true },
      storage
    )
    assert.equal(hasActiveSidebarViewFilter(saved), true)
    assert.deepEqual(getSidebarViewOptions(storage), saved)
  })
})
