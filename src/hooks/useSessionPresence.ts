import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../services/api'
import { sseManager } from '../services/sse'
import {
  getUnreadSessionIds,
  handleSessionCompletion,
  isWindowFocused,
  markSessionRead,
  UNREAD_UPDATE_EVENT,
} from '../utils/session-unread'

// Input parameters for tracking global unread and running session presence.
export interface UseSessionPresenceParams {
  activeSessionId: string | null
  activeSessionTitle?: string
  sessionStatusType?: string
  isBusy: boolean
}

// Tracks global unread and busy session presence via SSE, polling, window focus, and document title.
export function useSessionPresence({
  activeSessionId,
  activeSessionTitle,
  sessionStatusType,
  isBusy,
}: UseSessionPresenceParams) {
  const [unreadSessionIds, setUnreadSessionIds] = useState<string[]>(() => getUnreadSessionIds())
  const [busySessionIds, setBusySessionIds] = useState<string[]>([])
  const activeSessionIdRef = useRef<string | null>(activeSessionId)

  useEffect(() => {
    const handleUnreadUpdate = () => {
      setUnreadSessionIds(getUnreadSessionIds())
    }
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'opencode_unread_sessions') {
        setUnreadSessionIds(getUnreadSessionIds())
      }
    }
    const handleFocusOrVisible = () => {
      const curActiveId = activeSessionIdRef.current
      if (curActiveId && isWindowFocused()) {
        markSessionRead(curActiveId)
      }
    }
    const handleVis = () => {
      if (document.visibilityState === 'visible') {
        handleFocusOrVisible()
      }
    }

    window.addEventListener(UNREAD_UPDATE_EVENT, handleUnreadUpdate)
    window.addEventListener('storage', handleStorage)
    window.addEventListener('focus', handleFocusOrVisible)
    document.addEventListener('visibilitychange', handleVis)

    return () => {
      window.removeEventListener(UNREAD_UPDATE_EVENT, handleUnreadUpdate)
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener('focus', handleFocusOrVisible)
      document.removeEventListener('visibilitychange', handleVis)
    }
  }, [])

  useEffect(() => {
    const onIdle = (data: { sessionID?: string }) => {
      if (data?.sessionID) {
        handleSessionCompletion(data.sessionID, {
          activeSessionId: activeSessionIdRef.current,
          isWindowFocused: isWindowFocused(),
        })
        setBusySessionIds((prev) => prev.filter((id) => id !== data.sessionID))
      }
    }
    const onStatus = (data: { sessionID?: string; status?: { type?: string } }) => {
      if (!data?.sessionID) return
      const id = data.sessionID
      if (data.status?.type === 'busy' || data.status?.type === 'retry') {
        setBusySessionIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      } else if (data.status?.type === 'idle') {
        handleSessionCompletion(id, {
          activeSessionId: activeSessionIdRef.current,
          isWindowFocused: isWindowFocused(),
        })
        setBusySessionIds((prev) => prev.filter((x) => x !== id))
      }
    }

    const unsubIdle = sseManager.onSessionIdle(onIdle)
    const unsubStatus = sseManager.onSessionStatus(onStatus)
    return () => {
      unsubIdle()
      unsubStatus()
    }
  }, [])

  useEffect(() => {
    let mounted = true
    const checkStatuses = async () => {
      try {
        const statusMap = await api.getAllSessionStatuses()
        if (!mounted || !statusMap) return
        const daemonBusyIds = Object.entries(statusMap)
          .filter(([_, s]) => s && (s.type === 'busy' || s.type === 'retry'))
          .map(([id]) => id)
        setBusySessionIds((prev) => {
          if (
            prev.length === daemonBusyIds.length &&
            prev.every((id, i) => id === daemonBusyIds[i])
          ) {
            return prev
          }
          return daemonBusyIds
        })
      } catch {}
    }

    void checkStatuses()
    const timer = setInterval(checkStatuses, 4000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
    if (activeSessionId && isWindowFocused()) {
      markSessionRead(activeSessionId)
    }
  }, [activeSessionId])

  useEffect(() => {
    if (sessionStatusType === 'idle' && activeSessionId && isWindowFocused()) {
      markSessionRead(activeSessionId)
    }
  }, [sessionStatusType, activeSessionId])

  useEffect(() => {
    const baseTitle = activeSessionTitle || 'OpenCode Companion'
    if (unreadSessionIds.length > 0) {
      document.title = `(● ${unreadSessionIds.length}) ${baseTitle}`
    } else {
      document.title = baseTitle
    }
  }, [unreadSessionIds.length, activeSessionTitle])

  const effectiveBusySessionIds = useMemo(() => {
    const set = new Set(busySessionIds)
    if (activeSessionId && isBusy) {
      set.add(activeSessionId)
    }
    return Array.from(set)
  }, [busySessionIds, activeSessionId, isBusy])

  return {
    unreadSessionIds,
    busySessionIds,
    effectiveBusySessionIds,
  }
}
