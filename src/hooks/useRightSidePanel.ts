import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../services/api'
import { sseManager } from '../services/sse'
import type { Message, PromptAttachment, SendPromptOptions, Session } from '../types/opencode'
import { useChatStream } from './useChatStream'
import type { DropPosition } from '../utils/tab-reorder'
import {
  beginInFlightSideQuestionFork,
  buildAntigravitySideQuestionSystemPrompt,
  buildSideQuestionSessionTitle,
  buildSideQuestionTabTitle,
  endInFlightSideQuestionFork,
  extractSideQuestionAnchor,
  isUnpromotedSideQuestionSession,
  markKnownSideQuestionSession,
  promoteSideQuestionInPlaceFlow,
  unmarkKnownSideQuestionSession,
} from '../utils/side-question-helpers'
import {
  buildPromotedSwarmWorkerTitle,
  buildSwarmWorkerDisplayTitle,
  isSwarmWorkerSession,
} from '../utils/swarm-helpers'
import {
  buildRightPanelNavItems,
  clampSidePanelWidth,
  closeOtherTabsInSidePanel,
  closeTabInSidePanel,
  closeTabsToRightInSidePanel,
  countSideQuestionsForMain,
  GLOBAL_RIGHT_PANEL_BUCKET,
  loadSidePanelState,
  loadSidePanelThreads,
  mergeDaemonThreads,
  openSwarmInSidePanel,
  openTabInSidePanel,
  renameThreadRecord,
  reopenClosedTabInSidePanel,
  reorderSidePanelTabs,
  saveSidePanelState,
  saveSidePanelThreads,
  scrubSessionFromSidePanel,
  selectOverviewThreads,
  SWARM_PINNED_TAB_ID,
  type SidePanelState,
  type SidePanelViewMode,
  type SideQuestionThreadRecord,
  upsertThreadRecord,
} from '../utils/side-panel-tabs'
import { getNextTabId, getPrevTabId, getTabIdByIndex } from '../utils/tab-navigation'

export interface UseRightSidePanelParams {
  activeMainSession: Session | null
  activeMainSessionId: string | null
  mainMessages: Message[]
  promoteSessionToMain: (promoted: Session) => void
  onRefreshSessions?: () => Promise<void> | void
}

export function useRightSidePanel({
  activeMainSession,
  activeMainSessionId,
  mainMessages,
  promoteSessionToMain,
  onRefreshSessions,
}: UseRightSidePanelParams) {
  const [threads, setThreads] = useState<SideQuestionThreadRecord[]>(loadSidePanelThreads)
  const [panelState, setPanelState] = useState<SidePanelState>(loadSidePanelState)
  const [sideSessionsCache, setSideSessionsCache] = useState<Record<string, Session>>({})
  const [promotingSessionId, setPromotingSessionId] = useState<string | null>(null)
  const promotingRef = useRef<string | null>(null)

  const threadsRef = useRef(threads)
  const panelStateRef = useRef(panelState)

  useEffect(() => {
    threadsRef.current = threads
    saveSidePanelThreads(threads)
  }, [threads])

  useEffect(() => {
    panelStateRef.current = panelState
    saveSidePanelState(panelState)
  }, [panelState])

  // Sync daemon Side Question metadata on refresh, session update, and deletion
  useEffect(() => {
    const handleDaemonRefresh = (e: Event) => {
      const rawSessions = (e as CustomEvent<Session[]>).detail
      if (!Array.isArray(rawSessions)) return
      const validSideIds = new Set<string>()
      const cachePatch: Record<string, Session> = {}

      for (const s of rawSessions) {
        if (isUnpromotedSideQuestionSession(s)) {
          validSideIds.add(s.id)
          cachePatch[s.id] = s
          markKnownSideQuestionSession(s.id)
        } else if (isSwarmWorkerSession(s)) {
          cachePatch[s.id] = s
        }
      }

      if (Object.keys(cachePatch).length > 0) {
        setSideSessionsCache((prev) => ({ ...prev, ...cachePatch }))
      }
      setThreads((prev) => mergeDaemonThreads(prev, rawSessions))
    }

    const handleSessionUpdated = (e: Event) => {
      const s = (e as CustomEvent<Session>).detail
      if (!s || !s.id) return

      if (isUnpromotedSideQuestionSession(s)) {
        markKnownSideQuestionSession(s.id)
        setSideSessionsCache((prev) => ({ ...prev, [s.id]: { ...prev[s.id], ...s } }))
        setThreads((prev) => {
          const existing = prev.find((t) => t.sessionId === s.id)
          if (!existing) {
            return upsertThreadRecord(prev, {
              sessionId: s.id,
              parentSessionId: s.metadata?.parentSessionId || '__draft__',
              parentTitle: s.metadata?.parentTitle,
              anchorMessageId: s.metadata?.anchorMessageId,
              anchorMessagePreview: s.metadata?.anchorMessagePreview,
              title: buildSideQuestionTabTitle(s.title),
              directory: s.directory,
              createdAt: s.time?.created || Date.now(),
              updatedAt: s.time?.updated || Date.now(),
            })
          }
          return prev.map((t) =>
            t.sessionId === s.id
              ? {
                  ...t,
                  title: buildSideQuestionTabTitle(s.title, t.title),
                  updatedAt: s.time?.updated || t.updatedAt,
                }
              : t
          )
        })
      } else if (isSwarmWorkerSession(s)) {
        setSideSessionsCache((prev) => ({ ...prev, [s.id]: { ...prev[s.id], ...s } }))
      } else if (s.metadata?.sideQuestion === false || s.metadata?.swarmPromoted === true) {
        // Session was promoted (possibly in another window) -> clean from panel
        unmarkKnownSideQuestionSession(s.id)
        const scrubbed = scrubSessionFromSidePanel(threadsRef.current, panelStateRef.current, s.id)
        setThreads(scrubbed.threads)
        setPanelState(scrubbed.state)
      }
    }

    const unsubDeleted = sseManager.on('session.deleted', (data: { id?: string; sessionID?: string }) => {
      const targetId = data.id || data.sessionID
      if (!targetId) return
      unmarkKnownSideQuestionSession(targetId)
      const scrubbed = scrubSessionFromSidePanel(threadsRef.current, panelStateRef.current, targetId)
      setThreads(scrubbed.threads)
      setPanelState(scrubbed.state)
    })

    window.addEventListener('opencode:daemon-sessions-refreshed', handleDaemonRefresh)
    window.addEventListener('opencode:session-updated-raw', handleSessionUpdated)

    return () => {
      window.removeEventListener('opencode:daemon-sessions-refreshed', handleDaemonRefresh)
      window.removeEventListener('opencode:session-updated-raw', handleSessionUpdated)
      unsubDeleted()
    }
  }, [])

  // Q2=A: Right Side Panel uses a global tab strip across main conversations
  const tabBucketKey = GLOBAL_RIGHT_PANEL_BUCKET

  // Keep only open tabs that still belong to known Right Side Panel threads
  const openTabIds = useMemo(() => {
    const rawOpenTabIds = panelState.openTabIdsByParent[tabBucketKey] || []
    const knownSet = new Set(threads.map((t) => t.sessionId))
    return rawOpenTabIds.filter((id) => knownSet.has(id))
  }, [panelState.openTabIdsByParent, tabBucketKey, threads])

  const activeSideSessionId = useMemo(() => {
    const candidate = panelState.activeTabIdByParent[tabBucketKey]
    if (candidate && openTabIds.includes(candidate)) return candidate
    return openTabIds.length > 0 ? openTabIds[openTabIds.length - 1] : null
  }, [panelState.activeTabIdByParent, tabBucketKey, openTabIds])

  const viewMode: SidePanelViewMode = useMemo(() => {
    const stored = panelState.viewModeByParent[tabBucketKey]
    if (stored === 'swarm') return 'swarm'
    if (!activeSideSessionId) return 'overview'
    return stored || 'chat'
  }, [activeSideSessionId, panelState.viewModeByParent, tabBucketKey])

  const activeThread = useMemo(
    () => (activeSideSessionId ? threads.find((t) => t.sessionId === activeSideSessionId) || null : null),
    [threads, activeSideSessionId]
  )

  // Lazily hydrate active right-panel session metadata from daemon if absent from cache
  useEffect(() => {
    if (!panelState.isOpen || !activeSideSessionId) return
    if (sideSessionsCache[activeSideSessionId]?.model?.id) return
    let mounted = true
    void api
      .getSession(activeSideSessionId)
      .then((fetched) => {
        if (!mounted || !fetched?.id) return
        setSideSessionsCache((prev) => ({ ...prev, [fetched.id]: fetched }))
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [panelState.isOpen, activeSideSessionId, sideSessionsCache])

  const activeSideSession = useMemo<Session | null>(() => {
    if (!activeSideSessionId) return null
    if (sideSessionsCache[activeSideSessionId]) return sideSessionsCache[activeSideSessionId]
    if (activeThread) {
      return {
        id: activeThread.sessionId,
        slug: activeThread.sessionId,
        projectID: activeMainSession?.projectID || 'global',
        directory: activeThread.directory || activeMainSession?.directory || '',
        title: buildSideQuestionSessionTitle(activeThread.title),
        agent: 'build',
        model: activeMainSession?.model || { id: '', providerID: '' },
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        cost: 0,
        time: { created: activeThread.createdAt, updated: activeThread.updatedAt },
        metadata: {
          sideQuestion: true,
          parentSessionId: activeThread.parentSessionId,
          parentTitle: activeThread.parentTitle,
          anchorMessageId: activeThread.anchorMessageId,
          anchorMessagePreview: activeThread.anchorMessagePreview,
        },
      }
    }
    return null
  }, [activeSideSessionId, sideSessionsCache, activeThread, activeMainSession])

  const handleSideSessionUpdate = useCallback((sessionId: string, patch: Partial<Session>) => {
    if (!sessionId) return
    setSideSessionsCache((prev) => {
      const existing = prev[sessionId]
      if (!existing) return prev
      return {
        ...prev,
        [sessionId]: { ...existing, ...patch },
      }
    })
  }, [])

  const {
    messages: sideMessages,
    sessionStatus: sideSessionStatus,
    runKnown: sideRunKnown,
    loading: sideMessagesLoading,
    error: sideError,
    autoRecoveryState: sideAutoRecoveryState,
    isErrorTerminal: sideIsErrorTerminal,
    isSending: sideIsSending,
    isReconcilingIdle: sideIsReconcilingIdle,
    sendPrompt: sendSideStreamPrompt,
    abort: abortSideStream,
    retry: retrySideStream,
    revertToMessage: revertSideToMessage,
    unrevert: unrevertSide,
    reverting: sideReverting,
    reload: reloadSideMessages,
  } = useChatStream(
    panelState.isOpen && viewMode === 'chat' ? activeSideSessionId : null,
    handleSideSessionUpdate,
    activeSideSession?.directory || activeMainSession?.directory,
    activeSideSession?.revert?.messageID
  )

  const togglePanel = useCallback((force?: boolean) => {
    setPanelState((prev) => {
      const nextOpen = typeof force === 'boolean' ? force : !prev.isOpen
      return {
        ...prev,
        isOpen: nextOpen,
        isMaximized: nextOpen ? prev.isMaximized : false,
      }
    })
  }, [])

  const toggleMaximize = useCallback((force?: boolean) => {
    setPanelState((prev) => ({
      ...prev,
      isMaximized: typeof force === 'boolean' ? force : !prev.isMaximized,
    }))
  }, [])

  const setPanelWidth = useCallback((width: number) => {
    const clamped = clampSidePanelWidth(width)
    setPanelState((prev) => (prev.panelWidth === clamped ? prev : { ...prev, panelWidth: clamped }))
  }, [])

  const setViewMode = useCallback(
    (mode: SidePanelViewMode) => {
      setPanelState((prev) => ({
        ...prev,
        isOpen: true,
        viewModeByParent: {
          ...prev.viewModeByParent,
          [tabBucketKey]: mode,
        },
      }))
    },
    [tabBucketKey]
  )

  const openSwarmView = useCallback(() => {
    setPanelState((prev) => openSwarmInSidePanel(prev, tabBucketKey, true))
  }, [tabBucketKey])

  const selectTab = useCallback(
    (sessionId: string) => {
      setPanelState((prev) => openTabInSidePanel(prev, tabBucketKey, sessionId, true))
    },
    [tabBucketKey]
  )

  const closeTab = useCallback(
    (sessionId: string, options?: { collapseIfEmpty?: boolean; hasSwarmTab?: boolean }) => {
      setPanelState((prev) => closeTabInSidePanel(prev, tabBucketKey, sessionId, options))
    },
    [tabBucketKey]
  )

  const closeOtherTabs = useCallback(
    (keepId: string) => {
      setPanelState((prev) => closeOtherTabsInSidePanel(prev, tabBucketKey, keepId))
    },
    [tabBucketKey]
  )

  const closeTabsToRight = useCallback(
    (targetId: string) => {
      setPanelState((prev) => closeTabsToRightInSidePanel(prev, tabBucketKey, targetId))
    },
    [tabBucketKey]
  )

  const reopenClosedTab = useCallback((): boolean => {
    const hasClosed = (panelStateRef.current.closedTabIdsByParent[tabBucketKey] || []).length > 0
    if (!hasClosed) return false
    setPanelState((prev) => reopenClosedTabInSidePanel(prev, tabBucketKey, threadsRef.current))
    return true
  }, [tabBucketKey])

  const reorderTabs = useCallback(
    (sourceId: string, targetId: string, position: DropPosition) => {
      setPanelState((prev) => reorderSidePanelTabs(prev, tabBucketKey, sourceId, targetId, position))
    },
    [tabBucketKey]
  )

  const selectNavTarget = useCallback(
    (targetId: string | null): boolean => {
      if (!targetId) return false
      if (targetId === SWARM_PINNED_TAB_ID) {
        openSwarmView()
        return true
      }
      selectTab(targetId)
      return true
    },
    [openSwarmView, selectTab]
  )

  const selectNextTab = useCallback(
    (showSwarmTab: boolean): boolean => {
      const items = buildRightPanelNavItems({ showSwarmTab, openTabIds })
      const currentId = viewMode === 'swarm' && showSwarmTab ? SWARM_PINNED_TAB_ID : activeSideSessionId
      return selectNavTarget(getNextTabId(items, currentId))
    },
    [openTabIds, viewMode, activeSideSessionId, selectNavTarget]
  )

  const selectPrevTab = useCallback(
    (showSwarmTab: boolean): boolean => {
      const items = buildRightPanelNavItems({ showSwarmTab, openTabIds })
      const currentId = viewMode === 'swarm' && showSwarmTab ? SWARM_PINNED_TAB_ID : activeSideSessionId
      return selectNavTarget(getPrevTabId(items, currentId))
    },
    [openTabIds, viewMode, activeSideSessionId, selectNavTarget]
  )

  const selectTabByIndex = useCallback(
    (index1Based: number, showSwarmTab: boolean): boolean => {
      const items = buildRightPanelNavItems({ showSwarmTab, openTabIds })
      return selectNavTarget(getTabIdByIndex(items, index1Based))
    },
    [openTabIds, selectNavTarget]
  )

  const renameThread = useCallback(async (sessionId: string, newTitle: string) => {
    const trimmed = newTitle.trim()
    if (!trimmed) return
    setThreads((prev) => renameThreadRecord(prev, sessionId, trimmed))
    try {
      const updated = await api.updateSession(sessionId, {
        title: buildSideQuestionSessionTitle(trimmed),
      })
      setSideSessionsCache((prev) => ({ ...prev, [sessionId]: updated }))
    } catch (err) {
      console.warn('[useRightSidePanel] Failed to persist renamed Side Question title:', err)
    }
  }, [])

  const askSideQuestionInPanel = useCallback(
    async (
      question: string,
      options?: {
        attachments?: PromptAttachment[]
        model?: { providerID: string; modelID: string }
        agent?: string
        anchorOverride?: { anchorMessageId?: string; anchorMessagePreview?: string }
      }
    ): Promise<Session | null> => {
      const trimmed = question.trim()
      if (!trimmed && (!options?.attachments || options.attachments.length === 0)) return null

      const targetDir = activeMainSession?.directory || '/home/developer/projects/APISpace'
      const parentId = activeMainSessionId && activeMainSessionId !== '__draft__' ? activeMainSessionId : '__draft__'
      const parentTitle = activeMainSession?.title
      const anchor = options?.anchorOverride
        ? {
            anchorMessageId: options.anchorOverride.anchorMessageId,
            anchorMessagePreview: options.anchorOverride.anchorMessagePreview,
          }
        : extractSideQuestionAnchor(mainMessages)

      const forkToken = beginInFlightSideQuestionFork(targetDir)
      let forked: Session
      try {
        let shouldForkParent = false
        if (parentId !== '__draft__') {
          if (mainMessages.length > 0) {
            shouldForkParent = true
          } else {
            const parentHistory = await api.getMessages(parentId).catch(() => [])
            shouldForkParent = parentHistory.length > 0
          }
        }

        const initialMetadata = {
          sideQuestion: true,
          parentSessionId: parentId,
          parentTitle,
          anchorMessageId: anchor.anchorMessageId,
          anchorMessagePreview: anchor.anchorMessagePreview,
        }

        if (shouldForkParent) {
          forked = await api.forkSession(parentId, { directory: targetDir })
        } else {
          forked = await api.createSession({
            title: buildSideQuestionSessionTitle(trimmed || 'Side Question'),
            agent: options?.agent || 'build',
            directory: targetDir,
            model: activeMainSession?.model?.id
              ? {
                  id: activeMainSession.model.id,
                  providerID: activeMainSession.model.providerID,
                }
              : undefined,
            metadata: initialMetadata,
          })
        }

        markKnownSideQuestionSession(forked.id)
        try {
          window.dispatchEvent(
            new CustomEvent('opencode:side-question-registered', { detail: { sessionId: forked.id } })
          )
        } catch {}

        const daemonTitle = buildSideQuestionSessionTitle(trimmed || 'Side Question')
        const patched = await api
          .updateSession(forked.id, {
            title: daemonTitle,
            directory: targetDir,
            metadata: initialMetadata,
          })
          .catch(() => ({
            ...forked,
            title: daemonTitle,
            metadata: initialMetadata,
          }))

        const targetAgent = options?.agent || 'build'
        const targetModel =
          options?.model && options.model.modelID
            ? options.model
            : activeMainSession?.model?.id && activeMainSession.model.providerID
            ? { providerID: activeMainSession.model.providerID, modelID: activeMainSession.model.id }
            : undefined

        await api.switchSessionAgent(forked.id, targetAgent).catch(() => {})
        if (targetModel) {
          await api
            .switchSessionModel(forked.id, {
              id: targetModel.modelID,
              providerID: targetModel.providerID,
            })
            .catch(() => {})
        }

        const record: SideQuestionThreadRecord = {
          sessionId: forked.id,
          parentSessionId: parentId,
          parentTitle,
          anchorMessageId: anchor.anchorMessageId,
          anchorMessagePreview: anchor.anchorMessagePreview,
          title: buildSideQuestionTabTitle(trimmed || 'Side Question'),
          directory: patched.directory || targetDir,
          createdAt: patched.time?.created || Date.now(),
          updatedAt: Date.now(),
        }

        setSideSessionsCache((prev) => ({
          ...prev,
          [forked.id]: {
            ...patched,
            agent: targetAgent,
            model: targetModel
              ? { id: targetModel.modelID, providerID: targetModel.providerID }
              : patched.model,
            metadata: initialMetadata,
          },
        }))
        setThreads((prev) => upsertThreadRecord(prev, record))
        setPanelState((prev) => openTabInSidePanel(prev, tabBucketKey, forked.id, true))

        const systemNotice = buildAntigravitySideQuestionSystemPrompt({
          parentSessionId: parentId,
          parentTitle,
          anchorMessagePreview: anchor.anchorMessagePreview,
        })

        await api.sendPrompt(forked.id, trimmed, {
          agent: targetAgent,
          model: targetModel,
          attachments: options?.attachments,
          system: systemNotice,
        })

        return patched
      } finally {
        endInFlightSideQuestionFork(forkToken)
      }
    },
    [activeMainSession, activeMainSessionId, mainMessages, tabBucketKey]
  )

  const sendFollowUpInSidePanel = useCallback(
    async (text: string, options?: SendPromptOptions) => {
      if (!activeSideSessionId) return false
      const thread = threadsRef.current.find((t) => t.sessionId === activeSideSessionId)
      const isSwarmWorker = thread?.kind === 'swarm-worker'
      const systemNotice = isSwarmWorker
        ? undefined
        : buildAntigravitySideQuestionSystemPrompt({
            parentSessionId: thread?.parentSessionId || activeMainSessionId || undefined,
            parentTitle: thread?.parentTitle || activeMainSession?.title,
            anchorMessagePreview: thread?.anchorMessagePreview,
          })

      setThreads((prev) =>
        prev.map((t) => (t.sessionId === activeSideSessionId ? { ...t, updatedAt: Date.now() } : t))
      )

      return sendSideStreamPrompt(text, {
        ...options,
        agent: options?.agent || activeSideSession?.agent || 'build',
        ...(systemNotice ? { system: systemNotice } : {}),
      })
    },
    [
      activeSideSessionId,
      activeMainSessionId,
      activeMainSession?.title,
      activeSideSession?.agent,
      sendSideStreamPrompt,
    ]
  )

  const updateActiveSideSession = useCallback(
    async (updates: { title?: string; model?: { id: string; providerID: string }; agent?: string }) => {
      if (!activeSideSessionId) return
      if (updates.title !== undefined) {
        await renameThread(activeSideSessionId, updates.title)
      }
      if (updates.model?.id && updates.model.providerID) {
        await api.switchSessionModel(activeSideSessionId, updates.model)
        setSideSessionsCache((prev) => ({
          ...prev,
          [activeSideSessionId]: {
            ...(prev[activeSideSessionId] || activeSideSession!),
            model: updates.model!,
          },
        }))
      }
      if (updates.agent) {
        await api.switchSessionAgent(activeSideSessionId, updates.agent)
        setSideSessionsCache((prev) => ({
          ...prev,
          [activeSideSessionId]: {
            ...(prev[activeSideSessionId] || activeSideSession!),
            agent: updates.agent!,
          },
        }))
      }
    },
    [activeSideSessionId, activeSideSession, renameThread]
  )

  const promoteThread = useCallback(
    async (sessionId: string, opts?: { promotedTitle?: string }): Promise<Session | null> => {
      if (!sessionId || promotingRef.current) return null
      const thread = threadsRef.current.find((t) => t.sessionId === sessionId)
      const cached = sideSessionsCache[sessionId]
      const isSwarmWorker =
        thread?.kind === 'swarm-worker' || isSwarmWorkerSession(cached)
      const rawTitle = thread?.title || cached?.title || 'Promoted Conversation'
      const resolvedMemberName =
        thread?.swarmMemberName ||
        (cached?.metadata?.swarmMember as string | undefined) ||
        undefined
      const targetTitle = opts?.promotedTitle
        ? opts.promotedTitle
        : isSwarmWorker
          ? buildPromotedSwarmWorkerTitle({
              memberName: resolvedMemberName,
              swarmTitle: thread?.swarmTitle,
              mainSessionTitle: thread?.parentTitle,
              taskSummary: thread?.taskSummary,
            })
          : rawTitle

      promotingRef.current = sessionId
      setPromotingSessionId(sessionId)

      try {
        let promoted: Session
        if (isSwarmWorker) {
          const targetDir = thread?.directory || cached?.directory || activeMainSession?.directory
          const nextMetadata: Record<string, unknown> = {
            ...((cached?.metadata as Record<string, unknown> | undefined) || {}),
            parentSessionId: thread?.parentSessionId,
            parentTitle: thread?.parentTitle,
            ...(thread?.swarmId ? { swarmId: thread.swarmId } : {}),
            ...(resolvedMemberName ? { swarmMember: resolvedMemberName } : {}),
            swarmPromoted: true,
            sideQuestion: false,
            promotedAt: Date.now(),
          }
          const updated = await api.updateSession(sessionId, {
            title: targetTitle,
            directory: targetDir,
            metadata: nextMetadata,
          })
          await api.switchSessionAgent(sessionId, 'build').catch(() => {})
          promoted = {
            ...updated,
            title: targetTitle,
            agent: updated.agent || 'build',
            metadata: nextMetadata,
          }
        } else {
          promoted = await promoteSideQuestionInPlaceFlow(
            {
              sessionId,
              title: targetTitle,
              directory: thread?.directory || cached?.directory || activeMainSession?.directory,
              existingMetadata: (cached?.metadata as Record<string, unknown> | undefined) || {
                parentSessionId: thread?.parentSessionId,
                parentTitle: thread?.parentTitle,
                anchorMessageId: thread?.anchorMessageId,
                anchorMessagePreview: thread?.anchorMessagePreview,
              },
            },
            {
              updateSession: (id, updates) => api.updateSession(id, updates),
              switchSessionAgent: (id, agent) => api.switchSessionAgent(id, agent),
            }
          )
        }

        const scrubbed = scrubSessionFromSidePanel(threadsRef.current, panelStateRef.current, sessionId)
        setThreads(scrubbed.threads)
        setPanelState(scrubbed.state)
        setSideSessionsCache((prev) => {
          const copy = { ...prev }
          delete copy[sessionId]
          return copy
        })

        promoteSessionToMain(promoted)
        void onRefreshSessions?.()
        return promoted
      } finally {
        promotingRef.current = null
        setPromotingSessionId(null)
      }
    },
    [sideSessionsCache, activeMainSession?.directory, promoteSessionToMain, onRefreshSessions]
  )

  const deleteThread = useCallback(async (sessionId: string) => {
    if (!sessionId) return
    unmarkKnownSideQuestionSession(sessionId)
    const scrubbed = scrubSessionFromSidePanel(threadsRef.current, panelStateRef.current, sessionId)
    setThreads(scrubbed.threads)
    setPanelState(scrubbed.state)
    setSideSessionsCache((prev) => {
      const copy = { ...prev }
      delete copy[sessionId]
      return copy
    })
    try {
      await api.deleteSession(sessionId)
    } catch (err) {
      console.warn('[useRightSidePanel] Failed to delete Side Question session:', err)
    }
  }, [])

  const sideQuestionCountForCurrentMain = useMemo(
    () => countSideQuestionsForMain(threads, activeMainSessionId),
    [threads, activeMainSessionId]
  )

  const openExternalSessionTab = useCallback(
    async (
      sessionId: string,
      opts: {
        title: string
        parentSessionId?: string
        parentTitle?: string
        directory?: string
        swarmId?: string
        memberName?: string
        swarmTitle?: string
        taskSummary?: string
      }
    ) => {
      if (!sessionId) return
      let sessionObj = sideSessionsCache[sessionId] || null
      if (!sessionObj) {
        try {
          sessionObj = await api.getSession(sessionId)
          if (sessionObj?.id) {
            setSideSessionsCache((prev) => ({ ...prev, [sessionObj!.id]: sessionObj! }))
          }
        } catch {
          // fallback synthetic session object handled by activeSideSession memo
        }
      }
      const now = Date.now()
      const bucket = opts.parentSessionId || activeMainSessionId || '__draft__'
      const resolvedParentTitle =
        opts.parentTitle ||
        (opts.parentSessionId && opts.parentSessionId !== activeMainSessionId
          ? undefined
          : activeMainSession?.title)
      const resolvedDisplayTitle = opts.memberName
        ? buildSwarmWorkerDisplayTitle({
            memberName: opts.memberName,
            swarmTitle: opts.swarmTitle,
            taskSummary: opts.taskSummary,
          })
        : opts.title || sessionObj?.title || sessionId

      setThreads((prev) =>
        upsertThreadRecord(prev, {
          sessionId,
          parentSessionId: bucket,
          parentTitle: resolvedParentTitle,
          title: resolvedDisplayTitle,
          directory: opts.directory || sessionObj?.directory || activeMainSession?.directory,
          kind: 'swarm-worker',
          swarmId: opts.swarmId,
          swarmMemberName: opts.memberName,
          swarmTitle: opts.swarmTitle,
          taskSummary: opts.taskSummary,
          createdAt: sessionObj?.time?.created || now,
          updatedAt: now,
        })
      )
      setPanelState((prev) => openTabInSidePanel(prev, tabBucketKey, sessionId, true))
    },
    [sideSessionsCache, activeMainSessionId, activeMainSession?.title, activeMainSession?.directory, tabBucketKey]
  )

  const getOverviewSections = useCallback(
    (query = '') => selectOverviewThreads(threads, activeMainSessionId, query),
    [threads, activeMainSessionId]
  )

  return {
    isOpen: panelState.isOpen,
    isMaximized: panelState.isMaximized,
    panelWidth: panelState.panelWidth,
    viewMode,
    threads,
    openTabIds,
    activeSideSessionId,
    activeThread,
    activeSideSession,
    sideSessionsCache,
    sideMessages,
    sideSessionStatus,
    sideRunKnown,
    sideMessagesLoading,
    sideError,
    sideAutoRecoveryState,
    sideIsErrorTerminal,
    sideIsSending,
    sideIsReconcilingIdle,
    sideReverting,
    promotingSessionId,
    sideQuestionCountForCurrentMain,
    canReopenClosedTab: (panelState.closedTabIdsByParent[tabBucketKey] || []).length > 0,
    togglePanel,
    toggleMaximize,
    setPanelWidth,
    setViewMode,
    openSwarmView,
    selectTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
    reopenClosedTab,
    reorderTabs,
    selectNextTab,
    selectPrevTab,
    selectTabByIndex,
    renameThread,
    askSideQuestionInPanel,
    sendFollowUpInSidePanel,
    abortSideStream,
    retrySideStream,
    revertSideToMessage,
    unrevertSide,
    updateActiveSideSession,
    promoteThread,
    deleteThread,
    openExternalSessionTab,
    getOverviewSections,
    reloadSideMessages,
  }
}
