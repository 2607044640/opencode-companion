import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import {
  Search, X, Folder, MessageSquare, FileText, Loader2, User, Bot, Sparkles,
  Archive, ArchiveRestore, Hash, Pin, Network, MoreHorizontal, ChevronDown, Check,
} from 'lucide-react'
import { ModalPortal } from '../common/ModalPortal'
import type { Session, Project } from '../../types/opencode'
import { matchCanonicalWorkspace, api } from '../../services/api'
import { useI18n, type TranslationDictionary } from '../../utils/i18n'
import { getArchivedSessionIds, isSessionArchived, toggleArchiveSessionId } from '../../utils/archiving'
import { getPinnedSessionIds, isSessionPinned, togglePinSessionId } from '../../utils/pinning'
import type { SearchMode } from './search-types'
import { messageCache, extractSearchableDocs, loadIndexedDocs } from './message-cache'
import {
  compactSearchText,
  foldSearchText,
  prepareSearchQuery,
  searchTokens,
  textMatchesTokens,
} from './search-text'
import {
  queryAllCachedMessages,
  type SessionSearchTarget,
} from './message-search'
import { filterSessionsById } from './session-id-search'
import {
  filterSessionsByStatus,
  toggleSearchStatusFilter,
  type SearchStatusFilter,
} from './session-status-filter'
import {
  dedupeSessionsById,
  formatProjectPill,
  resolveSessionProject,
  selectSearchCorpus,
  sessionBelongsToProjectFilter,
  type SessionProjectBadge,
} from '../../utils/session-workspace'
import { isUnpromotedSideQuestionSession } from '../../utils/side-question-helpers'
import { isSwarmWorkerSession } from '../../utils/swarm-helpers'

import { HighlightedText } from '../map/canvas/HighlightedText'

export interface FloatingSearchModalProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly onSelectSession: (sessionId: string, messageId?: string) => void
  readonly sessions: readonly Session[]
  readonly projects: readonly Project[]
  readonly initialSelectedProjectId?: string | null
  readonly unreadSessionIds?: readonly string[]
  readonly busySessionIds?: readonly string[]
  readonly swarmWorkerSessions?: readonly Session[]
  readonly onSelectSwarmWorker?: (session: Session) => void
}

import {
  AntigravityRunningIndicator,
  SessionUnreadDot,
} from '../common/SessionStatusIndicator'

export { AntigravityRunningIndicator }

function formatSessionTime(timestamp?: number, t?: TranslationDictionary): string {
  if (!timestamp) return ''
  const now = Date.now()
  const diff = now - timestamp
  const oneMinute = 60 * 1000
  const oneHour = 60 * oneMinute
  const oneDay = 24 * oneHour

  if (diff < oneMinute) return t ? t.search.timeJustNow : '刚刚'
  if (diff < oneHour) return t ? t.search.timeMinutesAgo(Math.floor(diff / oneMinute)) : `${Math.floor(diff / oneMinute)} 分钟前`
  if (diff < oneDay) return t ? t.search.timeHoursAgo(Math.floor(diff / oneHour)) : `${Math.floor(diff / oneHour)} 小时前`
  if (diff < 2 * oneDay) return t ? t.search.timeYesterday : '昨天'
  if (diff < 7 * oneDay) return t ? t.search.timeDaysAgo(Math.floor(diff / oneDay)) : `${Math.floor(diff / oneDay)} 天前`

  const date = new Date(timestamp)
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  const hours = date.getHours().toString().padStart(2, '0')
  const minutes = date.getMinutes().toString().padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}

const FALLBACK_SEARCH_BADGE: SessionProjectBadge = {
  id: 'unknown',
  name: 'Project',
  colorClass: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  abbreviation: 'PR',
}

function toMessageSearchMeta(badge: SessionProjectBadge, directory?: string) {
  return {
    projectId: badge.id,
    projectName: formatProjectPill(badge.name),
    projectColorClass: badge.colorClass,
    directory,
  }
}

export function FloatingSearchModal(props: FloatingSearchModalProps) {
  if (!props.isOpen) {
    return null
  }

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        data-modal="floating-search"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none"
        style={{
          backdropFilter: 'blur(6px)',
          background: 'rgba(0, 0, 0, 0.42)',
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            props.onClose()
          }
        }}
      >
        <div
          className="flex flex-col bg-[#111318]/80 backdrop-blur-2xl border border-white/[0.08] text-[#e6edf3] overflow-hidden"
          style={{
            width: '85vw',
            height: '85vh',
            maxWidth: '98vw',
            maxHeight: '96vh',
            borderRadius: '14px',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
          }}
        >
          <FloatingSearchContent {...props} />
        </div>
      </div>
    </ModalPortal>
  )
}

function FloatingSearchContent({
  onClose,
  onSelectSession,
  sessions,
  projects,
  initialSelectedProjectId,
  unreadSessionIds,
  busySessionIds,
  swarmWorkerSessions,
  onSelectSwarmWorker,
}: FloatingSearchModalProps) {
  const { t, lang } = useI18n()
  const isZh = lang === 'zh-CN'
  const [archivedIds, setArchivedIds] = useState<string[]>(() => getArchivedSessionIds())
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => getPinnedSessionIds())
  const [includeSwarmWorkers, setIncludeSwarmWorkers] = useState(false)
  const [statusFilter, setStatusFilter] = useState<SearchStatusFilter>('all')

  useEffect(() => {
    const handleArchivedUpdate = () => setArchivedIds(getArchivedSessionIds())
    const handlePinnedUpdate = () => setPinnedIds(getPinnedSessionIds())
    window.addEventListener('storage', handleArchivedUpdate)
    window.addEventListener('storage', handlePinnedUpdate)
    window.addEventListener('opencode_archived_sessions_updated', handleArchivedUpdate)
    window.addEventListener('opencode_pinned_sessions_updated', handlePinnedUpdate)
    return () => {
      window.removeEventListener('storage', handleArchivedUpdate)
      window.removeEventListener('storage', handlePinnedUpdate)
      window.removeEventListener('opencode_archived_sessions_updated', handleArchivedUpdate)
      window.removeEventListener('opencode_pinned_sessions_updated', handlePinnedUpdate)
    }
  }, [])

  const [searchMode, setSearchMode] = useState<SearchMode>(() => {
    try {
      const saved = sessionStorage.getItem('opencode_search_mode')
      if (saved === 'messages' || saved === 'titles' || saved === 'session_id') {
        return saved
      }
    } catch {
      // Ignore storage error
    }
    return 'titles'
  })

  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [selectedProjectIdFilter, setSelectedProjectIdFilter] = useState<string>(
    () => initialSelectedProjectId || 'ALL'
  )

  const [indexedTargets, setIndexedTargets] = useState<SessionSearchTarget[]>([])
  const [isSearchingMessages, setIsSearchingMessages] = useState(false)
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false)
  const [isOptionsMenuOpen, setIsOptionsMenuOpen] = useState(false)

  const isComposingRef = useRef(false)
  const lastCompositionEndTimeRef = useRef(0)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const listContainerRef = useRef<HTMLDivElement | null>(null)
  const modeMenuRef = useRef<HTMLDivElement | null>(null)
  const optionsMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!isModeMenuOpen && !isOptionsMenuOpen) return
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (isModeMenuOpen && modeMenuRef.current && target && !modeMenuRef.current.contains(target)) {
        setIsModeMenuOpen(false)
      }
      if (isOptionsMenuOpen && optionsMenuRef.current && target && !optionsMenuRef.current.contains(target)) {
        setIsOptionsMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', handlePointerDown)
    return () => window.removeEventListener('mousedown', handlePointerDown)
  }, [isModeMenuOpen, isOptionsMenuOpen])

  // 1. Continuous input focus: auto-focus search input immediately on modal open
  useEffect(() => {
    searchInputRef.current?.focus()
    const timer = setTimeout(() => {
      searchInputRef.current?.focus()
    }, 50)
    return () => clearTimeout(timer)
  }, [])

  // Chinese IME Shield: composition listeners and state detection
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

  // Filter projects for the dropdown
  const filterProjectOptions = useMemo(() => {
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
    const baseSessions = dedupeSessionsById(sessions).filter((s) => !isUnpromotedSideQuestionSession(s) && !isSwarmWorkerSession(s))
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

  // Titles mode: Filtered & Ranked sessions
  const filteredSessions = useMemo(() => {
    const prepared = prepareSearchQuery(query)
    const foldedQuery = foldSearchText(prepared)

    if (!foldedQuery) {
      return [...projectFilteredSessions].sort((a, b) => {
        const timeA = a.time?.updated || a.time?.created || 0
        const timeB = b.time?.updated || b.time?.created || 0
        return timeB - timeA
      })
    }

    const compactQuery = compactSearchText(prepared)
    const tokens = searchTokens(prepared)

    // Relevance scoring. Both sides go through foldSearchText so a pasted
    // title still matches when the stored title has a newline or a variation selector.
    const scored: { session: Session; score: number }[] = []

    for (const s of projectFilteredSessions) {
      const titleFolded = foldSearchText(s.title) || 'untitled session'
      const titleCompact = compactSearchText(s.title) || 'untitledsession'
      const dirFolded = foldSearchText(s.directory)
      const agentFolded = foldSearchText(s.agent)
      const projFolded = foldSearchText(sessionProjectMap.get(s.id)?.name)
      const idFolded = (s.id || '').toLowerCase()

      let score = 0
      if (titleFolded.startsWith(foldedQuery) || titleCompact.startsWith(compactQuery)) {
        score += 150
      } else if (titleFolded.includes(foldedQuery) || titleCompact.includes(compactQuery)) {
        score += 100
      } else if (idFolded === foldedQuery) {
        score += 400
      } else if (idFolded.startsWith(foldedQuery)) {
        score += 180
      } else if (idFolded.includes(foldedQuery)) {
        score += 90
      } else if (projFolded.includes(foldedQuery) || compactSearchText(projFolded).includes(compactQuery)) {
        score += 50
      } else if (dirFolded.includes(foldedQuery) || compactSearchText(dirFolded).includes(compactQuery)) {
        score += 30
      } else if (agentFolded.includes(foldedQuery) || compactSearchText(agentFolded).includes(compactQuery)) {
        score += 20
      }

      if (tokens.length > 1) {
        let allWordsMatched = true
        let wordScore = 0
        for (const token of tokens) {
          if (titleFolded.includes(token)) {
            wordScore += titleFolded.startsWith(token) ? 40 : 25
          } else if (idFolded.includes(token)) {
            wordScore += 30
          } else if (projFolded.includes(token)) {
            wordScore += 15
          } else if (dirFolded.includes(token)) {
            wordScore += 10
          } else if (agentFolded.includes(token)) {
            wordScore += 5
          } else {
            allWordsMatched = false
            break
          }
        }
        if (allWordsMatched && textMatchesTokens(
          `${titleFolded} ${idFolded} ${projFolded} ${dirFolded} ${agentFolded}`,
          tokens
        )) {
          score += wordScore
        }
      }

      if (score > 0) {
        scored.push({ session: s, score })
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score
      }
      const timeA = a.session.time?.updated || a.session.time?.created || 0
      const timeB = b.session.time?.updated || b.session.time?.created || 0
      return timeB - timeA
    })

    return scored.map((item) => item.session)
  }, [projectFilteredSessions, query, sessionProjectMap])

  // Session ID mode: Filtered & Ranked specifically by Session ID
  const filteredSessionIds = useMemo(() => {
    return filterSessionsById(projectFilteredSessions, query)
  }, [projectFilteredSessions, query])

  const projectFilteredSessionsRef = useRef(projectFilteredSessions)
  projectFilteredSessionsRef.current = projectFilteredSessions
  const messageCorpusKey = projectFilteredSessions
    .map((session) => `${session.id}:${session.time?.updated ?? 0}`)
    .join('\0')
  // Index walk is independent of the query. Typing used to abort the
  // in-flight fetches, so a session stayed invisible until it was opened.
  useEffect(() => {
    if (searchMode !== 'messages') return
    let cancelled = false
    const corpus = projectFilteredSessionsRef.current

    const run = async () => {
      const cachedTargets: SessionSearchTarget[] = []
      const uncachedSessions: Session[] = []

      for (const session of corpus) {
        const cachedDocs = await loadIndexedDocs(session.id, session.time?.updated)
        if (cancelled) return
        const meta = toMessageSearchMeta(
          sessionProjectMap.get(session.id) || FALLBACK_SEARCH_BADGE,
          session.directory
        )
        if (cachedDocs) {
          cachedTargets.push({
            sessionId: session.id,
            sessionTitle: session.title || 'Untitled Session',
            docs: cachedDocs,
            meta,
            updatedAt: session.time?.updated,
          })
        } else {
          uncachedSessions.push(session)
        }
      }

      if (!cancelled) setIndexedTargets(cachedTargets)
      if (uncachedSessions.length === 0) {
        if (!cancelled) setIsSearchingMessages(false)
        return
      }

      if (!cancelled) setIsSearchingMessages(true)

      const CONCURRENCY_LIMIT = 6
      const allTargets = [...cachedTargets]

      for (let i = 0; i < uncachedSessions.length; i += CONCURRENCY_LIMIT) {
        if (cancelled) return
        const batch = uncachedSessions.slice(i, i + CONCURRENCY_LIMIT)
        await Promise.all(
          batch.map(async (session) => {
            try {
              const rawMessages = await api.getMessages(session.id)
              if (cancelled) return
              const docs = extractSearchableDocs(rawMessages)
              messageCache.remember(session.id, session.time?.updated || 0, docs, true)
              allTargets.push({
                sessionId: session.id,
                sessionTitle: session.title || 'Untitled Session',
                docs,
                meta: toMessageSearchMeta(
                  sessionProjectMap.get(session.id) || FALLBACK_SEARCH_BADGE,
                  session.directory
                ),
                updatedAt: session.time?.updated,
              })
            } catch {
              // One session failing does not drop the rest of the index.
            }
          })
        )
        if (!cancelled) setIndexedTargets([...allTargets])
      }

      if (!cancelled) setIsSearchingMessages(false)
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [searchMode, messageCorpusKey, sessionProjectMap])

  const messageHits = useMemo(() => {
    if (searchMode !== 'messages' || !query.trim()) return []
    return queryAllCachedMessages(indexedTargets, query)
  }, [searchMode, query, indexedTargets])

  // Total items in current active mode
  const currentItemCount =
    searchMode === 'titles'
      ? filteredSessions.length
      : searchMode === 'session_id'
        ? filteredSessionIds.length
        : messageHits.length
  const safeIndex = currentItemCount > 0 ? Math.min(Math.max(0, selectedIndex), currentItemCount - 1) : 0

  // Scroll active item into view smoothly without stealing DOM focus
  useEffect(() => {
    if (!listContainerRef.current) return
    const activeEl = listContainerRef.current.querySelector<HTMLElement>(`[data-index="${safeIndex}"]`)
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' })
    }
  }, [safeIndex])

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
      if (list.length > 0 && list[safeIndex]) {
        handleSelectSessionAction(list[safeIndex].id)
      }
    } else {
      if (messageHits.length > 0 && messageHits[safeIndex]) {
        const hit = messageHits[safeIndex]
        handleSelectSessionAction(hit.sessionId, hit.messageId)
      }
    }
  }, [searchMode, filteredSessions, filteredSessionIds, messageHits, safeIndex, handleSelectSessionAction])

  const handleSwitchMode = (mode: SearchMode) => {
    setSearchMode(mode)
    try {
      sessionStorage.setItem('opencode_search_mode', mode)
    } catch {
      // Ignore
    }
    setSelectedIndex(0)
    searchInputRef.current?.focus()
  }

  // Keyboard navigation inside search input
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isIMEActive(e)) {
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (currentItemCount === 0) return
      setSelectedIndex((prev) => {
        const cur = Math.min(Math.max(0, prev), currentItemCount - 1)
        return (cur + 1) % currentItemCount
      })
      return
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (currentItemCount === 0) return
      setSelectedIndex((prev) => {
        const cur = Math.min(Math.max(0, prev), currentItemCount - 1)
        return (cur - 1 + currentItemCount) % currentItemCount
      })
      return
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      handleSelectCurrent()
      return
    }
  }

  // Lossless keystroke redirection and navigation from anywhere on modal to search input
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (isIMEActive(e)) {
        if (document.activeElement !== searchInputRef.current) {
          searchInputRef.current?.focus()
        }
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        if (isModeMenuOpen || isOptionsMenuOpen) {
          setIsModeMenuOpen(false)
          setIsOptionsMenuOpen(false)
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

      if (isInputActive) {
        return
      }

      // Continuous input focus: Up/Down arrow navigation keeps focus in the search box
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (currentItemCount > 0) {
          setSelectedIndex((prev) => {
            const cur = Math.min(Math.max(0, prev), currentItemCount - 1)
            return (cur + 1) % currentItemCount
          })
        }
        searchInputRef.current?.focus()
        return
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (currentItemCount > 0) {
          setSelectedIndex((prev) => {
            const cur = Math.min(Math.max(0, prev), currentItemCount - 1)
            return (cur - 1 + currentItemCount) % currentItemCount
          })
        }
        searchInputRef.current?.focus()
        return
      }

      if (e.key === 'Enter') {
        e.preventDefault()
        handleSelectCurrent()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        const input = searchInputRef.current
        if (input) {
          input.focus()
          input.select()
        }
        return
      }

      if (e.key === 'Backspace') {
        e.preventDefault()
        const input = searchInputRef.current
        if (input) {
          input.focus()
          const start = input.selectionStart ?? input.value.length
          const end = input.selectionEnd ?? input.value.length
          if (start !== end) {
            const nextVal = input.value.slice(0, start) + input.value.slice(end)
            setQuery(nextVal)
            setSelectedIndex(0)
            requestAnimationFrame(() => {
              input.setSelectionRange(start, start)
            })
          } else if (start > 0) {
            const nextVal = input.value.slice(0, start - 1) + input.value.slice(start)
            setQuery(nextVal)
            setSelectedIndex(0)
            requestAnimationFrame(() => {
              input.setSelectionRange(start - 1, start - 1)
            })
          }
        }
        return
      }

      if (e.key === 'Delete') {
        e.preventDefault()
        const input = searchInputRef.current
        if (input) {
          input.focus()
          const start = input.selectionStart ?? input.value.length
          const end = input.selectionEnd ?? input.value.length
          if (start !== end) {
            const nextVal = input.value.slice(0, start) + input.value.slice(end)
            setQuery(nextVal)
            setSelectedIndex(0)
            requestAnimationFrame(() => {
              input.setSelectionRange(start, start)
            })
          } else if (start < input.value.length) {
            const nextVal = input.value.slice(0, start) + input.value.slice(start + 1)
            setQuery(nextVal)
            setSelectedIndex(0)
            requestAnimationFrame(() => {
              input.setSelectionRange(start, start)
            })
          }
        }
        return
      }

      if (e.ctrlKey || e.metaKey || e.altKey) {
        return
      }

      // Lossless printable character redirection: typing anywhere focuses search input and inserts first character
      if (e.key.length === 1) {
        e.preventDefault()
        const input = searchInputRef.current
        if (input) {
          input.focus()
          const start = input.selectionStart ?? input.value.length
          const end = input.selectionEnd ?? input.value.length
          const nextVal = input.value.slice(0, start) + e.key + input.value.slice(end)
          setQuery(nextVal)
          setSelectedIndex(0)
          requestAnimationFrame(() => {
            input.setSelectionRange(start + 1, start + 1)
          })
        }
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [currentItemCount, handleSelectCurrent, onClose, isModeMenuOpen, isOptionsMenuOpen])

  // Continuous input focus: clicking non-interactive modal areas keeps focus in search input
  const handleNonInteractiveMouseDown = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('button, select, input, textarea, a, .session-search-item, .search-popover-menu')) {
      return
    }
    e.preventDefault()
    if (document.activeElement !== searchInputRef.current) {
      searchInputRef.current?.focus()
    }
  }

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

  const renderRowStatusAndActions = (sessionId: string, timeDisplay: string) => {
    const pinned = isSessionPinned(sessionId, pinnedIds)
    const archived = isSessionArchived(sessionId, archivedIds)

    return (
      <div className="flex items-center gap-2 shrink-0">
        {Boolean(busySessionIds?.includes(sessionId)) && (
          <AntigravityRunningIndicator />
        )}

        {Boolean(unreadSessionIds?.includes(sessionId)) && (
          <SessionUnreadDot title={isZh ? '新消息未读' : 'Unread'} />
        )}

        {pinned && (
          <span title={isZh ? '已置顶' : 'Pinned'} className="shrink-0 flex items-center group-hover:hidden">
            <Pin className="w-3 h-3 text-zinc-500 rotate-45" />
          </span>
        )}

        <div
          className="hidden group-hover:flex items-center gap-0.5 shrink-0"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={(e) => handleTogglePinRow(e, sessionId)}
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              pinned
                ? 'text-sky-400 hover:bg-white/[0.1]'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08]'
            }`}
            title={pinned ? (isZh ? '取消置顶' : 'Unpin') : (isZh ? '置顶对话' : 'Pin')}
          >
            <Pin className={`w-3.5 h-3.5 ${pinned ? 'rotate-45 fill-current' : 'rotate-45'}`} />
          </button>
          <button
            type="button"
            onClick={(e) => handleToggleArchiveRow(e, sessionId)}
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              archived
                ? 'text-amber-300 hover:bg-white/[0.1]'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08]'
            }`}
            title={archived ? (isZh ? '取消归档' : 'Unarchive') : (isZh ? '归档对话' : 'Archive')}
          >
            {archived ? (
              <ArchiveRestore className="w-3.5 h-3.5" />
            ) : (
              <Archive className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <span className="text-xs text-zinc-500 tabular-nums">
          {timeDisplay}
        </span>
      </div>
    )
  }

  return (
    <>
      <style>{`
        /* Native WebKit Search Artifact Elimination */
        .a1-search-input::-webkit-search-cancel-button,
        .a1-search-input::-webkit-search-decoration,
        .a1-search-input::-webkit-search-results-button,
        .a1-search-input::-webkit-search-results-decoration {
          display: none !important;
          -webkit-appearance: none;
        }
        @keyframes searchPopoverIn {
          from {
            opacity: 0;
            transform: scale(0.95) translateY(-4px);
          }
          to {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
        .search-popover-menu {
          animation: searchPopoverIn 0.16s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @media (prefers-reduced-motion: reduce) {
          .search-popover-menu {
            animation: none;
          }
        }
      `}</style>

      {/* 2. Minimalist Single-Row Top Bar (Image 2 style + ... popover) */}
      <div
        className="h-12 border-b border-white/[0.06] px-3.5 flex items-center gap-2.5 bg-transparent shrink-0 relative z-20"
        onMouseDown={handleNonInteractiveMouseDown}
      >
        {/* Left: Compact Mode Pill Dropdown (matches "Conversations v" in Image 2) */}
        <div className="relative shrink-0" ref={modeMenuRef}>
          <button
            type="button"
            onClick={() => {
              setIsModeMenuOpen((p) => !p)
              setIsOptionsMenuOpen(false)
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
            title={isZh ? '切换搜索模式' : 'Switch search mode'}
          >
            <span>
              {searchMode === 'titles'
                ? t.search.modeTitles
                : searchMode === 'session_id'
                  ? t.search.modeSessionId
                  : t.search.modeMessages}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          </button>

          {isModeMenuOpen && (
            <div className="search-popover-menu absolute left-0 top-full mt-1.5 w-44 rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1 z-50">
              {(
                [
                  { id: 'titles', label: t.search.modeTitles, icon: MessageSquare },
                  { id: 'session_id', label: t.search.modeSessionId, icon: Hash },
                  { id: 'messages', label: t.search.modeMessages, icon: FileText },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = searchMode === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      handleSwitchMode(id)
                      setIsModeMenuOpen(false)
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.09] text-white font-medium'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5 text-zinc-400" />
                      <span>{label}</span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-sky-400" />}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Middle: Clean Borderless Search Input */}
        <div className="relative flex-1 min-w-[160px] flex items-center">
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            onKeyDown={handleSearchKeyDown}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            placeholder={
              searchMode === 'titles'
                ? t.search.placeholderTitles
                : searchMode === 'session_id'
                  ? t.search.placeholderSessionId
                  : t.search.placeholderMessages
            }
            className="a1-search-input w-full bg-transparent text-zinc-100 pr-7 py-1.5 text-[13px] border-0 focus:outline-none placeholder:text-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setSelectedIndex(0)
                searchInputRef.current?.focus()
              }}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 p-1 rounded-md hover:bg-white/[0.06] transition-colors cursor-pointer"
              title={t.search.clearInput}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right: Loading indicator, Three-Dots (...) Options Popover, Minimal Close */}
        <div className="flex items-center gap-1 shrink-0">
          {searchMode === 'messages' && isSearchingMessages && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 mr-1" />
          )}

          <div className="relative" ref={optionsMenuRef}>
            <button
              type="button"
              onClick={() => {
                setIsOptionsMenuOpen((p) => !p)
                setIsModeMenuOpen(false)
              }}
              className={`relative p-1.5 rounded-lg transition-colors cursor-pointer ${
                isOptionsMenuOpen
                  ? 'bg-white/[0.1] text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]'
              }`}
              title={isZh ? '筛选与更多选项' : 'Filters & options'}
            >
              <MoreHorizontal className="w-4 h-4" />
              {(selectedProjectIdFilter !== 'ALL' || includeSwarmWorkers || statusFilter !== 'all') && (
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400" />
              )}
            </button>

            {isOptionsMenuOpen && (
              <div className="search-popover-menu origin-top-right absolute right-0 top-full mt-1.5 w-64 max-h-[70vh] overflow-y-auto rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1.5 z-50 space-y-1.5">
                {/* Status Filter Section (Unread / Archived) */}
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    {isZh ? '状态筛选' : 'Filter'}
                  </div>
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter((prev) => toggleSearchStatusFilter(prev, 'unread'))
                        setSelectedIndex(0)
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                        statusFilter === 'unread'
                          ? 'bg-white/[0.09] text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="truncate">{isZh ? '仅看未读' : 'Only Unread'}</span>
                      {statusFilter === 'unread' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusFilter((prev) => toggleSearchStatusFilter(prev, 'archived'))
                        setSelectedIndex(0)
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                        statusFilter === 'archived'
                          ? 'bg-white/[0.09] text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="truncate">{isZh ? '仅看已归档' : 'Only Archived'}</span>
                      {statusFilter === 'archived' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    </button>
                  </div>
                </div>

                {/* Project Filter Section */}
                <div className="border-t border-white/[0.06] pt-1.5">
                  <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    {t.search.filterByProject}
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProjectIdFilter('ALL')
                        setSelectedIndex(0)
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                        selectedProjectIdFilter === 'ALL'
                          ? 'bg-white/[0.09] text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="truncate">{t.search.allProjects}</span>
                      {selectedProjectIdFilter === 'ALL' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    </button>
                    {filterProjectOptions.map((opt) => {
                      const active = selectedProjectIdFilter === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSelectedProjectIdFilter(opt.id)
                            setSelectedIndex(0)
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                            active
                              ? 'bg-white/[0.09] text-white font-medium'
                              : 'text-zinc-300 hover:bg-white/[0.05]'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <Folder className="w-3 h-3 text-zinc-500 shrink-0" />
                            <span className="truncate">{opt.name}</span>
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Swarm Worker Toggle */}
                {searchableSwarmWorkers.length > 0 && (
                  <div className="border-t border-white/[0.06] pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeSwarmWorkers((p) => !p)
                        setSelectedIndex(0)
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                        includeSwarmWorkers
                          ? 'bg-violet-500/15 text-violet-200'
                          : 'text-zinc-300 hover:bg-white/[0.05]'
                      }`}
                      title={
                        isZh
                          ? '在搜索结果中包含未 Promote 的 Swarm Worker 子对话'
                          : 'Include unpromoted Swarm Worker sub-sessions in search'
                      }
                    >
                      <span className="flex items-center gap-2">
                        <Network className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>{isZh ? '含 Swarm Worker' : 'Swarm Workers'}</span>
                        <span className="font-mono text-[10px] text-zinc-500">{searchableSwarmWorkers.length}</span>
                      </span>
                      {includeSwarmWorkers && <Check className="w-3.5 h-3.5 text-violet-400 shrink-0" />}
                    </button>
                  </div>
                )}

                {/* Stats Footer inside popover */}
                <div className="border-t border-white/[0.06] pt-1.5 px-2.5 pb-1 flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                  <span>{isZh ? '当前结果' : 'Results'}</span>
                  {searchMode === 'titles' || searchMode === 'session_id' ? (
                    <span>
                      <strong className="text-zinc-300">
                        {searchMode === 'titles' ? filteredSessions.length : filteredSessionIds.length}
                      </strong>{' '}
                      / {sessions.length}
                    </span>
                  ) : (
                    <span>
                      <strong className="text-zinc-300">{messageHits.length}</strong> {isZh ? '条命中' : 'hits'}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.07] rounded-lg transition-colors cursor-pointer"
            title={t.search.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main List Body Canvas (Translucent, borderless rows like Image 2) */}
      <div
        ref={listContainerRef}
        className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5 bg-transparent"
        onMouseDown={handleNonInteractiveMouseDown}
      >
        {searchMode === 'titles' || searchMode === 'session_id' ? (
          // Titles or Session ID Mode rendering
          (searchMode === 'titles' ? filteredSessions : filteredSessionIds).length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center text-zinc-500 space-y-2">
              <Search className="w-8 h-8 text-zinc-600 mb-1" />
              <div className="text-sm font-medium text-zinc-400">
                {query ? t.search.searchNoResults(query) : t.search.noSessionsFound}
              </div>
              <div className="text-xs text-zinc-600">
                {query ? t.search.searchTryOther : t.search.noSessionsHint}
              </div>
            </div>
          ) : (
            (searchMode === 'titles' ? filteredSessions : filteredSessionIds).map((session, index) => {
              const isActive = index === safeIndex
              const projMeta = sessionProjectMap.get(session.id) || FALLBACK_SEARCH_BADGE
              const timeDisplay = formatSessionTime(session.time?.updated || session.time?.created, t)
              const isSwarm = isSwarmWorkerSession(session)
              const isArchived = isSessionArchived(session.id, archivedIds)

              return (
                <div
                  key={session.id}
                  data-index={index}
                  onClick={() => handleSelectSessionAction(session.id)}
                  className={`session-search-item group px-3 py-2 rounded-lg flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-white/[0.08] text-zinc-100'
                      : 'bg-transparent hover:bg-white/[0.04] text-zinc-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {isSwarm ? (
                      <Network className="w-4 h-4 text-violet-400/80 shrink-0" />
                    ) : isArchived ? (
                      <Archive className="w-4 h-4 text-zinc-500 shrink-0" />
                    ) : (
                      <MessageSquare className={`w-4 h-4 shrink-0 ${isActive ? 'text-zinc-300' : 'text-zinc-500'}`} />
                    )}

                    <span
                      className={`truncate text-[13px] font-medium ${
                        isActive ? 'text-white' : 'text-zinc-200/90'
                      }`}
                      title={session.title || 'Untitled Session'}
                    >
                      <HighlightedText
                        text={session.title || 'Untitled Session'}
                        query={query}
                        preset="sky"
                      />
                    </span>

                    <span
                      className="inline-flex items-center gap-1 text-xs text-zinc-500 shrink-0"
                      title={`工程: ${projMeta.name}`}
                    >
                      <Folder className="w-3 h-3 text-zinc-500/80 shrink-0" />
                      <span className="truncate max-w-[140px]">{projMeta.name}</span>
                    </span>

                    {(searchMode === 'session_id' ||
                      (query.trim() && session.id.toLowerCase().includes(query.trim().toLowerCase()))) && (
                      <span
                        className="inline-flex items-center gap-0.5 font-mono text-[10px] text-zinc-400 bg-white/[0.05] px-1.5 py-0.5 rounded shrink-0 max-w-[200px] truncate"
                        title={`Session ID: ${session.id}`}
                      >
                        <Hash className="w-2.5 h-2.5 text-sky-400/80 shrink-0" />
                        <HighlightedText
                          text={session.id}
                          query={query}
                          preset="sky"
                        />
                      </span>
                    )}

                    {isSwarm && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-300 shrink-0"
                        title={isZh ? 'Swarm Worker 子对话（点击在右侧栏打开）' : 'Swarm Worker session (opens in Right Side Panel)'}
                      >
                        Swarm
                      </span>
                    )}

                    {isArchived && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] bg-white/[0.06] text-zinc-400 shrink-0"
                        title={isZh ? '此会话已归档' : 'Archived conversation'}
                      >
                        {isZh ? '已归档' : 'Archived'}
                      </span>
                    )}
                  </div>

                  {renderRowStatusAndActions(session.id, timeDisplay)}
                </div>
              )
            })
          )
        ) : (
          // Messages Mode rendering
          messageHits.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center text-zinc-500 space-y-2">
              {isSearchingMessages ? (
                <>
                  <Loader2 className="w-8 h-8 text-sky-400 animate-spin mb-1" />
                  <div className="text-sm font-medium text-zinc-300">
                    {t.search.searchingMessages}
                  </div>
                  <div className="text-xs text-zinc-500">
                    正在扫描工作区会话消息内容并建立高速检索索引...
                  </div>
                </>
              ) : !query.trim() ? (
                <>
                  <Sparkles className="w-8 h-8 text-sky-400/80 mb-1" />
                  <div className="text-sm font-medium text-zinc-300">
                    跨会话消息全文字段搜索
                  </div>
                  <div className="text-xs text-zinc-500 max-w-md">
                    输入任意函数名、报错堆栈、关键词或讨论片段，直接定位具体会话并高亮跳转至对应对话回合。
                  </div>
                </>
              ) : (
                <>
                  <Search className="w-8 h-8 text-zinc-600 mb-1" />
                  <div className="text-sm font-medium text-zinc-400">
                    {t.search.noMessageHits(query)}
                  </div>
                  <div className="text-xs text-zinc-600">
                    {t.search.noMessageHitsHint}
                  </div>
                </>
              )}
            </div>
          ) : (
            messageHits.map((hit, index) => {
              const isActive = index === safeIndex
              const timeDisplay = formatSessionTime(hit.timestamp, t)

              return (
                <div
                  key={`${hit.sessionId}-${hit.messageId}-${hit.turnIndex}`}
                  data-index={index}
                  onClick={() => handleSelectSessionAction(hit.sessionId, hit.messageId)}
                  className={`session-search-item group px-3 py-2 rounded-lg flex flex-col gap-1.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-white/[0.08] text-zinc-100'
                      : 'bg-transparent hover:bg-white/[0.04] text-zinc-300'
                  }`}
                >
                  {/* Top line: Role icon + Session Title + inline Folder + Time */}
                  <div className="flex items-center justify-between gap-3 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {hit.role === 'user' ? (
                        <User className="w-3.5 h-3.5 text-cyan-400/80 shrink-0" />
                      ) : (
                        <Bot className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}

                      <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                        #{hit.turnIndex}
                      </span>

                      <span
                        className={`truncate text-[13px] font-medium ${
                          isActive ? 'text-white' : 'text-zinc-200/90'
                        }`}
                        title={hit.sessionTitle}
                      >
                        {hit.sessionTitle}
                      </span>

                      <span className="inline-flex items-center gap-1 text-xs text-zinc-500 shrink-0">
                        <Folder className="w-3 h-3 text-zinc-500/80 shrink-0" />
                        <span className="truncate max-w-[120px]">{hit.projectName || 'Project'}</span>
                      </span>

                      {isSessionArchived(hit.sessionId, archivedIds) && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] bg-white/[0.06] text-zinc-400 shrink-0"
                          title={isZh ? '此会话已归档' : 'Archived conversation'}
                        >
                          {isZh ? '已归档' : 'Archived'}
                        </span>
                      )}
                    </div>

                    {renderRowStatusAndActions(hit.sessionId, timeDisplay)}
                  </div>

                  {/* Bottom Snippet Line with highlighted matching keywords */}
                  <div className="pl-5">
                    <div
                      className={`text-xs font-mono px-2.5 py-1.5 rounded-md transition-colors leading-relaxed break-all ${
                        isActive
                          ? 'bg-white/[0.05] text-zinc-200'
                          : 'bg-white/[0.03] text-zinc-400'
                      }`}
                    >
                      <HighlightedText text={hit.snippet} query={query} />
                    </div>
                  </div>
                </div>
              )
            })
          )
        )}
      </div>
    </>
  )
}
