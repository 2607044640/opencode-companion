import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { sseManager } from '../services/sse'
import type { Message, Session } from '../types/opencode'
import {
  normalizePermissionRequest,
  removePermission,
  upsertPermission,
  type PendingPermission,
  type PermissionReply,
} from '../utils/permission-requests'
import {
  PERMISSION_TRUST_UPDATED_EVENT,
  SESSION_MODEL_UPDATED_EVENT,
  getPublishedSessionModel,
  pruneExpiredSessionTrusts,
  resolveEffectiveSessionModel,
  resolveRelayVendor,
  shouldAutoApprovePermission,
} from '../utils/permission-trust'
import { RELAY_PROVIDERS_UPDATED_EVENT, getRelayProviders } from '../utils/relay-billing'

const RESYNC_INTERVAL_MS = 15000

export interface UsePermissionRequestsOptions {
  activeSessionId?: string | null
  activeSession?: Session | null
  sessions?: Session[]
  messages?: Message[]
}

/**
 * Tracks the daemon's pending tool-permission requests (SSE `permission.asked` / `permission.replied`)
 * with a slow `GET /permission` resync as a safety net (missed events, reconnects, other clients),
 * and auto-replies `'once'` when Temporary Session Trust or Permanent API Trust applies.
 */
export function usePermissionRequests(
  activeSessionIdOrOptions?: string | null | UsePermissionRequestsOptions,
) {
  const options: UsePermissionRequestsOptions =
    typeof activeSessionIdOrOptions === 'object' && activeSessionIdOrOptions !== null
      ? activeSessionIdOrOptions
      : { activeSessionId: activeSessionIdOrOptions }
  const { activeSessionId = null, activeSession = null, sessions, messages } = options

  const [pending, setPending] = useState<PendingPermission[]>([])
  const [replying, setReplying] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [trustTick, setTrustTick] = useState(0)
  const mountedRef = useRef(true)
  const pendingRef = useRef<PendingPermission[]>([])
  const autoReplyingRef = useRef<Set<string>>(new Set())
  pendingRef.current = pending

  const resync = useCallback(async () => {
    const list = await api.listPermissions(activeSessionId ?? undefined)
    if (mountedRef.current) setPending(list)
  }, [activeSessionId])

  useEffect(() => {
    mountedRef.current = true
    void resync()
    const onAsked = (props: unknown) => {
      const p = normalizePermissionRequest(props)
      if (p) setPending((prev) => upsertPermission(prev, p))
    }
    const onReplied = (props: unknown) => {
      const r = props as { requestID?: unknown; id?: unknown } | null
      const id = typeof r?.requestID === 'string' ? r.requestID : typeof r?.id === 'string' ? r.id : undefined
      if (id) {
        autoReplyingRef.current.delete(id)
        setPending((prev) => removePermission(prev, id))
      }
    }
    const onTrustChange = () => setTrustTick((v) => v + 1)

    const offAsked = sseManager.on('permission.asked', onAsked)
    const offReplied = sseManager.on('permission.replied', onReplied)
    const offConn = sseManager.on('connection.change', (d: { connected?: boolean }) => {
      if (d?.connected) void resync()
    })
    window.addEventListener(PERMISSION_TRUST_UPDATED_EVENT, onTrustChange)
    window.addEventListener(SESSION_MODEL_UPDATED_EVENT, onTrustChange)
    window.addEventListener(RELAY_PROVIDERS_UPDATED_EVENT, onTrustChange)
    const timer = window.setInterval(() => void resync(), RESYNC_INTERVAL_MS)
    return () => {
      mountedRef.current = false
      offAsked()
      offReplied()
      offConn()
      window.removeEventListener(PERMISSION_TRUST_UPDATED_EVENT, onTrustChange)
      window.removeEventListener(SESSION_MODEL_UPDATED_EVENT, onTrustChange)
      window.removeEventListener(RELAY_PROVIDERS_UPDATED_EVENT, onTrustChange)
      window.clearInterval(timer)
    }
  }, [resync])

  const reply = useCallback(
    async (requestID: string, answer: PermissionReply) => {
      setError(null)
      setReplying((prev) => new Set(prev).add(requestID))
      const targetSessionId = pendingRef.current.find((p) => p.id === requestID)?.sessionID
      try {
        await api.replyPermission(requestID, answer, targetSessionId)
        if (mountedRef.current) setPending((prev) => removePermission(prev, requestID))
      } catch (err) {
        if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
        void resync()
      } finally {
        if (mountedRef.current) {
          setReplying((prev) => {
            const next = new Set(prev)
            next.delete(requestID)
            return next
          })
        }
      }
    },
    [resync]
  )

  // Auto-approve pending permissions with 'once' ("允许一次") when session or permanent API trust applies
  useEffect(() => {
    if (pending.length === 0) return
    const now = Date.now()
    pruneExpiredSessionTrusts(now)
    const relayProviders = getRelayProviders()

    for (const req of pending) {
      if (autoReplyingRef.current.has(req.id)) continue
      const isTargetActive = Boolean(activeSessionId && req.sessionID === activeSessionId)
      const targetSession = isTargetActive
        ? activeSession
        : sessions?.find((s) => s.id === req.sessionID) ?? null
      const targetMessages = isTargetActive ? messages : undefined
      const effectiveModel = resolveEffectiveSessionModel({
        sessionID: req.sessionID,
        session: targetSession,
        messages: targetMessages,
        publishedModel: getPublishedSessionModel(req.sessionID),
      })
      const vendor = resolveRelayVendor(effectiveModel, relayProviders)
      if (shouldAutoApprovePermission({ sessionID: req.sessionID, vendor, now })) {
        autoReplyingRef.current.add(req.id)
        void reply(req.id, 'once')
      }
    }
  }, [pending, activeSessionId, activeSession, sessions, messages, trustTick, reply])

  return { pending, replying, error, reply }
}
