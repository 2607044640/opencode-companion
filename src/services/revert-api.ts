import { api, getAuthToken, getDaemonApiMode, resolveDaemonBaseUrl } from './api'

export type RevertMode = 'both' | 'conversation_only' | 'code_only' | 'summarize'
export type RevertConflictPolicy = 'abort' | 'skip' | 'force'
export type RevertPlanFileStatus = 'ready' | 'noop' | 'conflict' | 'unrestorable' | 'unknown'

export interface RevertPlanFile {
  win?: string
  file?: string
  status: RevertPlanFileStatus
  reason?: string
  additions: number | null
  deletions: number | null
  [key: string]: unknown
}

export interface RevertPlan {
  planId: string
  sessionId: string
  sessionIds: string[]
  since: number
  files: RevertPlanFile[]
  uncovered?: { shellCalls: number }
  [key: string]: unknown
}

export interface RevertApplyFile {
  win?: string
  outcome?: string
  status?: string
  error?: { code?: string }
  [key: string]: unknown
}

export interface RevertApplyResult {
  ok: boolean
  code?: string
  revertId?: string
  files?: RevertApplyFile[]
}

export interface RevertStatus {
  recorder?: {
    alive?: boolean
    standby?: boolean
    state?: 'active' | 'standby' | 'offline'
    ageSec?: number | null
    version?: number | null
    mode?: string | null
    heartbeatMode?: string | null
  }
  store?: { bytes?: number; entries?: number }
  mounts?: string[]
  [key: string]: unknown
}

export interface RevertTurn {
  sessionId: string
  userMessageId: string
  since: number
  until: number
  files: number
  additions: number | null
  deletions: number | null
  uncounted: number
  unrestorable: number
  uncovered?: { shellCalls: number }
  [key: string]: unknown
}

export interface RevertRequestOptions {
  mode?: RevertMode
  partID?: string
  planId?: string
  revertId?: string
  sessionIds?: string[]
  since?: number
  onConflict?: RevertConflictPolicy
}

export const REVERT_API_TIMEOUT_MS = 30_000

export class RevertApiError extends Error {
  readonly code: string
  readonly plan?: RevertPlan

  constructor(code: string, plan?: RevertPlan) {
    super(code)
    this.name = 'RevertApiError'
    this.code = code
    this.plan = plan
  }
}

export async function fetchRevertJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REVERT_API_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })
    const payload: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined)
    if (!response.ok) {
      const body = asRecord(payload)
      const error = asRecord(body?.error)
      const code = typeof error?.code === 'string' ? error.code : `HTTP_${response.status}`
      if (body?.ok === false && Array.isArray(body.files)) return payload as T
      throw new RevertApiError(code, normalizePlan(body?.plan))
    }
    if (payload === undefined) throw new RevertApiError('INVALID_RESPONSE')
    return payload as T
  } catch (error) {
    if (error instanceof RevertApiError) throw error
    throw new RevertApiError(controller.signal.aborted ? 'TIMEOUT' : 'HOST_UNREACHABLE')
  } finally {
    clearTimeout(timer)
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function sessionIdsFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (typeof item === 'string' && item) return [item]
    const id = asRecord(item)?.id
    return typeof id === 'string' && id ? [id] : []
  })
}

function normalizePlan(value: unknown, fallback?: { sessionId: string; sessionIds: string[]; since: number }): RevertPlan | undefined {
  const raw = asRecord(value)
  if (!raw || typeof raw.planId !== 'string') return undefined
  const sessionIds = sessionIdsFrom(raw.sessionIds)
  const rawFiles = Array.isArray(raw.files) ? raw.files : []
  return {
    ...raw,
    planId: raw.planId,
    sessionId: typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : fallback?.sessionId || '',
    sessionIds: sessionIds.length ? sessionIds : fallback?.sessionIds || [],
    since: Number.isFinite(raw.since) ? Number(raw.since) : fallback?.since || 0,
    files: rawFiles.map(item => {
      const file = asRecord(item) || {}
      return {
        ...file,
        status: file.status === 'ready' || file.status === 'noop' || file.status === 'conflict' || file.status === 'unrestorable'
          ? file.status
          : 'unknown',
        additions: typeof file.additions === 'number' ? file.additions : null,
        deletions: typeof file.deletions === 'number' ? file.deletions : null,
      }
    }),
  }
}

function normalizeChildRows(value: unknown): string[] {
  const raw = asRecord(value)
  const rows = Array.isArray(value) ? value : Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.children) ? raw.children : []
  return sessionIdsFrom(rows)
}

export async function resolveRevertScope(sessionId: string): Promise<string[]> {
  if (!sessionId) throw new RevertApiError('INVALID_REQUEST')
  const ids = new Set<string>()
  const pending = [sessionId]
  const apiWithChildren = api as typeof api & { getSessionChildren?: (id: string) => Promise<unknown> }
  while (pending.length) {
    const current = pending.pop()
    if (!current || ids.has(current)) continue
    ids.add(current)
    if (ids.size > 128) throw new RevertApiError('SCOPE_TOO_LARGE')
    let children: unknown
    if (typeof apiWithChildren.getSessionChildren === 'function') {
      children = await apiWithChildren.getSessionChildren(current)
    } else if (getDaemonApiMode() === 'v2') {
      const token = getAuthToken()
      const headers = token ? { Authorization: `Bearer ${token}`, 'X-OpenCode-Token': token } : undefined
      let resolved: unknown = null
      try {
        const direct = await fetchRevertJson<unknown>(
          `${resolveDaemonBaseUrl()}/api/session?parentID=${encodeURIComponent(current)}`,
          { headers }
        )
        const directRows = normalizeChildRows(direct)
        if (directRows.length > 0) {
          resolved = directRows
        }
      } catch {
        // fall back to full list scan below
      }
      if (!resolved) {
        const all = await api.getSessions().catch(() => [])
        resolved = all.filter((s) => s.parentID === current)
      }
      children = resolved
    } else {
      const url = `${resolveDaemonBaseUrl()}/session/${encodeURIComponent(current)}/children`
      const token = getAuthToken()
      try {
        children = await fetchRevertJson<unknown>(url, {
          headers: token ? { Authorization: `Bearer ${token}`, 'X-OpenCode-Token': token } : undefined,
        })
      } catch (err) {
        if (err instanceof RevertApiError && err.code === 'INVALID_RESPONSE') {
          const all = await api.getSessions().catch(() => [])
          children = all.filter((s) => s.parentID === current)
        } else {
          throw err
        }
      }
    }
    for (const childId of normalizeChildRows(children)) {
      if (!ids.has(childId)) pending.push(childId)
    }
  }
  return [...ids]
}

export async function previewRevert(sessionId: string, since: number): Promise<RevertPlan> {
  const sessionIds = await resolveRevertScope(sessionId)
  const raw = await fetchRevertJson<unknown>('/api/revert/preview', {
    method: 'POST',
    body: JSON.stringify({ sessionIds, since }),
  })
  const plan = normalizePlan(raw, { sessionId, sessionIds, since })
  if (!plan) throw new RevertApiError('INVALID_RESPONSE')
  return plan
}

export async function applyRevertPlan(
  plan: Pick<RevertPlan, 'planId' | 'sessionIds' | 'since'>,
  onConflict: RevertConflictPolicy = 'abort'
): Promise<RevertApplyResult> {
  return fetchRevertJson<RevertApplyResult>('/api/revert/apply', {
    method: 'POST',
    body: JSON.stringify({ ...plan, onConflict }),
  })
}

export async function redoRevert(sessionIds: string[], onConflict: RevertConflictPolicy = 'abort', revertId?: string): Promise<RevertApplyResult> {
  return fetchRevertJson<RevertApplyResult>('/api/revert/redo', {
    method: 'POST',
    body: JSON.stringify({ sessionIds, onConflict, revertId }),
  })
}

export async function getRevertStatus(): Promise<RevertStatus> {
  return fetchRevertJson<RevertStatus>('/api/revert/status', { method: 'GET' })
}

export async function sealRevertTurn(input: {
  sessionId: string
  userMessageId: string
  since: number
  until: number
}): Promise<RevertTurn> {
  return fetchRevertJson<RevertTurn>('/api/revert/seal', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function getRevertTurns(sessionId: string): Promise<RevertTurn[]> {
  return fetchRevertJson<RevertTurn[]>(`/api/revert/turns?sessionId=${encodeURIComponent(sessionId)}`, { method: 'GET' })
}

export {
  previewRevert as preview,
  applyRevertPlan as apply,
  redoRevert as redo,
  getRevertStatus as status,
  sealRevertTurn as seal,
  getRevertTurns as turns,
}
