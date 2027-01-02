import { useState, useEffect, useCallback, useRef } from 'react'
import { Loader2, Minimize2, Archive, ArchiveRestore } from 'lucide-react'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { OpencodeUpdateBanner } from './components/layout/OpencodeUpdateBanner'
import { BackendModeBanner } from './components/layout/BackendModeBanner'
import { AppModalHost } from './components/layout/AppModalHost'
import { ChatTimeline } from './components/chat/ChatTimeline'
import { PromptInput, type DraftInjection } from './components/chat/PromptInput'
import { SessionRevertDock } from './components/chat/SessionRevertDock'
import { SideQuestionCard } from './components/chat/SideQuestionCard'
import { RightSidePanel } from './components/chat/RightSidePanel'
import { SwarmSidePanelView } from './components/swarm/SwarmSidePanelView'
import { DiffDrawerProvider } from './components/diff/DiffDrawerContext'
import { useBackendMode } from './hooks/useBackendMode'
import { useSessions, DRAFT_SESSION_ID } from './hooks/useSessions'
import { useChatStream } from './hooks/useChatStream'
import { usePromptQueue } from './hooks/usePromptQueue'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useScheduledTasksRunner } from './hooks/useScheduledTasksRunner'
import { useSideQuestion } from './hooks/useSideQuestion'
import { usePermissionRequests } from './hooks/usePermissionRequests'
import { useRightSidePanel } from './hooks/useRightSidePanel'
import { useSwarm } from './hooks/useSwarm'
import { useSessionPresence } from './hooks/useSessionPresence'
import { useSessionHistoryNav } from './hooks/useSessionHistoryNav'
import { useAppModals } from './hooks/useAppModals'
import { useSidePanelActions } from './hooks/useSidePanelActions'
import { api } from './services/api'
import { previewRevert, RevertApiError } from './services/revert-api'
import { dispatchFirstPromptWithNonBlockingHooks } from './utils/session-start-hooks'
import { resolveDraftSessionLaunch, resolveRestoreMessageAction } from './utils/app-helpers'
import { extractDraftFromMessage } from './utils/draft'
import { useI18n } from './utils/i18n'
import { markHumanInitiated, markSessionRead } from './utils/session-unread'
import { getPreferences, usePreferences } from './utils/preferences'
import { pinSessionId } from './utils/pinning'
import { getSidebarViewOptions } from './components/layout/sidebar-view-options'
import { resolveTitlebarColor, syncTitlebarThemeColor } from './utils/theme-color'
import { applyMarkdownThemeToDocument } from './utils/markdown-theme'
import type { BackendMode } from './utils/backend-mode'
import type { Message, PromptAttachment } from './types/opencode'

export default function App() {
  const { prefs, updatePreferences } = usePreferences()
  const { t, lang } = useI18n()
  const isZh = lang === 'zh-CN'

  useEffect(() => {
    syncTitlebarThemeColor(
      resolveTitlebarColor({
        lightTitlebar: prefs.lightTitlebar ?? true,
        translucentUiChrome: prefs.translucentUiChrome,
      })
    )
  }, [prefs.lightTitlebar, prefs.translucentUiChrome])

  useEffect(() => {
    applyMarkdownThemeToDocument(prefs.markdownTheme, document, {
      themeMode: prefs.themeMode === 'light' ? 'light' : 'dark',
    })
  }, [prefs.markdownTheme, prefs.themeMode])

  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    try {
      if (getPreferences().collapseSidebarOnStartup) return false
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

  const toggleHeader = useCallback((force?: boolean) => {
    setIsHeaderVisible((prev) => {
      const next = typeof force === 'boolean' ? force : !prev
      try { localStorage.setItem('opencode_header_visible', String(next)) } catch {}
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
      try { localStorage.setItem('opencode_sidebar_open', String(next)) } catch {}
      return next
    })
  }, [])

  const {
    projects, sessions, unarchiveSession, isArchived, selectedProjectId, setSelectedProjectId,
    activeSessionId, activeSession, openTabIds, searchQuery, setSearchQuery,
    loading: sessionsLoading, groupedSessions, selectSession, startDraftSession,
    closeTab, reopenClosedTab, closeOtherTabs, closeTabsToRight, recentlyClosedTabIds,
    reorderTabs, createNewSession, deleteSession, updateSession, promoteSessionToMain,
    reloadAfterBackendSwitch, refresh,
  } = useSessions()

  const modals = useAppModals({ activeSessionId, sessions })
  const { showToast, setPendingSwitchMode } = modals
  const reloadMessagesRef = useRef<() => void>(() => {})
  const backendModeState = useBackendMode(async () => {
    await reloadAfterBackendSwitch()
    reloadMessagesRef.current()
  })

  const chat = useChatStream(
    activeSessionId,
    updateSession,
    activeSession?.directory,
    activeSession?.revert?.messageID
  )
  const { messages, sendPrompt, abort, revertToMessage, unrevert } = chat
  reloadMessagesRef.current = () => { void chat.reload() }

  const isBusy =
    chat.isSending ||
    chat.isReconcilingIdle ||
    Boolean(chat.autoRecoveryState) ||
    (chat.runKnown && (chat.sessionStatus.type === 'busy' || chat.sessionStatus.type === 'retry'))

  const { unreadSessionIds, effectiveBusySessionIds } = useSessionPresence({
    activeSessionId,
    activeSessionTitle: activeSession?.title,
    sessionStatusType: chat.sessionStatus.type,
    isBusy,
  })

  const handleRequestBackendSwitch = useCallback(
    (target: BackendMode) => {
      if (target === backendModeState.mode || backendModeState.switching) return
      if (effectiveBusySessionIds.length > 0) {
        setPendingSwitchMode(target)
        return
      }
      void backendModeState.switchMode(target)
    },
    [backendModeState, effectiveBusySessionIds.length, setPendingSwitchMode]
  )

  const [activePane, setActivePane] = useState<'main' | 'side'>('main')
  const [draftInjection, setDraftInjection] = useState<DraftInjection | null>(null)
  const [targetMessageId, setTargetMessageId] = useState<string | null>(null)

  const history = useSessionHistoryNav({
    activeSessionId,
    selectSession,
    onSelectMainPane: () => setActivePane('main'),
  })

  const sideQuestion = useSideQuestion(activeSessionId)
  const { migrateDraftSideQuestions } = sideQuestion
  const permissionRequests = usePermissionRequests({ activeSessionId, activeSession, sessions, messages })
  const rightSidePanel = useRightSidePanel({
    activeMainSession: activeSession,
    activeMainSessionId: activeSessionId,
    mainMessages: messages,
    promoteSessionToMain,
    onRefreshSessions: refresh,
  })

  const isAntigravitySidePanelMode = Boolean(prefs.antigravitySidePanelMode)
  const isSwarmEnabled = prefs.enableSwarmMode !== false
  const swarm = useSwarm({
    activeSessionId,
    activeDirectory: activeSession?.directory,
    busySessionIds: effectiveBusySessionIds,
    enabled: isSwarmEnabled,
  })

  const sideActions = useSidePanelActions({
    activeSessionId, activeSession, sessions, messages, isZh,
    isAntigravitySidePanelMode, isSwarmEnabled, updatePreferences, setActivePane,
    rightSidePanel, swarm,
    askSideQuestion: sideQuestion.askSideQuestion,
    promoteSideQuestion: sideQuestion.promoteSideQuestion,
    sideQuestionModel: sideQuestion.sideQuestionModel,
    selectSessionWithHistory: history.handleSelectSessionWithHistory,
    reloadMainMessages: chat.reload,
    refreshSessions: refresh,
    setDraftInjection, setTargetMessageId, showToast,
  })

  const { handleRunScheduledTaskNow } = useScheduledTasksRunner({ createNewSession, onToast: showToast })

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
          text, options, selectedProjectId, projects
        )
        try {
          const newSession = await createNewSession({
            title: sessionTitle,
            directory: projectDirectory,
            agent: options?.agent,
            model: options?.model ? { id: options.model.modelID, providerID: options.model.providerID } : undefined,
          })
          markHumanInitiated(newSession.id)
          if (getSidebarViewOptions().autoPin) pinSessionId(newSession.id)
          migrateDraftSideQuestions(newSession.id)
          migrateDraftQueueRef.current(newSession.id)
          const { sent } = await dispatchFirstPromptWithNonBlockingHooks({
            sessionID: newSession.id, directory: projectDirectory, lastUserInput: text,
            sendOpeningPrompt: () => sendPrompt(text, options, newSession.id),
            injectSynthetic: (sid, msg) => api.seedPromotedMessage(sid, msg),
          })
          return sent
        } catch (err) {
          console.error('[App] Failed to create session or send prompt on first send:', err)
          return false
        }
      }

      if (activeSessionId && isArchived(activeSessionId)) unarchiveSession(activeSessionId)
      markHumanInitiated(activeSessionId)
      if (getSidebarViewOptions().autoPin) pinSessionId(activeSessionId)
      return await sendPrompt(text, options)
    },
    [
      activeSessionId, projects, selectedProjectId, createNewSession,
      sendPrompt, isArchived, unarchiveSession, migrateDraftSideQuestions,
    ]
  )

  const promptQueue = usePromptQueue({
    activeSessionId, isBusy, runKnown: chat.runKnown,
    sessionStatusType: chat.sessionStatus.type, turnEnd: chat.turnEnd,
    onSendPrompt: handleSendPrompt, onAbort: abort,
  })
  migrateDraftQueueRef.current = promptQueue.migrateDraftQueue

  const handleRestoreMessage = useCallback(
    async (msg: Message) => {
      if (!activeSessionId) return
      const draft = extractDraftFromMessage(msg)
      setDraftInjection({ text: draft.text, attachments: draft.attachments, timestamp: Date.now(), focus: true })

      const decision = resolveRestoreMessageAction(messages, activeSession?.revert?.messageID, msg.info.id)
      if (decision.action === 'unrevert') {
        await unrevert()
      } else {
        const restored = await unrevert()
        if (!restored?.ok) return
        const target = messages.find((m) => m.info.id === decision.targetBoundaryId)
        if (!target) return
        try {
          const plan = await previewRevert(activeSessionId, target.info.time.created)
          await revertToMessage(decision.targetBoundaryId, {
            mode: 'both', planId: plan.planId, sessionIds: plan.sessionIds, since: plan.since,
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
      const rolledBackUserMessages = messages.slice(revertIndex).filter((m) => m.info.role === 'user')
      if (rolledBackUserMessages.length > 0) {
        lastAutoInjectedSessionRef.current = key
        const draft = extractDraftFromMessage(rolledBackUserMessages[rolledBackUserMessages.length - 1])
        setDraftInjection({ text: draft.text, attachments: draft.attachments, timestamp: Date.now(), focus: false })
      }
    }
  }, [activeSessionId, activeSession?.revert?.messageID, messages])

  useEffect(() => {
    const preventFileNav = (e: DragEvent) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() }
    const resetWindowScroll = () => { if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0) }
    window.addEventListener('dragover', preventFileNav)
    window.addEventListener('drop', preventFileNav)
    window.addEventListener('scroll', resetWindowScroll, { passive: true })
    try {
      window.focus()
      if (!document.activeElement || document.activeElement === document.body) document.body.focus?.()
      const nav = navigator as unknown as { keyboard?: { lock?: (keys: string[]) => Promise<void> } }
      if (nav.keyboard?.lock) nav.keyboard.lock(['KeyW', 'Tab']).catch(() => {})
    } catch {}
    return () => {
      window.removeEventListener('dragover', preventFileNav)
      window.removeEventListener('drop', preventFileNav)
      window.removeEventListener('scroll', resetWindowScroll)
    }
  }, [])

  const handleDaemonRestored = useCallback(() => {
    showToast('已恢复与 WSL 后端守护进程的连接', 3500)
    refresh()
  }, [refresh, showToast])

  const handleDaemonLost = useCallback(() => {
    showToast('WSL 后端连接中断，正在尝试指数退避重连...', 4000)
  }, [showToast])

  const handleNewSession = useCallback(
    (directory?: string) => {
      if (directory) {
        const matched = projects.find((p) => p.worktree === directory)
        if (matched) setSelectedProjectId(matched.id)
      }
      startDraftSession()
    },
    [projects, setSelectedProjectId, startDraftSession]
  )

  const { isZenMode, toggleZenMode, shortcuts } = useGlobalShortcuts({
    activeSessionId, openTabIds, sessions,
    isSettingsOpen: modals.isSettingsOpen, setIsSettingsOpen: modals.setIsSettingsOpen,
    isMapOpen: modals.isMapOpen, setIsMapOpen: modals.setIsMapOpen, setMapTargetSessionId: modals.setMapTargetSessionId,
    isSearchOpen: modals.isSearchOpen, setIsSearchOpen: modals.setIsSearchOpen,
    isSessionBoardOpen: modals.isSessionBoardOpen, setIsSessionBoardOpen: modals.setIsSessionBoardOpen,
    isFindOpen: modals.isFindOpen, setIsFindOpen: modals.setIsFindOpen,
    isModelRouterOpen: modals.isModelRouterOpen, setIsModelRouterOpen: modals.setIsModelRouterOpen,
    isBackgroundTasksOpen: modals.isBackgroundTasksOpen, setIsBackgroundTasksOpen: modals.setIsBackgroundTasksOpen,
    setIsSubagentTopologyOpen: modals.setIsSubagentTopologyOpen,
    toggleSwarmPanel: isSwarmEnabled ? sideActions.toggleSwarmInRightPanel : undefined,
    handleNewSession, toggleSidebar, toggleHeader,
    toggleRightSidePanel: isAntigravitySidePanelMode ? sideActions.toggleRightSidePanel : undefined,
    toggleMaximizeSidePanel: sideActions.toggleMaximizeSidePanel,
    activePane, closeTab,
    closeSideTab: isAntigravitySidePanelMode ? sideActions.closeSideTab : undefined,
    reopenClosedTab,
    reopenSideClosedTab: isAntigravitySidePanelMode ? sideActions.reopenSideClosedTab : undefined,
    selectNextSideTab: isAntigravitySidePanelMode ? sideActions.selectNextSideTab : undefined,
    selectPrevSideTab: isAntigravitySidePanelMode ? sideActions.selectPrevSideTab : undefined,
    selectSession: history.handleSelectSessionWithHistory,
    handleAddSessionToMap: modals.handleAddSessionToMap,
    handleOpenMapAndLocate: modals.handleOpenMapAndLocate,
    onHistoryBack: history.handleHistoryBack,
    onHistoryForward: history.handleHistoryForward,
  })

  const refreshAsync = async () => { await refresh() }
  const updateTitle = (sid: string, newTitle: string) => updateSession(sid, { title: newTitle })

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
          <div className="contents" onPointerDownCapture={() => setActivePane('main')} onFocusCapture={() => setActivePane('main')}>
            <Sidebar
              isOpen={isSidebarOpen} projects={projects} selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId} groupedSessions={groupedSessions} sessions={sessions}
              activeSessionId={activeSessionId} activeSession={activeSession} messages={messages} todos={chat.todos}
              unreadSessionIds={unreadSessionIds} busySessionIds={effectiveBusySessionIds}
              onSelectSession={history.handleSelectSessionWithHistory} onNewSession={handleNewSession}
              onDeleteSession={(id) => {
                history.removeFromHistory(id)
                deleteSession(id)
                sideQuestion.clearSessionSideQuestions(id)
              }}
              searchQuery={searchQuery} onSearchChange={setSearchQuery}
              onOpenSettings={() => modals.openSettings()}
              onOpenSearch={() => modals.setIsSearchOpen(true)}
              onOpenSessionBoard={() => modals.setIsSessionBoardOpen(true)}
              onOpenScheduledTasks={() => modals.setIsScheduledTasksOpen(true)}
              onOpenBackgroundTasks={() => modals.setIsBackgroundTasksOpen(true)}
              onOpenSubagentTopology={() => modals.setIsSubagentTopologyOpen(true)}
              onToggleSidebar={() => toggleSidebar()}
              canGoBack={history.canGoBack} canGoForward={history.canGoForward}
              onHistoryBack={history.handleHistoryBack} onHistoryForward={history.handleHistoryForward}
              sessionStatus={chat.sessionStatus} runKnown={chat.runKnown}
              onOpenMapAndLocate={modals.handleOpenMapAndLocate} onAddSessionToMap={modals.handleAddSessionToMap}
              onOpenModelRouter={() => modals.openModelRouter('workflow')}
              onOpenRelayHub={() => modals.openModelRouter('relay')}
              onGetSessionJson={activeSessionId ? () => api.getAllMessagesRaw(activeSessionId) : undefined}
              onToggleZenMode={() => toggleZenMode(true)} onOpenFind={() => modals.setIsFindOpen(true)}
              isHeaderVisible={isHeaderVisible} onToggleHeader={toggleHeader}
              onOpenColorTheme={() => modals.setIsColorThemeOpen(true)}
              onDaemonRestored={handleDaemonRestored} onDaemonLost={handleDaemonLost}
              onUpdateSessionTitle={updateTitle} onShowInMap={modals.handleAddSessionToMap}
              backendMode={backendModeState.mode} backendSwitching={backendModeState.switching}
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
          } transition-colors duration-300 ${isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'} ${
            isAntigravitySidePanelMode && rightSidePanel.isOpen && activePane === 'main'
              ? 'shadow-[inset_0_2px_0_rgba(56,189,248,0.45)]'
              : ''
          }`}
          onClick={() => { if (activeSessionId) markSessionRead(activeSessionId) }}
        >
          <BackendModeBanner
            switchError={backendModeState.switchError}
            isZh={isZh}
            onDismissError={backendModeState.clearSwitchError}
          />
          <OpencodeUpdateBanner isZh={isZh} />
          {!isZenMode && isHeaderVisible && (
            <Header
              projects={projects} sessions={sessions} openTabIds={openTabIds} activeSessionId={activeSessionId}
              unreadSessionIds={unreadSessionIds} busySessionIds={effectiveBusySessionIds}
              onSelectTab={history.handleSelectSessionWithHistory} onCloseTab={closeTab}
              onCloseOtherTabs={closeOtherTabs} onCloseTabsToRight={closeTabsToRight}
              onReopenClosedTab={reopenClosedTab} canReopenClosedTab={recentlyClosedTabIds.length > 0}
              onNewSession={handleNewSession} onToggleMap={() => modals.setIsMapOpen((prev) => !prev)}
              onUpdateSessionTitle={updateTitle} onShowInMap={modals.handleAddSessionToMap}
              onReorderTabs={reorderTabs} showRightPanelToggle={isAntigravitySidePanelMode}
              isRightPanelOpen={rightSidePanel.isOpen}
              rightPanelCount={rightSidePanel.sideQuestionCountForCurrentMain}
              onToggleRightPanel={sideActions.toggleRightSidePanel}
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
                messages={messages} sessionStatus={chat.sessionStatus} runKnown={chat.runKnown}
                error={chat.error} autoRecoveryState={chat.autoRecoveryState} isErrorTerminal={chat.isErrorTerminal}
                onRetry={chat.retry} onPromptSuggestion={(text) => sendPrompt(text)} isZenMode={isZenMode}
                activeSession={activeSession} onRevertToMessage={revertToMessage} onUnrevert={unrevert}
                onDraftInject={(draft) => setDraftInjection(draft)} isReverting={chat.reverting}
                targetMessageId={targetMessageId} onTargetMessageScrolled={() => setTargetMessageId(null)}
                isFindOpen={modals.isFindOpen} onCloseFind={() => modals.setIsFindOpen(false)}
                messagesLoading={chat.loading || sessionsLoading} projects={projects}
                selectedProjectId={selectedProjectId} onSelectProject={setSelectedProjectId}
                onNewProject={refreshAsync} paneScope="main" isActivePane={activePane === 'main'}
                onAskSideQuestion={isAntigravitySidePanelMode ? sideActions.handleAskSideQuestionFromSelection : undefined}
              />

              <div
                className={
                  isZenMode
                    ? 'fixed bottom-4 left-1/2 -translate-x-1/2 max-w-3xl w-[calc(100%-2rem)] z-40 flex flex-col gap-2 pointer-events-none'
                    : 'flex flex-col shrink-0'
                }
              >
                {!isAntigravitySidePanelMode && sideQuestion.isCardOpen && sideQuestion.currentSideQuestion && (
                  <div className={isZenMode ? 'pointer-events-auto' : 'mx-auto w-full px-4 sm:px-6 lg:px-8 pb-2 max-w-4xl xl:max-w-5xl'}>
                    <SideQuestionCard
                      data={sideQuestion.currentSideQuestion} currentIndex={sideQuestion.currentIndex}
                      totalCount={sideQuestion.totalCount} onPrev={sideQuestion.goToPrev} onNext={sideQuestion.goToNext}
                      onClose={sideQuestion.closeCard} onDelete={() => sideQuestion.deleteSideQuestion()}
                      onShowOrigin={sideActions.handleShowSideQuestionOrigin}
                      onPromote={sideActions.handlePromoteSideQuestion}
                      isPromoting={sideQuestion.promotingId === sideQuestion.currentSideQuestion.id}
                      isZenMode={isZenMode} selectedModel={sideQuestion.sideQuestionModel}
                      onSelectModel={sideQuestion.setSideQuestionModel} providers={sideQuestion.providers}
                    />
                  </div>
                )}

                <div className={isZenMode ? 'pointer-events-auto' : ''}>
                  <SessionRevertDock
                    activeSession={activeSession} messages={messages}
                    onRestoreMessage={handleRestoreMessage} isRestoring={chat.reverting}
                  />
                </div>

                <div className={isZenMode ? 'pointer-events-auto' : ''}>
                  <PromptInput
                    activeSessionId={activeSessionId} activeSession={activeSession} messages={messages}
                    onSend={handleSendPrompt} onSideQuestion={sideActions.handleSideQuestion}
                    sideQuestionCount={isAntigravitySidePanelMode ? rightSidePanel.sideQuestionCountForCurrentMain : sideQuestion.totalCount}
                    onToggleSideQuestion={isAntigravitySidePanelMode ? sideActions.toggleRightSidePanel : sideQuestion.toggleCard}
                    showSwarmButton={isSwarmEnabled}
                    isSwarmPanelOpen={rightSidePanel.isOpen && rightSidePanel.viewMode === 'swarm'}
                    isActiveSwarm={swarm.isActiveSwarm} swarmActiveCount={swarm.activeCount} swarmWorkingCount={swarm.workingCount}
                    onOpenSwarmPanel={sideActions.openSwarmInRightPanel} onToggleSwarmPanel={sideActions.toggleSwarmInRightPanel}
                    showSubagentButton isSidePanelOpen={rightSidePanel.isOpen} onToggleSidePanel={sideActions.toggleSubagentPanel}
                    onAbort={abort} isBusy={isBusy || promptQueue.isDispatchingQueue} runKnown={chat.runKnown}
                    queuedMessages={promptQueue.queuedMessages} isQueuePaused={promptQueue.isQueuePaused}
                    onEnqueue={promptQueue.enqueue} onSendQueuedNow={promptQueue.sendQueuedNow}
                    onEditQueued={promptQueue.editQueued} onDeleteQueued={promptQueue.removeQueued}
                    queueEditRequest={promptQueue.queueEditRequest} isZenMode={isZenMode} draftInjection={draftInjection}
                    projects={projects} selectedProjectId={selectedProjectId} onSelectProject={setSelectedProjectId}
                    onNewProject={refreshAsync} sessions={sessions} todos={chat.todos}
                    onSelectModel={(model) => {
                      if (activeSessionId && activeSessionId !== DRAFT_SESSION_ID) {
                        updateSession(activeSessionId, { model: { id: model.modelID, providerID: model.providerID } })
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
            isOpen={rightSidePanel.isOpen} isMaximized={rightSidePanel.isMaximized}
            panelWidth={rightSidePanel.panelWidth} viewMode={rightSidePanel.viewMode}
            isActivePane={activePane === 'side'} onActivatePane={() => setActivePane('side')}
            openTabIds={rightSidePanel.openTabIds} activeSideSessionId={rightSidePanel.activeSideSessionId}
            activeThread={rightSidePanel.activeThread} activeSideSession={rightSidePanel.activeSideSession}
            threads={rightSidePanel.threads} busySessionIds={effectiveBusySessionIds}
            promotingSessionId={rightSidePanel.promotingSessionId} canReopenClosedTab={rightSidePanel.canReopenClosedTab}
            activeMainSession={activeSession} projects={projects} sessions={sessions}
            overviewSections={rightSidePanel.getOverviewSections()}
            sideMessages={rightSidePanel.sideMessages} sideSessionStatus={rightSidePanel.sideSessionStatus}
            sideRunKnown={rightSidePanel.sideRunKnown} sideMessagesLoading={rightSidePanel.sideMessagesLoading}
            sideError={rightSidePanel.sideError} sideAutoRecoveryState={rightSidePanel.sideAutoRecoveryState}
            sideIsErrorTerminal={rightSidePanel.sideIsErrorTerminal} sideIsSending={rightSidePanel.sideIsSending}
            sideIsReconcilingIdle={rightSidePanel.sideIsReconcilingIdle} sideReverting={rightSidePanel.sideReverting}
            onToggleMaximize={() => rightSidePanel.toggleMaximize()} onResizeWidth={rightSidePanel.setPanelWidth}
            onSetViewMode={rightSidePanel.setViewMode} onSelectTab={rightSidePanel.selectTab}
            onCloseTab={rightSidePanel.closeTab} onCloseOtherTabs={rightSidePanel.closeOtherTabs}
            onCloseTabsToRight={rightSidePanel.closeTabsToRight} onReopenClosedTab={rightSidePanel.reopenClosedTab}
            onReorderTabs={rightSidePanel.reorderTabs}
            maximizeShortcutLabel={shortcuts.maximizeSidePanel?.label || 'Ctrl+Shift+M'}
            onRenameThread={rightSidePanel.renameThread}
            onAskNewSideQuestion={async (question, anchorOverride) => {
              await rightSidePanel.askSideQuestionInPanel(question, { anchorOverride })
            }}
            onSendFollowUp={rightSidePanel.sendFollowUpInSidePanel}
            onAbort={rightSidePanel.abortSideStream} onRetry={rightSidePanel.retrySideStream}
            onRevertToMessage={rightSidePanel.revertSideToMessage} onUnrevert={rightSidePanel.unrevertSide}
            onUpdateSideSession={rightSidePanel.updateActiveSideSession}
            onPromoteThread={sideActions.handlePromoteSidePanelThread} onDeleteThread={rightSidePanel.deleteThread}
            onShowOrigin={sideActions.handleShowSideQuestionOrigin}
            onSendToMainDraft={sideActions.handleSendSideQuestionToMainDraft}
            onInjectToMainContext={sideActions.handleInjectSideQuestionToMainContext}
            draftRequest={sideActions.sidePanelDraftRequest}
            showSwarmTab={isSwarmEnabled} isSwarmLive={swarm.isActiveSwarm}
            swarmWorkingCount={swarm.workingCount} swarmActiveCount={swarm.activeCount}
            swarmNode={
              isSwarmEnabled ? (
                <SwarmSidePanelView
                  swarmState={swarm.swarmState} swarmList={swarm.swarmList}
                  selectedSwarmId={swarm.selectedSwarmId} onSelectSwarmId={swarm.setSelectedSwarmId}
                  effectiveMembers={swarm.effectiveMembers} workingCount={swarm.workingCount} activeCount={swarm.activeCount}
                  loading={swarm.loading} error={swarm.error} providers={sideQuestion.providers}
                  activeSessionId={activeSessionId} onRefresh={() => swarm.refreshSwarm()}
                  onStartSwarm={swarm.startSwarm} onPostBoard={swarm.postToBoard} onAddWorker={swarm.addWorker}
                  onSwitchModel={swarm.switchWorkerModel} onStopWorker={swarm.stopWorker}
                  onKillWorker={swarm.killWorker} onNudgeWorker={swarm.nudgeWorker}
                  onInsertSlashSwarm={sideActions.handleInsertSlashSwarm} openSideTabIds={rightSidePanel.openTabIds}
                  onJumpToMainSession={sideActions.handleJumpToMainSession}
                  onInspectWorker={sideActions.handleInspectSwarmWorker}
                />
              ) : undefined
            }
          />
        )}

        <AppModalHost
          isZh={isZh}
          modals={modals}
          backend={backendModeState}
          permissions={permissionRequests}
          sessionContext={{
            sessions, projects, selectedProjectId, activeSessionId, activeSession,
            messages, unreadSessionIds, effectiveBusySessionIds,
            searchableSwarmWorkerSessions: sideActions.searchableSwarmWorkerSessions,
          }}
          actions={{
            onSelectSession: history.handleSelectSessionWithHistory,
            onSelectSessionAtMessage: (sessionId, messageId) => {
              if (messageId) setTargetMessageId(messageId)
              history.handleSelectSessionWithHistory(sessionId)
            },
            onSelectSwarmWorker: sideActions.handleSelectSwarmWorker,
            onNewSession: handleNewSession,
            onUpdateSessionTitle: updateTitle,
            onRunScheduledTaskNow: handleRunScheduledTaskNow,
            onAbortSession: async () => { await abort() },
            onSendInput: async (input) => { await handleSendPrompt(input, {}) },
          }}
        />
      </div>
    </DiffDrawerProvider>
  )
}
