import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createDefaultSettings, type ModelGroup, type ModelItem, type RoutingSettings } from '../../utils/model-router'
import {
  addGroup,
  addModelToGroup,
  addStandaloneModel,
  applyWorkflowSelection,
  bindSubagent,
  bindingValue,
  deleteGroup,
  normalizeSelection,
  patchGroup,
  removeModel,
  removeStandalone,
  setModelPriority,
  setModelTimeout,
  toggleGroupEnabled,
  toggleModelEnabled,
  toggleStandalone,
} from './router-settings-ops'

function makeSettings(partial: Partial<RoutingSettings> = {}): RoutingSettings {
  const base = createDefaultSettings()
  return {
    ...base,
    groups: [
      {
        id: 'g1',
        name: 'Primary Group',
        priority: 80,
        enabled: true,
        strategy: 'priority-fallback',
        models: [
          { id: 'm-alpha', name: 'Alpha', priority: 70, ttftTimeout: 30, enabled: true },
          { id: 'm-beta', name: 'Beta', priority: 50, ttftTimeout: 20, enabled: true },
        ],
      },
      {
        id: 'g2',
        name: 'Backup Group',
        priority: 40,
        enabled: false,
        strategy: 'priority-fallback',
        models: [],
      },
    ],
    activeGroupIds: ['g1'],
    standaloneModels: [
      { id: 'm-alpha', name: 'Alpha Standalone', priority: 90, ttftTimeout: 45, enabled: true },
      { id: 'm-gamma', name: 'Gamma', priority: 60, ttftTimeout: 25, enabled: false },
    ],
    activeStandaloneModelIds: ['m-alpha'],
    selectedActiveTarget: 'all-active',
    ...partial,
  }
}

describe('router-settings-ops pure transforms', () => {
  it('updates model priority and timeout across groups and standalone lists while re-sorting descending', () => {
    const initial = makeSettings()
    const reprioritized = setModelPriority(initial, 'm-gamma', 95)
    assert.deepEqual(reprioritized.standaloneModels.map((m) => m.id), ['m-gamma', 'm-alpha'])
    assert.equal(initial.standaloneModels[0].id, 'm-alpha')

    const timed = setModelTimeout(reprioritized, 'm-alpha', 120)
    assert.equal(timed.groups[0].models.find((m) => m.id === 'm-alpha')?.ttftTimeout, 120)
    assert.equal(timed.standaloneModels.find((m) => m.id === 'm-alpha')?.ttftTimeout, 120)
  })

  it('adds, toggles, and removes standalone models while healing selectedActiveTarget', () => {
    const initial = makeSettings({ selectedActiveTarget: 'model:m-alpha' })
    const dup = addStandaloneModel(initial, {
      id: 'm-alpha',
      name: 'Duplicate',
      priority: 100,
      ttftTimeout: 30,
      enabled: true,
    })
    assert.equal(dup, null)

    const added = addStandaloneModel(initial, {
      id: 'm-new',
      name: 'New Model',
      priority: 99,
      ttftTimeout: 35,
      enabled: true,
      tags: ['standalone'],
    })
    assert.ok(added)
    assert.equal(added.standaloneModels[0].id, 'm-new')
    assert.ok(added.activeStandaloneModelIds.includes('m-new'))

    const toggledOff = toggleStandalone(added, 'm-new')
    assert.equal(toggledOff.standaloneModels.find((m) => m.id === 'm-new')?.enabled, false)
    assert.ok(!toggledOff.activeStandaloneModelIds.includes('m-new'))

    const toggledOn = toggleStandalone(toggledOff, 'm-new')
    assert.equal(toggledOn.standaloneModels.find((m) => m.id === 'm-new')?.enabled, true)
    assert.ok(toggledOn.activeStandaloneModelIds.includes('m-new'))

    const removed = removeStandalone(toggledOn, 'm-alpha')
    assert.equal(removed.selectedActiveTarget, 'all-active')
    assert.ok(!removed.standaloneModels.some((m) => m.id === 'm-alpha'))
    assert.ok(!removed.activeStandaloneModelIds.includes('m-alpha'))
  })

  it('manages legacy group lifecycle and group-scoped model mutations immutably', () => {
    const initial = makeSettings({ selectedActiveTarget: 'group:g1' })
    const addedGroup = addGroup(initial)
    assert.equal(addedGroup.groups.length, 3)
    const created: ModelGroup = addedGroup.groups[2]
    assert.ok(addedGroup.activeGroupIds.includes(created.id))

    const patched = patchGroup(addedGroup, created.id, { name: 'Custom Pool', priority: 77 })
    assert.equal(patched.groups[2].name, 'Custom Pool')
    assert.equal(patched.groups[2].priority, 77)

    const model: ModelItem = { id: 'm-z', name: 'Zeta', priority: 88, ttftTimeout: 20, enabled: true }
    const withModel = addModelToGroup(patched, created.id, model)
    assert.equal(withModel.groups[2].models.length, 1)
    assert.equal(addModelToGroup(withModel, created.id, model).groups[2].models.length, 1)

    const disabledInGroup = toggleModelEnabled(withModel, 'm-z', created.id)
    assert.equal(disabledInGroup.groups[2].models[0].enabled, false)

    const afterRemove = removeModel(disabledInGroup, 'm-z', created.id)
    assert.equal(afterRemove.groups[2].models.length, 0)

    const toggledGroup = toggleGroupEnabled(afterRemove, 'g2')
    assert.equal(toggledGroup.groups[1].enabled, true)
    assert.ok(toggledGroup.activeGroupIds.includes('g2'))

    const deleted = deleteGroup(toggledGroup, 'g1')
    assert.equal(deleted.selectedActiveTarget, 'all-active')
    assert.ok(!deleted.groups.some((g) => g.id === 'g1'))
    assert.ok(!deleted.activeGroupIds.includes('g1'))
  })

  it('normalizes workflow selection and binds subagents to models or top group models', () => {
    const initial = makeSettings({ selectedActiveTarget: 'g1' })
    assert.equal(normalizeSelection(initial), 'group:g1')
    assert.equal(normalizeSelection(makeSettings({ selectedActiveTarget: 'm-alpha' })), 'model:m-alpha')
    assert.equal(normalizeSelection(makeSettings({ selectedActiveTarget: 'missing-id' })), 'all-active')

    const selectedGroup = applyWorkflowSelection(initial, 'group:g2')
    assert.equal(selectedGroup.selectedActiveTarget, 'group:g2')
    assert.deepEqual(selectedGroup.activeGroupIds, ['g2'])

    const allActive = applyWorkflowSelection(selectedGroup, 'all-active')
    assert.deepEqual(allActive.activeGroupIds, ['g1'])

    const boundGroup = bindSubagent(initial, 'prometheus', 'group:g1')
    assert.equal(boundGroup.subagents.prometheus.targetType, 'group')
    assert.equal(boundGroup.subagents.prometheus.targetId, 'g1')
    assert.equal(boundGroup.subagents.prometheus.targetModelId, 'm-alpha')
    assert.equal(bindingValue(boundGroup.subagents.prometheus), 'group:g1')

    const boundModel = bindSubagent(boundGroup, 'atlas', 'model:m-gamma')
    assert.equal(boundModel.subagents.atlas.targetType, 'model')
    assert.equal(boundModel.subagents.atlas.targetModelId, 'm-gamma')
    assert.equal(bindingValue(boundModel.subagents.atlas), 'model:m-gamma')
  })
})
