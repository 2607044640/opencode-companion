import { useState, useRef, useEffect, useMemo } from 'react'
import type { Session } from '../../types/opencode'
import { api } from '../../services/api'
import type { SessionProjectBadge } from '../../utils/session-workspace'
import type { SearchMode } from './search-types'
import { messageCache, extractSearchableDocs, loadIndexedDocs } from './message-cache'
import {
  queryAllCachedMessages,
  type SessionSearchTarget,
} from './message-search'
import { FALLBACK_SEARCH_BADGE, toMessageSearchMeta } from './session-title-search'

// Background IndexedDB + daemon message indexer with cancellation and stale-corpus guards.
export function useSearchMessageIndex(
  searchMode: SearchMode,
  query: string,
  projectFilteredSessions: readonly Session[],
  sessionProjectMap: ReadonlyMap<string, SessionProjectBadge>
) {
  const [indexedTargets, setIndexedTargets] = useState<SessionSearchTarget[]>([])
  const [isSearchingMessages, setIsSearchingMessages] = useState(false)

  const sessionsRef = useRef(projectFilteredSessions)
  useEffect(() => {
    sessionsRef.current = projectFilteredSessions
  }, [projectFilteredSessions])

  const messageCorpusKey = projectFilteredSessions
    .map((session) => `${session.id}:${session.time?.updated ?? 0}`)
    .join('\0')

  // Index walk is independent of query so typing does not abort in-flight fetches.
  useEffect(() => {
    if (searchMode !== 'messages') return
    let cancelled = false
    const corpus = sessionsRef.current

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

  return {
    messageHits,
    isSearchingMessages,
  }
}
