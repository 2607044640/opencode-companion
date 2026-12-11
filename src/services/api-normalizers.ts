/**
 * Defensive schema normalization & error-classification boundary for daemon payloads.
 * Pure functions only (extra="allow" + safe defaults) — no network I/O or mutable module state.
 */
import type {
  Project,
  Session,
  Message,
  MessagePart,
  MessageInfo,
  FilePart,
} from '../types/opencode'
import {
  canonicalizeDirectoryForMode,
  type BackendMode,
} from '../utils/backend-mode'
import {
  normalizeV2Message,
  normalizeV2Project,
} from './v2-adapter'

export function normalizeProject(raw: any): Project {
  return normalizeV2Project(raw)
}

export interface CanonicalProjectMeta {
  readonly name: string
  readonly defaultWorktree: string
  readonly defaultColor: string
  readonly fallbackId: string
}

export const CANONICAL_PROJECTS: readonly CanonicalProjectMeta[] = [
  {
    name: 'APISpace',
    defaultWorktree: '/home/developer/projects/APISpace',
    defaultColor: 'blue',
    fallbackId: '53aa51360d45a83713b344d0fec6eb07e226c45b',
  },
  {
    name: 'ObsidianDev',
    defaultWorktree: '/home/developer/projects/ObsidianDev',
    defaultColor: 'magenta',
    fallbackId: 'e2502d34ac60eb75b1dc17feed238fddebf26c12',
  },
  {
    name: 'ObsidianNote',
    defaultWorktree: '/home/developer/projects/ObsidianNote',
    defaultColor: 'purple',
    fallbackId: '28409f34b07f22051233c7be93e4dffc8034e88e',
  },
  {
    name: 'AISpace',
    defaultWorktree: '/home/developer/projects/AISpace',
    defaultColor: 'cyan',
    fallbackId: 'af780317cdbe4ad0e34fd43acd12b34ac3093bed',
  },
] as const

export function matchCanonicalWorkspace(worktree?: string, name?: string): CanonicalProjectMeta | null {
  const normPath = (worktree || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const normName = (name || '').trim().toLowerCase()
  const baseName = normPath.split('/').filter(Boolean).pop() || ''

  for (const meta of CANONICAL_PROJECTS) {
    const metaLower = meta.name.toLowerCase()
    if (normName === metaLower) return meta
    if (baseName === metaLower) return meta
    if (normPath.endsWith('/' + metaLower)) return meta
  }
  return null
}

export function resolveAgentName(agentName?: string): string | undefined {
  if (!agentName || agentName === 'Default Agent') return undefined
  const key = agentName.trim().toLowerCase()
  const map: Record<string, string> = {
    atlas: 'build',
    'atlas - plan executor': 'build',
    sisyphus: 'build',
    'sisyphus - ultraworker': 'build',
    prometheus: 'plan',
    'prometheus - plan builder': 'plan',
    momus: 'plan',
    'momus - plan critic': 'plan',
    plan: 'plan',
    build: 'build',
    scout: 'scout',
    explore: 'explore',
    general: 'general',
    'atlas-executor': 'atlas-executor',
    'prometheus-planner': 'prometheus-planner',
    researcher: 'researcher',
    worker: 'worker',
  }
  return map[key] || key
}

export function deduplicateAndFilterProjectsForMode(
  rawProjects: Project[],
  backendMode: BackendMode = 'linux'
): Project[] {
  const matchedMap = new Map<string, Project[]>()
  for (const meta of CANONICAL_PROJECTS) {
    matchedMap.set(meta.name, [])
  }

  let globalProject: Project | null = null

  for (const raw of rawProjects) {
    if (raw.id === 'global' || raw.worktree === '/') {
      globalProject = raw
      continue
    }

    // AICore is an internal skill/rule directory, strictly not an OpenCode project
    const normName = (raw.name || '').trim().toLowerCase()
    const normWorktree = (raw.worktree || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    if (normName === 'aicore' || normWorktree.endsWith('/aicore') || normWorktree === 'c:/aicore') {
      continue
    }

    const matched = matchCanonicalWorkspace(raw.worktree, raw.name)
    if (matched) {
      const list = matchedMap.get(matched.name)!
      list.push(raw)
    }
  }

  const canonicalList: Project[] = CANONICAL_PROJECTS.map((meta) => {
    const matches = matchedMap.get(meta.name) || []

    if (matches.length === 0) {
      return {
        id: meta.fallbackId,
        worktree: canonicalizeDirectoryForMode(meta.defaultWorktree, backendMode) || meta.defaultWorktree,
        name: meta.name,
        vcs: 'git',
        icon: { color: meta.defaultColor },
        time: { created: Date.now(), updated: Date.now() },
        associatedIds: [meta.fallbackId],
      }
    }

    const allIds = Array.from(new Set(matches.map((m) => m.id).filter(Boolean)))
    const primary =
      matches.find((m) => m.id === meta.fallbackId) ||
      matches.find((m) => m.name && m.name.toLowerCase() === meta.name.toLowerCase()) ||
      matches[0]

    const chosenColor =
      matches.find((m) => m.icon?.color)?.icon?.color || meta.defaultColor

    // Use the worktree provided by the daemon, normalized to the active backend mode
    let chosenWorktree = primary.worktree || meta.defaultWorktree
    try {
      chosenWorktree = canonicalizeDirectoryForMode(chosenWorktree, backendMode) || chosenWorktree
    } catch {
      // keep raw worktree if outside canonical roots
    }

    return {
      ...primary,
      id: primary.id || meta.fallbackId,
      name: meta.name,
      worktree: chosenWorktree,
      icon: { color: chosenColor },
      associatedIds: allIds,
    }
  })

  if (globalProject) {
    canonicalList.push(globalProject)
  }

  return canonicalList
}

export function sanitizeSessionTitle(rawTitle: unknown, defaultFallback = 'Untitled Session'): string {
  let coerced = String(rawTitle ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  coerced = coerced.replace(/^(?:cpen|cpec|cen|cec|cpn|cpc|cpe\+n|cpe\+c)\b[:\s]*/i, '').trim()
  if (coerced.length > 48) {
    coerced = `${coerced.slice(0, 48).trimEnd()}...`
  }
  return coerced || defaultFallback
}

export function normalizeSession(raw: any): Session {
  if (!raw || typeof raw !== 'object') {
    return {
      id: 'unknown',
      slug: 'unknown',
      projectID: 'global',
      directory: '',
      title: 'Untitled Session',
      agent: 'Default Agent',
      model: { id: '', providerID: '' },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      cost: 0,
      time: { created: 0, updated: 0 },
    }
  }
  return {
    ...raw,
    id: String(raw.id || ''),
    slug: String(raw.slug || raw.id || ''),
    projectID: String(raw.projectID || raw.project_id || 'global'),
    parentID: raw.parentID ? String(raw.parentID) : undefined,
    directory: String(
      raw.directory ||
      raw.location?.directory ||
      (typeof raw.path === 'string' && raw.path.startsWith('/') ? raw.path : '') ||
      (typeof raw.subpath === 'string' ? '/' + raw.subpath.replace(/^\/+/, '') : '') ||
      ''
    ),
    title: sanitizeSessionTitle(raw.title, 'Untitled Session'),
    agent: raw.agent && raw.agent !== 'Default Agent'
      ? (resolveAgentName(String(raw.agent)) || String(raw.agent))
      : '',
    model: {
      id: String(raw.model?.id || raw.model?.modelID || ''),
      providerID: String(raw.model?.providerID || ''),
      variant: raw.model?.variant ? String(raw.model.variant) : undefined,
    },
    tokens: {
      input: Number(raw.tokens?.input || 0),
      output: Number(raw.tokens?.output || 0),
      reasoning: Number(raw.tokens?.reasoning || 0),
      cache: {
        read: Number(raw.tokens?.cache?.read || 0),
        write: Number(raw.tokens?.cache?.write || 0),
      },
    },
    cost: Number(raw.cost || 0),
    summary: raw.summary && typeof raw.summary === 'object'
      ? {
          additions: Number(raw.summary.additions || 0),
          deletions: Number(raw.summary.deletions || 0),
          files: Number(raw.summary.files || 0),
        }
      : undefined,
    time: {
      created: Number(raw.time?.created || 0),
      updated: Number(raw.time?.updated || raw.time?.created || 0),
    },
    revert: raw.revert && typeof raw.revert === 'object' && raw.revert.messageID
      ? {
          messageID: String(raw.revert.messageID),
          partID: raw.revert.partID ? String(raw.revert.partID) : undefined,
          snapshot: raw.revert.snapshot ? String(raw.revert.snapshot) : undefined,
          diff: raw.revert.diff ? String(raw.revert.diff) : undefined,
        }
      : undefined,
    metadata: raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : undefined,
  }
}

/** A message.updated frame often arrives before tokens are filled. Do not let that zero wipe a real count. */
export function mergeMessageInfo(prev: MessageInfo, next: MessageInfo): MessageInfo {
  const prevSum =
    (prev.tokens?.input || 0) +
    (prev.tokens?.output || 0) +
    (prev.tokens?.reasoning || 0) +
    (prev.tokens?.cache?.read || 0) +
    (prev.tokens?.cache?.write || 0)
  const nextSum =
    (next.tokens?.input || 0) +
    (next.tokens?.output || 0) +
    (next.tokens?.reasoning || 0) +
    (next.tokens?.cache?.read || 0) +
    (next.tokens?.cache?.write || 0)
  return {
    ...prev,
    ...next,
    tokens: nextSum > 0 || prevSum === 0 ? next.tokens : prev.tokens,
    cost: next.cost || prev.cost,
    finish: next.finish || prev.finish,
    error: next.error || prev.error,
    time: {
      created: next.time?.created || prev.time.created,
      completed: next.time?.completed || prev.time.completed,
    },
  }
}

export function normalizeMessageInfo(raw: any): MessageInfo {
  if (!raw || typeof raw !== 'object') {
    return {
      id: `msg_${Date.now()}`,
      sessionID: '',
      role: 'assistant',
      time: { created: Date.now() },
    }
  }

  const modelID = raw.modelID || raw.model?.modelID || (typeof raw.model === 'string' ? raw.model : undefined)
  const providerID = raw.providerID || raw.model?.providerID || undefined

  return {
    ...raw,
    id: String(raw.id || `msg_${Date.now()}`),
    sessionID: String(raw.sessionID || ''),
    role: raw.role === 'user' ? 'user' : raw.role === 'system' ? 'system' : 'assistant',
    time: {
      created: Number(raw.time?.created || Date.now()),
      completed: raw.time?.completed ? Number(raw.time.completed) : undefined,
    },
    agent: raw.agent ? String(raw.agent) : (raw.mode ? String(raw.mode) : undefined),
    mode: raw.mode ? String(raw.mode) : undefined,
    modelID: modelID ? String(modelID) : undefined,
    providerID: providerID ? String(providerID) : undefined,
    model: (modelID || providerID) ? {
      modelID: String(modelID || ''),
      providerID: String(providerID || ''),
    } : undefined,
    tokens: raw.tokens && typeof raw.tokens === 'object'
      ? {
          input: Number(raw.tokens.input || 0),
          output: Number(raw.tokens.output || 0),
          reasoning: Number(raw.tokens.reasoning || 0),
          cache: {
            read: Number(raw.tokens.cache?.read || 0),
            write: Number(raw.tokens.cache?.write || 0),
          },
        }
      : undefined,
    cost: raw.cost !== undefined ? Number(raw.cost) : undefined,
    finish: raw.finish ? String(raw.finish) : undefined,
    error: raw.error && typeof raw.error === 'object'
      ? {
          name: String(raw.error.name || 'Error'),
          message: raw.error.message ? String(raw.error.message) : undefined,
          statusCode: raw.error.statusCode !== undefined ? Number(raw.error.statusCode) : undefined,
          data: raw.error.data && typeof raw.error.data === 'object' ? raw.error.data : {},
        }
      : undefined,
  }
}

export function isExplicitUserAbortError(err: any): boolean {
  if (!err) return false
  if (typeof err === 'string') {
    const s = err.trim().toLowerCase()
    return (
      s === 'user abort' ||
      s === 'user aborted' ||
      s.includes('aborted by user')
    )
  }
  const name = String(err.name || '').toLowerCase()
  const msg = String(err.message || '').trim().toLowerCase()
  const dataMsg = String(err.data?.message || err.data?.error || '').trim().toLowerCase()
  if (name === 'useraborterror') {
    return true
  }
  if (name === 'aborted' && (msg === 'user' || dataMsg === 'user')) {
    return true
  }
  if (
    msg === 'user abort' ||
    msg === 'user aborted' ||
    msg.includes('aborted by user') ||
    dataMsg === 'user abort' ||
    dataMsg === 'user aborted' ||
    dataMsg.includes('aborted by user')
  ) {
    return true
  }
  return false
}

export function isAbortError(err: any): boolean {
  if (!err) return false
  if (typeof err === 'string') {
    const s = err.trim().toLowerCase()
    return (
      s === 'aborted' ||
      s === 'abort' ||
      s === 'user abort' ||
      s === 'user aborted' ||
      s.includes('aborted by user') ||
      s === 'the operation was aborted'
    )
  }
  const name = String(err.name || '').toLowerCase()
  const msg = String(err.message || '').trim().toLowerCase()
  const dataMsg = String(err.data?.message || err.data?.error || '').trim().toLowerCase()
  if (
    name === 'aborterror' ||
    name === 'messageabortederror' ||
    name === 'useraborterror' ||
    name === 'aborted'
  ) {
    return true
  }
  if (
    msg === 'aborted' ||
    msg === 'abort' ||
    msg === 'user abort' ||
    msg === 'user aborted' ||
    msg.includes('aborted by user') ||
    msg.includes('step interrupted') ||
    msg === 'the operation was aborted'
  ) {
    return true
  }
  if (dataMsg === 'aborted' || dataMsg === 'abort' || dataMsg.includes('step interrupted')) {
    return true
  }
  return false
}

/**
 * Robustly extract human-readable error details from LLM relay / upstream gateways
 */
export function extractRelayErrorMessage(err: any): string {
  if (!err) return ''
  if (isAbortError(err)) return ''
  if (typeof err === 'string') return err

  const data = err.data || err
  let relayMsg = ''

  if (data.responseBody) {
    if (typeof data.responseBody === 'string') {
      try {
        const parsed = JSON.parse(data.responseBody)
        if (parsed.error?.message) {
          relayMsg = parsed.error.message
        } else if (parsed.message) {
          relayMsg = parsed.message
        } else if (typeof parsed.error === 'string') {
          relayMsg = parsed.error
        } else {
          relayMsg = data.responseBody
        }
      } catch {
        relayMsg = data.responseBody
      }
    } else if (typeof data.responseBody === 'object') {
      relayMsg =
        data.responseBody.error?.message ||
        data.responseBody.message ||
        (typeof data.responseBody.error === 'string' ? data.responseBody.error : '') ||
        JSON.stringify(data.responseBody)
    }
  }

  if (!relayMsg && data.message) {
    relayMsg = String(data.message)
  }

  if (!relayMsg && err.message) {
    relayMsg = String(err.message)
  }

  const statusCode = data.statusCode || err.statusCode
  if (statusCode && relayMsg) {
    return `[HTTP ${statusCode}] ${relayMsg}`
  } else if (statusCode) {
    return `[HTTP ${statusCode}] ${err.name || 'API Error'}`
  }

  if (relayMsg) {
    return relayMsg
  }

  return err.name || '中转服务响应错误 (Relay response error)'
}

export function normalizeMessagePart(raw: any): MessagePart {
  if (!raw || typeof raw !== 'object') {
    return {
      id: `prt_${Date.now()}`,
      sessionID: '',
      messageID: '',
      type: 'text',
      text: '',
    } as any
  }

  const type = String(raw.type || 'text')

  if (type === 'text') {
    return {
      ...raw,
      id: String(raw.id || `prt_${Date.now()}`),
      sessionID: String(raw.sessionID || ''),
      messageID: String(raw.messageID || ''),
      type: 'text',
      text: String(raw.text || ''),
    }
  }

  if (type === 'reasoning') {
    return {
      ...raw,
      id: String(raw.id || `prt_${Date.now()}`),
      sessionID: String(raw.sessionID || ''),
      messageID: String(raw.messageID || ''),
      type: 'reasoning',
      text: String(raw.text || ''),
      time: raw.time && typeof raw.time === 'object'
        ? {
            start: raw.time.start ? Number(raw.time.start) : undefined,
            end: raw.time.end ? Number(raw.time.end) : undefined,
          }
        : undefined,
    }
  }

  if (type === 'tool') {
    return {
      ...raw,
      id: String(raw.id || `prt_${Date.now()}`),
      sessionID: String(raw.sessionID || ''),
      messageID: String(raw.messageID || ''),
      type: 'tool',
      tool: String(raw.tool || ''),
      callID: raw.callID ? String(raw.callID) : undefined,
      state: {
        status: raw.state?.status || 'pending',
        input: raw.state?.input || {},
        output: raw.state?.output !== undefined ? String(raw.state.output) : undefined,
        error: raw.state?.error !== undefined ? String(raw.state.error) : undefined,
        title: raw.state?.title ? String(raw.state.title) : undefined,
        metadata: raw.state?.metadata || undefined,
        time: raw.state?.time || undefined,
      },
    }
  }

  if (type === 'file') {
    return {
      ...raw,
      id: String(raw.id || `prt_${Date.now()}`),
      sessionID: String(raw.sessionID || ''),
      messageID: String(raw.messageID || ''),
      type: 'file',
      mime: String(raw.mime || 'image/png'),
      filename: raw.filename ? String(raw.filename) : undefined,
      url: String(raw.url || ''),
    } as FilePart
  }

  return {
    ...raw,
    id: String(raw.id || `prt_${Date.now()}`),
    sessionID: String(raw.sessionID || ''),
    messageID: String(raw.messageID || ''),
    type,
  }
}

export function normalizeMessage(raw: any): Message {
  const v2 = normalizeV2Message(raw)
  if (v2 && v2 !== raw) {
    return {
      info: normalizeMessageInfo(v2.info),
      parts: v2.parts.map(normalizeMessagePart),
    }
  }
  if (!raw || typeof raw !== 'object') {
    return {
      info: normalizeMessageInfo(null),
      parts: [],
    }
  }
  return {
    info: normalizeMessageInfo(raw.info),
    parts: Array.isArray(raw.parts) ? raw.parts.map(normalizeMessagePart) : [],
  }
}
