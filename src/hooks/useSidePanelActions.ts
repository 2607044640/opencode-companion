import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DraftInjection } from '../components/chat/PromptInput'
import type { SidePanelDraftRequest } from '../components/chat/RightSidePanel'
import { api } from '../services/api'
import type { Message, Session } from '../types/opencode'
import type { UserPreferences } from '../utils/preferences'
import { resolveSidePanelCtrlWAction } from '../utils/side-panel-tabs'
import {
  formatSideQuestionInjectToMainContext,
  formatSideQuestionSendToMainDraft,
} from '../utils/side-question-helpers'
import { isSwarmWorkerSession, type SwarmMember } from '../utils/swarm-helpers'
import type { useRightSidePanel } from './useRightSidePanel'
import { DRAFT_SESSION_ID } from './useSessions'
import type { useSideQuestion } from './useSideQuestion'
import type { useSwarm } from './useSwarm'

// Input parameters for side-panel, SideQuestion, and Swarm handoff coordination.
export interface UseSidePanelActionsParams {
  activeSessionId: string | null
  activeSession: Session | null
  sessions: Session[]
  messages: Message[]
  isZh: boolean
  isAntigravitySidePanelMode: boolean
  isSwarmEnabled: boolean
  updatePreferences: (patch: Partial<UserPreferences>) => void
  setActivePane: React.Dispatch<React.SetStateAction<'main' | 'side'>>
  rightSidePanel: ReturnType<typeof useRightSidePanel>
  swarm: ReturnType<typeof useSwarm>
  askSideQuestion: ReturnType<typeof useSideQuestion>['askSideQuestion']
  promoteSideQuestion: ReturnType<typeof useSideQuestion>['promoteSideQuestion']
  sideQuestionModel: ReturnType<typeof useSideQuestion>['sideQuestionModel']
  selectSessionWithHistory: (id: string) => void
  reloadMainMessages: () => unknown
  refreshSessions: () => unknown
  setDraftInjection: React.Dispatch<React.SetStateAction<DraftInjection | null>>
  setTargetMessageId: React.Dispatch<React.SetStateAction<string | null>>
  showToast: (msg: string, durationMs?: number) => void
}

// Orchestrates side-panel, SideQuestion, and Swarm handoff callbacks plus pane-scoped shortcuts.
export function useSidePanelActions({
  activeSessionId,
  activeSession,
  sessions,
  messages,
  isZh,
  isAntigravitySidePanelMode,
  isSwarmEnabled,
  updatePreferences,
  setActivePane,
  rightSidePanel,
  swarm,
  askSideQuestion,
  promoteSideQuestion,
  sideQuestionModel,
  selectSessionWithHistory,
  reloadMainMessages,
  refreshSessions,
  setDraftInjection,
  setTargetMessageId,
  showToast,
}: UseSidePanelActionsParams) {
  const [sidePanelDraftRequest, setSidePanelDraftRequest] =
    useState<SidePanelDraftRequest | null>(null)

  const ensureSidePanelMode = useCallback(() => {
    if (!isAntigravitySidePanelMode) {
      updatePreferences({ antigravitySidePanelMode: true })
    }
  }, [isAntigravitySidePanelMode, updatePreferences])

  const unmaximizeSidePanel = useCallback(() => {
    if (isAntigravitySidePanelMode && rightSidePanel.isMaximized) {
      rightSidePanel.toggleMaximize(false)
    }
  }, [isAntigravitySidePanelMode, rightSidePanel])

  useEffect(() => {
    if (!isAntigravitySidePanelMode || !rightSidePanel.isOpen) {
      setActivePane('main')
    }
  }, [isAntigravitySidePanelMode, rightSidePanel.isOpen, setActivePane])

  const openSwarmInRightPanel = useCallback(() => {
    if (!isSwarmEnabled) return
    ensureSidePanelMode()
    rightSidePanel.openSwarmView()
    setActivePane('side')
  }, [isSwarmEnabled, ensureSidePanelMode, rightSidePanel, setActivePane])

  const toggleSwarmInRightPanel = useCallback(() => {
    if (!isSwarmEnabled) return
    if (rightSidePanel.isOpen && rightSidePanel.viewMode === 'swarm') {
      rightSidePanel.togglePanel(false)
      setActivePane('main')
      return
    }
    openSwarmInRightPanel()
  }, [isSwarmEnabled, rightSidePanel, openSwarmInRightPanel, setActivePane])

  const toggleSubagentPanel = useCallback(() => {
    ensureSidePanelMode()
    if (rightSidePanel.isOpen && rightSidePanel.viewMode !== 'swarm') {
      rightSidePanel.togglePanel(false)
      setActivePane('main')
      return
    }
    rightSidePanel.setViewMode(rightSidePanel.activeSideSessionId ? 'chat' : 'overview')
    rightSidePanel.togglePanel(true)
    setActivePane('side')
  }, [ensureSidePanelMode, rightSidePanel, setActivePane])

  const toggleRightSidePanel = useCallback(() => {
    const nextOpen = !rightSidePanel.isOpen
    rightSidePanel.togglePanel(nextOpen)
    setActivePane(nextOpen ? 'side' : 'main')
  }, [rightSidePanel, setActivePane])

  const toggleMaximizeSidePanel = useCallback(() => {
    ensureSidePanelMode()
    if (!rightSidePanel.isOpen) {
      rightSidePanel.togglePanel(true)
      rightSidePanel.toggleMaximize(true)
      setActivePane('side')
      return
    }
    rightSidePanel.toggleMaximize()
    setActivePane('side')
  }, [ensureSidePanelMode, rightSidePanel, setActivePane])

  const closeSideTab = useCallback(() => {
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
  }, [rightSidePanel, isSwarmEnabled, setActivePane])

  const reopenSideClosedTab = useCallback(() => {
    if (!rightSidePanel.isOpen) return false
    const didReopen = rightSidePanel.reopenClosedTab()
    if (didReopen) setActivePane('side')
    return true
  }, [rightSidePanel, setActivePane])

  const selectNextSideTab = useCallback(() => {
    if (!rightSidePanel.isOpen) return false
    rightSidePanel.selectNextTab(isSwarmEnabled)
    return true
  }, [rightSidePanel, isSwarmEnabled])

  const selectPrevSideTab = useCallback(() => {
    if (!rightSidePanel.isOpen) return false
    rightSidePanel.selectPrevTab(isSwarmEnabled)
    return true
  }, [rightSidePanel, isSwarmEnabled])

  useEffect(() => {
    const onOpenSwarmPanel = () => openSwarmInRightPanel()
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
      isAntigravitySidePanelMode, rightSidePanel, askSideQuestion,
      messages, activeSession?.directory, sideQuestionModel, setActivePane,
    ]
  )

  const handleShowSideQuestionOrigin = useCallback(
    (parentSessionId: string, anchorMessageId?: string) => {
      if (!parentSessionId || parentSessionId === DRAFT_SESSION_ID) {
        showToast(
          isZh ? '当前为草稿会话，暂无可跳转的历史锚点' : 'Draft session has no saved anchor yet'
        )
        return
      }
      unmaximizeSidePanel()
      setActivePane('main')
      if (activeSessionId !== parentSessionId) {
        selectSessionWithHistory(parentSessionId)
      }
      if (anchorMessageId) {
        setTargetMessageId(null)
        requestAnimationFrame(() => setTargetMessageId(anchorMessageId))
      }
    },
    [
      activeSessionId, selectSessionWithHistory, showToast, isZh,
      unmaximizeSidePanel, setActivePane, setTargetMessageId,
    ]
  )

  const handlePromoteSideQuestion = useCallback(
    async (itemId: string) => {
      try {
        const promoted = await promoteSideQuestion(itemId, activeSession?.directory)
        if (!promoted) return
        selectSessionWithHistory(promoted.id)
        void refreshSessions()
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
    [promoteSideQuestion, activeSession?.directory, selectSessionWithHistory, refreshSessions, showToast, isZh]
  )

  const handleAskSideQuestionFromSelection = useCallback(
    (selectedText: string, anchorMessageId?: string) => {
      const clean = selectedText.trim()
      if (!clean) return
      const quoted = clean.split('\n').slice(0, 6).map((line) => `> ${line}`).join('\n')
      setSidePanelDraftRequest({
        text: `${quoted}\n\n`,
        anchorMessageId,
        anchorMessagePreview: clean.replace(/\s+/g, ' ').slice(0, 96),
        timestamp: Date.now(),
      })
      rightSidePanel.setViewMode('overview')
      setActivePane('side')
    },
    [rightSidePanel, setActivePane]
  )

  const handleSendSideQuestionToMainDraft = useCallback(
    (tabTitle: string, answerText: string) => {
      const formatted = formatSideQuestionSendToMainDraft(tabTitle, answerText)
      if (!formatted) return
      unmaximizeSidePanel()
      setDraftInjection({ text: formatted, timestamp: Date.now(), focus: true })
      setActivePane('main')
      showToast(
        isZh ? '已引用到主对话输入框，可编辑确认后发送' : 'Quoted into main conversation composer',
        2600
      )
    },
    [showToast, isZh, unmaximizeSidePanel, setDraftInjection, setActivePane]
  )

  const handleInjectSideQuestionToMainContext = useCallback(
    async (parentSessionId: string, tabTitle: string, answerText: string) => {
      const payload = formatSideQuestionInjectToMainContext(tabTitle, answerText)
      if (!payload || !parentSessionId || parentSessionId === DRAFT_SESSION_ID) return
      try {
        await api.seedPromotedMessage(parentSessionId, payload, { agent: 'build' })
        if (parentSessionId === activeSessionId) void reloadMainMessages()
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
            ? (isZh ? '已将 Swarm Worker 升级为正式对话并显示到左侧列表' : 'Promoted Swarm Worker to full conversation in left session list')
            : (isZh ? '已 Promote 为正式对话并显示到左侧工程列表' : 'Promoted to full conversation in left session list'),
          3200
        )
      } catch (err) {
        console.error('[App] Failed to promote side panel thread:', err)
        showToast(isZh ? 'Promote 失败，请检查后端连接' : 'Failed to promote conversation', 3200)
      }
    },
    [rightSidePanel, showToast, isZh, setActivePane]
  )

  const handleJumpToMainSession = useCallback(
    (sid: string) => {
      if (!sid) return
      unmaximizeSidePanel()
      if (activeSessionId !== sid) selectSessionWithHistory(sid)
      setActivePane('main')
    },
    [unmaximizeSidePanel, activeSessionId, selectSessionWithHistory, setActivePane]
  )

  const handleInsertSlashSwarm = useCallback(() => {
    setDraftInjection({ text: '/swarm ', timestamp: Date.now(), focus: true })
    setActivePane('main')
  }, [setDraftInjection, setActivePane])

  const handleInspectSwarmWorker = useCallback(
    (member: SwarmMember) => {
      if (!member.session_id) return
      const owningMainId =
        swarm.swarmState?.swarm?.coordinator_session_id || activeSessionId || undefined
      const swarmTitle = swarm.swarmState?.plan?.goal?.title || swarm.swarmState?.members?.title
      const owningMainTitle =
        (owningMainId ? sessions.find((s) => s.id === owningMainId)?.title : undefined) || swarmTitle
      if (member.role === 'coordinator' || member.name === 'coordinator') {
        unmaximizeSidePanel()
        if (activeSessionId !== member.session_id) selectSessionWithHistory(member.session_id)
        setActivePane('main')
        return
      }
      if (member.session_id === activeSessionId) {
        setActivePane('main')
        return
      }
      ensureSidePanelMode()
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
    },
    [
      swarm.swarmState, activeSessionId, sessions, unmaximizeSidePanel, ensureSidePanelMode,
      rightSidePanel, selectSessionWithHistory, setActivePane, activeSession?.directory,
    ]
  )

  const handleSelectSwarmWorker = useCallback(
    (workerSession: Session) => {
      const meta = (workerSession.metadata as Record<string, unknown> | undefined) || {}
      const owningMainId =
        (typeof meta.parentSessionId === 'string' && meta.parentSessionId) ||
        swarm.swarmList.find((item) => item.swarmId === meta.swarmId)?.coordinatorSessionId ||
        undefined
      const swarmInfo = swarm.swarmList.find((item) => item.swarmId === meta.swarmId)
      const owningMainTitle =
        (owningMainId ? sessions.find((s) => s.id === owningMainId)?.title : undefined) || swarmInfo?.title
      ensureSidePanelMode()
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
    },
    [swarm.swarmList, sessions, ensureSidePanelMode, setActivePane, rightSidePanel]
  )

  const searchableSwarmWorkerSessions = useMemo(
    () => Object.values(rightSidePanel.sideSessionsCache).filter((s) => isSwarmWorkerSession(s)),
    [rightSidePanel.sideSessionsCache]
  )

  return {
    sidePanelDraftRequest,
    searchableSwarmWorkerSessions,
    openSwarmInRightPanel,
    toggleSwarmInRightPanel,
    toggleSubagentPanel,
    toggleRightSidePanel,
    toggleMaximizeSidePanel,
    closeSideTab,
    reopenSideClosedTab,
    selectNextSideTab,
    selectPrevSideTab,
    handleSideQuestion,
    handleShowSideQuestionOrigin,
    handlePromoteSideQuestion,
    handleAskSideQuestionFromSelection,
    handleSendSideQuestionToMainDraft,
    handleInjectSideQuestionToMainContext,
    handlePromoteSidePanelThread,
    handleJumpToMainSession,
    handleInsertSlashSwarm,
    handleInspectSwarmWorker,
    handleSelectSwarmWorker,
  }
}
