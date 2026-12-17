import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import type { AgentInfo, ProviderInfo, Session, CommandItem, SkillItem } from '../../types/opencode'
import { api, resolveAgentName } from '../../services/api'
import { sseManager } from '../../services/sse'
import { BACKEND_MODE_CHANGED_EVENT } from '../../hooks/useBackendMode'
import { buildActiveRoutingModelSet, isModelVisible, resolveSeniorModel } from '../../utils/model-filter'
import {
  buildGroupedModelsForDropdown,
  filterAndSortSelectableAgents,
  mergeBuiltinCommands,
  resolveEffectivePromptModel,
  type PromptModelRef,
} from './prompt-input-helpers'
import { publishSessionModel } from '../../utils/permission-trust'
import {
  getStoredPromptDraft,
  saveStoredPromptDraft,
  type SavedPromptDraft,
} from '../../utils/prompt-draft'

interface UsePromptMetadataParams {
  activeSessionId?: string | null
  activeSession?: Session | null
  currentSessionIdRef: React.MutableRefObject<string>
  paneScope: 'main' | 'side'
  modelVisibility?: Record<string, boolean>
  providerVisibility?: Record<string, boolean>
  modelSearchQuery: string
}

/**
 * Owns composer metadata loading (agents, providers, commands, skills, routing config)
 * and canonical agent/model selection & reconciliation across session switches and SSE updates.
 */
export function usePromptMetadata({
  activeSessionId,
  activeSession,
  currentSessionIdRef,
  paneScope,
  modelVisibility,
  providerVisibility,
  modelSearchQuery,
}: UsePromptMetadataParams) {
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [commands, setCommands] = useState<CommandItem[]>([])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [selectedAgent, setSelectedAgent] = useState<string>('build')
  const [selectedModel, setSelectedModel] = useState<PromptModelRef>({
    providerID: '',
    modelID: '',
    name: '',
  })
  const [activeRoutingModelIds, setActiveRoutingModelIds] = useState<Set<string>>(() => new Set())

  const providersRef = useRef<ProviderInfo[]>([])
  const activeRoutingModelIdsRef = useRef<Set<string>>(new Set())
  const seniorDefaultModelRef = useRef<PromptModelRef | null>(null)
  const selectedModelRef = useRef(selectedModel)
  const selectedAgentRef = useRef(selectedAgent)
  const activeSessionRef = useRef(activeSession)
  const loadMetaSeqRef = useRef(0)

  useEffect(() => {
    selectedModelRef.current = selectedModel
    if (paneScope === 'main' && activeSessionId && selectedModel.modelID) {
      publishSessionModel(activeSessionId, selectedModel)
    }
  }, [activeSessionId, paneScope, selectedModel])

  useEffect(() => {
    selectedAgentRef.current = selectedAgent
  }, [selectedAgent])

  const reconcileAndScrubModel = useCallback(
    (
      sessionId: string,
      storedDraft: SavedPromptDraft | null,
      overrides?: {
        providers?: readonly ProviderInfo[]
        activeSessionModel?: Session['model'] | null
        seniorModel?: PromptModelRef | null
        activeRoutingModelIds?: Set<string>
        includeVisibility?: boolean
      }
    ) => {
      const resolved = resolveEffectivePromptModel({
        providers: overrides?.providers ?? providersRef.current,
        activeSessionModel:
          overrides && 'activeSessionModel' in overrides
            ? overrides.activeSessionModel
            : activeSessionRef.current?.model,
        storedDraftModel: storedDraft?.model,
        currentSelectedModel: selectedModelRef.current,
        seniorModel:
          overrides && 'seniorModel' in overrides
            ? overrides.seniorModel
            : seniorDefaultModelRef.current,
        activeRoutingModelIds: overrides?.activeRoutingModelIds ?? activeRoutingModelIdsRef.current,
        ...(overrides?.includeVisibility !== false
          ? { modelVisibility, providerVisibility }
          : {}),
      })
      if (resolved.shouldScrubDraftModel && storedDraft) {
        saveStoredPromptDraft(sessionId, {
          text: storedDraft.text,
          attachments: storedDraft.attachments || [],
          agent: storedDraft.agent,
        })
      }
      if (resolved.model) {
        selectedModelRef.current = resolved.model
        setSelectedModel(resolved.model)
      }
    },
    [modelVisibility, providerVisibility]
  )

  const applyDraftAgentAndModel = useCallback(
    (sessionId: string, stored: SavedPromptDraft) => {
      if (stored.agent) {
        const canonical = resolveAgentName(stored.agent) || stored.agent
        setSelectedAgent(canonical)
      }
      reconcileAndScrubModel(sessionId, stored, { includeVisibility: false })
    },
    [reconcileAndScrubModel]
  )

  // Sync selected agent and model when active session changes
  useEffect(() => {
    activeSessionRef.current = activeSession
    if (activeSession) {
      if (activeSession.agent && activeSession.agent !== 'Default Agent') {
        const canonical = resolveAgentName(activeSession.agent) || activeSession.agent
        const matchingAgent = agents.find(
          (a) => a.name === canonical || a.name.toLowerCase() === canonical.toLowerCase()
        )
        if (matchingAgent) {
          setSelectedAgent(matchingAgent.name)
        } else if (canonical) {
          setSelectedAgent(canonical)
        }
      }
      const storedDraft = getStoredPromptDraft(activeSession.id)
      reconcileAndScrubModel(activeSession.id, storedDraft, {
        providers,
        activeSessionModel: activeSession.model,
        activeRoutingModelIds,
      })
    }
  }, [activeSession, agents, providers, activeRoutingModelIds, reconcileAndScrubModel])

  // Load agents, providers, commands and daemon configuration (M1 & M6),
  // and refresh automatically whenever backend mode switches or SSE signals provider/model changes.
  const loadMeta = useCallback(async () => {
    const seq = ++loadMetaSeqRef.current
    try {
      const [agentList, providerList, commandList, daemonConfig, routingConfig] = await Promise.all([
        api.getAgents(),
        api.getProviders(),
        api.getCommands(),
        api.getConfig(),
        api.getRoutingConfig(),
      ])
      if (seq !== loadMetaSeqRef.current) return false

      const routingSet = buildActiveRoutingModelSet(routingConfig)
      providersRef.current = providerList
      activeRoutingModelIdsRef.current = routingSet

      const { finalAgents, defaultAgentName } = filterAndSortSelectableAgents(
        agentList,
        daemonConfig.default_agent
      )
      setAgents(finalAgents)
      setProviders(providerList)
      setActiveRoutingModelIds(routingSet)
      setCommands(mergeBuiltinCommands(commandList))

      const currentAgent = activeSessionRef.current?.agent
      if (
        !currentAgent ||
        currentAgent === 'Default Agent' ||
        currentAgent === 'Atlas' ||
        currentAgent === 'Atlas - Plan Executor'
      ) {
        setSelectedAgent(defaultAgentName)
      }

      // Curated & SSOT-active model list with display names
      const curated = providerList.flatMap((p) =>
        Object.entries(p.models || {})
          .filter(([mKey, modelObj]) =>
            isModelVisible(
              p.id,
              mKey,
              (modelObj as any)?.name,
              undefined,
              undefined,
              routingSet
            )
          )
          .map(([mKey, modelObj]) => ({
            providerID: p.id,
            modelID: mKey,
            name: (modelObj as any)?.name || (modelObj as any)?.displayName || mKey,
          }))
      )

      // Dynamically resolve Senior Model from SSOT JSON table (with daemon & priority fallbacks)
      const seniorResolved = resolveSeniorModel({
        routingConfig,
        daemonConfig,
        curatedModels: curated,
      })
      if (seniorResolved) {
        seniorDefaultModelRef.current = seniorResolved
      }

      const activeSid = currentSessionIdRef.current
      const storedDraft = getStoredPromptDraft(activeSid)
      reconcileAndScrubModel(activeSid, storedDraft, {
        providers: providerList,
        seniorModel: seniorResolved,
        activeRoutingModelIds: routingSet,
      })

      const hasConfiguredNonBuiltinProvider = providerList.some(
        (p) => p.id !== 'opencode' && Object.keys(p.models || {}).length > 0
      )
      return providerList.length > 0 && hasConfiguredNonBuiltinProvider
    } catch (err) {
      console.warn('Could not load agents/providers/config:', err)
      return false
    }
  }, [currentSessionIdRef, reconcileAndScrubModel])

  useEffect(() => {
    let cancelled = false
    let retryTimer: number | null = null
    let debounceTimer: number | null = null
    const retryDelays = [1200, 2500, 4000]

    const runWithRetry = async (attempt = 0) => {
      const ok = await loadMeta()
      if (cancelled || ok || attempt >= retryDelays.length) return
      if (retryTimer) window.clearTimeout(retryTimer)
      retryTimer = window.setTimeout(() => {
        if (!cancelled) void runWithRetry(attempt + 1)
      }, retryDelays[attempt])
    }

    const scheduleReload = () => {
      if (cancelled) return
      if (debounceTimer) window.clearTimeout(debounceTimer)
      debounceTimer = window.setTimeout(() => {
        if (!cancelled) void runWithRetry(0)
      }, 250)
    }

    void runWithRetry(0)

    const onBackendChanged = () => {
      if (retryTimer) window.clearTimeout(retryTimer)
      void runWithRetry(0)
    }
    window.addEventListener(BACKEND_MODE_CHANGED_EVENT, onBackendChanged)
    const unsubProvider = sseManager.on('provider.updated', scheduleReload)
    const unsubModel = sseManager.on('model.updated', scheduleReload)
    const unsubConn = sseManager.on<{ connected?: boolean }>('connection.change', (st) => {
      if (st?.connected) scheduleReload()
    })

    return () => {
      cancelled = true
      if (retryTimer) window.clearTimeout(retryTimer)
      if (debounceTimer) window.clearTimeout(debounceTimer)
      window.removeEventListener(BACKEND_MODE_CHANGED_EVENT, onBackendChanged)
      unsubProvider()
      unsubModel()
      unsubConn()
    }
  }, [loadMeta])

  // Skills are scanned from SKILL.md on the companion server. Reload when the session workspace changes.
  useEffect(() => {
    let cancelled = false
    api.getSkills(activeSession?.directory).then((found) => {
      if (!cancelled) setSkills(found)
    })
    return () => {
      cancelled = true
    }
  }, [activeSession?.directory])

  const currentModelDisplayName = useMemo(() => {
    for (const p of providers) {
      if (p.id === selectedModel.providerID && p.models?.[selectedModel.modelID]) {
        return p.models[selectedModel.modelID].name || selectedModel.modelID
      }
    }
    return selectedModel.name || selectedModel.modelID
  }, [providers, selectedModel])

  const groupedModelsForDropdown = useMemo(
    () =>
      buildGroupedModelsForDropdown(
        providers,
        modelSearchQuery,
        modelVisibility,
        providerVisibility,
        activeRoutingModelIds
      ),
    [providers, modelSearchQuery, modelVisibility, providerVisibility, activeRoutingModelIds]
  )

  return {
    agents,
    providers,
    commands,
    skills,
    selectedAgent,
    setSelectedAgent,
    selectedAgentRef,
    selectedModel,
    setSelectedModel,
    selectedModelRef,
    activeRoutingModelIds,
    currentModelDisplayName,
    groupedModelsForDropdown,
    loadMeta,
    applyDraftAgentAndModel,
  }
}
