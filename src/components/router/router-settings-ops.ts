import type { ModelGroup, ModelItem, RoutingSettings, SubagentBinding } from '../../utils/model-router'

// Applies an immutable transform to every model matching `id` across groups and standalone lists.
export function mapModels(
  settings: RoutingSettings,
  id: string,
  map: (model: ModelItem) => ModelItem,
): RoutingSettings {
  return {
    ...settings,
    groups: settings.groups.map((group) => ({
      ...group,
      models: group.models.map((model) => (model.id === id ? map(model) : model)),
    })),
    standaloneModels: settings.standaloneModels.map((model) => (model.id === id ? map(model) : model)),
  }
}

// Updates a model's priority everywhere it appears and re-sorts affected lists descending.
export function setModelPriority(settings: RoutingSettings, id: string, priority: number): RoutingSettings {
  const next = mapModels(settings, id, (model) => ({ ...model, priority }))
  return {
    ...next,
    standaloneModels: [...next.standaloneModels].sort((a, b) => b.priority - a.priority),
    groups: next.groups.map((group) => ({
      ...group,
      models: [...group.models].sort((a, b) => b.priority - a.priority),
    })),
  }
}

// Updates a model's TTFT timeout across all groups and standalone entries.
export function setModelTimeout(settings: RoutingSettings, id: string, ttftTimeout: number): RoutingSettings {
  return mapModels(settings, id, (model) => ({ ...model, ttftTimeout }))
}

// Toggles a model's enabled flag inside a specific group (or standalone list when `groupId` is null).
export function toggleModelEnabled(settings: RoutingSettings, id: string, groupId: string | null): RoutingSettings {
  return {
    ...settings,
    groups: settings.groups.map((group) =>
      groupId && group.id !== groupId
        ? group
        : { ...group, models: group.models.map((model) => (model.id === id ? { ...model, enabled: !model.enabled } : model)) },
    ),
    standaloneModels:
      groupId === null
        ? settings.standaloneModels.map((model) => (model.id === id ? { ...model, enabled: !model.enabled } : model))
        : settings.standaloneModels,
  }
}

// Toggles a standalone model's enabled state and synchronizes `activeStandaloneModelIds`.
export function toggleStandalone(settings: RoutingSettings, id: string): RoutingSettings {
  const active = new Set(settings.activeStandaloneModelIds)
  const enabling = !(settings.standaloneModels.find((model) => model.id === id)?.enabled && active.has(id))
  if (enabling) active.add(id)
  else active.delete(id)
  return {
    ...settings,
    activeStandaloneModelIds: [...active],
    standaloneModels: settings.standaloneModels.map((model) =>
      model.id === id ? { ...model, enabled: enabling } : model,
    ),
  }
}

// Appends a new standalone model sorted by priority and activates it, or returns null on duplicate ID.
export function addStandaloneModel(settings: RoutingSettings, model: ModelItem): RoutingSettings | null {
  if (settings.standaloneModels.some((item) => item.id === model.id)) return null
  return {
    ...settings,
    standaloneModels: [...settings.standaloneModels, model].sort((a, b) => b.priority - a.priority),
    activeStandaloneModelIds: [...new Set([...settings.activeStandaloneModelIds, model.id])],
  }
}

// Removes a standalone model and resets `selectedActiveTarget` if it targeted that model.
export function removeStandalone(settings: RoutingSettings, id: string): RoutingSettings {
  const selected = settings.selectedActiveTarget === `model:${id}` ? 'all-active' : settings.selectedActiveTarget
  return {
    ...settings,
    selectedActiveTarget: selected,
    standaloneModels: settings.standaloneModels.filter((model) => model.id !== id),
    activeStandaloneModelIds: settings.activeStandaloneModelIds.filter((item) => item !== id),
  }
}

// Removes a model entry from a specific legacy group without touching other groups.
export function removeModel(settings: RoutingSettings, id: string, groupId: string): RoutingSettings {
  return {
    ...settings,
    groups: settings.groups.map((group) =>
      group.id === groupId ? { ...group, models: group.models.filter((model) => model.id !== id) } : group,
    ),
  }
}

// Inserts a unique model into a legacy group and keeps group models sorted by priority descending.
export function addModelToGroup(settings: RoutingSettings, groupId: string, model: ModelItem): RoutingSettings {
  return {
    ...settings,
    groups: settings.groups.map((group) => {
      if (group.id !== groupId || group.models.some((item) => item.id === model.id)) return group
      return { ...group, models: [...group.models, model].sort((a, b) => b.priority - a.priority) }
    }),
  }
}

// Applies a partial metadata patch to a legacy model group by ID.
export function patchGroup(settings: RoutingSettings, groupId: string, patch: Partial<ModelGroup>): RoutingSettings {
  return {
    ...settings,
    groups: settings.groups.map((group) => (group.id === groupId ? { ...group, ...patch } : group)),
  }
}

// Toggles a legacy group's enabled flag and updates `activeGroupIds` accordingly.
export function toggleGroupEnabled(settings: RoutingSettings, groupId: string): RoutingSettings {
  const group = settings.groups.find((item) => item.id === groupId)
  const enabled = !(group?.enabled ?? false)
  const active = settings.activeGroupIds.filter((id) => id !== groupId)
  if (enabled) active.push(groupId)
  return {
    ...settings,
    activeGroupIds: active,
    groups: settings.groups.map((item) => (item.id === groupId ? { ...item, enabled } : item)),
  }
}

// Appends a new empty legacy model group and marks it active.
/** @deprecated Groups stay in the file and are not offered in the panel. */
export function addGroup(settings: RoutingSettings): RoutingSettings {
  const id = `group-${Date.now()}`
  const group: ModelGroup = {
    id,
    name: '新自定义分组',
    description: '阶梯优先级级联降级策略',
    priority: 50,
    enabled: true,
    strategy: 'priority-fallback',
    models: [],
  }
  return {
    ...settings,
    groups: [...settings.groups, group],
    activeGroupIds: [...settings.activeGroupIds, id],
  }
}

// Deletes a legacy model group and falls back to `all-active` if it was selected.
export function deleteGroup(settings: RoutingSettings, groupId: string): RoutingSettings {
  const selected = settings.selectedActiveTarget === `group:${groupId}` ? 'all-active' : settings.selectedActiveTarget
  return {
    ...settings,
    selectedActiveTarget: selected,
    groups: settings.groups.filter((group) => group.id !== groupId),
    activeGroupIds: settings.activeGroupIds.filter((id) => id !== groupId),
  }
}

// Normalizes `selectedActiveTarget` to `all-active`, `group:<id>`, or `model:<id>`.
export function normalizeSelection(settings: RoutingSettings): string {
  const selected = settings.selectedActiveTarget
  if (selected === 'all-active') return selected
  if (selected.startsWith('group:') || selected.startsWith('model:')) return selected
  if (settings.groups.some((group) => group.id === selected)) return `group:${selected}`
  if (settings.standaloneModels.some((model) => model.id === selected)) return `model:${selected}`
  return 'all-active'
}

// Updates `selectedActiveTarget` (and `activeGroupIds` when selecting `all-active` or a group).
export function applyWorkflowSelection(settings: RoutingSettings, value: string): RoutingSettings {
  if (value === 'all-active') {
    return {
      ...settings,
      selectedActiveTarget: 'all-active',
      activeGroupIds: settings.groups.filter((group) => group.enabled).map((group) => group.id),
    }
  }
  if (value.startsWith('group:')) {
    return { ...settings, selectedActiveTarget: value, activeGroupIds: [value.slice('group:'.length)] }
  }
  return { ...settings, selectedActiveTarget: value }
}

// Formats a subagent binding as a `<targetType>:<targetId>` select value.
export function bindingValue(agent: SubagentBinding): string {
  if (agent.targetType && agent.targetId) return `${agent.targetType}:${agent.targetId}`
  if (agent.targetModelId) return `model:${agent.targetModelId}`
  return ''
}

// Binds a subagent role to a `model:<id>` or `group:<id>` target while resolving its top model ID.
export function bindSubagent(settings: RoutingSettings, role: string, value: string): RoutingSettings {
  const splitAt = value.indexOf(':')
  const targetType = value.slice(0, splitAt) === 'group' ? 'group' : 'model'
  const targetId = value.slice(splitAt + 1)
  let targetModelId = targetId
  if (targetType === 'group') {
    const group = settings.groups.find((item) => item.id === targetId)
    const top = group ? [...group.models].sort((a, b) => b.priority - a.priority)[0] : undefined
    if (top) targetModelId = top.id
  }
  const current = settings.subagents[role]
  return {
    ...settings,
    subagents: {
      ...settings.subagents,
      [role]: {
        ...current,
        role,
        targetType,
        targetId,
        targetModelId,
        readOnly: current?.readOnly ?? false,
      },
    },
  }
}
