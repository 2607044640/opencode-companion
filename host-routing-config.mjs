/**
 * Host SSOT readers/writers for OpenCode model routing config and model context profiles.
 * Owns ROUTING_SSOT_PATHS, MODEL_PROFILE_PATHS, resolveModelProfiles, resolveRoutingConfig, writeRoutingDocument.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const ROUTING_SSOT_PATHS = [
  'C:\\ObsidianNote\\.opencode\\opencode-routing.json',
  'C:/ObsidianNote/.opencode/opencode-routing.json',
  path.join(os.homedir(), '.config', 'opencode-win', 'opencode-routing.json'),
  '/home/developer/.config/opencode/opencode-routing.json',
  '/home/developer/projects/ObsidianNote/.opencode/opencode-routing.json',
]

export const MODEL_PROFILE_PATHS = [
  'C:\\AIModelRegistry\\registry.json',
  'C:/AIModelRegistry/registry.json',
  '/mnt/c/AIModelRegistry/registry.json',
  'C:\\AICore\\skills\\OpenCodeDataControl\\scripts\\data\\model_profiles.json',
  'C:/AICore/skills/OpenCodeDataControl/scripts/data/model_profiles.json',
  '/mnt/c/AICore/skills/OpenCodeDataControl/scripts/data/model_profiles.json',
  '/home/developer/projects/AICore/skills/OpenCodeDataControl/scripts/data/model_profiles.json',
]

export function resolveModelProfiles(customPath = null) {
  const candidatePaths = customPath ? [customPath] : MODEL_PROFILE_PATHS
  let targetPath = null
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      targetPath = p
      break
    }
  }

  if (!targetPath) {
    return { ok: false, error: 'model profiles not found' }
  }

  try {
    const content = fs.readFileSync(targetPath, 'utf8')
    const data = JSON.parse(content)
    let profiles = data.profiles || {}
    let aliases = data.aliases || {}
    let defaultModelId = data.default_model_id || 'unknown'

    if (data.models && typeof data.models === 'object') {
      profiles = {}
      aliases = {}
      if (!customPath) {
        for (const bp of MODEL_PROFILE_PATHS) {
          if (bp !== targetPath && bp.endsWith('model_profiles.json') && fs.existsSync(bp)) {
            try {
              const baseData = JSON.parse(fs.readFileSync(bp, 'utf8'))
              if (baseData && typeof baseData.profiles === 'object') {
                Object.assign(profiles, baseData.profiles)
              }
              if (baseData && typeof baseData.aliases === 'object') {
                Object.assign(aliases, baseData.aliases)
              }
              break
            } catch {}
          }
        }
      }
      for (const [mid, mdata] of Object.entries(data.models)) {
        if (mdata && mdata.context) {
          profiles[mid] = {
            ...(profiles[mid] || {}),
            display_name: mdata.display_name || profiles[mid]?.display_name || mid,
            family: mdata.family || profiles[mid]?.family || 'unknown',
            ...mdata.context,
          }
        }
        if (mdata && Array.isArray(mdata.aliases)) {
          for (const alias of mdata.aliases) {
            aliases[alias] = mid
          }
        }
      }
      if (!profiles.unknown) {
        profiles.unknown = {
          display_name: 'Unknown / unlisted model',
          family: 'unknown',
          api_context_tokens: 200000,
          effective_context_tokens: 180000,
          warn_tokens: 120000,
          human_gate_tokens: 160000,
          reset_tokens: 180000,
        }
      }
      defaultModelId = (data.roles?.default_model || 'unknown').split('/').pop() || 'unknown'
    }

    return {
      ok: true,
      path: targetPath,
      version: data.version || 1,
      default_model_id: defaultModelId,
      aliases,
      profiles,
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function locateRoutingFile(customPath = null) {
  const candidatePaths = customPath ? [customPath] : ROUTING_SSOT_PATHS
  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      try {
        return { ok: true, path: candidate, content: fs.readFileSync(candidate, 'utf8') }
      } catch (err) {
        return { ok: false, status: 500, error: err instanceof Error ? err.message : String(err) }
      }
    }
  }
  return { ok: false, status: 404, error: 'routing config not found' }
}

export function writeRoutingDocument(document, baseRevision, customPath = null) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return { ok: false, status: 400, error: 'document must be an object' }
  }
  if (!Array.isArray(document.standaloneModels)) {
    return { ok: false, status: 400, error: 'standaloneModels must be an array' }
  }
  const located = locateRoutingFile(customPath)
  if (!located.ok) return located
  let current = {}
  try {
    current = JSON.parse(located.content)
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : String(err) }
  }
  if (typeof baseRevision === 'number' && current.revision !== baseRevision) {
    return {
      ok: false,
      status: 409,
      error: 'revision conflict',
      revision: current.revision,
      document: current,
    }
  }
  const next = {
    ...current,
    ...document,
    groups: Array.isArray(current.groups) ? current.groups : [],
    activeGroupIds: Array.isArray(current.activeGroupIds) ? current.activeGroupIds : [],
    revision: (typeof current.revision === 'number' ? current.revision : 0) + 1,
    updatedAt: new Date().toISOString(),
  }
  const text = `${JSON.stringify(next, null, 2)}\n`
  const tmp = `${located.path}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, located.path)
  return { ok: true, path: located.path, revision: next.revision, document: next }
}

export function resolveRoutingConfig(customPath = null) {
  const located = locateRoutingFile(customPath)
  if (!located.ok) return located
  const targetPath = located.path

  try {
    const content = located.content
    const data = JSON.parse(content)

    let target = data.selectedActiveTarget || null
    if (!target && data.subagents?.executor?.targetId) {
      target = data.subagents.executor.targetId
    }
    if (!target && data.subagents?.planner?.targetId) {
      target = data.subagents.planner.targetId
    }
    if (!target && Array.isArray(data.activeStandaloneModelIds) && data.activeStandaloneModelIds.length > 0) {
      target = data.activeStandaloneModelIds[0]
    }
    if (!target && Array.isArray(data.standaloneModels)) {
      const primary = data.standaloneModels.find((m) => m && m.enabled && m.tags?.includes('primary'))
      if (primary) target = primary.id
    }

    let seniorModel = null
    if (target && typeof target === 'string' && target.includes('/')) {
      const [providerID, ...rest] = target.split('/')
      const modelID = rest.join('/')
      let name = `${modelID}`
      if (Array.isArray(data.standaloneModels)) {
        const found = data.standaloneModels.find((m) => m && m.id === target)
        if (found?.name) name = found.name
      }
      seniorModel = {
        providerID,
        modelID,
        name,
      }
    }

    const modelProfiles = resolveModelProfiles()

    return {
      ok: true,
      path: targetPath,
      selectedActiveTarget: target,
      seniorModel,
      activeStandaloneModelIds: data.activeStandaloneModelIds || [],
      revision: typeof data.revision === 'number' ? data.revision : 0,
      document: data,
      subagents: data.subagents || {},
      modelProfiles: modelProfiles.ok ? modelProfiles : undefined,
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
