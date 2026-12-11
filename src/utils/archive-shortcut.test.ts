import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SHORTCUTS } from './shortcuts.ts'
import { getArchivedSessionIds } from './archiving.ts'
import { handleConversationArchiveShortcut } from './archive-shortcut.ts'

function createMemoryStorage(): Storage {
  const store: Record<string, string> = {}
  return {
    get length() {
      return Object.keys(store).length
    },
    clear() {
      for (const k of Object.keys(store)) delete store[k]
    },
    getItem(key: string) {
      return store[key] ?? null
    },
    key(index: number) {
      return Object.keys(store)[index] ?? null
    },
    removeItem(key: string) {
      delete store[key]
    },
    setItem(key: string, value: string) {
      store[key] = String(value)
    },
  }
}

const ctrlShiftA = {
  key: 'A',
  code: 'KeyA',
  keyCode: 65,
  ctrlKey: true,
  metaKey: false,
  shiftKey: true,
  altKey: false,
  repeat: false,
  isComposing: false,
}

describe('handleConversationArchiveShortcut', () => {
  it('archives active session on Ctrl+Shift+A in conversation view and closes its tab', () => {
    const storage = createMemoryStorage()
    const closed: string[] = []

    const res = handleConversationArchiveShortcut({
      event: ctrlShiftA,
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: 'ses_123',
      isInConversationView: true,
      storage,
      onArchivedCloseTab: (id) => closed.push(id),
    })

    assert.equal(res.handled, true)
    assert.equal(res.archived, true)
    assert.deepEqual(getArchivedSessionIds(storage), ['ses_123'])
    assert.deepEqual(closed, ['ses_123'])
  })

  it('unarchives on second Ctrl+Shift+A without closing tab', () => {
    const storage = createMemoryStorage()
    const closed: string[] = []

    handleConversationArchiveShortcut({
      event: ctrlShiftA,
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: 'ses_123',
      isInConversationView: true,
      storage,
      onArchivedCloseTab: (id) => closed.push(id),
    })

    const res2 = handleConversationArchiveShortcut({
      event: ctrlShiftA,
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: 'ses_123',
      isInConversationView: true,
      storage,
      onArchivedCloseTab: (id) => closed.push(id),
    })

    assert.equal(res2.handled, true)
    assert.equal(res2.archived, false)
    assert.deepEqual(getArchivedSessionIds(storage), [])
    assert.deepEqual(closed, ['ses_123'])
  })

  it('ignores key repeat so holding Ctrl+Shift+A never double-toggles', () => {
    const storage = createMemoryStorage()
    const res = handleConversationArchiveShortcut({
      event: { ...ctrlShiftA, repeat: true },
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: 'ses_123',
      isInConversationView: true,
      storage,
    })

    assert.equal(res.handled, true)
    assert.equal(res.archived, undefined)
    assert.deepEqual(getArchivedSessionIds(storage), [])
  })

  it('no-ops outside conversation view or on draft/empty session', () => {
    const storage = createMemoryStorage()

    const outside = handleConversationArchiveShortcut({
      event: ctrlShiftA,
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: 'ses_123',
      isInConversationView: false,
      storage,
    })
    assert.equal(outside.handled, false)

    const onDraft = handleConversationArchiveShortcut({
      event: ctrlShiftA,
      shortcut: DEFAULT_SHORTCUTS.toggleArchiveSession,
      activeSessionId: '__draft__',
      isInConversationView: true,
      storage,
    })
    assert.equal(onDraft.handled, false)
    assert.deepEqual(getArchivedSessionIds(storage), [])
  })
})
