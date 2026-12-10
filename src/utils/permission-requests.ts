// Pending tool-permission requests ("permission.asked") raised by the OpenCode daemon.
// Pure helpers: normalization of daemon payloads + list reducers. No React, no network.

export type PermissionReply = 'once' | 'always' | 'reject'

export interface PendingPermission {
  id: string
  sessionID: string
  /** Permission kind, e.g. 'bash', 'edit', 'external_directory'. */
  permission: string
  /** Commands / paths the request covers. */
  patterns: string[]
  /** Patterns that "always allow" would persist. */
  always: string[]
  metadata: Record<string, unknown>
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.length > 0)
}

/** Accepts a V1 event `properties`, a V2 `data` object (`action`/`resources`/`save`), or a list item. */
export function normalizePermissionRequest(raw: unknown): PendingPermission | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id : typeof r.requestID === 'string' ? r.requestID : ''
  const sessionID = typeof r.sessionID === 'string' ? r.sessionID : ''
  const permission =
    typeof r.permission === 'string' && r.permission
      ? r.permission
      : typeof r.action === 'string'
        ? r.action
        : ''
  if (!id || !permission) return null
  const metadata =
    r.metadata && typeof r.metadata === 'object' && !Array.isArray(r.metadata)
      ? (r.metadata as Record<string, unknown>)
      : {}
  const patterns = r.patterns !== undefined ? asStringArray(r.patterns) : asStringArray(r.resources)
  const always = r.always !== undefined ? asStringArray(r.always) : asStringArray(r.save)
  return {
    id,
    sessionID,
    permission,
    patterns,
    always,
    metadata,
  }
}

export function normalizePermissionList(raw: unknown): PendingPermission[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
      ? (raw as { data: unknown[] }).data
      : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : []
  const out: PendingPermission[] = []
  for (const item of list) {
    const n = normalizePermissionRequest(item)
    if (n) out.push(n)
  }
  return out
}

/** Insert or replace by id, keeping arrival order. */
export function upsertPermission(
  list: readonly PendingPermission[],
  next: PendingPermission
): PendingPermission[] {
  const idx = list.findIndex((p) => p.id === next.id)
  if (idx === -1) return [...list, next]
  const copy = list.slice()
  copy[idx] = next
  return copy
}

export function removePermission(
  list: readonly PendingPermission[],
  requestID: string
): PendingPermission[] {
  return list.some((p) => p.id === requestID) ? list.filter((p) => p.id !== requestID) : list.slice()
}

/** One-line human summary: the command or path being requested. */
export function describePermission(p: PendingPermission): string {
  if (p.patterns.length > 0) return p.patterns.join('\n')
  const meta = p.metadata
  for (const key of ['command', 'filepath', 'path', 'url']) {
    const v = meta[key]
    if (typeof v === 'string' && v) return v
  }
  return p.permission
}
