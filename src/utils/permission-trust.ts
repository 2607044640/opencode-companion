import type { Message, Session } from '../types/opencode'
import type { RelayProvider } from './relay-billing'

export const PERMISSION_SESSION_TRUST_STORAGE_KEY = 'opencode_permission_session_trust_v2'
export const PERMISSION_TRUSTED_RELAYS_STORAGE_KEY = 'opencode_permission_trusted_relays_v1'
export const PERMISSION_TRUST_UPDATED_EVENT = 'opencode:permission-trust-updated'
export const SESSION_MODEL_UPDATED_EVENT = 'opencode:session-model-updated'

export const DEFAULT_TRUST_MINUTES = 60
export const TRUST_SLIDER_MIN_MINUTES = 5
export const TRUST_SLIDER_MAX_NORMAL_MINUTES = 720
export const TRUST_SLIDER_MAX_MINUTES = 725
export const TRUST_INFINITE_MINUTES = -1

export interface SessionModelRef {
  providerID: string
  modelID: string
  name?: string
}

export interface ResolvedVendor {
  vendorKey: string
  relayId?: string
  label: string
}

export interface SessionTrustEntry {
  vendorKey: string
  vendorLabel: string
  expiresAt: number | null // null => infinite (∞)
  grantedAt: number
}

export interface SessionTrustStatus {
  trusted: boolean
  mismatchVendor: boolean
  expired: boolean
  entry: SessionTrustEntry | null
  remainingMs: number | null // null => infinite when trusted
}

const sessionModelCache = new Map<string, SessionModelRef>()

function resolveStorage(storage?: Storage): Storage | undefined {
  return storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
}

function emitWindowEvent(eventName: string, storage?: Storage): void {
  if (typeof window !== 'undefined' && (!storage || storage === window.localStorage)) {
    window.dispatchEvent(new CustomEvent(eventName))
  }
}

export function publishSessionModel(sessionID: string | null | undefined, model?: SessionModelRef | null): void {
  if (!sessionID || !model?.modelID) return
  const prev = sessionModelCache.get(sessionID)
  if (
    prev &&
    prev.providerID === (model.providerID || '') &&
    prev.modelID === model.modelID &&
    prev.name === model.name
  ) {
    return
  }
  sessionModelCache.set(sessionID, {
    providerID: model.providerID || '',
    modelID: model.modelID,
    name: model.name,
  })
  emitWindowEvent(SESSION_MODEL_UPDATED_EVENT)
}

export function getPublishedSessionModel(sessionID: string | null | undefined): SessionModelRef | null {
  if (!sessionID) return null
  return sessionModelCache.get(sessionID) ?? null
}

/**
 * Resolves the effective model for a session from PromptInput's published model,
 * latest assistant message metadata, or the Session object's model field.
 */
export function resolveEffectiveSessionModel(params: {
  sessionID?: string | null
  session?: Session | null
  messages?: Message[]
  publishedModel?: SessionModelRef | null
}): SessionModelRef | null {
  const { sessionID, session, messages, publishedModel } = params
  const cached = publishedModel ?? getPublishedSessionModel(sessionID)
  if (cached?.modelID) {
    return cached
  }

  if (session?.model?.id) {
    return {
      providerID: session.model.providerID || '',
      modelID: session.model.id,
    }
  }

  if (Array.isArray(messages) && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const info = messages[i]?.info
      if (!info) continue
      const modelID = info.model?.modelID || info.modelID
      const providerID = info.model?.providerID || info.providerID || ''
      if (modelID) {
        return { providerID, modelID }
      }
    }
  }

  return null
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function stripMinorVersion(value: string): string {
  return value.trim().toLowerCase().replace(/(\d+)\.\d+/g, '$1')
}

function extractParenthesizedModel(name: string): string | null {
  const match = name.match(/\(([^()]+)\)\s*$/)
  return match ? match[1].trim() : null
}

function stripParenthesizedSuffix(name: string): string {
  return name.replace(/\s*\([^()]+\)\s*$/, '').trim()
}

/**
 * Matches an active `(providerID, modelID)` to a configured Relay Hub card (`Portdan-GPT6-Astra`, `TokenFree`, ...).
 * Falls back to a stable provider/model vendorKey so vendor-change detection works even without Relay cards.
 */
export function resolveRelayVendor(
  model: SessionModelRef | null | undefined,
  relayProviders: RelayProvider[],
): ResolvedVendor | null {
  if (!model) return null
  const providerID = (model.providerID || '').trim()
  const modelID = (model.modelID || '').trim()
  if (!providerID && !modelID) return null

  const cleanModelID = modelID.toLowerCase()
  const modelTail = cleanModelID.includes('/') ? cleanModelID.split('/').pop() || cleanModelID : cleanModelID
  const cleanProviderID = providerID.toLowerCase()
  const normProvider = normalizeToken(cleanProviderID)

  if (Array.isArray(relayProviders) && relayProviders.length > 0) {
    // 1. Exact parenthesized model ID match, e.g. "TokenFree (gpt-6.2-sol)" -> modelID "gpt-6.2-sol"
    if (cleanModelID) {
      const byBoundExact = relayProviders.find((p) => {
        const bound = extractParenthesizedModel(p.name)?.toLowerCase()
        if (!bound) return false
        return bound === cleanModelID || bound === modelTail
      })
      if (byBoundExact) {
        return {
          vendorKey: `relay:${byBoundExact.id}`,
          relayId: byBoundExact.id,
          label: byBoundExact.name,
        }
      }
    }

    // 2. Minor-version-normalized parenthesized model match (e.g. "gpt-6.2-astra" <-> "Portdan-GPT6-Astra (gpt-6-astra)")
    if (cleanModelID) {
      const strippedTarget = normalizeToken(stripMinorVersion(modelTail))
      const byBoundMajor = relayProviders.find((p) => {
        const bound = extractParenthesizedModel(p.name)
        if (!bound) return false
        return normalizeToken(stripMinorVersion(bound)) === strippedTarget
      })
      if (byBoundMajor) {
        return {
          vendorKey: `relay:${byBoundMajor.id}`,
          relayId: byBoundMajor.id,
          label: byBoundMajor.name,
        }
      }
    }

    // 3. Provider ID match against relay name / id (e.g. providerID="tokenfree" -> "TokenFree (...)")
    if (normProvider && !['openai', 'anthropic', 'obsidian', 'custom', 'newapi', 'oneapi', 'litellm', 'default'].includes(normProvider)) {
      const byProvider = relayProviders.find((p) => {
        const baseName = normalizeToken(stripParenthesizedSuffix(p.name))
        const normId = normalizeToken(p.id.replace(/^relay_?/i, ''))
        return (
          (baseName && (baseName === normProvider || baseName.includes(normProvider) || normProvider.includes(baseName))) ||
          (normId && (normId === normProvider || normId.includes(normProvider)))
        )
      })
      if (byProvider) {
        return {
          vendorKey: `relay:${byProvider.id}`,
          relayId: byProvider.id,
          label: byProvider.name,
        }
      }
    }

    // 4. Unique family suffix match (e.g. "...-astra" in modelTail matches unique relay name containing "astra")
    if (cleanModelID) {
      const suffixTokens = modelTail.split(/[-_./]/).filter((t) => t.length >= 3 && !/^(gpt|\d+)$/i.test(t))
      for (const tok of suffixTokens.reverse()) {
        const matches = relayProviders.filter((p) => p.name.toLowerCase().includes(tok))
        if (matches.length === 1) {
          return {
            vendorKey: `relay:${matches[0].id}`,
            relayId: matches[0].id,
            label: matches[0].name,
          }
        }
      }
    }
  }

  if (cleanProviderID) {
    return {
      vendorKey: `provider:${cleanProviderID}`,
      label: providerID,
    }
  }

  return {
    vendorKey: `model:${cleanModelID}`,
    label: model.name || modelID,
  }
}

export function sliderValueToTrustMinutes(sliderVal: number): number {
  if (sliderVal >= TRUST_SLIDER_MAX_MINUTES) return TRUST_INFINITE_MINUTES
  const rounded = Math.round(sliderVal / 5) * 5
  return Math.min(TRUST_SLIDER_MAX_NORMAL_MINUTES, Math.max(TRUST_SLIDER_MIN_MINUTES, rounded))
}

export function trustMinutesToSliderValue(minutes?: number): number {
  if (minutes === TRUST_INFINITE_MINUTES) return TRUST_SLIDER_MAX_MINUTES
  const target = typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : DEFAULT_TRUST_MINUTES
  return Math.min(TRUST_SLIDER_MAX_NORMAL_MINUTES, Math.max(TRUST_SLIDER_MIN_MINUTES, target))
}

export function formatTrustDurationLabel(minutes?: number, isZh = true): string {
  if (minutes === TRUST_INFINITE_MINUTES) {
    return isZh ? '∞（无限时间）' : '∞ (Infinite)'
  }
  const m = trustMinutesToSliderValue(minutes)
  if (m < 60) {
    return isZh ? `${m} 分钟` : `${m} min`
  }
  const hours = Math.floor(m / 60)
  const rem = m % 60
  if (rem === 0) {
    return isZh ? `${hours} 小时（${m} 分钟）` : `${hours}h (${m} min)`
  }
  return isZh ? `${hours} 小时 ${rem} 分钟` : `${hours}h ${rem}m`
}

export function formatRemainingTrustTime(expiresAt: number | null, now = Date.now()): string {
  if (expiresAt === null) return '∞'
  const diffSec = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  const hours = Math.floor(diffSec / 3600)
  const minutes = Math.floor((diffSec % 3600) / 60)
  const seconds = diffSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`
  }
  return `${pad(minutes)}:${pad(seconds)}`
}

function isValidTrustEntry(val: unknown): val is SessionTrustEntry {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    typeof (val as SessionTrustEntry).vendorKey === 'string' &&
    typeof (val as SessionTrustEntry).vendorLabel === 'string' &&
    ((val as SessionTrustEntry).expiresAt === null || typeof (val as SessionTrustEntry).expiresAt === 'number')
  )
}

/**
 * Returns per-session, per-vendor temporary trust entries: `map[sessionID][vendorKey]`.
 */
export function getSessionTrustMap(storage?: Storage): Record<string, Record<string, SessionTrustEntry>> {
  const targetStorage = resolveStorage(storage)
  if (!targetStorage) return {}
  try {
    const raw = targetStorage.getItem(PERMISSION_SESSION_TRUST_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, Record<string, SessionTrustEntry>> = {}
    for (const [sid, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue
      const perVendor: Record<string, SessionTrustEntry> = {}
      for (const [vKey, entry] of Object.entries(val as Record<string, unknown>)) {
        if (isValidTrustEntry(entry)) {
          perVendor[vKey] = entry
        }
      }
      if (Object.keys(perVendor).length > 0) {
        result[sid] = perVendor
      }
    }
    return result
  } catch {
    return {}
  }
}

function saveSessionTrustMap(
  map: Record<string, Record<string, SessionTrustEntry>>,
  storage?: Storage,
): void {
  const targetStorage = resolveStorage(storage)
  if (!targetStorage) return
  try {
    targetStorage.setItem(PERMISSION_SESSION_TRUST_STORAGE_KEY, JSON.stringify(map))
    emitWindowEvent(PERMISSION_TRUST_UPDATED_EVENT, storage)
  } catch {
    // Ignore storage write errors
  }
}

export function getSessionTrustStatus(
  sessionID: string | null | undefined,
  vendorKey: string | null | undefined,
  now = Date.now(),
  storage?: Storage,
): SessionTrustStatus {
  if (!sessionID || !vendorKey) {
    return { trusted: false, mismatchVendor: false, expired: false, entry: null, remainingMs: 0 }
  }
  const map = getSessionTrustMap(storage)
  const sessionVendors = map[sessionID]
  if (!sessionVendors) {
    return { trusted: false, mismatchVendor: false, expired: false, entry: null, remainingMs: 0 }
  }
  const entry = sessionVendors[vendorKey] ?? null
  if (!entry) {
    const hasOtherVendor = Object.keys(sessionVendors).length > 0
    return {
      trusted: false,
      mismatchVendor: hasOtherVendor,
      expired: false,
      entry: null,
      remainingMs: 0,
    }
  }
  if (entry.expiresAt !== null && now >= entry.expiresAt) {
    return { trusted: false, mismatchVendor: false, expired: true, entry, remainingMs: 0 }
  }
  return {
    trusted: true,
    mismatchVendor: false,
    expired: false,
    entry,
    remainingMs: entry.expiresAt === null ? null : Math.max(0, entry.expiresAt - now),
  }
}

export function setSessionTrust(
  params: {
    sessionID: string
    vendorKey: string
    vendorLabel: string
    durationMinutes: number
    now?: number
  },
  storage?: Storage,
): SessionTrustEntry {
  const { sessionID, vendorKey, vendorLabel, durationMinutes, now = Date.now() } = params
  const expiresAt =
    durationMinutes === TRUST_INFINITE_MINUTES || durationMinutes < 0
      ? null
      : now + Math.max(1, durationMinutes) * 60_000
  const entry: SessionTrustEntry = {
    vendorKey,
    vendorLabel,
    expiresAt,
    grantedAt: now,
  }
  const map = getSessionTrustMap(storage)
  if (!map[sessionID]) map[sessionID] = {}
  map[sessionID][vendorKey] = entry
  saveSessionTrustMap(map, storage)
  return entry
}

export function clearSessionTrust(sessionID: string, vendorKey?: string, storage?: Storage): void {
  const map = getSessionTrustMap(storage)
  const sessionVendors = map[sessionID]
  if (!sessionVendors) return
  if (vendorKey) {
    if (!(vendorKey in sessionVendors)) return
    delete sessionVendors[vendorKey]
    if (Object.keys(sessionVendors).length === 0) {
      delete map[sessionID]
    }
  } else {
    delete map[sessionID]
  }
  saveSessionTrustMap(map, storage)
}

export function pruneExpiredSessionTrusts(now = Date.now(), storage?: Storage): number {
  const map = getSessionTrustMap(storage)
  let removed = 0
  for (const [sid, vendors] of Object.entries(map)) {
    for (const [vKey, entry] of Object.entries(vendors)) {
      if (entry.expiresAt !== null && now >= entry.expiresAt) {
        delete vendors[vKey]
        removed += 1
      }
    }
    if (Object.keys(vendors).length === 0) {
      delete map[sid]
    }
  }
  if (removed > 0) {
    saveSessionTrustMap(map, storage)
  }
  return removed
}

export function getTrustedRelayIds(storage?: Storage): string[] {
  const targetStorage = resolveStorage(storage)
  if (!targetStorage) return []
  try {
    const raw = targetStorage.getItem(PERMISSION_TRUSTED_RELAYS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
  } catch {
    return []
  }
}

export function isRelayTrusted(relayId: string | undefined | null, storage?: Storage): boolean {
  if (!relayId) return false
  return getTrustedRelayIds(storage).includes(relayId)
}

export function setRelayTrusted(relayId: string, trusted: boolean, storage?: Storage): string[] {
  const targetStorage = resolveStorage(storage)
  const current = new Set(getTrustedRelayIds(storage))
  if (trusted) {
    current.add(relayId)
  } else {
    current.delete(relayId)
  }
  const next = Array.from(current)
  if (targetStorage) {
    try {
      targetStorage.setItem(PERMISSION_TRUSTED_RELAYS_STORAGE_KEY, JSON.stringify(next))
      emitWindowEvent(PERMISSION_TRUST_UPDATED_EVENT, storage)
    } catch {
      // Ignore storage write errors
    }
  }
  return next
}

export function toggleRelayTrusted(relayId: string, storage?: Storage): boolean {
  const nextState = !isRelayTrusted(relayId, storage)
  setRelayTrusted(relayId, nextState, storage)
  return nextState
}

export function shouldAutoApprovePermission(
  params: {
    sessionID: string
    vendor: ResolvedVendor | null
    now?: number
  },
  storage?: Storage,
): boolean {
  const { sessionID, vendor, now = Date.now() } = params
  if (vendor?.relayId && isRelayTrusted(vendor.relayId, storage)) {
    return true
  }
  if (!sessionID || !vendor?.vendorKey) return false
  const status = getSessionTrustStatus(sessionID, vendor.vendorKey, now, storage)
  return status.trusted
}
