import type { AgentInfo, CommandItem, ProviderInfo } from '../../types/opencode'
import { isCuratedModel, isModelVisible } from '../../utils/model-filter'
import { ANTIGRAVITY_SLASH_COMMANDS } from '../../utils/slash-commands'

export interface PromptModelRef {
  providerID: string
  modelID: string
  name?: string
}

export function isProviderServingModel(
  providers: readonly ProviderInfo[],
  providerID?: string | null,
  modelID?: string | null
): boolean {
  if (!providerID || !modelID) return false
  const prov = providers.find((p) => p.id === providerID)
  return Boolean(prov?.models && Object.prototype.hasOwnProperty.call(prov.models, modelID))
}

function enrichPromptModel(
  providers: readonly ProviderInfo[],
  candidate: PromptModelRef
): PromptModelRef {
  const prov = providers.find((p) => p.id === candidate.providerID)
  const modObj = prov?.models?.[candidate.modelID] as { name?: string; displayName?: string } | undefined
  const resolvedName = modObj?.name || modObj?.displayName || candidate.name || candidate.modelID
  return {
    providerID: candidate.providerID,
    modelID: candidate.modelID,
    name: resolvedName,
  }
}

export function resolveEffectivePromptModel(options: {
  providers: readonly ProviderInfo[]
  activeSessionModel?: { id?: string; modelID?: string; providerID?: string } | null
  storedDraftModel?: PromptModelRef | null
  currentSelectedModel?: PromptModelRef | null
  seniorModel?: PromptModelRef | null
  activeRoutingModelIds?: Set<string>
  modelVisibility?: Record<string, boolean>
  providerVisibility?: Record<string, boolean>
}): { model: PromptModelRef | null; shouldScrubDraftModel: boolean } {
  const {
    providers,
    activeSessionModel,
    storedDraftModel,
    currentSelectedModel,
    seniorModel,
    activeRoutingModelIds,
    modelVisibility,
    providerVisibility,
  } = options

  const sessionModelRef: PromptModelRef | null =
    activeSessionModel && (activeSessionModel.id || activeSessionModel.modelID)
      ? {
          providerID: activeSessionModel.providerID || 'obsidian',
          modelID: activeSessionModel.id || activeSessionModel.modelID || '',
        }
      : null

  if (providers.length === 0) {
    if (sessionModelRef?.modelID) {
      return { model: sessionModelRef, shouldScrubDraftModel: false }
    }
    if (
      storedDraftModel?.modelID &&
      isCuratedModel(storedDraftModel.providerID, storedDraftModel.modelID, storedDraftModel.name)
    ) {
      return { model: storedDraftModel, shouldScrubDraftModel: false }
    }
    if (
      currentSelectedModel?.modelID &&
      isCuratedModel(
        currentSelectedModel.providerID,
        currentSelectedModel.modelID,
        currentSelectedModel.name
      )
    ) {
      return { model: currentSelectedModel, shouldScrubDraftModel: false }
    }
    return { model: seniorModel || null, shouldScrubDraftModel: false }
  }

  const isAlive = (cand?: PromptModelRef | null): cand is PromptModelRef =>
    Boolean(cand?.providerID && cand?.modelID && isProviderServingModel(providers, cand.providerID, cand.modelID))

  const isDraftOrCurrentAllowed = (cand?: PromptModelRef | null): cand is PromptModelRef => {
    if (!isAlive(cand)) return false
    if (cand.providerID !== 'opencode') return true
    return isModelVisible(
      cand.providerID,
      cand.modelID,
      cand.name,
      modelVisibility,
      providerVisibility,
      activeRoutingModelIds
    )
  }

  const draftAlive = isDraftOrCurrentAllowed(storedDraftModel)
  const shouldScrubDraftModel = Boolean(storedDraftModel?.modelID && !draftAlive)

  if (isAlive(sessionModelRef)) {
    return {
      model: enrichPromptModel(providers, sessionModelRef),
      shouldScrubDraftModel,
    }
  }

  if (draftAlive) {
    return {
      model: enrichPromptModel(providers, storedDraftModel),
      shouldScrubDraftModel: false,
    }
  }

  if (isDraftOrCurrentAllowed(currentSelectedModel)) {
    return {
      model: enrichPromptModel(providers, currentSelectedModel),
      shouldScrubDraftModel,
    }
  }

  if (isAlive(seniorModel)) {
    return {
      model: enrichPromptModel(providers, seniorModel),
      shouldScrubDraftModel,
    }
  }

  const fallbackGroups = buildGroupedModelsForDropdown(
    providers,
    '',
    modelVisibility,
    providerVisibility,
    activeRoutingModelIds
  )
  for (const g of fallbackGroups) {
    if (g.models.length > 0) {
      return {
        model: {
          providerID: g.providerID,
          modelID: g.models[0].id,
          name: g.models[0].name,
        },
        shouldScrubDraftModel,
      }
    }
  }

  const prioritizedProviders = [
    ...providers.filter((p) => p.id !== 'opencode'),
    ...providers.filter((p) => p.id === 'opencode'),
  ]
  for (const p of prioritizedProviders) {
    const keys = Object.keys(p.models || {})
    if (keys.length > 0) {
      return {
        model: enrichPromptModel(providers, { providerID: p.id, modelID: keys[0] }),
        shouldScrubDraftModel,
      }
    }
  }

  return { model: seniorModel || null, shouldScrubDraftModel }
}

const ALIAS_AGENT_NAMES = new Set(['prometheus', 'atlas', 'sisyphus'])

const BUILTIN_DEFAULT_COMMANDS: readonly CommandItem[] = ANTIGRAVITY_SLASH_COMMANDS.map((cmd) => ({
  name: cmd.name,
  description: cmd.description,
  category: cmd.category,
  argumentHint: cmd.argumentHint,
  icon: cmd.icon,
}))

function agentPriority(name: string): number {
  if (name === 'build') return 1
  if (name === 'plan') return 2
  if (name === 'scout') return 3
  return 10
}

export function filterAndSortSelectableAgents(
  agentList: readonly AgentInfo[],
  daemonDefaultAgent?: string
): { finalAgents: AgentInfo[]; defaultAgentName: string } {
  const usableAgents = agentList.filter((a) => {
    if (a.hidden) return false
    if (a.mode === 'subagent') return false
    if (a.name === 'librarian') return false
    if (ALIAS_AGENT_NAMES.has(a.name.toLowerCase())) return false
    return true
  })

  usableAgents.sort((a, b) => agentPriority(a.name) - agentPriority(b.name))
  const finalAgents = usableAgents.length > 0 ? usableAgents : [...agentList]

  let defaultAgentName = 'build'
  if (daemonDefaultAgent && finalAgents.some((a) => a.name === daemonDefaultAgent)) {
    defaultAgentName = daemonDefaultAgent
  } else {
    const buildAgent = finalAgents.find((a) => a.name === 'build')
    if (buildAgent) {
      defaultAgentName = buildAgent.name
    } else if (finalAgents.length > 0) {
      defaultAgentName = finalAgents[0].name
    }
  }

  return { finalAgents, defaultAgentName }
}

export function mergeBuiltinCommands(commandList: readonly CommandItem[]): CommandItem[] {
  const mergedCmds = [...commandList]
  for (const def of BUILTIN_DEFAULT_COMMANDS) {
    if (!mergedCmds.some((c) => c.name === def.name)) {
      mergedCmds.push(def)
    }
  }
  return mergedCmds
}

export function buildGroupedModelsForDropdown(
  providers: readonly ProviderInfo[],
  modelSearchQuery: string,
  modelVisibility?: Record<string, boolean>,
  providerVisibility?: Record<string, boolean>,
  activeRoutingModelIds?: Set<string>
): {
  providerID: string
  providerName: string
  models: { id: string; name: string }[]
}[] {
  const q = modelSearchQuery.toLowerCase().trim()
  const groups: {
    providerID: string
    providerName: string
    models: { id: string; name: string }[]
  }[] = []

  const prioritizedProviders = [
    ...providers.filter((p) => p.id !== 'opencode'),
    ...providers.filter((p) => p.id === 'opencode'),
  ]

  for (const p of prioritizedProviders) {
    const visibleModels: { id: string; name: string }[] = []

    for (const [mId, mObj] of Object.entries(p.models || {})) {
      const name = mObj.name || mId
      const visible = isModelVisible(
        p.id,
        mId,
        name,
        modelVisibility,
        providerVisibility,
        activeRoutingModelIds
      )
      if (!visible) continue

      if (q) {
        const matchProvider = (p.name || p.id).toLowerCase().includes(q)
        const matchId = mId.toLowerCase().includes(q)
        const matchName = name.toLowerCase().includes(q)
        if (!matchProvider && !matchId && !matchName) continue
      }

      visibleModels.push({ id: mId, name })
    }

    if (visibleModels.length > 0) {
      groups.push({
        providerID: p.id,
        providerName: p.name || p.id,
        models: visibleModels,
      })
    }
  }

  return groups
}

export function applyAtMentionInsertion(
  text: string,
  cursor: number,
  mentionTarget: string
): { newText: string; newCursor: number } | null {
  const lastAt = text.lastIndexOf('@', cursor - 1)
  if (lastAt === -1) return null
  const beforeAt = text.slice(0, lastAt)
  const afterCursor = text.slice(cursor)
  const prefix = `${beforeAt}@${mentionTarget} `
  return {
    newText: `${prefix}${afterCursor}`,
    newCursor: prefix.length,
  }
}

export type SpecialSlashCommand =
  | { kind: 'btw'; question: string }
  | { kind: 'compact' }
  | null

export function parseSpecialSlashCommand(text: string): SpecialSlashCommand {
  const trimmed = text.trim()
  if (trimmed === '/btw' || trimmed.startsWith('/btw ')) {
    const question = trimmed.replace(/^\/btw\s*/, '').trim()
    if (question) {
      return { kind: 'btw', question }
    }
    return null
  }
  if (
    trimmed === '/compact' ||
    trimmed.startsWith('/compact ') ||
    trimmed === '/compaction' ||
    trimmed.startsWith('/compaction ')
  ) {
    return { kind: 'compact' }
  }
  return null
}
