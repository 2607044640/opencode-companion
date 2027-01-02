import { useCallback, useEffect, useRef, useState } from 'react'
import { SessionHistoryStack } from '../utils/session-history'
import { markSessionRead } from '../utils/session-unread'

// Input parameters for 50-step session history navigation.
export interface UseSessionHistoryNavParams {
  activeSessionId: string | null
  selectSession: (id: string) => void
  onSelectMainPane?: () => void
}

// Manages the 50-step session back/forward history stack and window history navigation events.
export function useSessionHistoryNav({
  activeSessionId,
  selectSession,
  onSelectMainPane,
}: UseSessionHistoryNavParams) {
  const historyStack = useRef(new SessionHistoryStack(50, activeSessionId))
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const isNavigatingHistory = useRef(false)
  const onSelectMainPaneRef = useRef(onSelectMainPane)
  onSelectMainPaneRef.current = onSelectMainPane

  const updateHistoryState = useCallback(() => {
    setCanGoBack(historyStack.current.canGoBack)
    setCanGoForward(historyStack.current.canGoForward)
  }, [])

  const handleSelectSessionWithHistory = useCallback(
    (id: string) => {
      onSelectMainPaneRef.current?.()
      markSessionRead(id)
      if (!isNavigatingHistory.current) {
        historyStack.current.push(id)
        updateHistoryState()
      }
      selectSession(id)
    },
    [selectSession, updateHistoryState]
  )

  const handleHistoryBack = useCallback(() => {
    if (!historyStack.current.canGoBack) return
    isNavigatingHistory.current = true
    const prevId = historyStack.current.back()
    if (prevId) {
      selectSession(prevId)
    }
    updateHistoryState()
  }, [selectSession, updateHistoryState])

  const handleHistoryForward = useCallback(() => {
    if (!historyStack.current.canGoForward) return
    isNavigatingHistory.current = true
    const nextId = historyStack.current.forward()
    if (nextId) {
      selectSession(nextId)
    }
    updateHistoryState()
  }, [selectSession, updateHistoryState])

  const removeFromHistory = useCallback(
    (id: string) => {
      historyStack.current.remove(id)
      updateHistoryState()
    },
    [updateHistoryState]
  )

  useEffect(() => {
    if (activeSessionId) {
      if (isNavigatingHistory.current) {
        isNavigatingHistory.current = false
        updateHistoryState()
        return
      }
      if (historyStack.current.current() !== activeSessionId) {
        historyStack.current.push(activeSessionId)
        updateHistoryState()
      }
    }
  }, [activeSessionId, updateHistoryState])

  useEffect(() => {
    const onBack = () => handleHistoryBack()
    const onForward = () => handleHistoryForward()
    window.addEventListener('opencode-history-back', onBack)
    window.addEventListener('opencode-history-forward', onForward)
    return () => {
      window.removeEventListener('opencode-history-back', onBack)
      window.removeEventListener('opencode-history-forward', onForward)
    }
  }, [handleHistoryBack, handleHistoryForward])

  return {
    canGoBack,
    canGoForward,
    handleSelectSessionWithHistory,
    handleHistoryBack,
    handleHistoryForward,
    removeFromHistory,
  }
}
