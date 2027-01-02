import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import type { Session, Project } from '../../types/opencode'
import { matchCanonicalWorkspace } from '../../services/api'
import { getArchivedSessionIds, toggleArchiveSessionId } from '../../utils/archiving'
import { getPinnedSessionIds, togglePinSessionId } from '../../utils/pinning'
import type { SearchMode } from './search-types'
import { filterSessionsById } from './session-id-search'
import {
  filterSessionsByStatus,
  toggleSearchStatusFilter,
  type SearchStatusFilter,
} from './session-status-filter'
import {
  dedupeSessionsById,
  resolveSessionProject,
  selectSearchCorpus,
  sessionBelongsToProjectFilter,
  type SessionProjectBadge,
} from '../../utils/session-workspace'
import { isUnpromotedSideQuestionSession } from '../../utils/side-question-helpers'
import { isSwarmWorkerSession } from '../../utils/swarm-helpers'
import { FALLBACK_SEARCH_BADGE, rankSessionsByTitle } from './session-title-search'
import { useSearchMessageIndex } from './useSearchMessageIndex'

// Project dropdown option displayed in the search toolbar filter popover.
export interface SearchProjectFilterOption {
  readonly id: string
  readonly name: string
}

// Input contract for floating search query state, indexing, and keyboard navigation.
export interface UseFloatingSearchParams {
  readonly onClose: () => void
  readonly onSelectSession: (sessionId: string, messageId?: string) => void
  readonly sessions: readonly Session[]
  readonly projects: readonly Project[]
  readonly initialSelectedProjectId?: string | null
  readonly unreadSessionIds?: readonly string[]
  readonly swarmWorkerSessions?: readonly Session[]
  readonly onSelectSwarmWorker?: (session: Session) => void
  readonly hasOpenMenu: boolean
  readonly onCloseMenus: () => void
}

function readInitialSearchMode(): SearchMode {
  try {
    const saved = sessionStorage.getItem('opencode_search_mode')
    if (saved === 'messages' || saved === 'titles' || saved === 'session_id') {
      return saved
    }
  } catch {
    // Ignore storage error
  }
  return 'titles'
}

// Manages Ctrl+K query state, 3 search modes, IME shield, ranking, and keyboard navigation.
export function useFloatingSearch({
  onClose,
  onSelectSession,
  sessions,
  projects,
  initialSelectedProjectId,
  unreadSessionIds,
  swarmWorkerSessions,
  onSelectSwarmWorker,
  hasOpenMenu,
  onCloseMenus,
}: UseFloatingSearchParams) {
  const [archivedIds, setArchivedIds] = useState<string[]>(() => getArchivedSessionIds())
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => getPinnedSessionIds())
  const [includeSwarmWorkers, setIncludeSwarmWorkers] = useState(false)
  const [statusFilter, setStatusFilter] = useState<SearchStatusFilter>('all')
  const [searchMode, setSearchMode] = useState<SearchMode>(readInitialSearchMode)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [selectedProjectIdFilter, setSelectedProjectIdFilter] = useState<string>(
    () => initialSelectedProjectId || 'ALL'
  )

  const isComposingRef = useRef(false)
  const lastCompositionEndTimeRef = useRef(0)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const listContainerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const syncArchived = () => setArchivedIds(getArchivedSessionIds())
    const syncPinned = () => setPinnedIds(getPinnedSessionIds())
    const syncBoth = () => {
      syncArchived()
      syncPinned()
    }
    window.addEventListener('storage', syncBoth)
    window.addEventListener('opencode_archived_sessions_updated', syncArchived)
    window.addEventListener('opencode_pinned_sessions_updated', syncPinned)
    return () => {
      window.removeEventListener('storage', syncBoth)
      window.removeEventListener('opencode_archived_sessions_updated', syncArchived)
      window.removeEventListener('opencode_pinned_sessions_updated', syncPinned)
    }
  }, [])

  // Auto-focus search input immediately on modal open.
  useEffect(() => {
    searchInputRef.current?.focus()
    const timer = setTimeout(() => {
      searchInputRef.current?.focus()
    }, 50)
    return () => clearTimeout(timer)
  }, [])

  // Chinese IME Shield: composition listeners and state detection.
  const handleCompositionStart = () => {
    isComposingRef.current = true
  }

  const handleCompositionEnd = () => {
    isComposingRef.current = false
    lastCompositionEndTimeRef.current = Date.now()
  }

  const isIMEActive = (e: React.KeyboardEvent | KeyboardEvent) => {
    const isComp = 'nativeEvent' in e ? e.nativeEvent.isComposing : e.isComposing
    return (
      isComposingRef.current ||
      Boolean(isComp) ||
      e.keyCode === 229 ||
      e.key === 'Process' ||
      Date.now() - lastCompositionEndTimeRef.current < 60
    )
  }

  const searchableSwarmWorkers = useMemo(
    () => (swarmWorkerSessions || []).filter((s) => isSwarmWorkerSession(s)),
    [swarmWorkerSessions]
  )

  const sessionProjectMap = useMemo(() => {
    const map = new Map<string, SessionProjectBadge>()
    for (const s of sessions) {
      map.set(s.id, resolveSessionProject(s, projects))
    }
    for (const w of searchableSwarmWorkers) {
      if (!map.has(w.id)) {
        map.set(w.id, resolveSessionProject(w, projects))
      }
    }
    return map
  }, [sessions, searchableSwarmWorkers, projects])

  const filterProjectOptions = useMemo<SearchProjectFilterOption[]>(() => {
    const distinct = new Map<string, string>()
    for (const p of projects) {
      if (p.id === 'global' || p.worktree === '/') continue
      const canonical = matchCanonicalWorkspace(p.worktree, p.name)
      const name = canonical?.name || p.name || p.worktree.split('/').filter(Boolean).pop() || p.id
      distinct.set(p.id, name)
    }
    return Array.from(distinct.entries()).map(([id, name]) => ({ id, name }))
  }, [projects])

  const projectFilteredSessions = useMemo(() => {
    const baseSessions = dedupeSessionsById(sessions).filter(
      (s) => !isUnpromotedSideQuestionSession(s) && !isSwarmWorkerSession(s)
    )
    let corpus = baseSessions
    if (includeSwarmWorkers && searchableSwarmWorkers.length > 0) {
      const seen = new Set(baseSessions.map((s) => s.id))
      corpus = [...baseSessions, ...searchableSwarmWorkers.filter((w) => !seen.has(w.id))]
    }
    const projectScoped = selectSearchCorpus(corpus, query, selectedProjectIdFilter, (session) => {
      const badge = sessionProjectMap.get(session.id) || FALLBACK_SEARCH_BADGE
      return sessionBelongsToProjectFilter(session, selectedProjectIdFilter, projects, badge)
    })
    return filterSessionsByStatus(projectScoped, statusFilter, unreadSessionIds, archivedIds)
  }, [
    sessions,
    includeSwarmWorkers,
    searchableSwarmWorkers,
    query,
    selectedProjectIdFilter,
    sessionProjectMap,
    projects,
    statusFilter,
    unreadSessionIds,
    archivedIds,
  ])

  const filteredSessions = useMemo(
    () => rankSessionsByTitle(projectFilteredSessions, query, sessionProjectMap),
    [projectFilteredSessions, query, sessionProjectMap]
  )

  const filteredSessionIds = useMemo(
    () => filterSessionsById(projectFilteredSessions, query),
    [projectFilteredSessions, query]
  )

  const { messageHits, isSearchingMessages } = useSearchMessageIndex(
    searchMode,
    query,
    projectFilteredSessions,
    sessionProjectMap
  )

  const currentItemCount =
    searchMode === 'titles'
      ? filteredSessions.length
      : searchMode === 'session_id'
        ? filteredSessionIds.length
        : messageHits.length
  const safeIndex =
    currentItemCount > 0 ? Math.min(Math.max(0, selectedIndex), currentItemCount - 1) : 0

  // Scroll active item into view smoothly without stealing DOM focus.
  useEffect(() => {
    if (!listContainerRef.current) return
    const activeEl = listContainerRef.current.querySelector<HTMLElement>(`[data-index="${safeIndex}"]`)
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' })
  }, [safeIndex])

  const stepSelection = useCallback(
    (delta: 1 | -1) => {
      if (currentItemCount === 0) return
      setSelectedIndex((prev) => {
        const cur = Math.min(Math.max(0, prev), currentItemCount - 1)
        return (cur + delta + currentItemCount) % currentItemCount
      })
    },
    [currentItemCount]
  )

  const handleSelectSessionAction = useCallback(
    (sessionId: string, messageId?: string) => {
      const workerMatch = searchableSwarmWorkers.find((w) => w.id === sessionId)
      if (workerMatch && onSelectSwarmWorker && !messageId) {
        onSelectSwarmWorker(workerMatch)
        onClose()
        return
      }
      onSelectSession(sessionId, messageId)
      onClose()
    },
    [searchableSwarmWorkers, onSelectSwarmWorker, onSelectSession, onClose]
  )

  const handleSelectCurrent = useCallback(() => {
    if (searchMode === 'titles' || searchMode === 'session_id') {
      const list = searchMode === 'titles' ? filteredSessions : filteredSessionIds
      if (list[safeIndex]) handleSelectSessionAction(list[safeIndex].id)
      return
    }
    if (messageHits[safeIndex]) {
      const hit = messageHits[safeIndex]
      handleSelectSessionAction(hit.sessionId, hit.messageId)
    }
  }, [searchMode, filteredSessions, filteredSessionIds, messageHits, safeIndex, handleSelectSessionAction])

  const handleSwitchMode = useCallback((mode: SearchMode) => {
    setSearchMode(mode)
    try {
      sessionStorage.setItem('opencode_search_mode', mode)
    } catch {
      // Ignore storage error
    }
    setSelectedIndex(0)
    searchInputRef.current?.focus()
  }, [])

  const handleQueryChange = useCallback((nextQuery: string) => {
    setQuery(nextQuery)
    setSelectedIndex(0)
  }, [])

  const handleClearQuery = useCallback(() => {
    setQuery('')
    setSelectedIndex(0)
    searchInputRef.current?.focus()
  }, [])

  const handleToggleStatusFilter = useCallback((target: Exclude<SearchStatusFilter, 'all'>) => {
    setStatusFilter((prev) => toggleSearchStatusFilter(prev, target))
    setSelectedIndex(0)
  }, [])

  const handleSelectProjectFilter = useCallback((projectId: string) => {
    setSelectedProjectIdFilter(projectId)
    setSelectedIndex(0)
  }, [])

  const handleToggleSwarmWorkers = useCallback(() => {
    setIncludeSwarmWorkers((prev) => !prev)
    setSelectedIndex(0)
  }, [])

  const handleTogglePinRow = useCallback((e: React.MouseEvent, sessionId: string) => {
    e.preventDefault()
    e.stopPropagation()
    const res = togglePinSessionId(sessionId)
    setPinnedIds(res.pinnedIds)
  }, [])

  const handleToggleArchiveRow = useCallback((e: React.MouseEvent, sessionId: string) => {
    e.preventDefault()
    e.stopPropagation()
    const res = toggleArchiveSessionId(sessionId)
    setArchivedIds(res.archivedIds)
  }, [])

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isIMEActive(e)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      stepSelection(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      stepSelection(-1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      handleSelectCurrent()
    }
  }

  // Lossless keystroke redirection and navigation from anywhere on modal to search input.
  useEffect(() => {
    const editInputRange = (
      input: HTMLInputElement,
      from: number,
      to: number,
      insert: string,
      caret: number
    ) => {
      setQuery(input.value.slice(0, from) + insert + input.value.slice(to))
      setSelectedIndex(0)
      requestAnimationFrame(() => input.setSelectionRange(caret, caret))
    }

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (isIMEActive(e)) {
        if (document.activeElement !== searchInputRef.current) searchInputRef.current?.focus()
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        if (hasOpenMenu) {
          onCloseMenus()
          searchInputRef.current?.focus()
          return
        }
        onClose()
        return
      }

      const activeEl = document.activeElement
      const isInputActive =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable)
      if (isInputActive) return

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        stepSelection(e.key === 'ArrowDown' ? 1 : -1)
        searchInputRef.current?.focus()
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        handleSelectCurrent()
        return
      }

      const input = searchInputRef.current
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        if (input) {
          input.focus()
          input.select()
        }
        return
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault()
        if (!input) return
        input.focus()
        const start = input.selectionStart ?? input.value.length
        const end = input.selectionEnd ?? input.value.length
        if (start !== end) editInputRange(input, start, end, '', start)
        else if (e.key === 'Backspace' && start > 0) editInputRange(input, start - 1, start, '', start - 1)
        else if (e.key === 'Delete' && start < input.value.length) editInputRange(input, start, start + 1, '', start)
        return
      }

      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return

      e.preventDefault()
      if (!input) return
      input.focus()
      const start = input.selectionStart ?? input.value.length
      const end = input.selectionEnd ?? input.value.length
      editInputRange(input, start, end, e.key, start + 1)
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [stepSelection, handleSelectCurrent, onClose, hasOpenMenu, onCloseMenus])

  // Continuous input focus: clicking non-interactive modal areas keeps focus in search input.
  const handleNonInteractiveMouseDown = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('button, select, input, textarea, a, .session-search-item, .search-popover-menu')) {
      return
    }
    e.preventDefault()
    if (document.activeElement !== searchInputRef.current) {
      searchInputRef.current?.focus()
    }
  }, [])

  return {
    archivedIds,
    pinnedIds,
    includeSwarmWorkers,
    statusFilter,
    searchMode,
    query,
    selectedProjectIdFilter,
    isSearchingMessages,
    searchInputRef,
    listContainerRef,
    searchableSwarmWorkers,
    sessionProjectMap,
    filterProjectOptions,
    filteredSessions,
    filteredSessionIds,
    messageHits,
    safeIndex,
    handleCompositionStart,
    handleCompositionEnd,
    handleSwitchMode,
    handleQueryChange,
    handleClearQuery,
    handleToggleStatusFilter,
    handleSelectProjectFilter,
    handleToggleSwarmWorkers,
    handleSelectSessionAction,
    handleTogglePinRow,
    handleToggleArchiveRow,
    handleSearchKeyDown,
    handleNonInteractiveMouseDown,
  }
}
