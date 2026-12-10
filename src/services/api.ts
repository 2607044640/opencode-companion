// REST API Service connecting to OpenCode backend daemon
// Includes Centralized Defensive Schema Normalization Layer and Auth Token Support

import type {
  Project,
  Session,
  Message,
  MessagePart,
  MessageInfo,
  AgentInfo,
  ProviderInfo,
  FilePart,
  MessagePartInput,
  DaemonConfig,
  CommandItem,
  SkillItem,
  SnapshotFileDiff,
  RevertSessionOptions,
  RoutingConfigResponse,
  ModelProfilesResponse,
  SendPromptOptions,
  SessionStatusPayload,
  PermissionRule,
} from '../types/opencode'
import { sessionStatusFromTable, normalizeSessionStatus } from '../utils/session-run-state'
import { normalizePermissionList } from '../utils/permission-requests'
import type { PendingPermission, PermissionReply } from '../utils/permission-requests'
import { buildPromptParts } from '../utils/prompt-parts'
import {
  nextSessionListLimit,
  SESSION_LIST_CAP,
  SESSION_LIST_START,
  sessionListExhausted,
  sessionListPath,
} from './session-pages'
import {
  canonicalizeDirectoryForMode,
  type BackendMode,
  type BackendModeStatus,
} from '../utils/backend-mode'
import {
  buildV2PromptPayload,
  isHtmlText,
  joinV2ConfigDocs,
  joinV2ProvidersAndModels,
  normalizeV2Message,
  normalizeV2Project,
  unwrapDataEnvelope,
} from './v2-adapter'

export const DAEMON_LOOPBACK_URL = 'http://127.0.0.1:5001'

let currentBackendMode: BackendMode = 'linux'

export function getActiveBackendMode(): BackendMode {
  return currentBackendMode
}

export function setActiveBackendMode(mode: BackendMode): void {
  currentBackendMode = mode
}

export type DaemonApiMode = 'v1' | 'v2'
let detectedDaemonMode: DaemonApiMode = 'v1'
let daemonDetectPromise: Promise<DaemonApiMode> | null = null
let daemonDetectCheckedAt = 0

export function getDaemonApiMode(): DaemonApiMode {
  return detectedDaemonMode
}

export async function detectDaemonApiMode(force = false): Promise<DaemonApiMode> {
  if (!force && daemonDetectCheckedAt > 0 && Date.now() - daemonDetectCheckedAt < 15_000) {
    return detectedDaemonMode
  }
  if (daemonDetectPromise && !force) return daemonDetectPromise

  daemonDetectPromise = (async () => {
    try {
      const headers = buildDaemonAuthHeaders({ Accept: 'application/json' })
      const res = await fetch(`${resolveDaemonBaseUrl()}/api/info`, {
        headers,
        signal: AbortSignal.timeout(3000),
      })
      const ct = res?.headers?.get?.('content-type') || ''
      if (res?.ok && ct.toLowerCase().includes('json')) {
        const info = await res.json().catch(() => null)
        if (info && typeof info.version === 'string' && !info.version.startsWith('1.')) {
          detectedDaemonMode = 'v2'
          daemonDetectCheckedAt = Date.now()
          return 'v2'
        }
      }
    } catch {
      // ignore detection error and keep current fallback mode
    }
    daemonDetectCheckedAt = Date.now()
    return detectedDaemonMode
  })().finally(() => {
    daemonDetectPromise = null
  })

  return daemonDetectPromise
}

// Base URL: resolves dynamically to same-origin /opencode-proxy when served on companion port 5173, fallback to loopback
export function resolveDaemonBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location) {
    if (window.location.port === '5173') {
      return `${window.location.origin}/opencode-proxy`
    }
  }
  return DAEMON_LOOPBACK_URL
}

export const BASE_URL = resolveDaemonBaseUrl()

// --- Defensive Normalization Layer (Schema-Safety Boundary) ---
// Adopts extra="allow" + safe default fallbacks to prevent React TypeError crashes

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

export function canonicalizeDirectory(dir?: string): string | undefined {
  return canonicalizeDirectoryForMode(dir, currentBackendMode)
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

export function deduplicateAndFilterProjects(rawProjects: Project[]): Project[] {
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
        worktree: canonicalizeDirectoryForMode(meta.defaultWorktree, currentBackendMode) || meta.defaultWorktree,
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
      chosenWorktree = canonicalizeDirectoryForMode(chosenWorktree, currentBackendMode) || chosenWorktree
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

// --- Auth Token Helpers for Proxy / Ingress Protection ---
export function getAuthToken(): string {
  try {
    return localStorage.getItem('opencode_auth_token') || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem('opencode_auth_token', token)
    } else {
      localStorage.removeItem('opencode_auth_token')
    }
  } catch {
    // ignore
  }
}

export function buildDaemonAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) }
  const token = getAuthToken()
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
    headers['X-OpenCode-Token'] = token
  }
  return headers
}

const MESSAGE_CACHE_MS = 20_000

interface MessageCacheEntry {
  at: number
  promise: Promise<Message[]>
  value?: Message[]
}

const messageCache = new Map<string, MessageCacheEntry>()

function sessionRows(payload: unknown): any[] {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)) {
    return (payload as { data: any[] }).data
  }
  return []
}

async function collectV2CursorPages(
  path: string,
  baseParams: Record<string, string>,
  maxPages: number,
  extractRows: (payload: unknown) => any[]
): Promise<any[]> {
  const rows: any[] = []
  let cursor = ''
  const seen = new Set<string>()

  for (let page = 0; page < maxPages; page += 1) {
    const params = new URLSearchParams(baseParams)
    if (cursor) {
      params.delete('order')
      params.set('cursor', cursor)
    }
    const payload = await request<any>(`${path}?${params.toString()}`)
    const pageRows = extractRows(payload)
    rows.push(...pageRows)
    const nextCursor = payload?.cursor?.next ? String(payload.cursor.next) : ''
    if (!nextCursor || seen.has(nextCursor) || pageRows.length === 0) break
    seen.add(nextCursor)
    cursor = nextCursor
  }
  return rows
}

async function collectV2SessionPages(directory?: string): Promise<any[]> {
  return collectV2CursorPages(
    '/api/session',
    {
      limit: String(SESSION_LIST_START),
      ...(directory ? { directory } : {}),
    },
    20,
    sessionRows
  )
}

async function collectSessionPages(directory?: string): Promise<any[]> {
  const mode = await detectDaemonApiMode()
  if (mode === 'v2') {
    return collectV2SessionPages(directory)
  }

  let limit = SESSION_LIST_START
  let rows: any[] = []

  for (;;) {
    let payload: unknown
    try {
      payload = await request<unknown>(sessionListPath(limit, directory))
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        detectedDaemonMode = 'v2'
        daemonDetectCheckedAt = Date.now()
        return collectV2SessionPages(directory)
      }
      if (rows.length > 0) return rows
      if (!directory) return []
      try {
        payload = await request<unknown>(
          `/api/session?directory=${encodeURIComponent(directory)}&limit=${limit}`
        )
      } catch {
        return rows
      }
    }

    rows = sessionRows(payload)
    if (sessionListExhausted(rows.length, limit) || limit >= SESSION_LIST_CAP) return rows
    const grown = nextSessionListLimit(limit)
    if (grown === limit) return rows
    limit = grown
  }
}

async function fetchNormalizedMessages(sessionID: string): Promise<Message[]> {
  const mode = await detectDaemonApiMode()
  if (mode === 'v2') {
    const collected = await collectV2CursorPages(
      `/api/session/${sessionID}/message`,
      { limit: '200', order: 'asc' },
      25,
      (payload) => (Array.isArray(payload) ? payload : Array.isArray((payload as any)?.data) ? (payload as any).data : [])
    )
    const normalized = collected
      .map((item) => normalizeV2Message(item, sessionID))
      .filter((m): m is Message => Boolean(m))
      .map(normalizeMessage)
    normalized.sort((a, b) => (a.info.time?.created || 0) - (b.info.time?.created || 0))
    return normalized
  }

  try {
    const raw = await request<any[]>(`/session/${sessionID}/message`)
    if (!Array.isArray(raw)) return []
    return raw
      .map((item) => {
        if (item && !item.info && item.type) {
          const v2 = normalizeV2Message(item, sessionID)
          return v2 ? normalizeMessage(v2) : null
        }
        return normalizeMessage(item)
      })
      .filter((m): m is Message => Boolean(m))
  } catch (err) {
    if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
      detectedDaemonMode = 'v2'
      daemonDetectCheckedAt = Date.now()
      return fetchNormalizedMessages(sessionID)
    }
    throw err
  }
}

class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${BASE_URL}${path}`
  const token = getAuthToken()
  const authHeaders: Record<string, string> = token
    ? {
        'Authorization': `Bearer ${token}`,
        'X-OpenCode-Token': token,
      }
    : {}

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 15000)

  try {
    const res = await fetch(url, {
      ...options,
      signal: options?.signal || controller.signal,
      headers: {
        'Accept': 'application/json',
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders,
        ...options?.headers,
      },
    })

    if (!res.ok) {
      let errText = ''
      try {
        errText = await res.text()
      } catch {
        // ignore
      }
      throw new ApiError(res.status, `HTTP ${res.status}: ${errText || res.statusText}`)
    }

    if (res.status === 204) {
      return {} as T
    }

    const contentType = res.headers?.get?.('content-type') || ''
    if (typeof res.text === 'function') {
      const text = await res.text()
      if (!text.trim()) return {} as T
      if ((!contentType.toLowerCase().includes('json') && isHtmlText(text)) || contentType.toLowerCase().includes('text/html')) {
        detectedDaemonMode = 'v2'
        daemonDetectCheckedAt = Date.now()
        throw new ApiError(res.status, 'HTML_SPA_FALLBACK')
      }
      return JSON.parse(text) as T
    }

    return await res.json()
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new Error(`Network request failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timeoutId)
  }
}

let cachedRoutingConfig: RoutingConfigResponse | null = null
let cachedModelProfiles: ModelProfilesResponse | null = null
let cachedAgents: AgentInfo[] | null = null

export function getCachedRoutingConfig(): RoutingConfigResponse | null {
  return cachedRoutingConfig
}

export function getCachedModelProfiles(): ModelProfilesResponse | null {
  return cachedModelProfiles
}

export function getCachedAgents(): AgentInfo[] | null {
  return cachedAgents
}

export const api = {
  /** Current host-managed backend mode ('linux' :5001 or 'windows' :5002). */
  async getBackendMode(): Promise<BackendModeStatus | null> {
    try {
      const res = await fetch('/api/backend-mode', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      })
      if (!res.ok) return null
      return (await res.json()) as BackendModeStatus
    } catch {
      return null
    }
  },

  /** Switch mutually exclusively between 'linux' (:5001) and 'windows' (:5002). */
  async switchBackendMode(mode: BackendMode): Promise<BackendModeStatus> {
    const res = await fetch('/api/backend-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ mode }),
      signal: AbortSignal.timeout(40000),
    })
    const payload = (await res.json().catch(() => null)) as BackendModeStatus | null
    if (!res.ok || !payload?.ok) {
      throw new Error(payload?.error || `Failed to switch backend mode (HTTP ${res.status})`)
    }
    return payload
  },

  /** Pending tool-permission requests (V2 `GET /api/session/{id}/permission`, V1 `GET /permission`). */
  async listPermissions(sessionID?: string): Promise<PendingPermission[]> {
    try {
      const mode = await detectDaemonApiMode()
      if (mode === 'v2') {
        if (!sessionID || sessionID.startsWith('draft_')) return []
        return normalizePermissionList(
          await request<unknown>(`/api/session/${encodeURIComponent(sessionID)}/permission`)
        )
      }
      return normalizePermissionList(await request<unknown>('/permission'))
    } catch (err) {
      console.warn('[Companion:Permission] list failed:', err)
      return []
    }
  },

  /** Answer a permission request (V2 `POST /api/session/{sid}/permission/{id}/reply`, V1 `POST /permission/{id}/reply`). */
  async replyPermission(
    requestID: string,
    reply: PermissionReply,
    sessionID?: string,
    message?: string
  ): Promise<void> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2' && sessionID) {
      await request<unknown>(
        `/api/session/${encodeURIComponent(sessionID)}/permission/${encodeURIComponent(requestID)}/reply`,
        {
          method: 'POST',
          body: JSON.stringify({ decision: reply }),
        }
      )
      return
    }
    await request<unknown>(`/permission/${encodeURIComponent(requestID)}/reply`, {
      method: 'POST',
      body: JSON.stringify(message ? { reply, message } : { reply }),
    })
  },

  /**
   * Fetch live model context limits and profiles from Companion host server
   * Reads from C:\AICore\skills\OpenCodeDataControl\scripts\data\model_profiles.json
   */
  async getModelProfiles(): Promise<ModelProfilesResponse | null> {
    try {
      const res = await fetch('/api/model-profiles', {
        headers: { Accept: 'application/json' },
      })
      if (!res.ok) return null
      const data = await res.json()
      if (data && data.ok) {
        cachedModelProfiles = data as ModelProfilesResponse
        return cachedModelProfiles
      }
      return null
    } catch (err) {
      console.warn('Failed to load model profiles:', err)
      return null
    }
  },

  /**
   * Fetch live routing configuration & senior model from Companion host server
   */
  async getRoutingConfig(): Promise<RoutingConfigResponse | null> {
    try {
      const res = await fetch('/api/routing-config', {
        headers: { Accept: 'application/json' },
      })
      if (!res.ok) return null
      const data = await res.json()
      if (data && data.ok) {
        cachedRoutingConfig = data as RoutingConfigResponse
        if (data.modelProfiles && data.modelProfiles.ok) {
          cachedModelProfiles = data.modelProfiles
        }
        return cachedRoutingConfig
      }
      return null
    } catch (err) {
      console.warn('Failed to load routing config:', err)
      return null
    }
  },

  /**
   * Fetch daemon configuration (e.g. default_agent, models)
   */
  async getConfig(): Promise<DaemonConfig> {
    try {
      const mode = await detectDaemonApiMode()
      if (mode === 'v2') {
        const docs = await request<any>('/api/config')
        return joinV2ConfigDocs(docs)
      }
      return await request<DaemonConfig>('/config')
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        const docs = await request<any>('/api/config')
        return joinV2ConfigDocs(docs)
      }
      console.warn('Failed to load daemon config:', err)
      return {}
    }
  },

  /**
   * Fetch all registered projects with defensive normalization,
   * worktree path deduplication, and strictly canonical 5-folder filtering.
   */
  async getProjects(): Promise<Project[]> {
    const mode = await detectDaemonApiMode()
    let raw: any[]
    if (mode === 'v2') {
      raw = unwrapDataEnvelope<any[]>(await request<any>('/api/project'))
    } else {
      try {
        raw = unwrapDataEnvelope<any[]>(await request<any>('/project'))
      } catch (err) {
        if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
          raw = unwrapDataEnvelope<any[]>(await request<any>('/api/project'))
        } else {
          throw err
        }
      }
    }
    if (!Array.isArray(raw)) return deduplicateAndFilterProjects([])
    const normalized = raw.map(normalizeProject)
    return deduplicateAndFilterProjects(normalized)
  },

  /**
   * Fetch every session the daemon will return.
   * `limit` is a ceiling, not a page. 500 used to hide every older row
   * from the sidebar and from Ctrl+K. The limit grows until a short page.
   */
  async getSessions(directory?: string): Promise<Session[]> {
    const collected = await collectSessionPages(directory)
    const sessionMap = new Map<string, Session>()
    for (const item of collected) {
      if (item && item.id && !sessionMap.has(item.id)) {
        sessionMap.set(item.id, normalizeSession(item))
      }
    }

    const allSessions = Array.from(sessionMap.values())
    allSessions.sort((a, b) => {
      const timeA = a.time?.updated || a.time?.created || 0
      const timeB = b.time?.updated || b.time?.created || 0
      return timeB - timeA
    })

    return allSessions
  },

  /**
   * Get single session details
   */
  async getSession(sessionID: string): Promise<Session> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      const raw = await request<any>(`/api/session/${sessionID}`)
      return normalizeSession(unwrapDataEnvelope(raw))
    }
    try {
      const raw = await request<any>(`/session/${sessionID}`)
      return normalizeSession(raw)
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        const raw = await request<any>(`/api/session/${sessionID}`)
        return normalizeSession(unwrapDataEnvelope(raw))
      }
      throw err
    }
  },

  /**
   * Create a new session with optional directory binding
   */
  /**
   * Switch the active primary agent for a session via dedicated v2 endpoint
   */
  async switchSessionAgent(sessionID: string, agentName: string): Promise<void> {
    const resolved = resolveAgentName(agentName)
    if (!resolved) return
    try {
      await request<void>(`/api/session/${sessionID}/agent`, {
        method: 'POST',
        body: JSON.stringify({ agent: resolved }),
      })
    } catch (err) {
      console.warn(`Failed to switch agent to ${resolved} for session ${sessionID}:`, err)
    }
  },

  /**
   * Switch the active model for a session via dedicated v2 endpoint
   */
  async switchSessionModel(
    sessionID: string,
    model: { id: string; providerID: string; variant?: string }
  ): Promise<void> {
    if (!model?.id || !model?.providerID) return
    try {
      await request<void>(`/api/session/${sessionID}/model`, {
        method: 'POST',
        body: JSON.stringify({ model }),
      })
    } catch (err) {
      console.warn(`Failed to switch model to ${model.providerID}/${model.id} for session ${sessionID}:`, err)
    }
  },

  /**
   * Create a new session with canonical directory and initial agent binding
   */
  async createSession(params?: {
    title?: string
    agent?: string
    directory?: string
    model?: { id: string; providerID: string; variant?: string }
    permission?: readonly PermissionRule[]
    metadata?: Record<string, unknown>
  }): Promise<Session> {
    const { directory, agent, permission, model, ...bodyParams } = params || {}
    const canonicalDir = canonicalizeDirectory(directory)
    const resolvedAgent = resolveAgentName(agent)
    const mode = await detectDaemonApiMode()

    if (mode === 'v2') {
      const mappedPermissions =
        permission && permission.length > 0
          ? permission.map((p: any) =>
              p && 'effect' in p
                ? p
                : {
                    action: p?.permission === 'bash' ? 'shell' : String(p?.permission || ''),
                    resource: String(p?.pattern || '*'),
                    effect: p?.action || 'deny',
                  }
            )
          : undefined
      const raw = await request<any>('/api/session', {
        method: 'POST',
        body: JSON.stringify({
          ...bodyParams,
          ...(resolvedAgent ? { agent: resolvedAgent } : {}),
          ...(model?.id && model?.providerID
            ? { model: { id: model.id, providerID: model.providerID, ...(model.variant ? { variant: model.variant } : {}) } }
            : {}),
          ...(canonicalDir ? { location: { directory: canonicalDir } } : {}),
          ...(mappedPermissions ? { permissions: mappedPermissions } : {}),
        }),
      })
      const normalized = normalizeSession(unwrapDataEnvelope(raw))
      if (canonicalDir && !normalized.directory) {
        normalized.directory = canonicalDir
      }
      return normalized
    }

    const query = canonicalDir ? `?directory=${encodeURIComponent(canonicalDir)}` : ''
    const raw = await request<any>(`/session${query}`, {
      method: 'POST',
      body: JSON.stringify({
        ...bodyParams,
        ...(model ? { model } : {}),
        ...(resolvedAgent ? { agent: resolvedAgent } : {}),
        ...(permission && permission.length > 0 ? { permission } : {}),
      }),
    })
    const normalized = normalizeSession(raw)
    if (canonicalDir && !normalized.directory) {
      normalized.directory = canonicalDir
    }
    if (resolvedAgent && normalized.id) {
      await this.switchSessionAgent(normalized.id, resolvedAgent).catch(() => {})
      normalized.agent = resolvedAgent
    }
    return normalized
  },

  /**
   * Fork an existing session up to (strictly before) optional messageID
   */
  async forkSession(
    sessionID: string,
    options?: { messageID?: string; directory?: string }
  ): Promise<Session> {
    const canonicalDir = options?.directory ? canonicalizeDirectory(options.directory) : undefined
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      const raw = await request<any>(`/api/session/${sessionID}/fork`, {
        method: 'POST',
        body: JSON.stringify(options?.messageID ? { before: options.messageID } : {}),
      })
      const normalized = normalizeSession(unwrapDataEnvelope(raw))
      if (canonicalDir && !normalized.directory) {
        normalized.directory = canonicalDir
      }
      return normalized
    }

    const query = canonicalDir ? `?directory=${encodeURIComponent(canonicalDir)}` : ''
    const raw = await request<any>(`/session/${sessionID}/fork${query}`, {
      method: 'POST',
      body: JSON.stringify(options?.messageID ? { messageID: options.messageID } : {}),
    })
    const normalized = normalizeSession(raw)
    if (canonicalDir && !normalized.directory) {
      normalized.directory = canonicalDir
    }
    return normalized
  },

  /**
   * Update session properties (e.g. title, model) via OpenCode daemon PATCH
   */
  async updateSession(
    sessionID: string,
    updates: {
      title?: string
      directory?: string
      model?: { id?: string; providerID?: string }
      metadata?: Record<string, unknown>
    }
  ): Promise<Session> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      await request<any>(`/api/session/${sessionID}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(updates.title !== undefined ? { title: updates.title } : {}),
          ...(updates.metadata !== undefined ? { metadata: updates.metadata } : {}),
        }),
      })
      if (updates.model?.id && updates.model?.providerID) {
        await this.switchSessionModel(sessionID, {
          id: updates.model.id,
          providerID: updates.model.providerID,
        }).catch(() => {})
      }
      return normalizeSession({ id: sessionID, ...updates })
    }

    const query = updates.directory
      ? `?directory=${encodeURIComponent(canonicalizeDirectory(updates.directory) || updates.directory)}`
      : ''
    const raw = await request<any>(`/session/${sessionID}${query}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...(updates.title !== undefined ? { title: updates.title } : {}),
        ...(updates.model !== undefined ? { model: updates.model } : {}),
        ...(updates.metadata !== undefined ? { metadata: updates.metadata } : {}),
      }),
    })
    return normalizeSession(raw)
  },

  /**
   * Delete a session
   */
  async deleteSession(sessionID: string): Promise<void> {
    const mode = await detectDaemonApiMode()
    await request<void>(mode === 'v2' ? `/api/session/${sessionID}` : `/session/${sessionID}`, {
      method: 'DELETE',
    })
  },

  /**
   * Delete a specific message from a session (revert last exchange).
   * Pass the messageID of the assistant turn; call again for the paired user turn if desired.
   */
  async deleteMessage(sessionID: string, messageID: string): Promise<void> {
    messageCache.delete(sessionID)
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      // V2 daemon does not expose per-message DELETE; skip gracefully rather than failing with 405
      return
    }
    await request<void>(`/session/${sessionID}/message/${messageID}`, { method: 'DELETE' })
  },

  /**
   * Stage a conversation boundary. File changes are owned by the host revert service.
   */
  async revertSession(
    sessionID: string,
    messageID: string,
    options?: RevertSessionOptions | string
  ): Promise<Session> {
    const opts: RevertSessionOptions = typeof options === 'string' ? { partID: options } : options || {}

    // Disk restoration belongs exclusively to the Host journal service.
    if (opts.files === true) throw new Error('Native filesystem revert is disabled')
    messageCache.delete(sessionID)
    try {
      const rawV2 = await request<any>(`/api/session/${sessionID}/revert/stage`, {
        method: 'POST',
        body: JSON.stringify({ messageID, files: false }),
      })
      const data = rawV2?.data || rawV2
      if (data?.revert) return normalizeSession(data)
      if (data?.messageID) return normalizeSession({ id: sessionID, revert: data })
      return this.getSession(sessionID).catch(() => normalizeSession({ id: sessionID, revert: { messageID } }))
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        const raw = await request<any>(`/session/${sessionID}/revert`, {
          method: 'POST',
          body: JSON.stringify({ messageID, ...(opts.partID ? { partID: opts.partID } : {}), files: false }),
        })
        return normalizeSession(raw)
      }
      throw err
    }
  },

  /**
   * Restore all previously reverted messages and file state in a session.
   */
  async unrevertSession(sessionID: string): Promise<Session> {
    const mode = await detectDaemonApiMode()
    messageCache.delete(sessionID)
    if (mode === 'v2') {
      await request<void>(`/api/session/${sessionID}/revert`, { method: 'DELETE' })
      return this.getSession(sessionID).catch(() => normalizeSession({ id: sessionID }))
    }
    try {
      const raw = await request<any>(`/session/${sessionID}/unrevert`, { method: 'POST' })
      return normalizeSession(raw)
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        await request<void>(`/api/session/${sessionID}/revert`, { method: 'DELETE' })
        return this.getSession(sessionID).catch(() => normalizeSession({ id: sessionID }))
      }
      throw err
    }
  },

  /**
   * Summarize conversation context (Official OpenCode /compact implementation)
   * Dispatches to OpenCode daemon's compact/summarize endpoint.
   */
  async compactSession(
    sessionID: string,
    model?: { providerID?: string; modelID?: string }
  ): Promise<boolean> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      await request<any>(`/api/session/${sessionID}/compact`, {
        method: 'POST',
        body: JSON.stringify({}),
      })
      return true
    }

    const payload =
      model?.providerID && model?.modelID
        ? { providerID: model.providerID, modelID: model.modelID }
        : {}

    try {
      const res = await request<any>(`/session/${sessionID}/summarize`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      return Boolean(res)
    } catch (err) {
      console.warn('[API] compactSession via /summarize failed, trying /compact fallback:', err)
      try {
        await request<any>(`/api/session/${sessionID}/compact`, {
          method: 'POST',
          body: JSON.stringify({}),
        })
        return true
      } catch (e) {
        console.warn('[API] compactSession fallback failed:', e)
        throw err
      }
    }
  },

  /**
   * Summarize conversation context
   */
  async summarizeSession(sessionID: string): Promise<void> {
    await this.compactSession(sessionID).catch(() => {})
  },

  /**
   * Get the file changes (diff) resulting from a specific user message or session state.
   */
  async getSessionDiff(sessionID: string, messageID?: string): Promise<SnapshotFileDiff[]> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      const query = messageID ? `?from=${encodeURIComponent(messageID)}` : ''
      const payload = await request<any>(`/api/session/${sessionID}/diff${query}`)
      const list = unwrapDataEnvelope<any[]>(payload)
      return Array.isArray(list) ? list : []
    }
    const query = messageID ? `?messageID=${encodeURIComponent(messageID)}` : ''
    const raw = await request<SnapshotFileDiff[]>(`/session/${sessionID}/diff${query}`)
    if (!Array.isArray(raw)) return []
    return raw
  },

  /**
   * Rename a session
   */
  async renameSession(sessionID: string, title: string): Promise<Session> {
    return this.updateSession(sessionID, { title })
  },

  /**
   * Get all messages for a session with defensive normalization.
   * Repeat callers within a short window share one in-flight request so
   * startup can overlap the session list with the active transcript.
   */
  async getMessages(sessionID: string, opts?: { fresh?: boolean }): Promise<Message[]> {
    const now = Date.now()
    const hit = messageCache.get(sessionID)
    if (!opts?.fresh && hit && now - hit.at < MESSAGE_CACHE_MS) {
      return hit.promise
    }
    const promise = fetchNormalizedMessages(sessionID)
    const entry: MessageCacheEntry = { at: now, promise }
    messageCache.set(sessionID, entry)
    promise.then(
      (value) => {
        entry.value = value
      },
      () => {
        if (messageCache.get(sessionID)?.promise === promise) {
          messageCache.delete(sessionID)
        }
      }
    )
    return promise
  },

  /** Resolved transcript, if a recent fetch already finished. */
  peekMessages(sessionID: string): Message[] | null {
    const hit = messageCache.get(sessionID)
    if (!hit || Date.now() - hit.at >= MESSAGE_CACHE_MS) return null
    return hit.value ?? null
  },

  /** Start a transcript fetch without waiting. Safe to call before the session list returns. */
  prefetchMessages(sessionID: string): void {
    if (!sessionID) return
    void this.getMessages(sessionID).catch(() => {})
  },

  /** Clear cached message history for a session (or all sessions) so subsequent reloads fetch fresh daemon state. */
  invalidateMessageCache(sessionID?: string): void {
    if (sessionID) {
      messageCache.delete(sessionID)
    } else {
      messageCache.clear()
    }
  },

  /**
   * Fetch the complete raw message array for export (no normalization, no limit cap).
   * Returns the raw JSON string directly for clipboard / file export.
   */
  async getAllMessagesRaw(sessionID: string): Promise<string> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      const collected = await collectV2CursorPages(
        `/api/session/${sessionID}/message`,
        { limit: '200', order: 'asc' },
        50,
        (payload) => (Array.isArray(payload) ? payload : Array.isArray((payload as any)?.data) ? (payload as any).data : [])
      )
      return JSON.stringify(collected, null, 2)
    }
    const raw = await request<any>(`/session/${sessionID}/message`)
    return JSON.stringify(raw, null, 2)
  },

  /**
   * Send prompt asynchronously supporting multimodal parts (text, image files)
   * Ensures the session's active agent is durably committed via switchSessionAgent
   */
  async sendPrompt(
    sessionID: string,
    input: string | MessagePartInput[],
    options?: SendPromptOptions
  ): Promise<void> {
    messageCache.delete(sessionID)
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      const parts = buildPromptParts(input, options?.attachments)
      const resolvedAgent = resolveAgentName(options?.agent)
      if (resolvedAgent) {
        await this.switchSessionAgent(sessionID, resolvedAgent).catch(() => {})
      }
      if (options?.model) {
        const modelID = (options.model as any).modelID || (options.model as any).id
        if (options.model.providerID && modelID) {
          await this.switchSessionModel(sessionID, {
            id: modelID,
            providerID: options.model.providerID,
          }).catch(() => {})
        }
      }
      for (const p of parts) {
        if (p.type === 'file' && (p as any).url && (p as any).url.startsWith('data:')) {
          void this.materializeAttachment({
            filename: (p as any).filename || 'image.png',
            mime: (p as any).mime || 'image/png',
            dataUrl: (p as any).url,
          })
        }
      }
      const v2Payload = buildV2PromptPayload(parts)
      await request<void>(`/api/session/${sessionID}/prompt`, {
        method: 'POST',
        body: JSON.stringify(v2Payload),
      })
      return
    }

    const body = await this.preparePromptDispatch(sessionID, input, options)
    try {
      await request<void>(`/session/${sessionID}/prompt_async`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        detectedDaemonMode = 'v2'
        daemonDetectCheckedAt = Date.now()
        const parts = (body.parts as MessagePartInput[]) || []
        const resolvedAgent = typeof body.agent === 'string' ? body.agent : undefined
        if (resolvedAgent) {
          await this.switchSessionAgent(sessionID, resolvedAgent).catch(() => {})
        }
        if (options?.model) {
          const modelID = (options.model as any).modelID || (options.model as any).id
          if (options.model.providerID && modelID) {
            await this.switchSessionModel(sessionID, { id: modelID, providerID: options.model.providerID }).catch(() => {})
          }
        }
        await request<void>(`/api/session/${sessionID}/prompt`, {
          method: 'POST',
          body: JSON.stringify(buildV2PromptPayload(parts)),
        })
        return
      }
      throw err
    }
  },

  /**
   * Persist a context-only message into a session synchronously without invoking an AI turn.
   */
  async seedPromotedMessage(
    sessionID: string,
    input: string | MessagePartInput[],
    options?: SendPromptOptions
  ): Promise<void> {
    const mode = await detectDaemonApiMode()
    const parts = buildPromptParts(input, options?.attachments)
    const text = parts
      .filter((p) => p.type === 'text' && typeof (p as any).text === 'string')
      .map((p) => (p as any).text)
      .join('\n')
    if (mode === 'v2') {
      await request<any>(`/api/session/${sessionID}/synthetic`, {
        method: 'POST',
        body: JSON.stringify({
          text,
          resume: false,
        }),
      })
      messageCache.delete(sessionID)
      return
    }
    const body = await this.preparePromptDispatch(sessionID, input, {
      ...options,
      noReply: true,
    })
    try {
      await request<any>(`/session/${sessionID}/message`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        detectedDaemonMode = 'v2'
        daemonDetectCheckedAt = Date.now()
        await request<any>(`/api/session/${sessionID}/synthetic`, {
          method: 'POST',
          body: JSON.stringify({ text, resume: false }),
        })
      } else {
        throw err
      }
    }
    messageCache.delete(sessionID)
  },

  async preparePromptDispatch(
    sessionID: string,
    input: string | MessagePartInput[],
    options?: SendPromptOptions
  ): Promise<Record<string, unknown>> {
    const parts = buildPromptParts(input, options?.attachments)
    const resolvedAgent = resolveAgentName(options?.agent)

    if (resolvedAgent) {
      await this.switchSessionAgent(sessionID, resolvedAgent).catch(() => {})
    }

    const modelPayload = options?.model
      ? {
          providerID: options.model.providerID,
          modelID: (options.model as any).modelID || (options.model as any).id,
        }
      : undefined

    for (const p of parts) {
      if (p.type === 'file' && (p as any).url && (p as any).url.startsWith('data:')) {
        void this.materializeAttachment({
          filename: (p as any).filename || 'image.png',
          mime: (p as any).mime || 'image/png',
          dataUrl: (p as any).url,
        })
      }
    }

    return {
      parts,
      ...(resolvedAgent ? { agent: resolvedAgent } : {}),
      ...(modelPayload ? { model: modelPayload } : {}),
      ...(options?.tools ? { tools: options.tools } : {}),
      ...(options?.system ? { system: options.system } : {}),
      ...(options?.noReply !== undefined ? { noReply: options.noReply } : {}),
    }
  },

  /**
   * Materialize an attachment to disk in the container (/home/workdir/attachments & workspace)
   */
  async materializeAttachment(att: { filename?: string; mime?: string; dataUrl: string }): Promise<void> {
    try {
      await fetch('/api/materialize-attachment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: att.filename || 'image.png',
          mime: att.mime || 'image/png',
          dataUrl: att.dataUrl,
        }),
      })
    } catch (err) {
      console.warn('[API] materializeAttachment non-blocking warning:', err)
    }
  },

  /**
   * Abort running generation in a session
   */
  async abortSession(sessionID: string): Promise<void> {
    messageCache.delete(sessionID)
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') {
      await request<void>(`/api/session/${sessionID}/interrupt`, { method: 'POST' })
      return
    }
    try {
      await request<void>(`/session/${sessionID}/abort`, { method: 'POST' })
    } catch (err) {
      if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
        await request<void>(`/api/session/${sessionID}/interrupt`, { method: 'POST' })
        return
      }
      throw err
    }
  },

  /**
   * Get session todos
   */
  async getTodos(sessionID: string): Promise<any[]> {
    const mode = await detectDaemonApiMode()
    if (mode === 'v2') return []
    try {
      const data = await request<any[]>(`/session/${sessionID}/todo`)
      return Array.isArray(data) ? data : []
    } catch {
      return []
    }
  },

  /**
   * Live run map. Busy/retry means the daemon is still generating.
   * A missing id is idle (process died, reboot, or the session is not running).
   * Null means the status call itself failed — caller must not invent busy.
   */
  async getSessionStatus(sessionID: string, directory?: string): Promise<SessionStatusPayload | null> {
    try {
      const mode = await detectDaemonApiMode()
      const canonicalDir = directory ? canonicalizeDirectory(directory) : undefined
      if (mode === 'v2') {
        const endpoint = canonicalDir
          ? `/api/session/active?directory=${encodeURIComponent(canonicalDir)}`
          : '/api/session/active'
        const raw = unwrapDataEnvelope<Record<string, any>>(await request<unknown>(endpoint, { cache: 'no-store' }))
        return sessionStatusFromTable(raw, sessionID)
      }
      const endpoint = canonicalDir
        ? `/session/status?directory=${encodeURIComponent(canonicalDir)}`
        : '/session/status'
      const raw = await request<unknown>(endpoint, { cache: 'no-store' })
      return sessionStatusFromTable(raw, sessionID)
    } catch {
      return null
    }
  },

  /**
   * Fetch all session statuses from daemon.
   * Returns a map of sessionId to SessionStatusPayload.
   */
  async getAllSessionStatuses(directory?: string): Promise<Record<string, SessionStatusPayload>> {
    try {
      const mode = await detectDaemonApiMode()
      const canonicalDir = directory ? canonicalizeDirectory(directory) : undefined
      if (mode === 'v2') {
        const endpoint = canonicalDir
          ? `/api/session/active?directory=${encodeURIComponent(canonicalDir)}`
          : '/api/session/active'
        const raw = unwrapDataEnvelope<Record<string, any>>(await request<unknown>(endpoint, { cache: 'no-store' }))
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          const result: Record<string, SessionStatusPayload> = {}
          for (const [id, val] of Object.entries(raw)) {
            result[id] = val && typeof val === 'object' && 'type' in val
              ? normalizeSessionStatus(val)
              : { type: 'busy' }
          }
          return result
        }
        return {}
      }
      const endpoint = canonicalDir
        ? `/session/status?directory=${encodeURIComponent(canonicalDir)}`
        : '/session/status'
      const raw = await request<unknown>(endpoint, { cache: 'no-store' })
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const result: Record<string, SessionStatusPayload> = {}
        for (const [id, val] of Object.entries(raw)) {
          result[id] = normalizeSessionStatus(val)
        }
        return result
      }
      return {}
    } catch {
      return {}
    }
  },

  /**
   * Fetch available agents
   */
  async getAgents(): Promise<AgentInfo[]> {
    try {
      const mode = await detectDaemonApiMode()
      const rawPayload = await request<any>(mode === 'v2' ? '/api/agent' : '/agent')
      const raw = unwrapDataEnvelope<any[]>(rawPayload)
      if (!Array.isArray(raw)) return []
      const list = raw.map((a) => ({
        name: String(a.id || a.name || 'Agent'),
        description: a.description ? String(a.description) : undefined,
        mode: a.mode ? String(a.mode) : undefined,
        native: Boolean(a.native),
        hidden: Boolean(a.hidden),
        model: a.model ? {
          providerID: a.model.providerID ? String(a.model.providerID) : undefined,
          modelID: (a.model.modelID || a.model.id) ? String(a.model.modelID || a.model.id) : undefined,
        } : undefined,
      }))
      cachedAgents = list
      return list
    } catch {
      return []
    }
  },

  /**
   * Fetch configured providers & models
   */
  async getProviders(): Promise<ProviderInfo[]> {
    try {
      const mode = await detectDaemonApiMode()
      if (mode === 'v2') {
        const [provPayload, modelPayload] = await Promise.all([
          request<any>('/api/provider'),
          request<any>('/api/model'),
        ])
        const providersRaw = unwrapDataEnvelope<any[]>(provPayload)
        const modelsRaw = unwrapDataEnvelope<any[]>(modelPayload)
        return joinV2ProvidersAndModels(
          Array.isArray(providersRaw) ? providersRaw : [],
          Array.isArray(modelsRaw) ? modelsRaw : []
        )
      }
      const data = await request<Record<string, any>>('/config/providers')
      if (data && data.providers && Array.isArray(data.providers)) {
        return data.providers
      }
      return []
    } catch {
      return []
    }
  },

  /**
   * Switch the active session in the running OpenCode Desktop via TUI control route
   */
  async selectSessionInDesktop(sessionID: string): Promise<boolean> {
    try {
      await request<boolean>('/tui/select-session', {
        method: 'POST',
        body: JSON.stringify({ sessionID }),
      })
      return true
    } catch (e) {
      console.warn('Failed to select session via TUI API, attempting protocol link fallback', e)
      return false
    }
  },

  /**
   * Dual-mode desktop opener: first calls TUI switch, fallback to opencode:// URI scheme
   */
  async openInDesktop(sessionID: string): Promise<void> {
    const switched = await this.selectSessionInDesktop(sessionID)
    if (!switched) {
      window.location.href = `opencode://session?id=${encodeURIComponent(sessionID)}`
    }
  },

  /**
   * Fetch available slash commands from daemon
   */
  /**
   * Discover skill packages from the workspace and the shared skills catalog.
   * The companion server scans SKILL.md; this client does not know the names.
   */
  async getSkills(directory?: string): Promise<SkillItem[]> {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 4000)
    try {
      const query = directory ? `?directory=${encodeURIComponent(directory)}` : ''
      const res = await fetch(`/api/skills${query}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!res.ok) return []
      const data = await res.json()
      if (!data || !Array.isArray(data.skills)) return []
      return data.skills
        .map((skill: any) => ({
          name: String(skill?.name || '').trim(),
          description: skill?.description ? String(skill.description) : undefined,
        }))
        .filter((skill: SkillItem) => skill.name.length > 0)
    } catch (err) {
      console.warn('Failed to discover skills:', err)
      return []
    } finally {
      clearTimeout(timeoutId)
    }
  },

  async getCommands(): Promise<CommandItem[]> {
    try {
      const mode = await detectDaemonApiMode()
      const payload = await request<any>(mode === 'v2' ? '/api/command' : '/command')
      const data = unwrapDataEnvelope<any[]>(payload)
      if (!Array.isArray(data)) return []
      return data.map((cmd) => ({
        name: String(cmd.name || cmd.id || ''),
        description: cmd.description ? String(cmd.description) : undefined,
      }))
    } catch (err) {
      console.warn('Failed to fetch commands:', err)
      return []
    }
  },

  /**
   * Search for files or directories by name or pattern in the project directory
   */
  async findFiles(query: string, directory?: string): Promise<string[]> {
    try {
      const mode = await detectDaemonApiMode()
      if (mode === 'v2') {
        const params = new URLSearchParams({ query })
        if (directory) params.set('location[directory]', directory)
        const payload = await request<any>(`/api/fs/find?${params.toString()}`)
        const list = unwrapDataEnvelope<any[]>(payload)
        return Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : String(x?.path || x?.name || ''))) : []
      }
      const dirParam = directory ? `&directory=${encodeURIComponent(directory)}` : ''
      const data = await request<string[]>(`/find/file?query=${encodeURIComponent(query)}${dirParam}`)
      return Array.isArray(data) ? data : []
    } catch (err) {
      console.warn('Failed to find files:', err)
      return []
    }
  },

  /**
   * Fetch daemon version & mode info (/api/info for V2, /global/health for V1)
   */
  async getDaemonInfo(timeoutMs: number = 4000): Promise<{ ok: boolean; version: string; mode: DaemonApiMode } | null> {
    const base = resolveDaemonBaseUrl()
    const token = getAuthToken()
    const authHeaders: Record<string, string> = { Accept: 'application/json' }
    if (token) {
      authHeaders['Authorization'] = `Bearer ${token}`
      authHeaders['X-OpenCode-Token'] = token
    }

    try {
      const res = await fetch(`${base}/api/info`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(timeoutMs),
      })
      const ct = res.headers?.get?.('content-type') || ''
      if (res.ok && ct.toLowerCase().includes('json')) {
        const info = await res.json().catch(() => null)
        if (info && typeof info.version === 'string') {
          const mode: DaemonApiMode = info.version.startsWith('1.') ? 'v1' : 'v2'
          detectedDaemonMode = mode
          daemonDetectCheckedAt = Date.now()
          return { ok: true, version: info.version, mode }
        }
      }
    } catch {
      // try V1 health below
    }

    try {
      const res = await fetch(`${base}/global/health`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(timeoutMs),
      })
      const ct = res.headers?.get?.('content-type') || ''
      if (res.ok && ct.toLowerCase().includes('json')) {
        const health = await res.json().catch(() => null)
        detectedDaemonMode = 'v1'
        daemonDetectCheckedAt = Date.now()
        return { ok: true, version: String(health?.version || '1.x'), mode: 'v1' }
      }
    } catch {
      // offline
    }
    return null
  },

  /**
   * Health check probe with explicit timeout and fail-fast handling
   */
  async checkHealth(timeoutMs: number = 4000): Promise<boolean> {
    const start = Date.now()
    const info = await this.getDaemonInfo(timeoutMs)
    if (info?.ok) return true
    const duration = Date.now() - start
    console.warn(`[daemon-health] Probe failed in ${duration}ms [url: ${resolveDaemonBaseUrl()}]`)
    return false
  },

  /**
   * Companion Host OpenCode Auto-Updater APIs (/api/opencode-update*)
   */
  async getOpencodeUpdateStatus(): Promise<any | null> {
    try {
      const res = await fetch('/api/opencode-update', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      if (!res.ok) return null
      const json = await res.json()
      return json?.status || null
    } catch {
      return null
    }
  },

  async triggerOpencodeUpdateCheck(opts?: { force?: boolean; checkOnly?: boolean }): Promise<{ ok: boolean; status: any } | null> {
    const res = await fetch('/api/opencode-update/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(opts || { force: true }),
    })
    const json = await res.json().catch(() => null)
    return json ? { ok: Boolean(json.ok), status: json.status } : null
  },

  async updateOpencodeUpdateConfig(patch: { autoUpdate?: boolean; checkIntervalMs?: number; checkOnStartup?: boolean }): Promise<any | null> {
    const res = await fetch('/api/opencode-update/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(patch),
    })
    return await res.json().catch(() => null)
  },

  async clearOpencodeUpdateError(): Promise<any | null> {
    const res = await fetch('/api/opencode-update/clear-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    })
    const json = await res.json().catch(() => null)
    return json?.status || null
  },
}
