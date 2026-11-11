import test, { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  getUnreadSessionIds,
  saveUnreadSessionIds,
  markSessionUnread,
  markSessionRead,
  toggleSessionUnread,
  isSessionUnread,
  markHumanInitiated,
  isHumanInitiated,
  clearHumanInitiated,
  handleSessionCompletion,
  isUserActivelyViewingSession,
  isWindowFocused,
  UNREAD_SESSIONS_STORAGE_KEY,
  HUMAN_PENDING_STORAGE_KEY,
} from './session-unread'

function createMockStorage(initialData: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initialData))
  return {
    getItem(key: string) {
      return store.get(key) ?? null
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
    removeItem(key: string) {
      store.delete(key)
    },
    clear() {
      store.clear()
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    get length() {
      return store.size
    },
  }
}

describe('Session Unread Utilities (session-unread.ts)', () => {
  describe('Unread Storage CRUD', () => {
    it('returns empty array when storage is empty or invalid', () => {
      const storage = createMockStorage()
      assert.deepEqual(getUnreadSessionIds(storage), [])

      const corrupt = createMockStorage({ [UNREAD_SESSIONS_STORAGE_KEY]: 'invalid json{' })
      assert.deepEqual(getUnreadSessionIds(corrupt), [])
    })

    it('marks a session as unread and removes duplicates', () => {
      const storage = createMockStorage()
      const ids1 = markSessionUnread('session-1', storage)
      assert.deepEqual(ids1, ['session-1'])

      // Calling again should not duplicate
      const ids2 = markSessionUnread('session-1', storage)
      assert.deepEqual(ids2, ['session-1'])

      const ids3 = markSessionUnread('session-2', storage)
      assert.deepEqual(ids3, ['session-1', 'session-2'])
      assert.equal(isSessionUnread('session-1', ids3), true)
      assert.equal(isSessionUnread('session-3', ids3), false)
    })

    it('marks a session as read', () => {
      const storage = createMockStorage({
        [UNREAD_SESSIONS_STORAGE_KEY]: JSON.stringify(['session-1', 'session-2']),
      })
      const remaining = markSessionRead('session-1', storage)
      assert.deepEqual(remaining, ['session-2'])
      assert.equal(isSessionUnread('session-1', remaining), false)
      assert.equal(isSessionUnread('session-2', remaining), true)
    })

    it('toggles unread status with toggleSessionUnread', () => {
      const storage = createMockStorage()
      const afterUnread = toggleSessionUnread('session-t', storage)
      assert.deepEqual(afterUnread, ['session-t'])
      assert.equal(isSessionUnread('session-t', afterUnread), true)

      const afterRead = toggleSessionUnread('session-t', storage)
      assert.deepEqual(afterRead, [])
      assert.equal(isSessionUnread('session-t', afterRead), false)
    })
  })

  describe('Human vs AI Origin Tracking & Completion', () => {
    it('tracks human initiated prompts in session storage', () => {
      const sessionStorage = createMockStorage()
      assert.equal(isHumanInitiated('session-human', sessionStorage), false)

      markHumanInitiated('session-human', sessionStorage)
      assert.equal(isHumanInitiated('session-human', sessionStorage), true)

      clearHumanInitiated('session-human', sessionStorage)
      assert.equal(isHumanInitiated('session-human', sessionStorage), false)
    })

    it('marks unread when human sent the prompt and AI completes', () => {
      const localStorage = createMockStorage()
      const sessionStorage = createMockStorage()

      // 1. Human sends a message in companion UI
      markHumanInitiated('session-human-1', sessionStorage)
      assert.equal(isHumanInitiated('session-human-1', sessionStorage), true)

      // 2. AI finishes generating -> triggers handleSessionCompletion
      const wasMarked = handleSessionCompletion('session-human-1', localStorage, sessionStorage)
      assert.equal(wasMarked, true)

      // Unread state should now be active with blue indicator
      const unread = getUnreadSessionIds(localStorage)
      assert.deepEqual(unread, ['session-human-1'])
      assert.equal(isSessionUnread('session-human-1', unread), true)

      // Human pending flag should be cleared
      assert.equal(isHumanInitiated('session-human-1', sessionStorage), false)
    })

    it('DOES NOT mark unread when AI or automated task runs (e.g. /RelayAPIVetting)', () => {
      const localStorage = createMockStorage()
      const sessionStorage = createMockStorage()

      // Automated AI task (e.g. /RelayAPIVetting or script) runs on session-vetting-1
      // It does NOT call markHumanInitiated!
      assert.equal(isHumanInitiated('session-vetting-1', sessionStorage), false)

      // AI completes on session-vetting-1
      const wasMarked = handleSessionCompletion('session-vetting-1', localStorage, sessionStorage)
      assert.equal(wasMarked, false)

      // Unread list remains empty!
      assert.deepEqual(getUnreadSessionIds(localStorage), [])
      assert.equal(isSessionUnread('session-vetting-1', []), false)
    })

    it('DOES NOT mark unread when user is actively viewing this session in a focused window', () => {
      const localStorage = createMockStorage()
      const sessionStorage = createMockStorage()

      // User initiates prompt on session-focus-1
      markHumanInitiated('session-focus-1', sessionStorage)
      assert.equal(isHumanInitiated('session-focus-1', sessionStorage), true)

      // AI completes, but user is currently looking at session-focus-1 and window is focused!
      const wasMarked = handleSessionCompletion('session-focus-1', {
        activeSessionId: 'session-focus-1',
        isWindowFocused: true,
        storage: localStorage,
        sessionStorage,
      })

      // Should NOT be marked unread (no blue indicator on current focused view)!
      assert.equal(wasMarked, false)
      assert.deepEqual(getUnreadSessionIds(localStorage), [])
      assert.equal(isSessionUnread('session-focus-1', []), false)
      // Human pending flag should still be cleared
      assert.equal(isHumanInitiated('session-focus-1', sessionStorage), false)
    })

    it('marks unread when active session matches but window is unfocused (user in another app)', () => {
      const localStorage = createMockStorage()
      const sessionStorage = createMockStorage()

      markHumanInitiated('session-blur-1', sessionStorage)

      // User was on session-blur-1, but minimized or switched to VS Code (isWindowFocused === false)
      const wasMarked = handleSessionCompletion('session-blur-1', {
        activeSessionId: 'session-blur-1',
        isWindowFocused: false,
        storage: localStorage,
        sessionStorage,
      })

      assert.equal(wasMarked, true)
      assert.deepEqual(getUnreadSessionIds(localStorage), ['session-blur-1'])
      assert.equal(isSessionUnread('session-blur-1', ['session-blur-1']), true)
    })

    it('marks unread when user is on a different session tab even if window is focused', () => {
      const localStorage = createMockStorage()
      const sessionStorage = createMockStorage()

      markHumanInitiated('session-background-1', sessionStorage)

      // User switched to session-other-tab, window is focused
      const wasMarked = handleSessionCompletion('session-background-1', {
        activeSessionId: 'session-other-tab',
        isWindowFocused: true,
        storage: localStorage,
        sessionStorage,
      })

      assert.equal(wasMarked, true)
      assert.deepEqual(getUnreadSessionIds(localStorage), ['session-background-1'])
      assert.equal(isSessionUnread('session-background-1', ['session-background-1']), true)
    })

    it('isUserActivelyViewingSession evaluates active session and focus accurately', () => {
      assert.equal(isUserActivelyViewingSession('s1', 's1', true), true)
      assert.equal(isUserActivelyViewingSession('s1', 's1', false), false)
      assert.equal(isUserActivelyViewingSession('s1', 's2', true), false)
      assert.equal(isUserActivelyViewingSession('s1', null, true), false)
      assert.equal(isUserActivelyViewingSession('', 's1', true), false)
    })
  })
})
