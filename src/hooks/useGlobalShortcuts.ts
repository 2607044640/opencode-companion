import { useState, useEffect, useCallback, useRef } from 'react'
import { getShortcuts, hasBlockingModalOverlay, matchesShortcut, type ShortcutsMap } from '../utils/shortcuts'
import { handleConversationArchiveShortcut } from '../utils/archive-shortcut'
import { getNextTabId, getPrevTabId } from '../utils/tab-navigation'
import {
  parsePinnedShortcutDigit,
  resolveVisiblePinnedIds,
} from '../utils/pinning'
import type { Session } from '../types/opencode'
import { toggleAllDialogues } from '../utils/dialogue-collapse-cache'
import {
  dispatchQuoteSelectionShortcut,
  toggleActiveSessionPinWithToast,
  dispatchArchiveToggleToast,
  handleTimelineZoomShortcut,
  registerMouseNavigationListeners,
} from './global-shortcut-helpers'

export interface UseGlobalShortcutsParams {
  activeSessionId: string | null
  openTabIds: string[]
  sessions?: Session[]
  isSettingsOpen: boolean
  setIsSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>
  isMapOpen: boolean
  setIsMapOpen: React.Dispatch<React.SetStateAction<boolean>>
  setMapTargetSessionId: React.Dispatch<React.SetStateAction<string | null>>
  isSearchOpen: boolean
  setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>
  isSessionBoardOpen: boolean
  setIsSessionBoardOpen: React.Dispatch<React.SetStateAction<boolean>>
  isFindOpen: boolean
  setIsFindOpen: React.Dispatch<React.SetStateAction<boolean>>
  isModelRouterOpen: boolean
  setIsModelRouterOpen: React.Dispatch<React.SetStateAction<boolean>>
  isBackgroundTasksOpen?: boolean
  setIsBackgroundTasksOpen?: React.Dispatch<React.SetStateAction<boolean>>
  setIsSubagentTopologyOpen?: React.Dispatch<React.SetStateAction<boolean>>
  setIsSwarmBoardOpen?: React.Dispatch<React.SetStateAction<boolean>>
  toggleSwarmPanel?: () => void
  handleNewSession: (directory?: string) => void
  toggleSidebar: (force?: boolean) => void
  toggleHeader: (force?: boolean) => void
  toggleRightSidePanel?: (force?: boolean) => void
  toggleMaximizeSidePanel?: () => void
  activePane?: 'main' | 'side'
  closeTab: (sessionId?: string) => void
  closeSideTab?: () => boolean | void
  reopenClosedTab: () => void
  reopenSideClosedTab?: () => boolean | void
  selectNextSideTab?: () => boolean | void
  selectPrevSideTab?: () => boolean | void
  selectSession: (sessionId: string) => void
  handleAddSessionToMap: (sessionId: string) => void
  handleOpenMapAndLocate: (sessionId?: string | null) => void
  onHistoryBack?: () => void
  onHistoryForward?: () => void
}

export function useGlobalShortcuts({
  activeSessionId,
  openTabIds,
  sessions = [],
  isSettingsOpen,
  setIsSettingsOpen,
  isMapOpen,
  setIsMapOpen,
  setMapTargetSessionId,
  isSearchOpen,
  setIsSearchOpen,
  isSessionBoardOpen,
  setIsSessionBoardOpen,
  isFindOpen,
  setIsFindOpen,
  isModelRouterOpen,
  setIsModelRouterOpen,
  isBackgroundTasksOpen = false,
  setIsBackgroundTasksOpen,
  setIsSubagentTopologyOpen,
  setIsSwarmBoardOpen,
  toggleSwarmPanel,
  handleNewSession,
  toggleSidebar,
  toggleHeader,
  toggleRightSidePanel,
  toggleMaximizeSidePanel,
  activePane = 'main',
  closeTab,
  closeSideTab,
  reopenClosedTab,
  reopenSideClosedTab,
  selectNextSideTab,
  selectPrevSideTab,
  selectSession,
  handleAddSessionToMap,
  handleOpenMapAndLocate,
  onHistoryBack,
  onHistoryForward,
}: UseGlobalShortcutsParams) {
  const [isZenMode, setIsZenMode] = useState(false)
  const [shortcuts, setShortcuts] = useState<ShortcutsMap>(() => getShortcuts())

  const openTabIdsRef = useRef(openTabIds)
  useEffect(() => {
    openTabIdsRef.current = openTabIds
  }, [openTabIds])

  const activeSessionIdRef = useRef(activeSessionId)
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
  }, [activeSessionId])

  const sessionsRef = useRef(sessions)
  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  const isZenModeRef = useRef(isZenMode)
  useEffect(() => {
    isZenModeRef.current = isZenMode
  }, [isZenMode])

  const onHistoryBackRef = useRef(onHistoryBack)
  useEffect(() => {
    onHistoryBackRef.current = onHistoryBack
  }, [onHistoryBack])

  const onHistoryForwardRef = useRef(onHistoryForward)
  useEffect(() => {
    onHistoryForwardRef.current = onHistoryForward
  }, [onHistoryForward])

  useEffect(() => {
    const handleShortcutsUpdate = (e: Event) => {
      const custom = e as CustomEvent<ShortcutsMap>
      if (custom.detail) {
        setShortcuts(custom.detail)
      } else {
        setShortcuts(getShortcuts())
      }
    }
    window.addEventListener('shortcuts-updated', handleShortcutsUpdate)
    return () => window.removeEventListener('shortcuts-updated', handleShortcutsUpdate)
  }, [])

  const toggleZenMode = useCallback((targetState?: boolean) => {
    const next = typeof targetState === 'boolean' ? targetState : !isZenModeRef.current
    if (next) {
      if (!document.fullscreenElement && document.documentElement?.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {})
      }
    } else {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {})
      }
    }
    setIsZenMode(next)
  }, [])

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && isZenModeRef.current) {
        setIsZenMode(false)
      }
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (
        !isSettingsOpen &&
        !isMapOpen &&
        !isSearchOpen &&
        !isModelRouterOpen &&
        matchesShortcut(e, shortcuts.toggleSessionBoard)
      ) {
        e.preventDefault()
        e.stopPropagation()
        setIsSessionBoardOpen(prev => !prev)
        return
      }
      // The board owns its keyboard, including Escape, editing and focus trapping.
      if (isSessionBoardOpen) return

      // Quote shortcut (Ctrl+L): quotes selected text into matching pane's composer, or focuses active pane's composer
      if (matchesShortcut(e, shortcuts.quoteSelection)) {
        e.preventDefault()
        e.stopPropagation()
        dispatchQuoteSelectionShortcut(activePane)
        return
      }

      const isPlainF11 = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === 'F11'
      if (matchesShortcut(e, shortcuts.zenMode) || isPlainF11) {
        e.preventDefault()
        toggleZenMode()
        return
      }

      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (isSettingsOpen) {
          e.preventDefault()
          setIsSettingsOpen(false)
          return
        }
        if (isMapOpen) {
          e.preventDefault()
          setIsMapOpen(false)
          return
        }
        if (isSearchOpen) {
          e.preventDefault()
          setIsSearchOpen(false)
          return
        }
        if (isModelRouterOpen) {
          e.preventDefault()
          setIsModelRouterOpen(false)
          return
        }
        if (isZenMode) {
          e.preventDefault()
          toggleZenMode(false)
          return
        }
      }

      const isCtrlAltB =
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        !e.shiftKey &&
        ((e.key && e.key.toLowerCase() === 'b') || e.code === 'KeyB' || e.keyCode === 66)

      if (!isZenMode && isCtrlAltB) {
        e.preventDefault()
        e.stopPropagation()
        toggleHeader()
        return
      }

      const isCtrlShiftB =
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        e.shiftKey &&
        ((e.key && e.key.toLowerCase() === 'b') || e.code === 'KeyB' || e.keyCode === 66)

      if (!isZenMode && toggleRightSidePanel && (isCtrlShiftB || matchesShortcut(e, shortcuts.toggleRightSidePanel))) {
        e.preventDefault()
        e.stopPropagation()
        toggleRightSidePanel()
        return
      }

      const isCtrlB =
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        ((e.key && e.key.toLowerCase() === 'b') || e.code === 'KeyB' || e.keyCode === 66)

      if (!isZenMode && (isCtrlB || matchesShortcut(e, shortcuts.toggleSidebar))) {
        e.preventDefault()
        e.stopPropagation()
        toggleSidebar()
        return
      }

      const isCtrlW =
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        ((e.key && e.key.toLowerCase() === 'w') || e.code === 'KeyW' || e.keyCode === 87)

      if (isCtrlW || matchesShortcut(e, shortcuts.closeActiveTab)) {
        e.preventDefault()
        e.stopPropagation()
        if (activePane === 'side' && closeSideTab) {
          const handled = closeSideTab()
          if (handled !== false) return
        }
        const currentId = activeSessionIdRef.current
        if (currentId) {
          closeTab(currentId)
        }
        return
      }

      const isTabKey = e.key === 'Tab' || e.code === 'Tab' || e.keyCode === 9
      const isCtrlTab = (e.ctrlKey || e.metaKey) && !e.altKey && isTabKey
      const isCtrlPageDown = (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'PageDown' || e.code === 'PageDown')
      const isCtrlPageUp = (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'PageUp' || e.code === 'PageUp')

      // Conversation Navigation History: Alt + Left/Right Arrow
      const isAltLeft =
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.key === 'ArrowLeft' || e.code === 'ArrowLeft')

      if (isAltLeft || (shortcuts.historyBack && matchesShortcut(e, shortcuts.historyBack))) {
        e.preventDefault()
        e.stopPropagation()
        if (onHistoryBackRef.current) {
          onHistoryBackRef.current()
        } else {
          window.dispatchEvent(new CustomEvent('opencode-history-back'))
        }
        return
      }

      const isAltRight =
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.key === 'ArrowRight' || e.code === 'ArrowRight')

      if (isAltRight || (shortcuts.historyForward && matchesShortcut(e, shortcuts.historyForward))) {
        e.preventDefault()
        e.stopPropagation()
        if (onHistoryForwardRef.current) {
          onHistoryForwardRef.current()
        } else {
          window.dispatchEvent(new CustomEvent('opencode-history-forward'))
        }
        return
      }

      if (
        isCtrlTab ||
        isCtrlPageDown ||
        isCtrlPageUp ||
        matchesShortcut(e, shortcuts.prevTab) ||
        matchesShortcut(e, shortcuts.nextTab)
      ) {
        e.preventDefault()
        e.stopPropagation()
        const isPrev =
          isCtrlPageUp ||
          (isCtrlTab && e.shiftKey) ||
          matchesShortcut(e, shortcuts.prevTab)

        if (activePane === 'side') {
          const handled = isPrev ? selectPrevSideTab?.() : selectNextSideTab?.()
          if (handled) return
        }

        const targetId = isPrev
          ? getPrevTabId(openTabIdsRef.current, activeSessionIdRef.current)
          : getNextTabId(openTabIdsRef.current, activeSessionIdRef.current)

        if (targetId) {
          selectSession(targetId)
        }
        return
      }

      const isCtrlShiftT =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 't') || e.code === 'KeyT' || e.keyCode === 84)

      if (isCtrlShiftT || matchesShortcut(e, shortcuts.reopenClosedTab)) {
        e.preventDefault()
        e.stopPropagation()
        if (activePane === 'side' && reopenSideClosedTab) {
          const handled = reopenSideClosedTab()
          if (handled !== false) return
        }
        reopenClosedTab()
        return
      }

      const isCtrlShift3 =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        (e.key === '3' || e.code === 'Digit3' || e.keyCode === 51)

      if (isCtrlShift3 || matchesShortcut(e, shortcuts.openModelRouter)) {
        e.preventDefault()
        e.stopPropagation()
        setIsModelRouterOpen((prev) => !prev)
        return
      }

      const isCtrlShiftO =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 'o') || e.code === 'KeyO' || e.keyCode === 79)

      if (isCtrlShiftO || (shortcuts.expandAllConversations && matchesShortcut(e, shortcuts.expandAllConversations))) {
        e.preventDefault()
        e.stopPropagation()
        window.dispatchEvent(new CustomEvent('opencode-expand-all-dialogues'))
        return
      }

      const isCtrlShiftC =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 'c') || e.code === 'KeyC' || e.keyCode === 67)

      if (isCtrlShiftC || (shortcuts.collapseAllConversations && matchesShortcut(e, shortcuts.collapseAllConversations))) {
        e.preventDefault()
        e.stopPropagation()
        toggleAllDialogues()
        return
      }

      const isCtrlShiftD =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 'd') || e.code === 'KeyD' || e.keyCode === 68)

      if (isCtrlShiftD || (shortcuts.toggleCenterDialogue && matchesShortcut(e, shortcuts.toggleCenterDialogue))) {
        e.preventDefault()
        e.stopPropagation()
        window.dispatchEvent(new CustomEvent('opencode-toggle-center-dialogue'))
        return
      }

      // Block browser native Print dialog (Ctrl+P / Ctrl+Shift+P) & Toggle Pin for Ctrl+Shift+P
      const isCtrlP =
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 'p') || e.code === 'KeyP' || e.keyCode === 80)

      if (isCtrlP) {
        e.preventDefault()
        e.stopPropagation()

        if (e.shiftKey || (shortcuts.togglePinSession && matchesShortcut(e, shortcuts.togglePinSession))) {
          toggleActiveSessionPinWithToast(activeSessionIdRef.current)
        }
        return
      }

      // Archive/Unarchive active conversation (Ctrl+Shift+A by default) — active only in conversation view
      if (shortcuts.toggleArchiveSession) {
        const archiveRes = handleConversationArchiveShortcut({
          event: e,
          shortcut: shortcuts.toggleArchiveSession,
          activeSessionId: activeSessionIdRef.current,
          isInConversationView:
            !isSettingsOpen &&
            !isMapOpen &&
            !isSearchOpen &&
            !isSessionBoardOpen &&
            !isModelRouterOpen &&
            !isBackgroundTasksOpen &&
            !hasBlockingModalOverlay(),
          onArchivedCloseTab: (id) => closeTab(id),
        })
        if (archiveRes.handled) {
          e.preventDefault()
          e.stopPropagation()
          if (typeof archiveRes.archived === 'boolean') {
            dispatchArchiveToggleToast(
              archiveRes.archived,
              shortcuts.toggleArchiveSession.label || 'Ctrl+Shift+A'
            )
          }
          return
        }
      }

      const pinnedSlotIndex = parsePinnedShortcutDigit(e.key, e.code)
      const isCtrlDigit =
        (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && pinnedSlotIndex !== null

      if (isCtrlDigit && !isSettingsOpen && !isMapOpen && !isSearchOpen) {
        e.preventDefault()
        e.stopPropagation()
        const visiblePinnedIds = resolveVisiblePinnedIds(sessionsRef.current)
        const targetId = visiblePinnedIds[pinnedSlotIndex]
        if (targetId) {
          selectSession(targetId)
        }
        return
      }

      if (matchesShortcut(e, shortcuts.newSession)) {
        e.preventDefault()
        handleNewSession()
        return
      }

      if (matchesShortcut(e, shortcuts.focusSearch) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        setIsSearchOpen((prev) => !prev)
        return
      }

      if ((shortcuts.findInPage && matchesShortcut(e, shortcuts.findInPage)) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
        e.preventDefault()
        e.stopPropagation()
        setIsFindOpen(true)
        return
      }

      // Background Tasks & Terminal Monitor (Ctrl+` or Ctrl+Shift+J)
      const isCtrlBackquote = (e.ctrlKey || e.metaKey) && (e.key === '`' || e.code === 'Backquote')
      const isCtrlShiftJ = (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key.toLowerCase() === 'j' || e.code === 'KeyJ')
      if (isCtrlBackquote || isCtrlShiftJ) {
        if (setIsBackgroundTasksOpen) {
          e.preventDefault()
          e.stopPropagation()
          setIsBackgroundTasksOpen((prev) => !prev)
          return
        }
      }

      // Subagent Topology moved from A to Q for the session board.
      if (matchesShortcut(e, shortcuts.toggleSubagentTopology)) {
        if (setIsSubagentTopologyOpen) {
          e.preventDefault()
          e.stopPropagation()
          setIsSubagentTopologyOpen((prev) => !prev)
          return
        }
      }

      if (matchesShortcut(e, shortcuts.toggleSwarmBoard)) {
        if (toggleSwarmPanel) {
          e.preventDefault()
          e.stopPropagation()
          toggleSwarmPanel()
          return
        }
        if (setIsSwarmBoardOpen) {
          e.preventDefault()
          e.stopPropagation()
          setIsSwarmBoardOpen((prev) => !prev)
          return
        }
      }

      const isCtrlShiftM =
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        ((e.key && e.key.toLowerCase() === 'm') || e.code === 'KeyM' || e.keyCode === 77)

      if (
        toggleMaximizeSidePanel &&
        ((shortcuts.maximizeSidePanel && matchesShortcut(e, shortcuts.maximizeSidePanel)) || isCtrlShiftM)
      ) {
        e.preventDefault()
        e.stopPropagation()
        toggleMaximizeSidePanel()
        return
      }

      if (
        matchesShortcut(e, shortcuts.addSessionToMap) ||
        (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key.toLowerCase() === 'm' || e.code === 'KeyM'))
      ) {
        e.preventDefault()
        e.stopPropagation()
        if (activeSessionId) {
          handleAddSessionToMap(activeSessionId)
        }
        return
      }

      if (
        matchesShortcut(e, shortcuts.toggleMap) ||
        ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'm')
      ) {
        e.preventDefault()
        e.stopPropagation()
        if (!isMapOpen) {
          handleOpenMapAndLocate(activeSessionId)
        } else {
          setIsMapOpen(false)
          setMapTargetSessionId(null)
        }
        return
      }

      // Timeline Font Scaling & Zoom Shortcuts (Ctrl + +, Ctrl + -, Ctrl + 0) - only if timeline zoom feature is enabled
      if (handleTimelineZoomShortcut(e, shortcuts)) {
        return
      }

      if (matchesShortcut(e, shortcuts.openSettings) || ((e.ctrlKey || e.metaKey) && e.key === ',')) {
        e.preventDefault()
        setIsSettingsOpen((prev) => !prev)
        return
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [
    activeSessionId,
    shortcuts,
    isZenMode,
    isSettingsOpen,
    isMapOpen,
    isSearchOpen,
    isSessionBoardOpen,
    setIsSessionBoardOpen,
    isFindOpen,
    isModelRouterOpen,
    isBackgroundTasksOpen,
    handleNewSession,
    toggleZenMode,
    toggleSidebar,
    toggleHeader,
    toggleRightSidePanel,
    toggleMaximizeSidePanel,
    activePane,
    closeTab,
    closeSideTab,
    reopenClosedTab,
    reopenSideClosedTab,
    selectNextSideTab,
    selectPrevSideTab,
    selectSession,
    handleAddSessionToMap,
    handleOpenMapAndLocate,
    setIsSettingsOpen,
    setIsMapOpen,
    setMapTargetSessionId,
    setIsSearchOpen,
    setIsFindOpen,
    setIsModelRouterOpen,
    setIsBackgroundTasksOpen,
    setIsSubagentTopologyOpen,
    setIsSwarmBoardOpen,
    toggleSwarmPanel,
  ])

  // Mouse Side Buttons (Back/Forward) & Alt + Left/Right Click session navigation
  useEffect(
    () => registerMouseNavigationListeners(onHistoryBackRef, onHistoryForwardRef),
    []
  )

  return {
    isZenMode,
    toggleZenMode,
    shortcuts,
  }
}
