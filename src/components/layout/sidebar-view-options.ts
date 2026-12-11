export type SidebarGroupBy = 'project' | 'flat'
export type SidebarSortBy = 'updated' | 'created' | 'title'

export interface SidebarViewOptions {
  groupBy: SidebarGroupBy
  sortBy: SidebarSortBy
  archivedOnly: boolean
  onlyUnread: boolean
  showWorktreeSubtitle: boolean
  showTimestamps: boolean
  showStatusDots: boolean
  autoPin: boolean
}

export const SIDEBAR_VIEW_OPTIONS_STORAGE_KEY = 'opencode_sidebar_view_options_v1'
export const SIDEBAR_VIEW_OPTIONS_EVENT = 'opencode_sidebar_view_options_updated'

export const DEFAULT_SIDEBAR_VIEW_OPTIONS: SidebarViewOptions = {
  groupBy: 'project',
  sortBy: 'updated',
  archivedOnly: false,
  onlyUnread: false,
  showWorktreeSubtitle: false,
  showTimestamps: true,
  showStatusDots: true,
  autoPin: false,
}

export function normalizeSidebarViewOptions(raw: unknown): SidebarViewOptions {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SIDEBAR_VIEW_OPTIONS }
  }
  const obj = raw as Record<string, unknown>
  return {
    groupBy: obj.groupBy === 'flat' ? 'flat' : 'project',
    sortBy: obj.sortBy === 'created' || obj.sortBy === 'title' ? obj.sortBy : 'updated',
    archivedOnly: Boolean(obj.archivedOnly),
    onlyUnread: Boolean(obj.onlyUnread),
    showWorktreeSubtitle: Boolean(obj.showWorktreeSubtitle),
    showTimestamps: obj.showTimestamps === undefined ? true : Boolean(obj.showTimestamps),
    showStatusDots: obj.showStatusDots === undefined ? true : Boolean(obj.showStatusDots),
    autoPin: Boolean(obj.autoPin),
  }
}

export function getSidebarViewOptions(storage?: Storage): SidebarViewOptions {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    if (!store) return { ...DEFAULT_SIDEBAR_VIEW_OPTIONS }
    const raw = store.getItem(SIDEBAR_VIEW_OPTIONS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_SIDEBAR_VIEW_OPTIONS }
    return normalizeSidebarViewOptions(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_SIDEBAR_VIEW_OPTIONS }
  }
}

export function saveSidebarViewOptions(
  options: SidebarViewOptions,
  storage?: Storage
): SidebarViewOptions {
  const normalized = normalizeSidebarViewOptions(options)
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
    if (store) {
      store.setItem(SIDEBAR_VIEW_OPTIONS_STORAGE_KEY, JSON.stringify(normalized))
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(SIDEBAR_VIEW_OPTIONS_EVENT, { detail: normalized }))
    }
  } catch {
    // Ignore storage quota errors
  }
  return normalized
}

export function hasActiveSidebarViewFilter(options: SidebarViewOptions): boolean {
  return (
    options.archivedOnly ||
    options.onlyUnread ||
    options.groupBy !== DEFAULT_SIDEBAR_VIEW_OPTIONS.groupBy ||
    options.sortBy !== DEFAULT_SIDEBAR_VIEW_OPTIONS.sortBy ||
    options.showWorktreeSubtitle !== DEFAULT_SIDEBAR_VIEW_OPTIONS.showWorktreeSubtitle ||
    options.showTimestamps !== DEFAULT_SIDEBAR_VIEW_OPTIONS.showTimestamps ||
    options.showStatusDots !== DEFAULT_SIDEBAR_VIEW_OPTIONS.showStatusDots ||
    options.autoPin !== DEFAULT_SIDEBAR_VIEW_OPTIONS.autoPin
  )
}

export interface SidebarSessionLike {
  readonly id: string
  readonly title?: string
  readonly time?: { readonly created?: number; readonly updated?: number }
}

export function filterSidebarSessions<T extends SidebarSessionLike>(
  sessions: readonly T[],
  options: Pick<SidebarViewOptions, 'archivedOnly' | 'onlyUnread'>,
  archivedIds: readonly string[],
  unreadIds: readonly string[]
): T[] {
  const archivedSet = new Set(archivedIds)
  const unreadSet = new Set(unreadIds)

  return sessions.filter((session) => {
    const isArch = archivedSet.has(session.id)
    if (options.archivedOnly ? !isArch : isArch) {
      return false
    }
    if (options.onlyUnread && !unreadSet.has(session.id)) {
      return false
    }
    return true
  })
}

export function sortSidebarSessions<T extends SidebarSessionLike>(
  sessions: readonly T[],
  sortBy: SidebarSortBy
): T[] {
  const copy = [...sessions]
  if (sortBy === 'title') {
    copy.sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    return copy
  }
  if (sortBy === 'created') {
    copy.sort((a, b) => (b.time?.created || b.time?.updated || 0) - (a.time?.created || a.time?.updated || 0))
    return copy
  }
  copy.sort((a, b) => (b.time?.updated || b.time?.created || 0) - (a.time?.updated || a.time?.created || 0))
  return copy
}
