import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sseManager } from '../services/sse'
import { swarmApi } from '../services/swarmApi'
import {
  computeEffectiveMemberState,
  type SwarmListItem,
  type SwarmMember,
  type SwarmStateSnapshot,
  type SwarmWorkspaceMode,
} from '../utils/swarm-helpers'

export interface UseSwarmParams {
  activeSessionId: string | null
  activeDirectory?: string
  busySessionIds: string[]
  enabled?: boolean
}

export function useSwarm({
  activeSessionId,
  activeDirectory,
  busySessionIds,
  enabled = true,
}: UseSwarmParams) {
  const [swarmOverride, setSwarmOverride] = useState<{ sessionId: string | null; swarmId: string | null }>({
    sessionId: activeSessionId,
    swarmId: null,
  })
  const [swarmState, setSwarmState] = useState<SwarmStateSnapshot | null>(null)
  const [swarmList, setSwarmList] = useState<SwarmListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedSwarmId = swarmOverride.sessionId === activeSessionId ? swarmOverride.swarmId : null
  const setSelectedSwarmId = useCallback(
    (nextId: string | null) => {
      setSwarmOverride({ sessionId: activeSessionId, swarmId: nextId })
    },
    [activeSessionId],
  )

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refreshSwarm = useCallback(
    async (explicitSwarmId?: string | null) => {
      if (!enabled) return
      const targetSwarm = explicitSwarmId ?? selectedSwarmId
      const queryOpts = targetSwarm
        ? { swarmId: targetSwarm }
        : activeSessionId && activeSessionId !== '__draft__'
          ? { sessionId: activeSessionId }
          : null

      await Promise.resolve()
      setLoading(true)
      try {
        const [listRes, stateRes] = await Promise.all([
          swarmApi.listSwarms().catch(() => [] as SwarmListItem[]),
          queryOpts ? swarmApi.getState(queryOpts) : Promise.resolve(null),
        ])
        setSwarmList(listRes)
        setSwarmState(stateRes)
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [enabled, selectedSwarmId, activeSessionId],
  )

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      void refreshSwarm()
    }, 180)
  }, [refreshSwarm])

  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => {
      void refreshSwarm()
    }, 0)
    return () => clearTimeout(timer)
  }, [enabled, activeSessionId, selectedSwarmId, refreshSwarm])

  // Subscribe to Companion Host Swarm SSE
  useEffect(() => {
    if (!enabled) return
    const activeSwarmKey = selectedSwarmId || swarmState?.swarm?.swarm_id || undefined
    return swarmApi.subscribeEvents(activeSwarmKey, scheduleRefresh)
  }, [enabled, selectedSwarmId, swarmState?.swarm?.swarm_id, scheduleRefresh])

  // Refresh when daemon SSE reports member status/idle/created updates
  const rawMembersMap = swarmState?.members?.members
  const memberSessionIds = useMemo(() => {
    const ids = new Set<string>()
    if (rawMembersMap) {
      for (const m of Object.values(rawMembersMap)) {
        if (m.session_id) ids.add(m.session_id)
      }
    }
    if (activeSessionId && activeSessionId !== '__draft__') ids.add(activeSessionId)
    return ids
  }, [rawMembersMap, activeSessionId])

  useEffect(() => {
    if (!enabled) return
    const onDaemonEvent = (props: any) => {
      const sid = props?.sessionID || props?.id || props?.info?.sessionID
      if (!sid || memberSessionIds.has(sid)) {
        scheduleRefresh()
      }
    }
    const u1 = sseManager.onSessionStatus(onDaemonEvent)
    const u2 = sseManager.onSessionIdle(onDaemonEvent)
    const u3 = sseManager.on('session.created', onDaemonEvent)
    return () => {
      u1()
      u2()
      u3()
    }
  }, [enabled, memberSessionIds, scheduleRefresh])

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    }
  }, [])

  const startSwarm = useCallback(
    async (params: { title?: string; initialBrief?: string; model?: string }) => {
      if (!activeSessionId || activeSessionId === '__draft__') {
        throw new Error('Select or start an active session before launching a Swarm.')
      }
      const next = await swarmApi.startSwarm({
        sessionId: activeSessionId,
        directory: activeDirectory,
        title: params.title,
        initialBrief: params.initialBrief,
        model: params.model,
      })
      setSwarmState(next)
      if (next.swarm?.swarm_id) setSelectedSwarmId(next.swarm.swarm_id)
      void refreshSwarm(next.swarm?.swarm_id || activeSessionId)
      return next
    },
    [activeSessionId, activeDirectory, refreshSwarm, setSelectedSwarmId],
  )

  const currentSwarmId = swarmState?.swarm?.swarm_id || selectedSwarmId || ''

  const postToBoard = useCallback(
    async (text: string, channel?: string, target?: string) => {
      if (!currentSwarmId) throw new Error('No active swarm')
      const res = await swarmApi.postBoard({ swarmId: currentSwarmId, text, channel, target })
      await refreshSwarm(currentSwarmId)
      return res
    },
    [currentSwarmId, refreshSwarm],
  )

  const addWorker = useCallback(
    async (params: {
      name: string
      brief: string
      model?: string
      workspace?: SwarmWorkspaceMode
    }) => {
      if (!currentSwarmId) throw new Error('No active swarm')
      const res = await swarmApi.addWorker({ swarmId: currentSwarmId, ...params })
      await refreshSwarm(currentSwarmId)
      return res
    },
    [currentSwarmId, refreshSwarm],
  )

  const switchWorkerModel = useCallback(
    async (name: string, model: string) => {
      if (!currentSwarmId) return
      await swarmApi.switchWorkerModel(currentSwarmId, name, model)
      await refreshSwarm(currentSwarmId)
    },
    [currentSwarmId, refreshSwarm],
  )

  const stopWorker = useCallback(
    async (name: string) => {
      if (!currentSwarmId) return
      await swarmApi.stopWorker(currentSwarmId, name)
      await refreshSwarm(currentSwarmId)
    },
    [currentSwarmId, refreshSwarm],
  )

  const killWorker = useCallback(
    async (name: string) => {
      if (!currentSwarmId) return
      await swarmApi.killWorker(currentSwarmId, name)
      await refreshSwarm(currentSwarmId)
    },
    [currentSwarmId, refreshSwarm],
  )

  const nudgeWorker = useCallback(
    async (name: string) => {
      if (!currentSwarmId) return
      await swarmApi.nudgeWorker(currentSwarmId, name)
      await refreshSwarm(currentSwarmId)
    },
    [currentSwarmId, refreshSwarm],
  )

  const effectiveMembers = useMemo<SwarmMember[]>(() => {
    const raw = swarmState?.members?.members
    if (!raw) return []
    return Object.values(raw).map((m) => ({
      ...m,
      state: computeEffectiveMemberState(m, busySessionIds),
    }))
  }, [swarmState?.members?.members, busySessionIds])

  const workingCount = useMemo(
    () => effectiveMembers.filter((m) => !m.killed && m.state === 'working').length,
    [effectiveMembers],
  )

  const activeCount = useMemo(
    () => effectiveMembers.filter((m) => !m.killed).length,
    [effectiveMembers],
  )

  return {
    swarmState,
    swarmList,
    selectedSwarmId,
    setSelectedSwarmId,
    effectiveMembers,
    workingCount,
    activeCount,
    isActiveSwarm: Boolean(swarmState?.found && swarmState.swarm),
    loading,
    error,
    refreshSwarm,
    startSwarm,
    postToBoard,
    addWorker,
    switchWorkerModel,
    stopWorker,
    killWorker,
    nudgeWorker,
  }
}
