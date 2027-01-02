import { useState, useEffect, useCallback } from 'react'
import type { Project } from '../../types/opencode'
import { getPinnedSessionIds, togglePinSessionId } from '../../utils/pinning'
import {
  getArchivedSessionIds,
  archiveSessionId,
  unarchiveSessionId,
  toggleArchiveSessionId,
} from '../../utils/archiving'
import { DEFAULT_FOLDER_LIMIT, calculateNextLimit } from '../../utils/sidebar-helpers'
import { markAllSessionsRead } from '../../utils/session-unread'
import {
  getSidebarViewOptions,
  saveSidebarViewOptions,
  SIDEBAR_VIEW_OPTIONS_EVENT,
  SIDEBAR_VIEW_OPTIONS_STORAGE_KEY,
  type SidebarViewOptions,
} from './sidebar-view-options'

// Manages localStorage-synced pinned, archived, view-option, and folder-expansion state for the sidebar.
export function useSidebarCollections(projects: Project[], isZh: boolean) {
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => getPinnedSessionIds())
  const [archivedIds, setArchivedIds] = useState<string[]>(() => getArchivedSessionIds())
  const [viewOptions, setViewOptions] = useState<SidebarViewOptions>(() => getSidebarViewOptions())
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = { _pinned: true, _archived: false }
    projects.forEach((p) => {
      initial[p.id] = true
    })
    return initial
  })
  const [folderLimits, setFolderLimits] = useState<Record<string, number>>({})

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'opencode_pinned_sessions') {
        setPinnedIds(getPinnedSessionIds())
      } else if (e.key === 'opencode_archived_sessions') {
        setArchivedIds(getArchivedSessionIds())
      } else if (e.key === SIDEBAR_VIEW_OPTIONS_STORAGE_KEY) {
        setViewOptions(getSidebarViewOptions())
      }
    }
    const handlePinnedUpdate = () => setPinnedIds(getPinnedSessionIds())
    const handleArchivedUpdate = () => setArchivedIds(getArchivedSessionIds())
    const handleViewOptionsUpdate = () => setViewOptions(getSidebarViewOptions())

    window.addEventListener('storage', handleStorage)
    window.addEventListener('opencode_pinned_sessions_updated', handlePinnedUpdate)
    window.addEventListener('opencode_archived_sessions_updated', handleArchivedUpdate)
    window.addEventListener(SIDEBAR_VIEW_OPTIONS_EVENT, handleViewOptionsUpdate)
    return () => {
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener('opencode_pinned_sessions_updated', handlePinnedUpdate)
      window.removeEventListener('opencode_archived_sessions_updated', handleArchivedUpdate)
      window.removeEventListener(SIDEBAR_VIEW_OPTIONS_EVENT, handleViewOptionsUpdate)
    }
  }, [])

  const handleChangeViewOptions = useCallback((next: SidebarViewOptions) => {
    setViewOptions(saveSidebarViewOptions(next))
  }, [])

  const handleMarkAllRead = useCallback(() => {
    markAllSessionsRead()
    window.dispatchEvent(
      new CustomEvent('opencode:toast', {
        detail: {
          message: isZh ? '已将全部会话标为已读' : 'Marked all conversations as read',
          duration: 1800,
        },
      })
    )
  }, [isZh])

  const handleSeeMore = useCallback((folderKey: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setFolderLimits((prev) => ({
      ...prev,
      [folderKey]: calculateNextLimit(prev[folderKey] ?? DEFAULT_FOLDER_LIMIT),
    }))
  }, [])

  const toggleProjectExpand = useCallback((projId: string) => {
    setExpandedProjects((prev) => ({ ...prev, [projId]: !prev[projId] }))
  }, [])

  const handleTogglePin = useCallback((sessionId: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setPinnedIds(togglePinSessionId(sessionId).pinnedIds)
  }, [])

  const handleToggleArchive = useCallback((sessionId: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setArchivedIds(toggleArchiveSessionId(sessionId).archivedIds)
    setPinnedIds(getPinnedSessionIds())
  }, [])

  const handleArchive = useCallback((sessionId: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setArchivedIds(archiveSessionId(sessionId).archivedIds)
    setPinnedIds(getPinnedSessionIds())
  }, [])

  const handleUnarchive = useCallback((sessionId: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    setArchivedIds(unarchiveSessionId(sessionId).archivedIds)
  }, [])

  return {
    pinnedIds,
    setPinnedIds,
    archivedIds,
    viewOptions,
    expandedProjects,
    folderLimits,
    handleChangeViewOptions,
    handleMarkAllRead,
    handleSeeMore,
    toggleProjectExpand,
    handleTogglePin,
    handleToggleArchive,
    handleArchive,
    handleUnarchive,
  }
}
