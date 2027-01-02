import type { ProviderInfo } from '../types/opencode'

export interface SideQuestionItem {
  id: string
  sessionID: string
  parentSessionId: string
  anchorMessageId?: string
  anchorMessagePreview?: string
  branchTailMessageId?: string
  question: string
  status: 'generating' | 'done' | 'error'
  thought: string
  answer: string
  thoughtDuration?: number
  startTime: number
  error?: string
}

export interface SideQuestionModelConfig {
  providerID: string
  modelID: string
  name?: string
}

export interface StoredSideQuestionData {
  questionsBySession: Record<string, SideQuestionItem[]>
  currentIndexBySession: Record<string, number>
  cardOpenBySession: Record<string, boolean>
  selectedModel?: SideQuestionModelConfig
}

const STORAGE_KEY = 'opencode_side_questions_store'

export const DEFAULT_SIDE_QUESTION_MODEL: SideQuestionModelConfig = {
  providerID: 'obsidian',
  modelID: 'gpt-6.2-sol',
  name: 'gpt-6.2-sol',
}

function isRetiredStoredModelId(modelID?: string): boolean {
  const mId = (modelID || '').toLowerCase()
  return mId === 'claude-opus-5-5' || mId.includes('5-5') || mId.includes('opus-5.5')
}

export function loadStoredSideQuestionData(): StoredSideQuestionData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { questionsBySession: {}, currentIndexBySession: {}, cardOpenBySession: {} }
    }
    const parsed = JSON.parse(raw)
    const questionsBySession: Record<string, SideQuestionItem[]> = {}
    if (parsed.questionsBySession && typeof parsed.questionsBySession === 'object') {
      for (const [sId, list] of Object.entries(parsed.questionsBySession)) {
        if (Array.isArray(list)) {
          // Sanitize: any question left in 'generating' before refresh is marked as 'done'
          questionsBySession[sId] = list.map((item: any) => {
            if (item.status === 'generating') {
              return { ...item, status: 'done' }
            }
            return item
          })
        }
      }
    }
    let selectedModel = parsed.selectedModel
    if (selectedModel && typeof selectedModel === 'object' && isRetiredStoredModelId(selectedModel.modelID)) {
      selectedModel = undefined
    }
    return {
      questionsBySession,
      currentIndexBySession: parsed.currentIndexBySession || {},
      cardOpenBySession: parsed.cardOpenBySession || {},
      selectedModel,
    }
  } catch (err) {
    console.warn('[useSideQuestion] Failed to parse stored side questions:', err)
    return { questionsBySession: {}, currentIndexBySession: {}, cardOpenBySession: {} }
  }
}

export function saveStoredSideQuestionData(data: StoredSideQuestionData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch (err) {
    console.warn('[useSideQuestion] Failed to save side questions store:', err)
  }
}

export function resolveInitialSideQuestionModel(
  selectedModel?: SideQuestionModelConfig
): SideQuestionModelConfig {
  if (selectedModel && selectedModel.modelID && !isRetiredStoredModelId(selectedModel.modelID)) {
    return selectedModel
  }
  return { ...DEFAULT_SIDE_QUESTION_MODEL }
}

export function resolveAskSideQuestionModel(
  rawModel: SideQuestionModelConfig
): SideQuestionModelConfig {
  const isObsoleteModel =
    rawModel &&
    (rawModel.modelID === 'claude-opus-5-5' ||
      rawModel.modelID.includes('5-5') ||
      rawModel.modelID.includes('opus-5.5') ||
      rawModel.modelID.includes('gpt-6.1') ||
      rawModel.modelID === 'gpt-6-astra')
  return isObsoleteModel ? { ...DEFAULT_SIDE_QUESTION_MODEL } : rawModel
}

export function resolveSelfHealedSideQuestionModel(
  curr: SideQuestionModelConfig,
  providers: ProviderInfo[],
  routing: { seniorModel?: { providerID?: string; modelID?: string; name?: string } } | null
): SideQuestionModelConfig {
  const mId = (curr?.modelID || '').toLowerCase()
  const isObsolete =
    isRetiredStoredModelId(mId) ||
    mId.includes('gpt-6.1') ||
    mId.includes('gpt-6-1') ||
    mId === 'gpt-6-astra'
  const provider = providers.find((p) => p.id === curr?.providerID)
  const modelExists = provider && provider.models && Boolean(provider.models[curr.modelID])

  if (!modelExists || isObsolete) {
    const seniorProvId = routing?.seniorModel?.providerID
    const seniorModId = routing?.seniorModel?.modelID
    if (seniorProvId && seniorModId) {
      const seniorProv = providers.find((p) => p.id === seniorProvId)
      if (seniorProv?.models?.[seniorModId]) {
        return {
          providerID: seniorProvId,
          modelID: seniorModId,
          name: (seniorProv.models[seniorModId] as any)?.name || routing?.seniorModel?.name || seniorModId,
        }
      }
    }
    const obsidian = providers.find((p) => p.id === 'obsidian')
    if (obsidian?.models && obsidian.models['gpt-6.2-sol']) {
      return {
        providerID: 'obsidian',
        modelID: 'gpt-6.2-sol',
        name: (obsidian.models['gpt-6.2-sol'] as any)?.name || 'gpt-6.2-sol',
      }
    }
    if (obsidian?.models && obsidian.models['gpt-6.2-astra']) {
      return {
        providerID: 'obsidian',
        modelID: 'gpt-6.2-astra',
        name: (obsidian.models['gpt-6.2-astra'] as any)?.name || 'gpt-6.2-astra',
      }
    }
    const prioritized = [
      ...providers.filter((p) => p.id !== 'opencode'),
      ...providers.filter((p) => p.id === 'opencode'),
    ]
    for (const p of prioritized) {
      const keys = Object.keys(p.models || {})
      if (keys.length > 0) {
        const k = keys[0]
        return { providerID: p.id, modelID: k, name: (p.models[k] as any)?.name || k }
      }
    }
  }
  return curr
}
