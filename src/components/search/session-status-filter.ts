export type SearchStatusFilter = 'all' | 'unread' | 'archived'

export function toggleSearchStatusFilter(
  current: SearchStatusFilter,
  target: Exclude<SearchStatusFilter, 'all'>
): SearchStatusFilter {
  return current === target ? 'all' : target
}

export function filterSessionsByStatus<T extends { id: string }>(
  sessions: readonly T[],
  statusFilter: SearchStatusFilter,
  unreadSessionIds: readonly string[] | undefined,
  archivedSessionIds: readonly string[]
): T[] {
  const archivedSet = new Set(archivedSessionIds)
  if (statusFilter === 'archived') {
    return sessions.filter((session) => archivedSet.has(session.id))
  }
  if (statusFilter === 'unread') {
    const unreadSet = new Set(unreadSessionIds || [])
    return sessions.filter(
      (session) => !archivedSet.has(session.id) && unreadSet.has(session.id)
    )
  }
  return sessions.filter((session) => !archivedSet.has(session.id))
}
