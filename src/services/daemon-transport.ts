// Centralized V2-first HTTP transport, daemon mode negotiation, and auth header SSOT.

import type { BackendMode } from '../utils/backend-mode'
import { isHtmlText } from './v2-adapter'

export const DAEMON_LOOPBACK_URL = 'http://127.0.0.1:5001'
export type DaemonApiMode = 'v1' | 'v2'

let currentBackendMode: BackendMode = 'linux'
let detectedDaemonMode: DaemonApiMode = 'v2'
let daemonDetectPromise: Promise<DaemonApiMode> | null = null
let daemonDetectCheckedAt = 0

export function getActiveBackendMode(): BackendMode {
  return currentBackendMode
}

export function setActiveBackendMode(mode: BackendMode): void {
  currentBackendMode = mode
}

export function getDaemonApiMode(): DaemonApiMode {
  return detectedDaemonMode
}

export function setDaemonApiMode(mode: DaemonApiMode, lockTtl = true): void {
  detectedDaemonMode = mode
  daemonDetectCheckedAt = lockTtl ? Date.now() : 0
}

export function resetDaemonApiModeForTests(mode: DaemonApiMode = 'v2'): void {
  detectedDaemonMode = mode
  daemonDetectCheckedAt = 0
  daemonDetectPromise = null
}

/**
 * Resolves the daemon proxy base URL dynamically.
 * In any HTTP(S) browser context (5173, isolated 5176, dev server, etc.), routes through
 * same-origin `/opencode-proxy` so host auth injection, dynamic :5001/:5002 switching,
 * and SSE guards always apply. Falls back to loopback in non-browser tests.
 */
export function resolveDaemonBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location) {
    const { protocol, origin } = window.location
    if ((protocol === 'http:' || protocol === 'https:') && origin && origin !== 'null') {
      return `${origin}/opencode-proxy`
    }
  }
  return DAEMON_LOOPBACK_URL
}

export const BASE_URL = resolveDaemonBaseUrl()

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
    // ignore storage errors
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

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ApiError'
  }
}

/**
 * Negotiates daemon API version (V2-first).
 * - `/api/info` returning JSON `{ version: "2.x" }` -> `'v2'`
 * - `/api/info` returning JSON `{ version: "1.x" }` -> `'v1'`
 * - Failed / non-JSON probe never locks a stale mode into cache and preserves current mode (default `'v2'`).
 */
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
        if (info && typeof info.version === 'string') {
          detectedDaemonMode = info.version.startsWith('1.') ? 'v1' : 'v2'
          daemonDetectCheckedAt = Date.now()
          return detectedDaemonMode
        }
      }
    } catch {
      // ignore detection error; do not lock failed probes into cache
    }
    daemonDetectCheckedAt = 0
    return detectedDaemonMode
  })().finally(() => {
    daemonDetectPromise = null
  })

  return daemonDetectPromise
}

export async function daemonRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${resolveDaemonBaseUrl()}${path}`
  const authHeaders = buildDaemonAuthHeaders()

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), 20_000)

  try {
    const res = await fetch(url, {
      ...options,
      signal: options?.signal || controller.signal,
      headers: {
        Accept: 'application/json',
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
      if (
        (!contentType.toLowerCase().includes('json') && isHtmlText(text)) ||
        contentType.toLowerCase().includes('text/html')
      ) {
        detectedDaemonMode = 'v2'
        daemonDetectCheckedAt = Date.now()
        throw new ApiError(res.status, 'HTML_SPA_FALLBACK')
      }
      return JSON.parse(text) as T
    }

    return (await res.json()) as T
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new Error(`Network request failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Executes a V2-first operation with centralized fallback when a V1 path unexpectedly hits
 * the V2 SPA HTML fallback.
 */
export async function runWithDaemonMode<T>(handlers: {
  v2: () => Promise<T>
  v1: () => Promise<T>
}): Promise<T> {
  const mode = await detectDaemonApiMode()
  if (mode === 'v2') {
    return handlers.v2()
  }
  try {
    return await handlers.v1()
  } catch (err) {
    if (err instanceof ApiError && err.message === 'HTML_SPA_FALLBACK') {
      setDaemonApiMode('v2', true)
      return handlers.v2()
    }
    throw err
  }
}
