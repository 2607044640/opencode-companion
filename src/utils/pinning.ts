/**
 * Session Pinning (置顶与星标收藏) Persistence & Sorting Utility
 */

import { getArchivedSessionIds } from './archiving'

export const PINNED_SESSIONS_STORAGE_KEY = 'opencode_pinned_sessions'

/**
 * Reads pinned session IDs safely from storage
 */
export function getPinnedSessionIds(storage?: Storage): string[] {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    if (!store) return []
    const raw = store.getItem(PINNED_SESSIONS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return Array.from(new Set(parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))))
  } catch (err) {
    console.error('Failed to parse pinned sessions from storage:', err)
    return []
  }
}

/**
 * Persists pinned session IDs safely to storage
 */
export function savePinnedSessionIds(ids: string[], storage?: Storage): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    if (!store) return
    const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === 'string' && Boolean(id.trim()))))
    store.setItem(PINNED_SESSIONS_STORAGE_KEY, JSON.stringify(uniqueIds))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opencode_pinned_sessions_updated'))
    }
  } catch (err) {
    console.error('Failed to save pinned sessions to storage:', err)
  }
}

/**
 * Toggles pin status for a given session ID
 */
export function togglePinSessionId(
  sessionId: string,
  storage?: Storage
): { pinned: boolean; pinnedIds: string[] } {
  if (!sessionId || !sessionId.trim()) {
    const current = getPinnedSessionIds(storage)
    return { pinned: false, pinnedIds: current }
  }

  const current = getPinnedSessionIds(storage)
  const isCurrentlyPinned = current.includes(sessionId)
  const updated = isCurrentlyPinned
    ? current.filter((id) => id !== sessionId)
    : [sessionId, ...current] // Newly pinned sessions go to the top

  savePinnedSessionIds(updated, storage)
  return {
    pinned: !isCurrentlyPinned,
    pinnedIds: updated,
  }
}

/**
 * Checks if a session ID is pinned
 */
export function isSessionPinned(sessionId: string, pinnedIds: string[]): boolean {
  if (!sessionId) return false
  return pinnedIds.includes(sessionId)
}

/**
 * Splits a list of sessions into pinned and unpinned groups
 */
export function partitionPinnedSessions<T extends { id: string }>(
  sessions: T[],
  pinnedIds: string[]
): { pinnedSessions: T[]; unpinnedSessions: T[] } {
  const pinnedSet = new Set(pinnedIds)
  const sessionMap = new Map<string, T>()
  const unpinned: T[] = []

  for (const session of sessions) {
    sessionMap.set(session.id, session)
    if (!pinnedSet.has(session.id)) {
      unpinned.push(session)
    }
  }

  // Preserve order in pinnedIds (top of pinned list matches pinnedIds order)
  const pinned: T[] = []
  for (const id of pinnedIds) {
    const sess = sessionMap.get(id)
    if (sess) {
      pinned.push(sess)
    }
  }

  return {
    pinnedSessions: pinned,
    unpinnedSessions: unpinned,
  }
}

/**
 * Reorders pinned session IDs by moving fromId to toId's position in full storage array.
 * Move-to-index semantics: fromId is inserted at toId's position; others shift.
 * Preserves hidden archived IDs in full storage array.
 * No-op if fromId === toId or either ID is unknown.
 */
export function reorderPinnedSessionIds(
  fromId: string,
  toId: string,
  storage?: Storage
): string[] {
  if (!fromId || !toId || fromId === toId) {
    return getPinnedSessionIds(storage)
  }
  const current = getPinnedSessionIds(storage)
  const fromIndex = current.indexOf(fromId)
  const toIndex = current.indexOf(toId)
  if (fromIndex === -1 || toIndex === -1) {
    return current
  }
  const next = [...current]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  savePinnedSessionIds(next, storage)
  return next
}

/**
 * Unpins a session ID explicitly if pinned.
 */
export function unpinSessionId(sessionId: string, storage?: Storage): string[] {
  if (!sessionId) return getPinnedSessionIds(storage)
  const current = getPinnedSessionIds(storage)
  const updated = current.filter((id) => id !== sessionId)
  if (updated.length !== current.length) {
    savePinnedSessionIds(updated, storage)
  }
  return updated
}

/**
 * Pins a session ID explicitly (no-op if already pinned).
 */
export function pinSessionId(sessionId: string, storage?: Storage): string[] {
  if (!sessionId || !sessionId.trim()) return getPinnedSessionIds(storage)
  const current = getPinnedSessionIds(storage)
  if (current.includes(sessionId)) return current
  const updated = [sessionId, ...current]
  savePinnedSessionIds(updated, storage)
  return updated
}

/**
 * Sorts project list descending by the timestamp of their latest visible unpinned session.
 * Projects with newer visible sessions rank first.
 * If pinned sessions are hidden from a project, its rank is determined solely by its remaining unpinned sessions.
 */
export function sortProjectsByLatestActivity<
  P extends { id: string; name?: string },
  S extends { time?: { updated?: number; created?: number } }
>(
  projects: P[],
  projectSessionsMap: Map<string, S[]>,
  getDisplayName?: (p: P) => string
): P[] {
  return [...projects].sort((a, b) => {
    const sessionsA = projectSessionsMap.get(a.id) || []
    const sessionsB = projectSessionsMap.get(b.id) || []

    const latestA = sessionsA.length > 0 ? (sessionsA[0].time?.updated || sessionsA[0].time?.created || 0) : 0
    const latestB = sessionsB.length > 0 ? (sessionsB[0].time?.updated || sessionsB[0].time?.created || 0) : 0

    if (latestB !== latestA) {
      return latestB - latestA
    }

    const nameA = getDisplayName ? getDisplayName(a) : (a.name || a.id)
    const nameB = getDisplayName ? getDisplayName(b) : (b.name || b.id)
    return nameA.localeCompare(nameB)
  })
}

/**
 * Returns visible non-archived pinned sessions in pinnedIds order.
 * Shared SSOT between Sidebar display and global Ctrl+1..0 shortcut switching.
 */
export function getVisiblePinnedSessions<T extends { id: string }>(
  sessions: readonly T[],
  pinnedIds: readonly string[],
  archivedIds: readonly string[]
): T[] {
  if (pinnedIds.length === 0 || sessions.length === 0) return []
  const archivedSet = new Set(archivedIds)
  const sessionMap = new Map<string, T>()
  for (const s of sessions) {
    sessionMap.set(s.id, s)
  }

  const visible: T[] = []
  for (const id of pinnedIds) {
    if (archivedSet.has(id)) continue
    const sess = sessionMap.get(id)
    if (sess) visible.push(sess)
  }
  return visible
}

/**
 * Resolves the ordered list of visible pinned session IDs from storage.
 */
export function resolveVisiblePinnedIds<T extends { id: string }>(
  sessions: readonly T[],
  storage?: Storage
): string[] {
  const pinnedIds = getPinnedSessionIds(storage)
  const archivedIds = getArchivedSessionIds(storage)
  return getVisiblePinnedSessions(sessions, pinnedIds, archivedIds).map((s) => s.id)
}

/**
 * Maps key/code ('1'..'9', '0' / 'Digit1'..'Digit0' / 'Numpad1'..'Numpad0')
 * to 0-based pinned slot index (0..9), or null for non-digit keys.
 */
export function parsePinnedShortcutDigit(key: string, code?: string): number | null {
  if (key >= '1' && key <= '9') {
    return parseInt(key, 10) - 1
  }
  if (key === '0') {
    return 9
  }
  if (code) {
    const m = /^(?:Digit|Numpad)([0-9])$/.exec(code)
    if (m) {
      const digit = parseInt(m[1], 10)
      return digit === 0 ? 9 : digit - 1
    }
  }
  return null
}

/**
 * Formats the shortcut pill label ('Ctrl+1'..'Ctrl+9', 'Ctrl+0') for 0-based pinned index.
 */
export function formatPinnedShortcutLabel(index0Based: number): string | null {
  if (index0Based < 0 || index0Based > 9) return null
  return index0Based === 9 ? 'Ctrl+0' : `Ctrl+${index0Based + 1}`
}

/**
 * Resolves the target session ID for a Ctrl+1..0 shortcut against visible pinned IDs.
 */
export function resolvePinnedShortcutTarget(
  visiblePinnedIds: readonly string[],
  key: string,
  code?: string
): string | null {
  const slot = parsePinnedShortcutDigit(key, code)
  if (slot === null) return null
  return visiblePinnedIds[slot] ?? null
}

