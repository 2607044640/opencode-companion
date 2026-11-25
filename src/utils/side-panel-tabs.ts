import type { Session } from '../types/opencode'
import { reorderTabIds, type DropPosition } from './tab-reorder'
import {
  calculateCloseTabState,
  closeOtherTabsState,
  closeTabsToRightState,
} from './tab-navigation'
import {
  buildSideQuestionTabTitle,
  isUnpromotedSideQuestionSession,
} from './side-question-helpers'

export const SIDE_PANEL_THREADS_STORAGE_KEY = 'opencode_side_panel_threads_v1'
export const SIDE_PANEL_STATE_STORAGE_KEY = 'opencode_side_panel_state_v1'
export const GLOBAL_RIGHT_PANEL_BUCKET = '__global__'
export const SWARM_PINNED_TAB_ID = '__swarm__'
export const CURRENT_GLOBAL_TABS_VERSION = 2

export const DEFAULT_SIDE_PANEL_WIDTH = 460
export const MIN_SIDE_PANEL_WIDTH = 340
export const MAX_SIDE_PANEL_WIDTH = 960

export type SidePanelViewMode = 'chat' | 'overview' | 'swarm'

export interface SideQuestionThreadRecord {
  sessionId: string
  parentSessionId: string
  parentTitle?: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  title: string
  directory?: string
  kind?: 'side-question' | 'swarm-worker'
  swarmId?: string
  swarmMemberName?: string
  swarmTitle?: string
  taskSummary?: string
  createdAt: number
  updatedAt: number
}

export interface SidePanelState {
  isOpen: boolean
  isMaximized: boolean
  panelWidth: number
  globalTabsVersion?: number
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
    globalTabsVersion: CURRENT_GLOBAL_TABS_VERSION,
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
        title: item.kind === 'swarm-worker' ? String(item.title || '').trim() || item.sessionId : buildSideQuestionTabTitle(item.title),
        directory: item.directory,
        ...(item.kind ? { kind: item.kind } : {}),
        ...(item.swarmId ? { swarmId: item.swarmId } : {}),
        ...(item.swarmMemberName ? { swarmMemberName: item.swarmMemberName } : {}),
        ...(item.swarmTitle ? { swarmTitle: item.swarmTitle } : {}),
        ...(item.taskSummary ? { taskSummary: item.taskSummary } : {}),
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

    const openByParent: Record<string, string[]> =
      parsed.openTabIdsByParent && typeof parsed.openTabIdsByParent === 'object'
        ? { ...parsed.openTabIdsByParent }
        : {}
    const activeByParent: Record<string, string | null> =
      parsed.activeTabIdByParent && typeof parsed.activeTabIdByParent === 'object'
        ? { ...parsed.activeTabIdByParent }
        : {}
    const closedByParent: Record<string, string[]> =
      parsed.closedTabIdsByParent && typeof parsed.closedTabIdsByParent === 'object'
        ? { ...parsed.closedTabIdsByParent }
        : {}
    const viewModeByParent: Record<string, SidePanelViewMode> =
      parsed.viewModeByParent && typeof parsed.viewModeByParent === 'object'
        ? { ...parsed.viewModeByParent }
        : {}

    // Upgrade legacy per-parent & v1 auto-migrated global buckets cleanly to v2:
    // never leave stale Side Question tabs from prior sessions forced open on upgrade;
    // move them into closed history (Ctrl+Shift+T recoverable) and start openTabIds clean.
    if (Number(parsed.globalTabsVersion || 0) < CURRENT_GLOBAL_TABS_VERSION) {
      const legacyClosed: string[] = []
      let hasSwarmView = false
      for (const list of Object.values(openByParent)) {
        if (!Array.isArray(list)) continue
        for (const id of list) {
          if (typeof id === 'string' && id && !legacyClosed.includes(id)) legacyClosed.push(id)
        }
      }
      for (const list of Object.values(closedByParent)) {
        if (!Array.isArray(list)) continue
        for (const id of list) {
          if (typeof id === 'string' && id && !legacyClosed.includes(id)) legacyClosed.push(id)
        }
      }
      for (const mode of Object.values(viewModeByParent)) {
        if (mode === 'swarm') hasSwarmView = true
      }
      openByParent[GLOBAL_RIGHT_PANEL_BUCKET] = []
      activeByParent[GLOBAL_RIGHT_PANEL_BUCKET] = null
      closedByParent[GLOBAL_RIGHT_PANEL_BUCKET] = legacyClosed.slice(-20)
      viewModeByParent[GLOBAL_RIGHT_PANEL_BUCKET] = hasSwarmView ? 'swarm' : 'overview'
    }

    return {
      isOpen: Boolean(parsed.isOpen),
      isMaximized: Boolean(parsed.isMaximized),
      panelWidth: clampSidePanelWidth(parsed.panelWidth),
      globalTabsVersion: CURRENT_GLOBAL_TABS_VERSION,
      openTabIdsByParent: openByParent,
      activeTabIdByParent: activeByParent,
      closedTabIdsByParent: closedByParent,
      viewModeByParent,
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
    title:
      record.kind === 'swarm-worker'
        ? String(record.title || '').trim() || record.sessionId
        : buildSideQuestionTabTitle(record.title),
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
    kind: normalized.kind ?? existing.kind,
    swarmId: normalized.swarmId ?? existing.swarmId,
    swarmMemberName: normalized.swarmMemberName ?? existing.swarmMemberName,
    swarmTitle: normalized.swarmTitle ?? existing.swarmTitle,
    taskSummary: normalized.taskSummary ?? existing.taskSummary,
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

export function openSwarmInSidePanel(
  state: SidePanelState,
  parentKey: string,
  openPanel = true
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  return {
    ...state,
    isOpen: openPanel ? true : state.isOpen,
    viewModeByParent: {
      ...state.viewModeByParent,
      [bucket]: 'swarm',
    },
  }
}

function pushClosedTabIds(existingClosed: string[], closedIds: string[]): string[] {
  const deduped = existingClosed.filter((id) => !closedIds.includes(id))
  return [...deduped, ...closedIds].slice(-20)
}

export function closeTabInSidePanel(
  state: SidePanelState,
  parentKey: string,
  sessionId: string,
  options?: { collapseIfEmpty?: boolean; hasSwarmTab?: boolean }
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const existingTabs = state.openTabIdsByParent[bucket] || []
  if (!existingTabs.includes(sessionId)) return state

  const currentActive = state.activeTabIdByParent[bucket] ?? null
  const { nextTabs, nextActiveId } = calculateCloseTabState(existingTabs, currentActive, sessionId)
  const existingClosed = state.closedTabIdsByParent[bucket] || []
  const nextClosed = pushClosedTabIds(existingClosed, [sessionId])

  const hasSwarmTab = Boolean(options?.hasSwarmTab)
  const isSwarmMode = state.viewModeByParent[bucket] === 'swarm'
  const nextViewMode: SidePanelViewMode =
    nextTabs.length === 0
      ? isSwarmMode || hasSwarmTab
        ? 'swarm'
        : 'overview'
      : isSwarmMode
        ? 'swarm'
        : state.viewModeByParent[bucket] || 'chat'
  const shouldClosePanel = Boolean(
    options?.collapseIfEmpty && nextTabs.length === 0 && !isSwarmMode && !hasSwarmTab
  )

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
      [bucket]: nextActiveId,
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

export function closeOtherTabsInSidePanel(
  state: SidePanelState,
  parentKey: string,
  keepId: string
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const existingTabs = state.openTabIdsByParent[bucket] || []
  const { nextTabs, closedIds } = closeOtherTabsState(existingTabs, keepId)
  if (closedIds.length === 0) return state

  const nextClosed = pushClosedTabIds(state.closedTabIdsByParent[bucket] || [], closedIds)
  return {
    ...state,
    openTabIdsByParent: {
      ...state.openTabIdsByParent,
      [bucket]: nextTabs,
    },
    activeTabIdByParent: {
      ...state.activeTabIdByParent,
      [bucket]: nextTabs.includes(keepId) ? keepId : state.activeTabIdByParent[bucket] ?? null,
    },
    closedTabIdsByParent: {
      ...state.closedTabIdsByParent,
      [bucket]: nextClosed,
    },
    viewModeByParent: {
      ...state.viewModeByParent,
      [bucket]: nextTabs.length > 0 ? 'chat' : state.viewModeByParent[bucket] || 'overview',
    },
  }
}

export function closeTabsToRightInSidePanel(
  state: SidePanelState,
  parentKey: string,
  targetId: string
): SidePanelState {
  const bucket = resolveParentBucketKey(parentKey)
  const existingTabs = state.openTabIdsByParent[bucket] || []
  const { nextTabs, closedIds } = closeTabsToRightState(existingTabs, targetId)
  if (closedIds.length === 0) return state

  const prevActive = state.activeTabIdByParent[bucket] ?? null
  const nextActive =
    prevActive && !nextTabs.includes(prevActive)
      ? nextTabs.includes(targetId)
        ? targetId
        : nextTabs[nextTabs.length - 1] ?? null
      : prevActive

  const nextClosed = pushClosedTabIds(state.closedTabIdsByParent[bucket] || [], closedIds)
  return {
    ...state,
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
  }
}

export function buildRightPanelNavItems({
  showSwarmTab,
  openTabIds,
}: {
  showSwarmTab: boolean
  openTabIds: string[]
}): string[] {
  return showSwarmTab ? [SWARM_PINNED_TAB_ID, ...openTabIds] : [...openTabIds]
}

export function resolveSidePanelCtrlWAction({
  isOpen,
  viewMode,
  activeSideSessionId,
  openTabIds,
  hasSwarmTab,
}: {
  isOpen: boolean
  viewMode: SidePanelViewMode
  activeSideSessionId: string | null
  openTabIds: string[]
  hasSwarmTab: boolean
}):
  | { type: 'noop' }
  | { type: 'close-tab'; sessionId: string; hasSwarmTab: boolean }
  | { type: 'close-panel' } {
  if (!isOpen) return { type: 'noop' }
  if (viewMode === 'chat' && activeSideSessionId && openTabIds.includes(activeSideSessionId)) {
    return { type: 'close-tab', sessionId: activeSideSessionId, hasSwarmTab }
  }
  return { type: 'close-panel' }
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
      if (filteredTabs.length === 0 && state.viewModeByParent[bucket] !== 'swarm') {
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

export function countSideQuestionsForMain(
  threads: SideQuestionThreadRecord[],
  activeMainSessionId?: string | null
): number {
  if (!activeMainSessionId || activeMainSessionId === '__draft__') return 0
  return threads.filter(
    (t) => t.parentSessionId === activeMainSessionId && t.kind !== 'swarm-worker'
  ).length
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
  const sideQuestionOnly = threads.filter((t) => t.kind !== 'swarm-worker')
  const sorted = [...sideQuestionOnly].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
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
    if (t.kind === 'swarm-worker') return true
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
