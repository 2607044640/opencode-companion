// RealtimeHub (SSE Manager) for OpenCode daemon events (V2 /api/event primary, V1 /global/event fallback).
// Uses fetch() + ReadableStream so SSE comment heartbeats (`: heartbeat`, `: proxy-keepalive`)
// actively refresh liveness, HTML SPA fallbacks are rejected immediately, and Multi-Tab
// Single Leader Hub (Web Locks + BroadcastChannel lease) prevents Chromium 6-connection exhaustion.

import {
  buildDaemonAuthHeaders,
  detectDaemonApiMode,
  getDaemonApiMode,
  resolveDaemonBaseUrl,
  type DaemonApiMode,
} from './daemon-transport'
import { V2SseTranslator } from './v2-adapter'
import type {
  SSEEventMessagePartDelta,
  SSEEventMessagePartUpdated,
  SSEEventMessageUpdated,
  SSEEventSessionStatus,
  SSEEventSessionError,
  SSEEventSessionIdle,
  SSEPayload,
} from '../types/opencode'

export type SSEEventListener<T = any> = (payload: T) => void

export interface ConnectionChangePayload {
  connected: boolean
  reconnected?: boolean
  generation?: number
  reason?: string
}

const CHANNEL_NAME = 'opencode_sse_hub_v1'
const LEADER_LOCK_NAME = 'opencode_sse_leader_v1'
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 25_000
const DEFAULT_HEARTBEAT_CHECK_MS = 5_000
const DEFAULT_LEADER_PING_MS = 5_000
const DEFAULT_LEADER_LEASE_MS = 15_000
const DEFAULT_RETRY_BASE_MS = 1_500
const DEFAULT_RETRY_MAX_MS = 10_000

interface HubBroadcastMessage {
  type: 'sse_event' | 'connection_status' | 'hello' | 'leader_ping'
  fromTabId: string
  eventType?: string
  data?: any
  connected?: boolean
  reconnected?: boolean
  generation?: number
  ts?: number
}

export interface RealtimeHubOptions {
  fetchImpl?: typeof fetch
  detectMode?: (force?: boolean) => Promise<DaemonApiMode>
  getMode?: () => DaemonApiMode
  resolveBaseUrl?: () => string
  heartbeatTimeoutMs?: number
  heartbeatCheckMs?: number
  leaderPingMs?: number
  leaderLeaseMs?: number
  retryBaseMs?: number
  retryMaxMs?: number
  enableBrowserHub?: boolean
}

export class GlobalEventStreamManager {
  private listeners: Map<string, Set<SSEEventListener>> = new Map()
  private abortController: AbortController | null = null
  private activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private isConnecting = false
  private retryTimeout: ReturnType<typeof setTimeout> | null = null
  private retryDelay: number
  public isConnected = false
  public isLeader = false
  public readonly tabId: string = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  private channel: BroadcastChannel | null = null
  private releaseLockResolve: (() => void) | null = null
  private lockGeneration = 0
  private electionRetryTimeout: ReturnType<typeof setTimeout> | null = null
  private livenessInterval: ReturnType<typeof setInterval> | null = null
  private leaderPingInterval: ReturnType<typeof setInterval> | null = null
  private followerLeaseInterval: ReturnType<typeof setInterval> | null = null
  private isDestroyed = false
  private windowListenersAttached = false
  private hasEverConnected = false
  private connectionGeneration = 0
  private lastChunkAt = 0
  private lastLeaderPingAt = 0
  private followerFallbackActive = false
  private activeStreamToken = 0
  private readonly v2Translator = new V2SseTranslator()

  private readonly fetchImpl: typeof fetch
  private readonly detectModeFn: (force?: boolean) => Promise<DaemonApiMode>
  private readonly getModeFn: () => DaemonApiMode
  private readonly resolveBaseUrlFn: () => string
  private readonly heartbeatTimeoutMs: number
  private readonly heartbeatCheckMs: number
  private readonly leaderPingMs: number
  private readonly leaderLeaseMs: number
  private readonly retryBaseMs: number
  private readonly retryMaxMs: number
  private readonly enableBrowserHub: boolean

  constructor(options: RealtimeHubOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.detectModeFn = options.detectMode ?? detectDaemonApiMode
    this.getModeFn = options.getMode ?? getDaemonApiMode
    this.resolveBaseUrlFn = options.resolveBaseUrl ?? resolveDaemonBaseUrl
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS
    this.heartbeatCheckMs = options.heartbeatCheckMs ?? DEFAULT_HEARTBEAT_CHECK_MS
    this.leaderPingMs = options.leaderPingMs ?? DEFAULT_LEADER_PING_MS
    this.leaderLeaseMs = options.leaderLeaseMs ?? DEFAULT_LEADER_LEASE_MS
    this.retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS
    this.retryMaxMs = options.retryMaxMs ?? DEFAULT_RETRY_MAX_MS
    this.retryDelay = this.retryBaseMs
    this.enableBrowserHub = options.enableBrowserHub ?? typeof window !== 'undefined'

    if (this.enableBrowserHub) {
      this.initHub()
    }
  }

  private initHub() {
    if (typeof window === 'undefined') return
    this.isDestroyed = false

    // 1. Cross-tab BroadcastChannel
    if ('BroadcastChannel' in window) {
      try {
        if (!this.channel) {
          this.channel = new BroadcastChannel(CHANNEL_NAME)
          this.channel.onmessage = (event: MessageEvent<HubBroadcastMessage>) => {
            this.handleChannelMessage(event.data)
          }
          this.channel.postMessage({
            type: 'hello',
            fromTabId: this.tabId,
          })
        }
      } catch (err) {
        console.warn('[SSE Hub] BroadcastChannel init failed:', err)
      }
    }

    // 2. Lifecycle cleanup & bfcache restore
    if (!this.windowListenersAttached) {
      this.windowListenersAttached = true
      const handleUnload = () => {
        this.destroy()
      }
      window.addEventListener('beforeunload', handleUnload)
      window.addEventListener('pagehide', handleUnload)
      window.addEventListener('pageshow', (event) => {
        if (event.persisted || this.isDestroyed) {
          this.initHub()
        }
      })
      window.addEventListener('online', () => {
        if (!this.isDestroyed && !this.isConnected && (this.isLeader || this.followerFallbackActive)) {
          this.reconnect()
        }
      })
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !this.isDestroyed) {
          if (this.isLeader && !this.isConnected && !this.isConnecting) {
            this.reconnect()
          }
        }
      })
    }

    // 3. Global diagnostic hook
    ;(window as any).__OPENCODE_DIAG__ = {
      sseManager: this,
      getStatus: () => ({
        tabId: this.tabId,
        isLeader: this.isLeader,
        isConnected: this.isConnected,
        hasActiveStream: Boolean(this.abortController),
        followerFallbackActive: this.followerFallbackActive,
        lastChunkAgeMs: this.lastChunkAt ? Date.now() - this.lastChunkAt : null,
        connectionGeneration: this.connectionGeneration,
      }),
    }

    // 4. Follower lease monitor (if a background Leader tab freezes, active Follower self-heals)
    this.startFollowerLeaseMonitor()

    // 5. Start Leader Election via W3C Web Locks
    this.startLeaderElection()
  }

  private startFollowerLeaseMonitor() {
    if (this.followerLeaseInterval) clearInterval(this.followerLeaseInterval)
    this.lastLeaderPingAt = Date.now()
    this.followerLeaseInterval = setInterval(() => {
      if (this.isDestroyed || this.isLeader) return
      const isVisible =
        typeof document === 'undefined' || document.visibilityState === 'visible'
      if (!isVisible) return

      const leaderSilenceMs = Date.now() - this.lastLeaderPingAt
      if (leaderSilenceMs > this.leaderLeaseMs && !this.followerFallbackActive) {
        console.warn(
          `[SSE Hub] [${this.tabId}] Leader silent for ${leaderSilenceMs}ms; opening independent fallback SSE stream.`
        )
        this.followerFallbackActive = true
        this.connect()
      }
    }, Math.min(this.leaderPingMs, 5_000))
  }

  private startLeaderPing() {
    if (this.leaderPingInterval) clearInterval(this.leaderPingInterval)
    this.leaderPingInterval = setInterval(() => {
      if (this.isDestroyed || !this.isLeader || !this.channel) return
      try {
        this.channel.postMessage({
          type: 'leader_ping',
          fromTabId: this.tabId,
          connected: this.isConnected,
          generation: this.connectionGeneration,
          ts: Date.now(),
        })
      } catch {
        // ignore channel post failure
      }
    }, this.leaderPingMs)
  }

  private stopLeaderPing() {
    if (this.leaderPingInterval) {
      clearInterval(this.leaderPingInterval)
      this.leaderPingInterval = null
    }
  }

  private startLeaderElection() {
    if (this.isDestroyed) return
    if (typeof navigator !== 'undefined' && 'locks' in navigator) {
      const currentGen = ++this.lockGeneration
      console.log(`[SSE Hub] [${this.tabId}] Requesting leader lock "${LEADER_LOCK_NAME}" (gen ${currentGen})...`)
      navigator.locks
        .request(LEADER_LOCK_NAME, async (_lock) => {
          if (this.isDestroyed || currentGen !== this.lockGeneration) return
          this.isLeader = true
          this.followerFallbackActive = false
          this.startLeaderPing()
          console.log(`[SSE Hub] [${this.tabId}] ACQUIRED leader lock. Acting as SSE Leader.`)

          await new Promise<void>((resolve) => {
            this.releaseLockResolve = () => {
              if (currentGen === this.lockGeneration) {
                resolve()
              }
            }
            this.connect()
          })

          this.stopLeaderPing()
          this.isLeader = false
          this.releaseLockResolve = null
          console.log(`[SSE Hub] [${this.tabId}] RELEASED leader lock.`)
        })
        .catch((err) => {
          console.warn(`[SSE Hub] [${this.tabId}] Leader lock error, retrying election in 2s:`, err)
          if (!this.isDestroyed) {
            if (this.electionRetryTimeout) clearTimeout(this.electionRetryTimeout)
            this.electionRetryTimeout = setTimeout(() => {
              this.electionRetryTimeout = null
              this.startLeaderElection()
            }, 2000)
          }
        })
    } else {
      this.isLeader = true
      this.connect()
    }
  }

  private handleChannelMessage(msg: HubBroadcastMessage) {
    if (!msg || typeof msg !== 'object') return
    if (msg.fromTabId === this.tabId) return

    if (msg.type === 'hello') {
      if (this.isLeader) {
        this.broadcastStatus(this.isConnected, false)
      }
      return
    }

    if (this.isLeader) return

    if (msg.type === 'leader_ping') {
      this.lastLeaderPingAt = Date.now()
      // If a healthy leader resumed while we had a fallback stream open, hand back ownership cleanly
      if (this.followerFallbackActive && msg.connected) {
        this.followerFallbackActive = false
        this.cleanup()
      }
      if (typeof msg.connected === 'boolean' && this.isConnected !== msg.connected) {
        const reconnected = msg.connected && this.hasEverConnected
        if (msg.connected) this.hasEverConnected = true
        this.isConnected = msg.connected
        this.emitLocal('connection.change', {
          connected: msg.connected,
          reconnected,
          generation: msg.generation ?? this.connectionGeneration,
        })
      }
      return
    }

    if (msg.type === 'sse_event' && msg.eventType) {
      this.lastLeaderPingAt = Date.now()
      if (!this.followerFallbackActive) {
        this.emitLocal(msg.eventType, msg.data)
        if (msg.eventType !== '*') {
          this.emitLocal('*', { type: msg.eventType, properties: msg.data })
        }
      }
    } else if (msg.type === 'connection_status' && typeof msg.connected === 'boolean') {
      this.lastLeaderPingAt = Date.now()
      if (!this.followerFallbackActive) {
        const reconnected = Boolean(msg.reconnected) || (msg.connected && this.hasEverConnected)
        if (msg.connected) this.hasEverConnected = true
        if (this.isConnected !== msg.connected || reconnected) {
          this.isConnected = msg.connected
          this.emitLocal('connection.change', {
            connected: msg.connected,
            reconnected,
            generation: msg.generation ?? this.connectionGeneration,
          })
        }
      }
    }
  }

  private broadcastStatus(connected: boolean, reconnected: boolean) {
    if (this.channel && this.isLeader) {
      try {
        this.channel.postMessage({
          type: 'connection_status',
          fromTabId: this.tabId,
          connected,
          reconnected,
          generation: this.connectionGeneration,
        })
      } catch (err) {
        console.warn('[SSE Hub] Failed to broadcast status:', err)
      }
    }
  }

  private broadcastEvent(eventType: string, data: any) {
    if (this.channel && this.isLeader) {
      try {
        this.channel.postMessage({
          type: 'sse_event',
          fromTabId: this.tabId,
          eventType,
          data,
        })
      } catch (err) {
        console.warn('[SSE Hub] Failed to broadcast event:', err)
      }
    }
  }

  private setConnectionState(connected: boolean, reason?: string) {
    const wasConnected = this.isConnected
    const reconnected = connected && this.hasEverConnected && !wasConnected
    if (connected) {
      this.hasEverConnected = true
      this.connectionGeneration += 1
    }
    this.isConnected = connected
    if (wasConnected !== connected || reconnected) {
      this.emit('connection.change', {
        connected,
        reconnected,
        generation: this.connectionGeneration,
        ...(reason ? { reason } : {}),
      } satisfies ConnectionChangePayload)
      this.broadcastStatus(connected, reconnected)
    }
  }

  private startLivenessWatchdog(streamToken: number) {
    this.stopLivenessWatchdog()
    if (this.heartbeatTimeoutMs <= 0) return
    this.livenessInterval = setInterval(() => {
      if (this.isDestroyed || streamToken !== this.activeStreamToken) {
        this.stopLivenessWatchdog()
        return
      }
      if (!this.lastChunkAt) return
      const silentFor = Date.now() - this.lastChunkAt
      if (silentFor > this.heartbeatTimeoutMs) {
        console.warn(
          `[SSE Hub] Stream silent for ${silentFor}ms (threshold ${this.heartbeatTimeoutMs}ms). Aborting & reconnecting.`
        )
        this.handleStreamDropped(streamToken, 'SSE heartbeat timeout', false)
      }
    }, Math.min(this.heartbeatCheckMs, Math.max(20, Math.floor(this.heartbeatTimeoutMs / 2))))
  }

  private stopLivenessWatchdog() {
    if (this.livenessInterval) {
      clearInterval(this.livenessInterval)
      this.livenessInterval = null
    }
  }

  private dispatchRawJsonEvent(rawData: string) {
    if (!rawData) return
    try {
      const parsed = JSON.parse(rawData)
      const payload: SSEPayload & { data?: any } = parsed.payload || parsed
      if (!payload || !payload.type) return

      // V2 wire event { id, created, type, data } -> translate to internal events
      if ('data' in payload && !('properties' in payload)) {
        const translated = this.v2Translator.translate(payload)
        for (const item of translated) {
          this.emit(item.type, item.properties)
          this.emit('*', { type: item.type, properties: item.properties })
          this.broadcastEvent(item.type, item.properties)
        }
        return
      }

      this.emit(payload.type, payload.properties)
      this.emit('*', payload)
      this.broadcastEvent(payload.type, payload.properties)
    } catch (err) {
      console.error('[SSE Hub] Failed to parse SSE event JSON:', err, rawData)
    }
  }

  private consumeSseBuffer(buffer: string): string {
    const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    const frames = normalized.split('\n\n')
    const remainder = frames.pop() ?? ''

    for (const frame of frames) {
      if (!frame) continue
      const dataLines: string[] = []
      for (const line of frame.split('\n')) {
        if (!line || line.startsWith(':')) {
          // Heartbeat / proxy keepalive comment; liveness already refreshed on chunk receipt
          continue
        }
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
      }
      if (dataLines.length > 0) {
        this.dispatchRawJsonEvent(dataLines.join('\n'))
      }
    }

    return remainder
  }

  public connect(opts?: { forceRedetect?: boolean }) {
    if (this.abortController || this.isConnecting || this.isDestroyed) return
    this.isConnecting = true
    const streamToken = ++this.activeStreamToken
    const controller = new AbortController()
    this.abortController = controller

    void (async () => {
      let forceRedetectNext = false
      try {
        const mode = await this.detectModeFn(Boolean(opts?.forceRedetect)).catch(() => this.getModeFn())
        if (this.isDestroyed || streamToken !== this.activeStreamToken || controller.signal.aborted) {
          return
        }

        const eventPath = mode === 'v2' ? '/api/event' : '/global/event'
        const url = `${this.resolveBaseUrlFn()}${eventPath}`
        console.log(`[SSE Hub] Connecting stream (${mode}) to ${url}...`)

        const res = await this.fetchImpl(url, {
          method: 'GET',
          headers: buildDaemonAuthHeaders({
            Accept: 'text/event-stream',
            'Cache-Control': 'no-cache',
          }),
          cache: 'no-store',
          signal: controller.signal,
        })

        if (this.isDestroyed || streamToken !== this.activeStreamToken) return

        const contentType = (res.headers?.get?.('content-type') || '').toLowerCase()
        const isSseResponse = res.ok && contentType.includes('text/event-stream') && res.body != null

        if (!isSseResponse) {
          // Bug 2A guard: HTML SPA fallback or 410 UPSTREAM_SSE_HTML_FALLBACK -> force immediate mode re-negotiation!
          forceRedetectNext = res.status === 410 || contentType.includes('text/html') || mode === 'v1'
          console.warn(
            `[SSE Hub] Rejected non-SSE response from ${url} (HTTP ${res.status}, content-type="${contentType}").`
          )
          try {
            await res.body?.cancel?.()
          } catch {}
          throw new Error(`Invalid SSE response (HTTP ${res.status}, content-type=${contentType || 'none'})`)
        }

        // Valid event-stream established
        this.isConnecting = false
        this.retryDelay = this.retryBaseMs
        this.lastChunkAt = Date.now()
        this.setConnectionState(true, 'open')
        this.startLivenessWatchdog(streamToken)

        const reader = res.body.getReader()
        this.activeReader = reader
        const decoder = new TextDecoder()
        let buffer = ''

        try {
          while (!this.isDestroyed && streamToken === this.activeStreamToken && !controller.signal.aborted) {
            const { done, value } = await reader.read()
            if (done) break
            this.lastChunkAt = Date.now()
            if (value && value.byteLength > 0) {
              buffer = this.consumeSseBuffer(buffer + decoder.decode(value, { stream: true }))
            }
          }
        } finally {
          if (this.activeReader === reader) {
            this.activeReader = null
          }
          try {
            reader.releaseLock()
          } catch {}
        }

        // Stream closed cleanly (e.g. proxy closed on backend mode switch or daemon restart)
        if (!this.isDestroyed && streamToken === this.activeStreamToken) {
          this.handleStreamDropped(streamToken, 'eof', false)
        }
      } catch (err) {
        if (this.isDestroyed || streamToken !== this.activeStreamToken) return
        const msg = err instanceof Error ? err.message : String(err)
        console.warn(`[SSE Hub] Stream error/closed: ${msg}`)
        this.handleStreamDropped(streamToken, msg, forceRedetectNext)
      }
    })()
  }

  private handleStreamDropped(streamToken: number, reason: string, forceRedetect: boolean) {
    if (this.isDestroyed || streamToken !== this.activeStreamToken) return
    this.activeStreamToken += 1
    this.cleanupStreamOnly()
    this.setConnectionState(false, reason)
    this.scheduleReconnect(forceRedetect)
  }

  private cleanupStreamOnly(expectedToken?: number) {
    if (expectedToken !== undefined && expectedToken !== this.activeStreamToken) return
    this.stopLivenessWatchdog()
    const reader = this.activeReader
    this.activeReader = null
    if (reader) {
      try {
        void reader.cancel().catch(() => {})
      } catch {}
    }
    if (this.abortController) {
      try {
        this.abortController.abort()
      } catch {}
      this.abortController = null
    }
    this.v2Translator.reset()
    this.isConnecting = false
    this.lastChunkAt = 0
  }

  public reconnect(opts?: { forceRedetect?: boolean }) {
    if (this.isDestroyed) return
    if (this.retryTimeout) {
      clearTimeout(this.retryTimeout)
      this.retryTimeout = null
    }
    this.activeStreamToken += 1
    this.cleanupStreamOnly()
    this.retryDelay = this.retryBaseMs
    this.setConnectionState(false, 'manual-reconnect')

    if (this.isLeader || this.followerFallbackActive || !this.enableBrowserHub) {
      this.connect({ forceRedetect: opts?.forceRedetect ?? true })
    } else {
      this.startLeaderElection()
    }
  }

  private scheduleReconnect(forceRedetect = false) {
    if (this.isDestroyed) return
    if (this.retryTimeout) return
    const delay = forceRedetect ? Math.min(250, this.retryDelay) : this.retryDelay
    this.retryTimeout = setTimeout(() => {
      this.retryTimeout = null
      if (!forceRedetect) {
        this.retryDelay = Math.min(Math.round(this.retryDelay * 1.5), this.retryMaxMs)
      }
      if (this.isLeader || this.followerFallbackActive || !this.enableBrowserHub) {
        this.connect({ forceRedetect })
      }
    }, delay)
  }

  public cleanup() {
    this.activeStreamToken += 1
    this.cleanupStreamOnly()
  }

  public destroy() {
    this.isDestroyed = true
    this.lockGeneration += 1
    if (this.retryTimeout) {
      clearTimeout(this.retryTimeout)
      this.retryTimeout = null
    }
    if (this.electionRetryTimeout) {
      clearTimeout(this.electionRetryTimeout)
      this.electionRetryTimeout = null
    }
    if (this.followerLeaseInterval) {
      clearInterval(this.followerLeaseInterval)
      this.followerLeaseInterval = null
    }
    this.stopLeaderPing()
    this.cleanup()
    if (this.releaseLockResolve) {
      this.releaseLockResolve()
      this.releaseLockResolve = null
    }
    this.isLeader = false
    this.followerFallbackActive = false
    if (this.channel) {
      try {
        this.channel.close()
      } catch {}
      this.channel = null
    }
  }

  public on<T = any>(eventType: string, listener: SSEEventListener<T>): () => void {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set())
    }
    this.listeners.get(eventType)!.add(listener)

    return () => {
      this.off(eventType, listener)
    }
  }

  public off(eventType: string, listener: SSEEventListener) {
    const set = this.listeners.get(eventType)
    if (set) {
      set.delete(listener)
      if (set.size === 0) {
        this.listeners.delete(eventType)
      }
    }
  }

  private emitLocal(eventType: string, data: any) {
    const set = this.listeners.get(eventType)
    if (set) {
      set.forEach((listener) => {
        try {
          listener(data)
        } catch (err) {
          console.error(`[SSE Hub] Error in local listener for "${eventType}":`, err)
        }
      })
    }
  }

  private emit(eventType: string, data: any) {
    this.emitLocal(eventType, data)
  }

  public onConnectionChange(cb: (data: ConnectionChangePayload) => void) {
    return this.on<ConnectionChangePayload>('connection.change', cb)
  }

  public onPartDelta(cb: (data: SSEEventMessagePartDelta) => void) {
    return this.on<SSEEventMessagePartDelta>('message.part.delta', cb)
  }

  public onPartUpdated(cb: (data: SSEEventMessagePartUpdated) => void) {
    return this.on<SSEEventMessagePartUpdated>('message.part.updated', cb)
  }

  public onMessageUpdated(cb: (data: SSEEventMessageUpdated) => void) {
    return this.on<SSEEventMessageUpdated>('message.updated', cb)
  }

  public onSessionStatus(cb: (data: SSEEventSessionStatus) => void) {
    return this.on<SSEEventSessionStatus>('session.status', cb)
  }

  public onSessionError(cb: (data: SSEEventSessionError) => void) {
    return this.on<SSEEventSessionError>('session.error', cb)
  }

  public onSessionIdle(cb: (data: SSEEventSessionIdle) => void) {
    return this.on<SSEEventSessionIdle>('session.idle', cb)
  }

  public onMessageRemoved(cb: (data: { sessionID: string; messageID: string }) => void) {
    return this.on<{ sessionID: string; messageID: string }>('message.removed', cb)
  }
}

export const sseManager = new GlobalEventStreamManager()
