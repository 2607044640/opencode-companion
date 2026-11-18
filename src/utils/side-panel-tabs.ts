import type { Session } from '../types/opencode'
import { reorderTabIds, type DropPosition } from './tab-reorder'
import {
  buildSideQuestionTabTitle,
  isUnpromotedSideQuestionSession,
} from './side-question-helpers'

export const SIDE_PANEL_THREADS_STORAGE_KEY = 'opencode_side_panel_threads_v1'
export const SIDE_PANEL_STATE_STORAGE_KEY = 'opencode_side_panel_state_v1'

export const DEFAULT_SIDE_PANEL_WIDTH = 460
export const MIN_SIDE_PANEL_WIDTH = 340
export const MAX_SIDE_PANEL_WIDTH = 960

export type SidePanelViewMode = 'chat' | 'overview'

export interface SideQuestionThreadRecord {
  sessionId: string
  parentSessionId: string
  parentTitle?: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  title: string
  directory?: string
  createdAt: number
  updatedAt: number
}

export interface SidePanelState {
  isOpen: boolean
  isMaximized: boolean
  panelWidth: number
  openTabIdsByParent: Record<string, string[]>
  activeTabIdByParent: Record<string, string | null>
  closedTabIdsByParent: Record<string, string[]>
  viewModeByParent: Record<string, SidePanelViewMode>
}

export function clampSidePanelWidth(width: unknown): number {
  const num = typeof width === 'number' && Number.isFinite(width) ? Math.round(width) : DEFAULT_SIDE_PANEL_WIDTH
  return Math.max(MIN_SIDE_PANEL_WIDTH, Math.min(MAX_SIDE_PANEL_WIDTH, num))
}

export function resolveParentBucketKey(parentSessionId?: string | null): string {
  const trimmed = String(parentSessionId || '').trim()
  return trimmed || '__global__'
}

export function createDefaultSidePanelState(): SidePanelState {
  return {
    isOpen: false,
    isMaximized: false,
    panelWidth: DEFAULT_SIDE_PANEL_WIDTH,
    openTabIdsByParent: {},
    activeTabIdByParent: {},
    closedTabIdsByParent: {},
    viewModeByParent: {},
  }
}

export function loadSidePanelThreads(): SideQuestionThreadRecord[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(SIDE_PANEL_THREADS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is SideQuestionThreadRecord => Boolean(item && typeof item.sessionId === 'string'))
      .map((item) => ({
        sessionId: item.sessionId,
        parentSessionId: item.parentSessionId || '__draft__',
        parentTitle: item.parentTitle,
        anchorMessageId: item.anchorMessageId,
        anchorMessagePreview: item.anchorMessagePreview,
        title: buildSideQuestionTabTitle(item.title),
        directory: item.directory,
        createdAt: Number(item.createdAt || Date.now()),
        updatedAt: Number(item.updatedAt || item.createdAt || Date.now()),
      }))
  } catch {
    return []
  }
}

export function saveSidePanelThreads(threads: SideQuestionThreadRecord[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SIDE_PANEL_THREADS_STORAGE_KEY, JSON.stringify(threads))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadSidePanelState(): SidePanelState {
  const fallback = createDefaultSidePanelState()
  try {
    if (typeof localStorage === 'undefined') return fallback
    const raw = localStorage.getItem(SIDE_PANEL_STATE_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return fallback
    return {
      isOpen: Boolean(parsed.isOpen),
      isMaximized: Boolean(parsed.isMaximized),
      panelWidth: clampSidePanelWidth(parsed.panelWidth),
      openTabIdsByParent:
        parsed.openTabIdsByParent && typeof parsed.openTabIdsByParent === 'object'
          ? parsed.openTabIdsByParent
          : {},
      activeTabIdByParent:
        parsed.activeTabIdByParent && typeof parsed.activeTabIdByParent === 'object'
          ? parsed.activeTabIdByParent
          : {},
      closedTabIdsByParent:
        parsed.closedTabIdsByParent && typeof parsed.closedTabIdsByParent === 'object'
          ? parsed.closedTabIdsByParent
          : {},
      viewModeByParent:
        parsed.viewModeByParent && typeof parsed.viewModeByParent === 'object'
          ? parsed.viewModeByParent
          : {},
    }
  } catch {
    return fallback
  }
}

export function saveSidePanelState(state: SidePanelState): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SIDE_PANEL_STATE_STORAGE_KEY, JSON.stringify(state))
    }
  } catch {
    // ignore storage quota errors
  }
}

export function upsertThreadRecord(
  threads: SideQuestionThreadRecord[],
  record: SideQuestionThreadRecord
): SideQuestionThreadRecord[] {
  const normalized: SideQuestionThreadRecord = {
    ...record,
    title: buildSideQuestionTabTitle(record.title),
  }
  const existingIdx = threads.findIndex((t) => t.sessionId === normalized.sessionId)
  if (existingIdx < 0) {
    return [normalized, ...threads]
  }
  const existing = threads[existingIdx]
  const merged: SideQuestionThreadRecord = {
    ...existing,
    ...normalized,
    title: normalized.title || existing.title,
    parentSessionId: normalized.parentSessionId || existing.parentSessionId,
    anchorMessageId: normalized.anchorMessageId ?? existing.anchorMessageId,
    anchorMessagePreview: normalized.anchorMessagePreview ?? existing.anchorMessagePreview,
    parentTitle: normalized.parentTitle ?? existing.parentTitle,
    updatedAt: Math.max(existing.updatedAt || 0, normalized.updatedAt || 0),
  }
  const next = [...threads]
  next[existingIdx] = merged
  return next
}

export function renameThreadRecord(
  threads: SideQuestionThreadRecord[],
  sessionId: string,
  newTitle: string
): SideQuestionThreadRecord[] {
  const cleanTitle = buildSideQuestionTabTitle(newTitle)
  return threads.map((t) =>
    t.sessionId === sessionId ? { ...t, title: cleanTitle, updatedAt: Date.now() } : t
  )
}

export function openTabInSidePanel(
  state: SidePanelState,
  parentKey: string,
  sessionId: string,
  openPanel = true
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const existingTabs = state.openTabIdsByParent[bucket] || []
  const nextTabs = existingTabs.includes(sessionId) ? existingTabs : [...existingTabs, sessionId]
  const existingClosed = state.closedTabIdsByParent[bucket] || []
  const nextClosed = existingClosed.filter((id) => id !== sessionId)

  return {
    ...state,
    isOpen: openPanel ? true : state.isOpen,
    openTabIdsByParent: {
      ...state.openTabIdsByParent,
      [bucket]: nextTabs,
    },
    activeTabIdByParent: {
      ...state.activeTabIdByParent,
      [bucket]: sessionId,
    },
    closedTabIdsByParent: {
      ...state.closedTabIdsByParent,
      [bucket]: nextClosed,
    },
    viewModeByParent: {
      ...state.viewModeByParent,
      [bucket]: 'chat',
    },
  }
}

export function closeTabInSidePanel(
  state: SidePanelState,
  parentKey: string,
  sessionId: string,
  options?: { collapseIfEmpty?: boolean }
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const existingTabs = state.openTabIdsByParent[bucket] || []
  const idx = existingTabs.indexOf(sessionId)
  if (idx < 0) return state

  const nextTabs = existingTabs.filter((id) => id !== sessionId)
  const existingClosed = state.closedTabIdsByParent[bucket] || []
  const nextClosed = [...existingClosed.filter((id) => id !== sessionId), sessionId].slice(-20)

  let nextActive = state.activeTabIdByParent[bucket] ?? null
  if (nextActive === sessionId) {
    if (nextTabs.length > 0) {
      nextActive = nextTabs[Math.min(idx, nextTabs.length - 1)]
    } else {
      nextActive = null
    }
  }

  const nextViewMode: SidePanelViewMode = nextTabs.length === 0 ? 'overview' : (state.viewModeByParent[bucket] || 'chat')
  const shouldClosePanel = Boolean(options?.collapseIfEmpty && nextTabs.length === 0)

  return {
    ...state,
    isOpen: shouldClosePanel ? false : state.isOpen,
    isMaximized: shouldClosePanel ? false : state.isMaximized,
    openTabIdsByParent: {
      ...state.openTabIdsByParent,
      [bucket]: nextTabs,
    },
    activeTabIdByParent: {
      ...state.activeTabIdByParent,
      [bucket]: nextActive,
    },
    closedTabIdsByParent: {
      ...state.closedTabIdsByParent,
      [bucket]: nextClosed,
    },
    viewModeByParent: {
      ...state.viewModeByParent,
      [bucket]: nextViewMode,
    },
  }
}

export function reopenClosedTabInSidePanel(
  state: SidePanelState,
  parentKey: string,
  threads: SideQuestionThreadRecord[]
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const validIds = new Set(threads.map((t) => t.sessionId))
  const stack = [...(state.closedTabIdsByParent[bucket] || [])]

  let candidate: string | undefined
  while (stack.length > 0) {
    const popped = stack.pop()
    if (popped && validIds.has(popped)) {
      candidate = popped
      break
    }
  }
  if (!candidate) return state

  const nextState: SidePanelState = {
    ...state,
    closedTabIdsByParent: {
      ...state.closedTabIdsByParent,
      [bucket]: stack,
    },
  }
  return openTabInSidePanel(nextState, bucket, candidate, true)
}

export function reorderSidePanelTabs(
  state: SidePanelState,
  parentKey: string,
  sourceId: string,
  targetId: string,
  position: DropPosition
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const current = state.openTabIdsByParent[bucket] || []
  const reordered = reorderTabIds(current, sourceId, targetId, position)
  if (reordered === current) return state
  return {
    ...state,
    openTabIdsByParent: {
      ...state.openTabIdsByParent,
      [bucket]: reordered,
    },
  }
}

export function scrubSessionFromSidePanel(
  threads: SideQuestionThreadRecord[],
  state: SidePanelState,
  sessionId: string
): { threads: SideQuestionThreadRecord[]; state: SidePanelState } {
  const nextThreads = threads.filter((t) => t.sessionId !== sessionId)

  const nextOpenByParent: Record<string, string[]> = {}
  const nextActiveByParent: Record<string, string | null> = {}
  const nextClosedByParent: Record<string, string[]> = {}
  const nextViewModeByParent: Record<string, SidePanelViewMode> = { ...state.viewModeByParent }

  const allBuckets = new Set([
    ...Object.keys(state.openTabIdsByParent),
    ...Object.keys(state.activeTabIdByParent),
    ...Object.keys(state.closedTabIdsByParent),
  ])

  for (const bucket of allBuckets) {
    const prevTabs = state.openTabIdsByParent[bucket] || []
    const idx = prevTabs.indexOf(sessionId)
    const filteredTabs = prevTabs.filter((id) => id !== sessionId)
    nextOpenByParent[bucket] = filteredTabs

    const prevClosed = state.closedTabIdsByParent[bucket] || []
    nextClosedByParent[bucket] = prevClosed.filter((id) => id !== sessionId)

    const prevActive = state.activeTabIdByParent[bucket] ?? null
    if (prevActive === sessionId) {
      nextActiveByParent[bucket] =
        filteredTabs.length > 0 ? filteredTabs[Math.min(Math.max(idx, 0), filteredTabs.length - 1)] : null
      if (filteredTabs.length === 0) {
        nextViewModeByParent[bucket] = 'overview'
      }
    } else {
      nextActiveByParent[bucket] = prevActive
    }
  }

  return {
    threads: nextThreads,
    state: {
      ...state,
      openTabIdsByParent: nextOpenByParent,
      activeTabIdByParent: nextActiveByParent,
      closedTabIdsByParent: nextClosedByParent,
      viewModeByParent: nextViewModeByParent,
    },
  }
}

export function selectOverviewThreads(
  threads: SideQuestionThreadRecord[],
  currentParentId?: string | null,
  query = ''
): {
  currentConversation: SideQuestionThreadRecord[]
  otherConversations: SideQuestionThreadRecord[]
} {
  const q = query.trim().toLowerCase()
  const sorted = [...threads].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
  const filtered = q
    ? sorted.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.anchorMessagePreview || '').toLowerCase().includes(q) ||
          (t.parentTitle || '').toLowerCase().includes(q) ||
          t.sessionId.toLowerCase().includes(q)
      )
    : sorted

  const currentConversation: SideQuestionThreadRecord[] = []
  const otherConversations: SideQuestionThreadRecord[] = []

  for (const item of filtered) {
    if (currentParentId && item.parentSessionId === currentParentId) {
      currentConversation.push(item)
    } else {
      otherConversations.push(item)
    }
  }

  return { currentConversation, otherConversations }
}

/**
 * Merges unpromoted Side Question sessions discovered from the OpenCode daemon
 * into the local Side Panel thread registry, while removing entries that have
 * been explicitly promoted on the daemon (`metadata.sideQuestion === false`).
 */
export function mergeDaemonThreads(
  existingThreads: SideQuestionThreadRecord[],
  daemonSessions: Session[]
): SideQuestionThreadRecord[] {
  const daemonById = new Map<string, Session>()
  for (const s of daemonSessions) {
    daemonById.set(s.id, s)
  }

  let next = existingThreads.filter((t) => {
    const daemonSession = daemonById.get(t.sessionId)
    if (!daemonSession) return true
    // If daemon explicitly marked sideQuestion === false and stripped prefix, it was promoted
    return isUnpromotedSideQuestionSession(daemonSession)
  })

  for (const s of daemonSessions) {
    if (!isUnpromotedSideQuestionSession(s)) continue
    const meta = s.metadata
    next = upsertThreadRecord(next, {
      sessionId: s.id,
      parentSessionId: meta?.parentSessionId || '__draft__',
      parentTitle: meta?.parentTitle,
      anchorMessageId: meta?.anchorMessageId,
      anchorMessagePreview: meta?.anchorMessagePreview,
      title: buildSideQuestionTabTitle(s.title),
      directory: s.directory,
      createdAt: s.time?.created || Date.now(),
      updatedAt: s.time?.updated || s.time?.created || Date.now(),
    })
  }

  return next
}
