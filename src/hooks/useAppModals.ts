import { useCallback, useEffect, useRef, useState } from 'react'
import { addSessionToTalkMap } from '../components/map/opencode/persist'
import type { SettingsTab } from '../components/settings/SettingsModal'
import type { Session } from '../types/opencode'
import type { BackendMode } from '../utils/backend-mode'

// Active tab selector for the floating Model Router / Relay Hub modal.
export type ModelRouterTab = 'workflow' | 'relay'

// Optional session context used by map-open and add-to-map modal helpers.
export interface UseAppModalsParams {
  activeSessionId: string | null
  sessions: Session[]
}

// Coordinates top-level modal flags, map locate actions, subagent topology trigger, and global toast bus.
export function useAppModals({ activeSessionId, sessions }: UseAppModalsParams) {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined)
  const [isMapOpen, setIsMapOpen] = useState(false)
  const [mapTargetSessionId, setMapTargetSessionId] = useState<string | null>(null)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [isSessionBoardOpen, setIsSessionBoardOpen] = useState(false)
  const [isFindOpen, setIsFindOpen] = useState(false)
  const [isScheduledTasksOpen, setIsScheduledTasksOpen] = useState(false)
  const [isBackgroundTasksOpen, setIsBackgroundTasksOpen] = useState(false)
  const [isSubagentTopologyOpen, setIsSubagentTopologyOpen] = useState(false)
  const [isModelRouterOpen, setIsModelRouterOpen] = useState(false)
  const [modelRouterTab, setModelRouterTab] = useState<ModelRouterTab>('workflow')
  const [isColorThemeOpen, setIsColorThemeOpen] = useState(false)
  const [pendingSwitchMode, setPendingSwitchMode] = useState<BackendMode | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((msg: string, durationMs = 2500) => {
    setToastMessage(msg)
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null
      setToastMessage(null)
    }, durationMs)
  }, [])

  const openSettings = useCallback((tab?: SettingsTab) => {
    setSettingsInitialTab(tab)
    setIsSettingsOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    setIsSettingsOpen(false)
    setSettingsInitialTab(undefined)
  }, [])

  const closeMap = useCallback(() => {
    setIsMapOpen(false)
    setMapTargetSessionId(null)
  }, [])

  const openModelRouter = useCallback((tab: ModelRouterTab) => {
    setModelRouterTab(tab)
    setIsModelRouterOpen(true)
  }, [])

  useEffect(() => {
    if (!isSessionBoardOpen) return
    setIsSearchOpen(false)
    setIsMapOpen(false)
    setIsSettingsOpen(false)
    setIsColorThemeOpen(false)
    setIsSubagentTopologyOpen(false)
    setIsModelRouterOpen(false)
    setIsScheduledTasksOpen(false)
    setIsBackgroundTasksOpen(false)
    setIsFindOpen(false)
  }, [isSessionBoardOpen])

  useEffect(() => {
    const handleOpenTopology = () => setIsSubagentTopologyOpen(true)
    window.addEventListener('opencode-open-subagent-topology', handleOpenTopology)
    return () => {
      window.removeEventListener('opencode-open-subagent-topology', handleOpenTopology)
    }
  }, [])

  useEffect(() => {
    const handleToastEvent = (e: Event) => {
      const custom = e as CustomEvent<{ message?: string; duration?: number }>
      if (custom.detail?.message) {
        showToast(custom.detail.message, custom.detail.duration || 2500)
      }
    }
    window.addEventListener('opencode:toast', handleToastEvent)
    window.addEventListener('opencode-toast', handleToastEvent)
    return () => {
      window.removeEventListener('opencode:toast', handleToastEvent)
      window.removeEventListener('opencode-toast', handleToastEvent)
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current)
        toastTimerRef.current = null
      }
    }
  }, [showToast])

  const handleAddSessionToMap = useCallback(
    async (sessionId: string) => {
      try {
        const target = sessions.find((s) => s.id === sessionId)
        const res = await addSessionToTalkMap(sessionId, target?.directory, target?.title)
        window.dispatchEvent(
          new CustomEvent('opencode:map-card-added', {
            detail: { cardId: res.cardId, sessionId },
          })
        )
        showToast(res.alreadyExisted ? '会话已在蓝图地图中' : '已放入蓝图地图', 2200)
      } catch (err) {
        console.error('Failed to add session to map:', err)
        showToast('放入地图失败，请重试', 2200)
      }
    },
    [sessions, showToast]
  )

  const handleOpenMapAndLocate = useCallback(
    async (sessionId?: string | null) => {
      const sid = sessionId || activeSessionId
      if (sid) {
        const target = sessions.find((s) => s.id === sid)
        try {
          await addSessionToTalkMap(sid, target?.directory, target?.title)
          window.dispatchEvent(
            new CustomEvent('opencode:map-card-added', {
              detail: { sessionId: sid },
            })
          )
        } catch (err) {
          console.error('Failed to ensure session in map:', err)
        }
        setMapTargetSessionId(sid)
      } else {
        setMapTargetSessionId(null)
      }
      setIsMapOpen(true)
    },
    [activeSessionId, sessions]
  )

  return {
    isSettingsOpen,
    setIsSettingsOpen,
    settingsInitialTab,
    openSettings,
    closeSettings,
    isMapOpen,
    setIsMapOpen,
    mapTargetSessionId,
    setMapTargetSessionId,
    closeMap,
    isSearchOpen,
    setIsSearchOpen,
    isSessionBoardOpen,
    setIsSessionBoardOpen,
    isFindOpen,
    setIsFindOpen,
    isScheduledTasksOpen,
    setIsScheduledTasksOpen,
    isBackgroundTasksOpen,
    setIsBackgroundTasksOpen,
    isSubagentTopologyOpen,
    setIsSubagentTopologyOpen,
    isModelRouterOpen,
    setIsModelRouterOpen,
    modelRouterTab,
    openModelRouter,
    isColorThemeOpen,
    setIsColorThemeOpen,
    pendingSwitchMode,
    setPendingSwitchMode,
    toastMessage,
    showToast,
    handleAddSessionToMap,
    handleOpenMapAndLocate,
  }
}

// Return type of useAppModals for narrow domain prop wiring into AppModalHost.
export type AppModalsState = ReturnType<typeof useAppModals>
