import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ProviderInfo } from '../../types/opencode'
import { buildActiveRoutingModelSet } from '../../utils/model-filter'
import {
  buildGroupedModelsForDropdown,
  resolveEffectivePromptModel,
} from './prompt-input-helpers'

const LIVE_PROVIDERS: ProviderInfo[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    models: {
      'gpt-6.2-sol': { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol' },
      'gpt-6.2-astra': { id: 'gpt-6.2-astra', name: 'gpt-6.2-astra' },
      'grok-4.7': { id: 'grok-4.7', name: 'grok-4.7' },
    },
  } as ProviderInfo,
]

describe('PromptInput model reconciliation (prompt-input-helpers.ts)', () => {
  it('evicts retired gpt-6.1-sol stored draft and resolves activeSession.model gpt-6.2-sol', () => {
    const res = resolveEffectivePromptModel({
      providers: LIVE_PROVIDERS,
      activeSessionModel: { providerID: 'obsidian', id: 'gpt-6.2-sol' },
      storedDraftModel: { providerID: 'obsidian', modelID: 'gpt-6.1-sol', name: 'gpt-6.1-sol' },
      currentSelectedModel: { providerID: 'obsidian', modelID: 'gpt-6.1-sol' },
      seniorModel: { providerID: 'obsidian', modelID: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    })

    assert.equal(res.shouldScrubDraftModel, true)
    assert.deepEqual(res.model, {
      providerID: 'obsidian',
      modelID: 'gpt-6.2-sol',
      name: 'gpt-6.2-sol',
    })
  })

  it('heals a retired session model to seniorModel when providers no longer serve the old model', () => {
    const res = resolveEffectivePromptModel({
      providers: LIVE_PROVIDERS,
      activeSessionModel: { providerID: 'obsidian', id: 'gpt-6.1-sol' },
      storedDraftModel: null,
      currentSelectedModel: { providerID: 'obsidian', modelID: 'gpt-6.1-sol' },
      seniorModel: { providerID: 'obsidian', modelID: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
    })

    assert.equal(res.shouldScrubDraftModel, false)
    assert.equal(res.model?.modelID, 'gpt-6.2-sol')
  })

  it('blocks retired gpt-6.1-sol draft even before providers finish loading', () => {
    const res = resolveEffectivePromptModel({
      providers: [],
      activeSessionModel: null,
      storedDraftModel: { providerID: 'obsidian', modelID: 'gpt-6.1-sol' },
      seniorModel: null,
    })

    assert.equal(res.model, null)
  })

  it('keeps future active models visible in dropdown via routing SSOT without hardcoded allowlists', () => {
    const futureProviders: ProviderInfo[] = [
      {
        id: 'obsidian',
        name: 'Obsidian',
        models: {
          'gpt-6.3-sol': { id: 'gpt-6.3-sol', name: 'GPT-6.3 Sol' },
        },
      } as ProviderInfo,
    ]
    const activeIds = buildActiveRoutingModelSet({
      seniorModel: { providerID: 'obsidian', modelID: 'gpt-6.3-sol' },
      activeStandaloneModelIds: ['obsidian/gpt-6.3-sol'],
    })

    const groups = buildGroupedModelsForDropdown(
      futureProviders,
      '',
      undefined,
      undefined,
      activeIds
    )
    assert.equal(groups.length, 1)
    assert.equal(groups[0].models[0].id, 'gpt-6.3-sol')
  })

  it('evicts stale hidden opencode/big-pickle draft and prioritizes non-opencode providers', () => {
    const mixedProviders: ProviderInfo[] = [
      {
        id: 'opencode',
        name: 'OpenCode',
        models: {
          'big-pickle': { id: 'big-pickle', name: 'Big Pickle' },
        },
      } as ProviderInfo,
      {
        id: 'obsidian',
        name: 'obsidian',
        models: {
          'gpt-6.2-astra': { id: 'gpt-6.2-astra', name: 'gpt-6.2-astra' },
          'gpt-6.2-sol': { id: 'gpt-6.2-sol', name: 'gpt-6.2-sol' },
        },
      } as ProviderInfo,
    ]

    const res = resolveEffectivePromptModel({
      providers: mixedProviders,
      activeSessionModel: null,
      storedDraftModel: { providerID: 'opencode', modelID: 'big-pickle', name: 'Big Pickle' },
      currentSelectedModel: { providerID: 'opencode', modelID: 'big-pickle', name: 'Big Pickle' },
      seniorModel: { providerID: 'obsidian', modelID: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
      modelVisibility: { 'opencode/big-pickle': false },
    })

    assert.equal(res.shouldScrubDraftModel, true)
    assert.deepEqual(res.model, {
      providerID: 'obsidian',
      modelID: 'gpt-6.2-sol',
      name: 'gpt-6.2-sol',
    })

    const groups = buildGroupedModelsForDropdown(
      mixedProviders,
      '',
      { 'opencode/big-pickle': true, 'obsidian/gpt-6.2-sol': true, 'obsidian/gpt-6.2-astra': true },
      {},
      new Set(['obsidian/gpt-6.2-sol', 'obsidian/gpt-6.2-astra'])
    )
    assert.equal(groups[0].providerID, 'obsidian')
    assert.equal(groups[1].providerID, 'opencode')
  })
})
