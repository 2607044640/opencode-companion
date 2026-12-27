import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { OpencodeUpdateBanner } from './components/layout/OpencodeUpdateBanner'
import { BackendModeBanner } from './components/layout/BackendModeBanner'
import { BackendModePicker } from './components/layout/BackendModePicker'
import { CountdownConfirmDialog } from './components/common/CountdownConfirmDialog'
import { useBackendMode } from './hooks/useBackendMode'
import type { BackendMode } from './utils/backend-mode'
import { ChatTimeline } from './components/chat/ChatTimeline'
import { PromptInput, type DraftInjection } from './components/chat/PromptInput'
import { SessionRevertDock } from './components/chat/SessionRevertDock'
import { extractDraftFromMessage } from './utils/draft'
import { SettingsModal, type SettingsTab } from './components/settings/SettingsModal'
import { ColorThemeModal } from './components/settings/ColorThemeModal'
import { FloatingMapModal } from './components/map/FloatingMapModal'
import { FloatingSearchModal } from './components/search/FloatingSearchModal'
import { FloatingSessionBoardModal } from './components/search/FloatingSessionBoardModal'
import { DiffDrawerProvider } from './components/diff/DiffDrawerContext'
import { DiffSidebarDrawer } from './components/diff/DiffSidebarDrawer'
import { useSessions, DRAFT_SESSION_ID } from './hooks/useSessions'
import { useChatStream } from './hooks/useChatStream'
import { usePromptQueue } from './hooks/usePromptQueue'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useScheduledTasksRunner } from './hooks/useScheduledTasksRunner'
import { useSideQuestion } from './hooks/useSideQuestion'
import { usePermissionRequests } from './hooks/usePermissionRequests'
import { PermissionPrompt } from './components/chat/PermissionPrompt'
import { SideQuestionCard } from './components/chat/SideQuestionCard'
import { useRightSidePanel } from './hooks/useRightSidePanel'
import { RightSidePanel, type SidePanelDraftRequest } from './components/chat/RightSidePanel'
import {
  formatSideQuestionInjectToMainContext,
  formatSideQuestionSendToMainDraft,
} from './utils/side-question-helpers'
import { api } from './services/api'
import { runAndInjectSessionStartHooks } from './utils/session-start-hooks'
import { previewRevert, RevertApiError } from './services/revert-api'
import {
  resolveActiveMapDirectory,
  resolveDraftSessionLaunch,
  resolveRestoreMessageAction,
} from './utils/app-helpers'
import { Loader2, Minimize2, MapPin, Archive, ArchiveRestore, Check } from 'lucide-react'
import { addSessionToTalkMap } from './components/map/opencode/persist'
import { useI18n } from './utils/i18n'
import type { Message, PromptAttachment } from './types/opencode'
import { sseManager } from './services/sse'
import {
  getUnreadSessionIds,
  markHumanInitiated,
  markSessionRead,
  handleSessionCompletion,
  isWindowFocused,
  UNREAD_UPDATE_EVENT,
} from './utils/session-unread'
import { ScheduledTasksModal } from './components/tasks/ScheduledTasksModal'
import { BackgroundTasksModal } from './components/tasks/BackgroundTasksModal'
import { SubagentTopologyInspector } from './components/chat/SubagentTopologyInspector'
import { FloatingModelRouter } from './components/router/FloatingModelRouter'
import { SwarmSidePanelView } from './components/swarm/SwarmSidePanelView'
import { useSwarm } from './hooks/useSwarm'
import { resolveSidePanelCtrlWAction } from './utils/side-panel-tabs'
import { isSwarmWorkerSession } from './utils/swarm-helpers'
import { SessionHistoryStack } from './utils/session-history'
import { getPreferences, usePreferences } from './utils/preferences'
import { pinSessionId } from './utils/pinning'
import { getSidebarViewOptions } from './components/layout/sidebar-view-options'
import { resolveTitlebarColor, syncTitlebarThemeColor } from './utils/theme-color'
import { applyMarkdownThemeToDocument } from './utils/markdown-theme'

export default function App() {
  const { prefs, updatePreferences } = usePreferences()

  useEffect(() => {
    const color = resolveTitlebarColor({
      lightTitlebar: prefs.lightTitlebar ?? true,
      translucentUiChrome: prefs.translucentUiChrome,
    })
    syncTitlebarThemeColor(color)
  }, [prefs.lightTitlebar, prefs.translucentUiChrome])

  useEffect(() => {
    applyMarkdownThemeToDocument(prefs.markdownTheme, document, {
      themeMode: prefs.themeMode === 'light' ? 'light' : 'dark',
    })
  }, [prefs.markdownTheme, prefs.themeMode])
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    try {
      const prefs = getPreferences()
      if (prefs.collapseSidebarOnStartup) {
        return false
      }
      const saved = localStorage.getItem('opencode_sidebar_open')
      if (saved !== null) return saved === 'true'
    } catch {}
    return true
  })
  const [isHeaderVisible, setIsHeaderVisible] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('opencode_header_visible')
      if (saved !== null) return saved === 'true'
    } catch {}
    return true
  })
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab | undefined>(undefined)

  const handleOpenSettings = useCallback((tab?: SettingsTab) => {
    setSettingsInitialTab(tab)
    setIsSettingsOpen(true)
  }, [])
  const [isMapOpen, setIsMapOpen] = useState(false)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [isSessionBoardOpen, setIsSessionBoardOpen] = useState(false)
  const [isFindOpen, setIsFindOpen] = useState(false)
  const [isScheduledTasksOpen, setIsScheduledTasksOpen] = useState(false)
  const [isBackgroundTasksOpen, setIsBackgroundTasksOpen] = useState(false)
  const [isSubagentTopologyOpen, setIsSubagentTopologyOpen] = useState(false)
  const [isModelRouterOpen, setIsModelRouterOpen] = useState(false)
  const [modelRouterTab, setModelRouterTab] = useState<'workflow' | 'relay'>('workflow')
  const [isColorThemeOpen, setIsColorThemeOpen] = useState(false)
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
  const { t, lang } = useI18n()
  const isZh = lang === 'zh-CN'

  // Unread sessions state (blue indicator for human-initiated prompts upon AI completion)
  const [unreadSessionIds, setUnreadSessionIds] = useState<string[]>(() => getUnreadSessionIds())
  // Active busy sessions tracking across the workspace
  const [busySessionIds, setBusySessionIds] = useState<string[]>([])
  const activeSessionIdRef = useRef<string | null>(null)

  useEffect(() => {
    const handleUnreadUpdate = () => {
      setUnreadSessionIds(getUnreadSessionIds())
    }
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'opencode_unread_sessions') {
        setUnreadSessionIds(getUnreadSessionIds())
      }
    }
    window.addEventListener(UNREAD_UPDATE_EVENT, handleUnreadUpdate)
    window.addEventListener('storage', handleStorage)

    const handleOpenTopology = () => setIsSubagentTopologyOpen(true)
    window.addEventListener('opencode-open-subagent-topology', handleOpenTopology)

    // Automatically mark the currently viewed session as read when window regains focus
    const handleFocusOrVisible = () => {
      const curActiveId = activeSessionIdRef.current
      if (curActiveId && isWindowFocused()) {
        markSessionRead(curActiveId)
      }
    }
    window.addEventListener('focus', handleFocusOrVisible)
    const handleVis = () => {
      if (document.visibilityState === 'visible') {
        handleFocusOrVisible()
      }
    }
    document.addEventListener('visibilitychange', handleVis)

    return () => {
      window.removeEventListener(UNREAD_UPDATE_EVENT, handleUnreadUpdate)
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener('opencode-open-subagent-topology', handleOpenTopology)
      window.removeEventListener('focus', handleFocusOrVisible)
      document.removeEventListener('visibilitychange', handleVis)
    }
  }, [])

  // Listen for AI completion on any session via SSE (only marks unread if initiated by human and not actively viewed)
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

  // Poll daemon session statuses to discover active busy sessions on load and reconnect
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
          if (prev.length === daemonBusyIds.length && prev.every((id, i) => id === daemonBusyIds[i])) {
            return prev
          }
          return daemonBusyIds
        })
      } catch {}
    }
    checkStatuses()
    const timer = setInterval(checkStatuses, 4000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [])

  const toggleHeader = useCallback((force?: boolean) => {
    setIsHeaderVisible((prev) => {
      const next = typeof force === 'boolean' ? force : !prev
      try {
        localStorage.setItem('opencode_header_visible', String(next))
      } catch {}
      window.dispatchEvent(
        new CustomEvent('opencode-toast', {
          detail: {
            message: next
              ? (isZh ? '已显示上方栏 (Ctrl+Alt+B)' : 'Top bar visible (Ctrl+Alt+B)')
              : (isZh ? '已隐藏上方栏 (Ctrl+Alt+B)' : 'Top bar hidden (Ctrl+Alt+B)'),
          },
        })
      )
      return next
    })
  }, [isZh])

  const toggleSidebar = useCallback((force?: boolean) => {
    setIsSidebarOpen((prev) => {
      const next = typeof force === 'boolean' ? force : !prev
      try {
        localStorage.setItem('opencode_sidebar_open', String(next))
      } catch {}
      return next
    })
  }, [])

  const {
    projects,
    sessions,
    unarchiveSession,
    isArchived,
    selectedProjectId,
    setSelectedProjectId,
    activeSessionId,
    activeSession,
    openTabIds,
    searchQuery,
    setSearchQuery,
    loading: sessionsLoading,
    groupedSessions,
    selectSession,
    startDraftSession,
    closeTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    recentlyClosedTabIds,
    reorderTabs,
    createNewSession,
    deleteSession,
    updateSession,
    promoteSessionToMain,
    reloadAfterBackendSwitch,
    refresh,
  } = useSessions()

  const reloadMessagesRef = useRef<() => void>(() => {})
  const backendModeState = useBackendMode(async () => {
    await reloadAfterBackendSwitch()
    reloadMessagesRef.current()
  })
  const [pendingSwitchMode, setPendingSwitchMode] = useState<BackendMode | null>(null)

  const {
    messages,
    sessionStatus,
    runKnown,
    todos,
    loading: messagesLoading,
    error,
    autoRecoveryState,
    isErrorTerminal,
    turnEnd,
    isSending,
    isReconcilingIdle,
    sendPrompt,
    abort,
    retry,
    revertToMessage,
    unrevert,
    reverting,
    reload: reloadMainMessages,
  } = useChatStream(activeSessionId, updateSession, activeSession?.directory, activeSession?.revert?.messageID)

  reloadMessagesRef.current = () => {
    void reloadMainMessages()
  }

  const isBusy =
    isSending ||
    isReconcilingIdle ||
    Boolean(autoRecoveryState) ||
    (runKnown && (sessionStatus.type === 'busy' || sessionStatus.type === 'retry'))

  const effectiveBusySessionIds = useMemo(() => {
    const set = new Set(busySessionIds)
    if (activeSessionId && isBusy) {
      set.add(activeSessionId)
    }
    return Array.from(set)
  }, [busySessionIds, activeSessionId, isBusy])

  const handleRequestBackendSwitch = useCallback(
    (target: BackendMode) => {
      if (target === backendModeState.mode || backendModeState.switching) return
      if (effectiveBusySessionIds.length > 0) {
        setPendingSwitchMode(target)
        return
      }
      void backendModeState.switchMode(target)
    },
    [backendModeState, effectiveBusySessionIds.length],
  )

  const {
    currentSideQuestion,
    currentIndex,
    totalCount,
    isCardOpen,
    askSideQuestion,
    promoteSideQuestion,
    promotingId,
    closeCard,
    toggleCard,
    goToPrev,
    goToNext,
    deleteSideQuestion,
    clearSessionSideQuestions,
    migrateDraftSideQuestions,
    sideQuestionModel,
    setSideQuestionModel,
    providers,
  } = useSideQuestion(activeSessionId)

  const isAntigravitySidePanelMode = Boolean(prefs.antigravitySidePanelMode)
  const [activePane, setActivePane] = useState<'main' | 'side'>('main')
  const [sidePanelDraftRequest, setSidePanelDraftRequest] = useState<SidePanelDraftRequest | null>(null)

  const permissionRequests = usePermissionRequests({
    activeSessionId,
    activeSession,
    sessions,
    messages,
  })
  const rightSidePanel = useRightSidePanel({
    activeMainSession: activeSession,
    activeMainSessionId: activeSessionId,
    mainMessages: messages,
    promoteSessionToMain,
    onRefreshSessions: refresh,
  })

  const isSwarmEnabled = prefs.enableSwarmMode !== false
  const swarm = useSwarm({
    activeSessionId,
    activeDirectory: activeSession?.directory,
    busySessionIds: effectiveBusySessionIds,
    enabled: isSwarmEnabled,
  })

  useEffect(() => {
    if (!isAntigravitySidePanelMode || !rightSidePanel.isOpen) {
      setActivePane('main')
    }
  }, [isAntigravitySidePanelMode, rightSidePanel.isOpen])

  const openSwarmInRightPanel = useCallback(() => {
    if (!isSwarmEnabled) return
    if (!isAntigravitySidePanelMode) {
      updatePreferences({ antigravitySidePanelMode: true })
    }
    rightSidePanel.openSwarmView()
    setActivePane('side')
  }, [isSwarmEnabled, isAntigravitySidePanelMode, updatePreferences, rightSidePanel])

  const toggleSwarmInRightPanel = useCallback(() => {
    if (!isSwarmEnabled) return
    if (rightSidePanel.isOpen && rightSidePanel.viewMode === 'swarm') {
      rightSidePanel.togglePanel(false)
      setActivePane('main')
      return
    }
    openSwarmInRightPanel()
  }, [isSwarmEnabled, rightSidePanel, openSwarmInRightPanel])

  const toggleSubagentPanel = useCallback(() => {
    if (!isAntigravitySidePanelMode) {
      updatePreferences({ antigravitySidePanelMode: true })
    }
    if (rightSidePanel.isOpen && rightSidePanel.viewMode !== 'swarm') {
      rightSidePanel.togglePanel(false)
      setActivePane('main')
      return
    }
    rightSidePanel.setViewMode(rightSidePanel.activeSideSessionId ? 'chat' : 'overview')
    rightSidePanel.togglePanel(true)
    setActivePane('side')
  }, [isAntigravitySidePanelMode, updatePreferences, rightSidePanel])

  useEffect(() => {
    const onOpenSwarmPanel = () => {
      openSwarmInRightPanel()
    }
    window.addEventListener('opencode:open-swarm-panel', onOpenSwarmPanel)
    return () => window.removeEventListener('opencode:open-swarm-panel', onOpenSwarmPanel)
  }, [openSwarmInRightPanel])

  const handleSideQuestion = useCallback(
    (question: string) => {
      if (isAntigravitySidePanelMode) {
        setActivePane('side')
        void rightSidePanel.askSideQuestionInPanel(question)
        return
      }
      void askSideQuestion(question, messages, activeSession?.directory, sideQuestionModel)
    },
    [
      isAntigravitySidePanelMode,
      rightSidePanel,
      askSideQuestion,
      messages,
      activeSession?.directory,
      sideQuestionModel,
    ]
  )

  const [draftInjection, setDraftInjection] = useState<DraftInjection | null>(null)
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

  const { handleRunScheduledTaskNow } = useScheduledTasksRunner({
    createNewSession,
    onToast: showToast,
  })
  const migrateDraftQueueRef = useRef<(newSessionId: string) => void>(() => {})
  const handleSendPrompt = useCallback(
    async (
      text: string,
      options?: {
        agent?: string
        model?: { providerID: string; modelID: string }
        attachments?: PromptAttachment[]
      }
    ) => {
      if (!activeSessionId || activeSessionId === DRAFT_SESSION_ID) {
        const { projectDirectory, sessionTitle } = resolveDraftSessionLaunch(
          text,
          options,
          selectedProjectId,
          projects
        )

        try {
          const newSession = await createNewSession({
            title: sessionTitle,
            directory: projectDirectory,
            agent: options?.agent,
            model: options?.model
              ? { id: options.model.modelID, providerID: options.model.providerID }
              : undefined,
          })

          markHumanInitiated(newSession.id)
          if (getSidebarViewOptions().autoPin) pinSessionId(newSession.id)
          migrateDraftSideQuestions(newSession.id)
          migrateDraftQueueRef.current(newSession.id)
          await runAndInjectSessionStartHooks({ sessionID: newSession.id, directory: projectDirectory, lastUserInput: text, injectSynthetic: (sid, msg) => api.seedPromotedMessage(sid, msg) })
          return await sendPrompt(text, options, newSession.id)
        } catch (err) {
          console.error('[App] Failed to create session or send prompt on first send:', err)
          return false
        }
      }

      if (activeSessionId && isArchived(activeSessionId)) {
        unarchiveSession(activeSessionId)
      }

      markHumanInitiated(activeSessionId)
      if (getSidebarViewOptions().autoPin) {
        pinSessionId(activeSessionId)
      }
      return await sendPrompt(text, options)
    },
    [activeSessionId, projects, selectedProjectId, createNewSession, sendPrompt, isArchived, unarchiveSession, migrateDraftSideQuestions]
  )
  const {
    queuedMessages,
    isQueuePaused,
    isDispatchingQueue,
    queueEditRequest,
    enqueue: handleEnqueue,
    removeQueued: handleDeleteQueued,
    editQueued: handleEditQueued,
    sendQueuedNow,
    migrateDraftQueue,
  } = usePromptQueue({
    activeSessionId,
    isBusy,
    runKnown,
    sessionStatusType: sessionStatus.type,
    turnEnd,
    onSendPrompt: handleSendPrompt,
    onAbort: abort,
  })
  migrateDraftQueueRef.current = migrateDraftQueue

  const [targetMessageId, setTargetMessageId] = useState<string | null>(null)

  const handleRestoreMessage = useCallback(
    async (msg: Message) => {
      if (!activeSessionId) return
      const draft = extractDraftFromMessage(msg)
      setDraftInjection({
        text: draft.text,
        attachments: draft.attachments,
        timestamp: Date.now(),
        focus: true,
      })

      const decision = resolveRestoreMessageAction(
        messages,
        activeSession?.revert?.messageID,
        msg.info.id
      )
      if (decision.action === 'unrevert') {
        await unrevert()
      } else {
        const restored = await unrevert()
        if (!restored?.ok) return
        const target = messages.find(message => message.info.id === decision.targetBoundaryId)
        if (!target) return
        try {
          const plan = await previewRevert(activeSessionId, target.info.time.created)
          await revertToMessage(decision.targetBoundaryId, {
            mode: 'both',
            planId: plan.planId,
            sessionIds: plan.sessionIds,
            since: plan.since,
          })
        } catch (err) {
          if (err instanceof RevertApiError && err.code === 'NO_RECORD_FOR_TURN') {
            await revertToMessage(decision.targetBoundaryId, { mode: 'conversation_only' })
          } else {
            throw err
          }
        }
      }
    },
    [activeSessionId, activeSession?.revert?.messageID, messages, unrevert, revertToMessage]
  )

  const lastAutoInjectedSessionRef = useRef<string | null>(null)
  useEffect(() => {
    if (!activeSessionId || !activeSession?.revert?.messageID) {
      lastAutoInjectedSessionRef.current = null
      return
    }
    const key = `${activeSessionId}:${activeSession.revert.messageID}`
    if (lastAutoInjectedSessionRef.current === key) return

    const revertIndex = messages.findIndex((m) => m.info.id === activeSession.revert?.messageID)
    if (revertIndex !== -1) {
      const rolledBackUserMessages = messages
        .slice(revertIndex)
        .filter((m) => m.info.role === 'user')
      if (rolledBackUserMessages.length > 0) {
        lastAutoInjectedSessionRef.current = key
        const latestMsg = rolledBackUserMessages[rolledBackUserMessages.length - 1]
        const draft = extractDraftFromMessage(latestMsg)
        setDraftInjection({
          text: draft.text,
          attachments: draft.attachments,
          timestamp: Date.now(),
          focus: false,
        })
      }
    }
  }, [activeSessionId, activeSession?.revert?.messageID, messages])

  useEffect(() => {
    const handleWindowDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
      }
    }
    const handleWindowDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault()
      }
    }
    window.addEventListener('dragover', handleWindowDragOver)
    window.addEventListener('drop', handleWindowDrop)
    return () => {
      window.removeEventListener('dragover', handleWindowDragOver)
      window.removeEventListener('drop', handleWindowDrop)
    }
  }, [])

  const handleDaemonRestored = useCallback(() => {
    showToast('已恢复与 WSL 后端守护进程的连接', 3500)
    refresh()
  }, [refresh, showToast])

  const handleDaemonLost = useCallback(() => {
    showToast('WSL 后端连接中断，正在尝试指数退避重连...', 4000)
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

  const [mapTargetSessionId, setMapTargetSessionId] = useState<string | null>(null)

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

  useEffect(() => {
    try {
      window.focus()
      if (!document.activeElement || document.activeElement === document.body) {
        document.body.focus?.()
      }
      const nav = navigator as unknown as { keyboard?: { lock?: (keys: string[]) => Promise<void> } }
      if (nav.keyboard?.lock) {
        nav.keyboard.lock(['KeyW', 'Tab']).catch(() => {})
      }
    } catch {}
  }, [])

  const historyStack = useRef(new SessionHistoryStack(50, activeSessionId))
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)
  const isNavigatingHistory = useRef(false)

  const updateHistoryState = useCallback(() => {
    setCanGoBack(historyStack.current.canGoBack)
    setCanGoForward(historyStack.current.canGoForward)
  }, [])

  const handleSelectSessionWithHistory = useCallback(
    (id: string) => {
      setActivePane('main')
      markSessionRead(id)
      if (!isNavigatingHistory.current) {
        historyStack.current.push(id)
        updateHistoryState()
      }
      selectSession(id)
    },
    [selectSession, updateHistoryState]
  )

  const handleShowSideQuestionOrigin = useCallback(
    (parentSessionId: string, anchorMessageId?: string) => {
      if (!parentSessionId || parentSessionId === DRAFT_SESSION_ID) {
        showToast(isZh ? '当前为草稿会话，暂无可跳转的历史锚点' : 'Draft session has no saved anchor yet')
        return
      }
      if (isAntigravitySidePanelMode && rightSidePanel.isMaximized) {
        rightSidePanel.toggleMaximize(false)
      }
      setActivePane('main')
      if (activeSessionId !== parentSessionId) {
        handleSelectSessionWithHistory(parentSessionId)
      }
      if (anchorMessageId) {
        setTargetMessageId(null)
        requestAnimationFrame(() => {
          setTargetMessageId(anchorMessageId)
        })
      }
    },
    [
      activeSessionId,
      handleSelectSessionWithHistory,
      showToast,
      isZh,
      isAntigravitySidePanelMode,
      rightSidePanel,
    ]
  )

  const handlePromoteSideQuestion = useCallback(
    async (itemId: string) => {
      try {
        const promoted = await promoteSideQuestion(itemId, activeSession?.directory)
        if (!promoted) return
        handleSelectSessionWithHistory(promoted.id)
        void refresh()
        showToast(
          isZh
            ? '已转为完整对话（成功复制上下文并解锁全部编辑能力）'
            : 'Promoted to full conversation (history copied & editing unlocked)',
          3200
        )
      } catch (err) {
        console.error('[App] Failed to promote side question:', err)
        showToast(
          isZh
            ? '升级完整对话失败，请检查后端连接'
            : 'Failed to promote side question to conversation',
          3200
        )
      }
    },
    [promoteSideQuestion, activeSession?.directory, handleSelectSessionWithHistory, refresh, showToast, isZh]
  )

  const handleAskSideQuestionFromSelection = useCallback(
    (selectedText: string, anchorMessageId?: string) => {
      const clean = selectedText.trim()
      if (!clean) return
      const quoted = clean
        .split('\n')
        .slice(0, 6)
        .map((line) => `> ${line}`)
        .join('\n')
      setSidePanelDraftRequest({
        text: `${quoted}\n\n`,
        anchorMessageId,
        anchorMessagePreview: clean.replace(/\s+/g, ' ').slice(0, 96),
        timestamp: Date.now(),
      })
      rightSidePanel.setViewMode('overview')
      setActivePane('side')
    },
    [rightSidePanel]
  )

  const handleSendSideQuestionToMainDraft = useCallback(
    (tabTitle: string, answerText: string) => {
      const formatted = formatSideQuestionSendToMainDraft(tabTitle, answerText)
      if (!formatted) return
      if (isAntigravitySidePanelMode && rightSidePanel.isMaximized) {
        rightSidePanel.toggleMaximize(false)
      }
      setDraftInjection({
        text: formatted,
        timestamp: Date.now(),
        focus: true,
      })
      setActivePane('main')
      showToast(
        isZh
          ? '已引用到主对话输入框，可编辑确认后发送'
          : 'Quoted into main conversation composer',
        2600
      )
    },
    [showToast, isZh, isAntigravitySidePanelMode, rightSidePanel]
  )

  const handleInjectSideQuestionToMainContext = useCallback(
    async (parentSessionId: string, tabTitle: string, answerText: string) => {
      const payload = formatSideQuestionInjectToMainContext(tabTitle, answerText)
      if (!payload || !parentSessionId || parentSessionId === DRAFT_SESSION_ID) return
      try {
        await api.seedPromotedMessage(parentSessionId, payload, { agent: 'build' })
        if (parentSessionId === activeSessionId) {
          void reloadMainMessages()
        }
        showToast(
          isZh
            ? '已静默写入主对话上下文（noReply，未打断主对话）'
            : 'Injected quietly into main conversation context',
          2800
        )
      } catch (err) {
        console.error('[App] Failed to inject Side Question into main context:', err)
        showToast(
          isZh ? '写入主对话上下文失败，请重试' : 'Failed to inject context into main conversation',
          2800
        )
      }
    },
    [activeSessionId, reloadMainMessages, showToast, isZh]
  )

  const handlePromoteSidePanelThread = useCallback(
    async (sessionId: string) => {
      const targetThread = rightSidePanel.threads.find((t) => t.sessionId === sessionId)
      const isSwarmWorker = targetThread?.kind === 'swarm-worker'
      try {
        const promoted = await rightSidePanel.promoteThread(sessionId)
        if (!promoted) return
        setActivePane('main')
        showToast(
          isSwarmWorker
            ? isZh
              ? '已将 Swarm Worker 升级为正式对话并显示到左侧列表'
              : 'Promoted Swarm Worker to full conversation in left session list'
            : isZh
              ? '已 Promote 为正式对话并显示到左侧工程列表'
              : 'Promoted to full conversation in left session list',
          3200
        )
      } catch (err) {
        console.error('[App] Failed to promote side panel thread:', err)
        showToast(
          isZh ? 'Promote 失败，请检查后端连接' : 'Failed to promote conversation',
          3200
        )
      }
    },
    [rightSidePanel, showToast, isZh]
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

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
    if (activeSessionId && isWindowFocused()) {
      markSessionRead(activeSessionId)
    }
  }, [activeSessionId])

  useEffect(() => {
    if (sessionStatus.type === 'idle' && activeSessionId && isWindowFocused()) {
      markSessionRead(activeSessionId)
    }
  }, [sessionStatus.type, activeSessionId])

  useEffect(() => {
    const baseTitle = activeSession?.title || 'OpenCode Companion'
    if (unreadSessionIds.length > 0) {
      document.title = `(● ${unreadSessionIds.length}) ${baseTitle}`
    } else {
      document.title = baseTitle
    }
  }, [unreadSessionIds.length, activeSession?.title])

  const handleNewSession = useCallback(
    (directory?: string) => {
      if (directory) {
        const matched = projects.find((p) => p.worktree === directory)
        if (matched) {
          setSelectedProjectId(matched.id)
        }
      }
      startDraftSession()
    },
    [projects, setSelectedProjectId, startDraftSession]
  )

  const { isZenMode, toggleZenMode, shortcuts } = useGlobalShortcuts({
    activeSessionId,
    openTabIds,
    sessions,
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
    isBackgroundTasksOpen,
    setIsBackgroundTasksOpen,
    setIsSubagentTopologyOpen,
    toggleSwarmPanel: isSwarmEnabled ? toggleSwarmInRightPanel : undefined,
    handleNewSession,
    toggleSidebar,
    toggleHeader,
    toggleRightSidePanel: isAntigravitySidePanelMode
      ? () => {
          const nextOpen = !rightSidePanel.isOpen
          rightSidePanel.togglePanel(nextOpen)
          setActivePane(nextOpen ? 'side' : 'main')
        }
      : undefined,
    toggleMaximizeSidePanel: () => {
      if (!isAntigravitySidePanelMode) {
        updatePreferences({ antigravitySidePanelMode: true })
      }
      if (!rightSidePanel.isOpen) {
        rightSidePanel.togglePanel(true)
        rightSidePanel.toggleMaximize(true)
        setActivePane('side')
        return
      }
      rightSidePanel.toggleMaximize()
      setActivePane('side')
    },
    activePane,
    closeTab,
    closeSideTab: isAntigravitySidePanelMode
      ? () => {
          const action = resolveSidePanelCtrlWAction({
            isOpen: rightSidePanel.isOpen,
            viewMode: rightSidePanel.viewMode,
            activeSideSessionId: rightSidePanel.activeSideSessionId,
            openTabIds: rightSidePanel.openTabIds,
            hasSwarmTab: isSwarmEnabled,
          })
          if (action.type === 'noop') return false
          if (action.type === 'close-tab') {
            rightSidePanel.closeTab(action.sessionId, {
              collapseIfEmpty: false,
              hasSwarmTab: action.hasSwarmTab,
            })
            return true
          }
          rightSidePanel.togglePanel(false)
          setActivePane('main')
          return true
        }
      : undefined,
    reopenClosedTab,
    reopenSideClosedTab: isAntigravitySidePanelMode
      ? () => {
          if (!rightSidePanel.isOpen) return false
          const didReopen = rightSidePanel.reopenClosedTab()
          if (didReopen) setActivePane('side')
          return true
        }
      : undefined,
    selectNextSideTab: isAntigravitySidePanelMode
      ? () => {
          if (!rightSidePanel.isOpen) return false
          rightSidePanel.selectNextTab(isSwarmEnabled)
          return true
        }
      : undefined,
    selectPrevSideTab: isAntigravitySidePanelMode
      ? () => {
          if (!rightSidePanel.isOpen) return false
          rightSidePanel.selectPrevTab(isSwarmEnabled)
          return true
        }
      : undefined,
    selectSession: handleSelectSessionWithHistory,
    handleAddSessionToMap,
    handleOpenMapAndLocate,
    onHistoryBack: handleHistoryBack,
    onHistoryForward: handleHistoryForward,
  })

  const searchableSwarmWorkerSessions = useMemo(
    () => Object.values(rightSidePanel.sideSessionsCache).filter((s) => isSwarmWorkerSession(s)),
    [rightSidePanel.sideSessionsCache]
  )

  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollX !== 0 || window.scrollY !== 0) {
        window.scrollTo(0, 0)
      }
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  return (
    <DiffDrawerProvider activeSessionId={activeSessionId}>
      <div className="flex h-full w-full bg-[#13131a] text-[#f1f5f9] font-sans antialiased overflow-hidden">
        {isZenMode && (
          <div className="fixed top-3.5 right-5 z-50 group pointer-events-auto">
            <button
              onClick={() => toggleZenMode(false)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#14171d]/60 hover:bg-[#1c212a] border border-zinc-700/40 hover:border-zinc-500/80 text-zinc-400 hover:text-zinc-100 shadow-xl backdrop-blur-md transition-all duration-300 opacity-25 hover:opacity-100 group-hover:opacity-100 cursor-pointer"
              title={t.zen.exitZenTitle(shortcuts.zenMode?.label || 'F11')}
            >
              <Minimize2 className="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-200 transition-colors" />
              <span className="text-xs font-medium tracking-wide">{t.zen.exitZenLabel}</span>
              <span className="flex items-center gap-1 text-[10px] font-mono text-zinc-400 bg-zinc-800/80 px-1.5 py-0.5 rounded border border-zinc-700/60 shadow-inner">
                {shortcuts.zenMode?.label || 'F11'} / Esc
              </span>
            </button>
          </div>
        )}

        {!isZenMode && (
          <div
            className="contents"
            onPointerDownCapture={() => setActivePane('main')}
            onFocusCapture={() => setActivePane('main')}
          >
            <Sidebar
              isOpen={isSidebarOpen}
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            groupedSessions={groupedSessions}
            sessions={sessions}
            activeSessionId={activeSessionId}
            activeSession={activeSession}
            messages={messages}
            todos={todos}
            unreadSessionIds={unreadSessionIds}
            busySessionIds={effectiveBusySessionIds}
            onSelectSession={handleSelectSessionWithHistory}
            onNewSession={handleNewSession}
            onDeleteSession={(id) => {
              historyStack.current.remove(id)
              updateHistoryState()
              deleteSession(id)
              clearSessionSideQuestions(id)
            }}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenSettings={() => handleOpenSettings()}
            onOpenSearch={() => setIsSearchOpen(true)}
            onOpenSessionBoard={() => setIsSessionBoardOpen(true)}
            onOpenScheduledTasks={() => setIsScheduledTasksOpen(true)}
            onOpenBackgroundTasks={() => setIsBackgroundTasksOpen(true)}
            onOpenSubagentTopology={() => setIsSubagentTopologyOpen(true)}
            onToggleSidebar={() => toggleSidebar()}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onHistoryBack={handleHistoryBack}
            onHistoryForward={handleHistoryForward}
            sessionStatus={sessionStatus}
            runKnown={runKnown}
            onOpenMapAndLocate={handleOpenMapAndLocate}
            onAddSessionToMap={handleAddSessionToMap}
            onOpenModelRouter={() => {
              setModelRouterTab('workflow')
              setIsModelRouterOpen(true)
            }}
            onOpenRelayHub={() => {
              setModelRouterTab('relay')
              setIsModelRouterOpen(true)
            }}
            onGetSessionJson={
              activeSessionId
                ? () => api.getAllMessagesRaw(activeSessionId)
                : undefined
            }
            onToggleZenMode={() => toggleZenMode(true)}
            onOpenFind={() => setIsFindOpen(true)}
            isHeaderVisible={isHeaderVisible}
            onToggleHeader={toggleHeader}
            onOpenColorTheme={() => setIsColorThemeOpen(true)}
            onDaemonRestored={handleDaemonRestored}
            onDaemonLost={handleDaemonLost}
            onUpdateSessionTitle={(sessionId, newTitle) => updateSession(sessionId, { title: newTitle })}
            onShowInMap={handleAddSessionToMap}
            backendMode={backendModeState.mode}
            backendSwitching={backendModeState.switching}
            onSelectBackendMode={backendModeState.windowsOnly ? undefined : handleRequestBackendSwitch}
            />
          </div>
        )}

        <div
          onPointerDownCapture={() => setActivePane('main')}
          onFocusCapture={() => setActivePane('main')}
          className={`${
            isAntigravitySidePanelMode && rightSidePanel.isOpen && rightSidePanel.isMaximized
              ? 'hidden'
              : 'flex-1 flex flex-col min-w-0 h-full overflow-hidden'
          } transition-colors duration-300 ${
            isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'
          } ${
            isAntigravitySidePanelMode && rightSidePanel.isOpen && activePane === 'main'
              ? 'shadow-[inset_0_2px_0_rgba(56,189,248,0.45)]'
              : ''
          }`}
          onClick={() => {
            if (activeSessionId) {
              markSessionRead(activeSessionId)
            }
          }}
        >
          <BackendModeBanner
            switchError={backendModeState.switchError}
            isZh={isZh}
            onDismissError={backendModeState.clearSwitchError}
          />
          <OpencodeUpdateBanner isZh={isZh} />
          {!isZenMode && isHeaderVisible && (
            <Header
              projects={projects}
              sessions={sessions}
              openTabIds={openTabIds}
              activeSessionId={activeSessionId}
              unreadSessionIds={unreadSessionIds}
              busySessionIds={effectiveBusySessionIds}
              onSelectTab={(sessionId) => {
                markSessionRead(sessionId)
                selectSession(sessionId)
              }}
              onCloseTab={closeTab}
              onCloseOtherTabs={closeOtherTabs}
              onCloseTabsToRight={closeTabsToRight}
              onReopenClosedTab={reopenClosedTab}
              canReopenClosedTab={recentlyClosedTabIds.length > 0}
              onNewSession={handleNewSession}
              onToggleMap={() => setIsMapOpen((prev) => !prev)}
              onUpdateSessionTitle={(sessionId, newTitle) => updateSession(sessionId, { title: newTitle })}
              onShowInMap={handleAddSessionToMap}
              onReorderTabs={reorderTabs}
              showRightPanelToggle={isAntigravitySidePanelMode}
              isRightPanelOpen={rightSidePanel.isOpen}
              rightPanelCount={rightSidePanel.sideQuestionCountForCurrentMain}
              onToggleRightPanel={() => {
                const nextOpen = !rightSidePanel.isOpen
                rightSidePanel.togglePanel(nextOpen)
                setActivePane(nextOpen ? 'side' : 'main')
              }}
            />
          )}

          {sessionsLoading ? (
            <div className="flex-1 flex items-center justify-center text-zinc-500 gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
              <span className="text-xs">Connecting to OpenCode backend...</span>
            </div>
          ) : (
            <main className="flex-1 flex flex-col min-h-0 relative overflow-hidden">
              {activeSessionId && isArchived(activeSessionId) && (
                <div className="bg-[#14161d] border-b border-sky-800/40 px-4 py-2 flex items-center justify-between text-xs text-sky-200/90 shrink-0 z-20 backdrop-blur-sm">
                  <div className="flex items-center gap-2">
                    <Archive className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>
                      {isZh
                        ? '此会话已归档。它已被移出活跃列表，但历史消息与上下文完整保留。发送新消息将自动恢复此会话。'
                        : 'This conversation is archived. It is hidden from active project trees, but all history is preserved. Sending a message will automatically unarchive it.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => unarchiveSession(activeSessionId)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-950/60 hover:bg-sky-900/60 text-sky-300 hover:text-sky-100 border border-sky-700/50 text-xs font-medium transition-colors cursor-pointer shrink-0 ml-3"
                  >
                    <ArchiveRestore className="w-3.5 h-3.5" />
                    <span>{isZh ? '恢复会话' : 'Unarchive'}</span>
                  </button>
                </div>
              )}

              <ChatTimeline
                messages={messages}
                sessionStatus={sessionStatus}
                runKnown={runKnown}
                error={error}
                autoRecoveryState={autoRecoveryState}
                isErrorTerminal={isErrorTerminal}
                onRetry={retry}
                onPromptSuggestion={(text) => sendPrompt(text)}
                isZenMode={isZenMode}
                activeSession={activeSession}
                onRevertToMessage={revertToMessage}
                onUnrevert={unrevert}
                onDraftInject={(draft) => setDraftInjection(draft)}
                isReverting={reverting}
                targetMessageId={targetMessageId}
                onTargetMessageScrolled={() => setTargetMessageId(null)}
                isFindOpen={isFindOpen}
                onCloseFind={() => setIsFindOpen(false)}
                messagesLoading={messagesLoading || sessionsLoading}
                projects={projects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onNewProject={async () => { await refresh() }}
                paneScope="main"
                isActivePane={activePane === 'main'}
                onAskSideQuestion={
                  isAntigravitySidePanelMode ? handleAskSideQuestionFromSelection : undefined
                }
              />

              <div
                className={
                  isZenMode
                    ? 'fixed bottom-4 left-1/2 -translate-x-1/2 max-w-3xl w-[calc(100%-2rem)] z-40 flex flex-col gap-2 pointer-events-none'
                    : 'flex flex-col shrink-0'
                }
              >
                {!isAntigravitySidePanelMode && isCardOpen && currentSideQuestion && (
                  <div
                    className={
                      isZenMode
                        ? 'pointer-events-auto'
                        : 'mx-auto w-full px-4 sm:px-6 lg:px-8 pb-2 max-w-4xl xl:max-w-5xl'
                    }
                  >
                    <SideQuestionCard
                      data={currentSideQuestion}
                      currentIndex={currentIndex}
                      totalCount={totalCount}
                      onPrev={goToPrev}
                      onNext={goToNext}
                      onClose={closeCard}
                      onDelete={() => deleteSideQuestion()}
                      onShowOrigin={handleShowSideQuestionOrigin}
                      onPromote={handlePromoteSideQuestion}
                      isPromoting={promotingId === currentSideQuestion.id}
                      isZenMode={isZenMode}
                      selectedModel={sideQuestionModel}
                      onSelectModel={setSideQuestionModel}
                      providers={providers}
                    />
                  </div>
                )}

                <div className={isZenMode ? 'pointer-events-auto' : ''}>
                  <SessionRevertDock
                    activeSession={activeSession}
                    messages={messages}
                    onRestoreMessage={handleRestoreMessage}
                    isRestoring={reverting}
                  />
                </div>

                <div className={isZenMode ? 'pointer-events-auto' : ''}>
                  <PromptInput
                    activeSessionId={activeSessionId}
                    activeSession={activeSession}
                    messages={messages}
                    onSend={handleSendPrompt}
                    onSideQuestion={handleSideQuestion}
                    sideQuestionCount={
                      isAntigravitySidePanelMode
                        ? rightSidePanel.sideQuestionCountForCurrentMain
                        : totalCount
                    }
                    onToggleSideQuestion={
                      isAntigravitySidePanelMode
                        ? () => {
                            const nextOpen = !rightSidePanel.isOpen
                            rightSidePanel.togglePanel(nextOpen)
                            setActivePane(nextOpen ? 'side' : 'main')
                          }
                        : toggleCard
                    }
                    showSwarmButton={isSwarmEnabled}
                    isSwarmPanelOpen={rightSidePanel.isOpen && rightSidePanel.viewMode === 'swarm'}
                    isActiveSwarm={swarm.isActiveSwarm}
                    swarmActiveCount={swarm.activeCount}
                    swarmWorkingCount={swarm.workingCount}
                    onOpenSwarmPanel={openSwarmInRightPanel}
                    onToggleSwarmPanel={toggleSwarmInRightPanel}
                    showSubagentButton
                    isSidePanelOpen={rightSidePanel.isOpen}
                    onToggleSidePanel={toggleSubagentPanel}
                    onAbort={abort}
                    isBusy={isBusy || isDispatchingQueue}
                    runKnown={runKnown}
                    queuedMessages={queuedMessages}
                    isQueuePaused={isQueuePaused}
                    onEnqueue={handleEnqueue}
                    onSendQueuedNow={sendQueuedNow}
                    onEditQueued={handleEditQueued}
                    onDeleteQueued={handleDeleteQueued}
                    queueEditRequest={queueEditRequest}
                    isZenMode={isZenMode}
                    draftInjection={draftInjection}
                    projects={projects}
                    selectedProjectId={selectedProjectId}
                    onSelectProject={setSelectedProjectId}
                    onNewProject={async () => { await refresh() }}
                    sessions={sessions}
                    todos={todos}
                    onSelectModel={(model) => {
                      if (activeSessionId && activeSessionId !== DRAFT_SESSION_ID) {
                        updateSession(activeSessionId, {
                          model: { id: model.modelID, providerID: model.providerID },
                        })
                      }
                    }}
                    onSelectAgent={(agentName) => {
                      if (activeSessionId && activeSessionId !== DRAFT_SESSION_ID) {
                        updateSession(activeSessionId, { agent: agentName })
                      }
                    }}
                  />
                </div>
              </div>
            </main>
          )}
        </div>

        {!isZenMode && (isAntigravitySidePanelMode || (isSwarmEnabled && rightSidePanel.viewMode === 'swarm' && rightSidePanel.isOpen)) && (
          <RightSidePanel
            isOpen={rightSidePanel.isOpen}
            isMaximized={rightSidePanel.isMaximized}
            panelWidth={rightSidePanel.panelWidth}
            viewMode={rightSidePanel.viewMode}
            isActivePane={activePane === 'side'}
            onActivatePane={() => setActivePane('side')}
            openTabIds={rightSidePanel.openTabIds}
            activeSideSessionId={rightSidePanel.activeSideSessionId}
            activeThread={rightSidePanel.activeThread}
            activeSideSession={rightSidePanel.activeSideSession}
            threads={rightSidePanel.threads}
            busySessionIds={effectiveBusySessionIds}
            promotingSessionId={rightSidePanel.promotingSessionId}
            canReopenClosedTab={rightSidePanel.canReopenClosedTab}
            activeMainSession={activeSession}
            projects={projects}
            sessions={sessions}
            overviewSections={rightSidePanel.getOverviewSections()}
            sideMessages={rightSidePanel.sideMessages}
            sideSessionStatus={rightSidePanel.sideSessionStatus}
            sideRunKnown={rightSidePanel.sideRunKnown}
            sideMessagesLoading={rightSidePanel.sideMessagesLoading}
            sideError={rightSidePanel.sideError}
            sideAutoRecoveryState={rightSidePanel.sideAutoRecoveryState}
            sideIsErrorTerminal={rightSidePanel.sideIsErrorTerminal}
            sideIsSending={rightSidePanel.sideIsSending}
            sideIsReconcilingIdle={rightSidePanel.sideIsReconcilingIdle}
            sideReverting={rightSidePanel.sideReverting}
            onToggleMaximize={() => rightSidePanel.toggleMaximize()}
            onResizeWidth={(w) => rightSidePanel.setPanelWidth(w)}
            onSetViewMode={(mode) => rightSidePanel.setViewMode(mode)}
            onSelectTab={(sid) => rightSidePanel.selectTab(sid)}
            onCloseTab={(sid, opts) => rightSidePanel.closeTab(sid, opts)}
            onCloseOtherTabs={(sid) => rightSidePanel.closeOtherTabs(sid)}
            onCloseTabsToRight={(sid) => rightSidePanel.closeTabsToRight(sid)}
            onReopenClosedTab={() => rightSidePanel.reopenClosedTab()}
            onReorderTabs={(src, dst, pos) => rightSidePanel.reorderTabs(src, dst, pos)}
            maximizeShortcutLabel={shortcuts.maximizeSidePanel?.label || 'Ctrl+Shift+M'}
            onRenameThread={(sid, newTitle) => rightSidePanel.renameThread(sid, newTitle)}
            onAskNewSideQuestion={async (question, anchorOverride) => {
              await rightSidePanel.askSideQuestionInPanel(question, { anchorOverride })
            }}
            onSendFollowUp={(text, options) =>
              rightSidePanel.sendFollowUpInSidePanel(text, options)
            }
            onAbort={() => rightSidePanel.abortSideStream()}
            onRetry={() => rightSidePanel.retrySideStream()}
            onRevertToMessage={rightSidePanel.revertSideToMessage}
            onUnrevert={rightSidePanel.unrevertSide}
            onUpdateSideSession={(updates) => rightSidePanel.updateActiveSideSession(updates)}
            onPromoteThread={handlePromoteSidePanelThread}
            onDeleteThread={(sid) => rightSidePanel.deleteThread(sid)}
            onShowOrigin={handleShowSideQuestionOrigin}
            onSendToMainDraft={handleSendSideQuestionToMainDraft}
            onInjectToMainContext={handleInjectSideQuestionToMainContext}
            draftRequest={sidePanelDraftRequest}
            showSwarmTab={isSwarmEnabled}
            isSwarmLive={swarm.isActiveSwarm}
            swarmWorkingCount={swarm.workingCount}
            swarmActiveCount={swarm.activeCount}
            swarmNode={
              isSwarmEnabled ? (
                <SwarmSidePanelView
                  swarmState={swarm.swarmState}
                  swarmList={swarm.swarmList}
                  selectedSwarmId={swarm.selectedSwarmId}
                  onSelectSwarmId={swarm.setSelectedSwarmId}
                  effectiveMembers={swarm.effectiveMembers}
                  workingCount={swarm.workingCount}
                  activeCount={swarm.activeCount}
                  loading={swarm.loading}
                  error={swarm.error}
                  providers={providers}
                  activeSessionId={activeSessionId}
                  onRefresh={() => swarm.refreshSwarm()}
                  onStartSwarm={swarm.startSwarm}
                  onPostBoard={swarm.postToBoard}
                  onAddWorker={swarm.addWorker}
                  onSwitchModel={swarm.switchWorkerModel}
                  onStopWorker={swarm.stopWorker}
                  onKillWorker={swarm.killWorker}
                  onNudgeWorker={swarm.nudgeWorker}
                  onInsertSlashSwarm={() => {
                    setDraftInjection({
                      text: '/swarm ',
                      timestamp: Date.now(),
                      focus: true,
                    })
                    setActivePane('main')
                  }}
                  openSideTabIds={rightSidePanel.openTabIds}
                  onJumpToMainSession={(sid) => {
                    if (!sid) return
                    if (isAntigravitySidePanelMode && rightSidePanel.isMaximized) {
                      rightSidePanel.toggleMaximize(false)
                    }
                    if (activeSessionId !== sid) {
                      handleSelectSessionWithHistory(sid)
                    }
                    setActivePane('main')
                  }}
                  onInspectWorker={(member) => {
                    if (!member.session_id) return
                    const owningMainId =
                      swarm.swarmState?.swarm?.coordinator_session_id || activeSessionId || undefined
                    const swarmTitle =
                      swarm.swarmState?.plan?.goal?.title || swarm.swarmState?.members?.title
                    const owningMainTitle =
                      (owningMainId ? sessions.find((s) => s.id === owningMainId)?.title : undefined) ||
                      swarmTitle
                    if (member.role === 'coordinator' || member.name === 'coordinator') {
                      if (isAntigravitySidePanelMode && rightSidePanel.isMaximized) {
                        rightSidePanel.toggleMaximize(false)
                      }
                      if (activeSessionId !== member.session_id) {
                        handleSelectSessionWithHistory(member.session_id)
                      }
                      setActivePane('main')
                      return
                    }
                    if (member.session_id === activeSessionId) {
                      setActivePane('main')
                      return
                    }
                    if (!isAntigravitySidePanelMode) {
                      updatePreferences({ antigravitySidePanelMode: true })
                    }
                    setActivePane('side')
                    void rightSidePanel.openExternalSessionTab(member.session_id, {
                      title: `[Swarm:${member.name}]`,
                      parentSessionId: owningMainId,
                      parentTitle: owningMainTitle,
                      swarmTitle,
                      taskSummary: swarm.swarmState?.plan?.tasks?.[member.name],
                      directory: member.workspace_dir || activeSession?.directory,
                      swarmId: swarm.swarmState?.swarm?.swarm_id,
                      memberName: member.name,
                    })
                  }}
                />
              ) : undefined
            }
          />
        )}

        <PermissionPrompt
          pending={permissionRequests.pending}
          replying={permissionRequests.replying}
          error={permissionRequests.error}
          isZh={isZh}
          sessionTitleOf={(sid) => sessions.find((s) => s.id === sid)?.title}
          onReply={(id, answer) => void permissionRequests.reply(id, answer)}
        />
        <BackendModePicker
          isOpen={backendModeState.needsInitialPick}
          serverMode={backendModeState.serverMode}
          switching={backendModeState.switching}
          pickingTarget={backendModeState.pickingTarget}
          error={backendModeState.switchError}
          isZh={isZh}
          onPickMode={(target) => void backendModeState.pickMode(target)}
          onDismissError={backendModeState.clearSwitchError}
        />
        <CountdownConfirmDialog
          isOpen={pendingSwitchMode !== null}
          title={
            isZh
              ? `当前有 ${effectiveBusySessionIds.length} 个任务正在执行`
              : `${effectiveBusySessionIds.length} active task(s) running`
          }
          description={
            isZh
              ? '建议先等当前任务完成再切换模式。若现在就要切，我会先向运行中的会话发送暂停/中止信号，再关闭原后端并切换（两套聊天记录各自保留）。'
              : 'Waiting for running tasks to finish is recommended. Proceeding will first send a pause/abort signal to running sessions, then switch daemons (histories stay separate).'
          }
          confirmText={isZh ? '先暂停任务并立即切换' : 'Pause Tasks & Switch'}
          cancelText={isZh ? '等待任务完成' : 'Wait for Tasks'}
          countdownSeconds={0}
          isDestructive={false}
          onConfirm={() => {
            const target = pendingSwitchMode
            const busyIds = [...effectiveBusySessionIds]
            setPendingSwitchMode(null)
            if (!target) return
            void (async () => {
              await Promise.allSettled(busyIds.map((id) => api.abortSession(id)))
              await new Promise((resolve) => setTimeout(resolve, 250))
              await backendModeState.switchMode(target)
            })()
          }}
          onClose={() => setPendingSwitchMode(null)}
        />
        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={() => {
            setIsSettingsOpen(false)
            setSettingsInitialTab(undefined)
          }}
          initialTab={settingsInitialTab}
        />

        <ColorThemeModal
          isOpen={isColorThemeOpen}
          onClose={() => setIsColorThemeOpen(false)}
        />

        <FloatingMapModal
          isOpen={isMapOpen}
          onClose={() => {
            setIsMapOpen(false)
            setMapTargetSessionId(null)
          }}
          targetSessionId={mapTargetSessionId}
          onSelectSession={(sessionId) => {
            selectSession(sessionId)
          }}
          projects={projects}
          activeDirectory={resolveActiveMapDirectory(
            projects,
            selectedProjectId,
            activeSession?.directory
          )}
        />

        <FloatingSearchModal
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          onSelectSession={(sessionId, messageId) => {
            setActivePane('main')
            markSessionRead(sessionId)
            if (messageId) {
              setTargetMessageId(messageId)
            }
            selectSession(sessionId)
          }}
          sessions={sessions}
          projects={projects}
          initialSelectedProjectId={selectedProjectId}
          unreadSessionIds={unreadSessionIds}
          busySessionIds={effectiveBusySessionIds}
          swarmWorkerSessions={searchableSwarmWorkerSessions}
          onSelectSwarmWorker={(workerSession) => {
            const meta = (workerSession.metadata as Record<string, unknown> | undefined) || {}
            const owningMainId =
              (typeof meta.parentSessionId === 'string' && meta.parentSessionId) ||
              swarm.swarmList.find((item) => item.swarmId === meta.swarmId)?.coordinatorSessionId ||
              undefined
            const swarmInfo = swarm.swarmList.find((item) => item.swarmId === meta.swarmId)
            const owningMainTitle =
              (owningMainId ? sessions.find((s) => s.id === owningMainId)?.title : undefined) ||
              swarmInfo?.title
            if (!isAntigravitySidePanelMode) {
              updatePreferences({ antigravitySidePanelMode: true })
            }
            setActivePane('side')
            void rightSidePanel.openExternalSessionTab(workerSession.id, {
              title: workerSession.title || workerSession.id,
              parentSessionId: owningMainId,
              parentTitle: owningMainTitle,
              swarmTitle: swarmInfo?.title,
              directory: workerSession.directory,
              swarmId: typeof meta.swarmId === 'string' ? meta.swarmId : undefined,
              memberName: typeof meta.swarmMember === 'string' ? meta.swarmMember : undefined,
            })
          }}
        />

        {isSessionBoardOpen && <FloatingSessionBoardModal
          onClose={() => setIsSessionBoardOpen(false)}
          sessions={sessions}
          projects={projects}
          initialSelectedProjectId={selectedProjectId}
          activeSessionId={activeSessionId}
          unreadSessionIds={unreadSessionIds}
          busySessionIds={effectiveBusySessionIds}
          onSelectSession={(id) => { markSessionRead(id); handleSelectSessionWithHistory(id) }}
          onNewSession={handleNewSession}
          onUpdateSessionTitle={(sessionId, newTitle) => updateSession(sessionId, { title: newTitle })}
        />}

        <ScheduledTasksModal
          isOpen={isScheduledTasksOpen}
          onClose={() => setIsScheduledTasksOpen(false)}
          projects={projects}
          onRunTaskNow={handleRunScheduledTaskNow}
        />

        <BackgroundTasksModal
          isOpen={isBackgroundTasksOpen}
          onClose={() => setIsBackgroundTasksOpen(false)}
          activeSessionId={activeSessionId}
          activeSessionTitle={activeSession?.title}
          messages={messages}
          onAbortSession={async () => {
            await abort()
          }}
          onSendInput={async (input) => {
            await handleSendPrompt(input, {})
          }}
        />

        <SubagentTopologyInspector
          isOpen={isSubagentTopologyOpen}
          onClose={() => setIsSubagentTopologyOpen(false)}
          messages={messages}
          activeSession={activeSession}
          childSessions={sessions.filter((s) => s.parentID === activeSessionId)}
        />

        <FloatingModelRouter
          isOpen={isModelRouterOpen}
          initialTab={modelRouterTab}
          onClose={() => setIsModelRouterOpen(false)}
        />

        <DiffSidebarDrawer />

        {toastMessage && (
          <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-3 py-2 bg-[#16181f]/95 border border-[#2d323e] text-zinc-100 text-xs rounded-xl shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2">
            {toastMessage.includes('成功') ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 stroke-[2.5]" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-sky-400" />
            )}
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </DiffDrawerProvider>
  )
}
