import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { sseManager } from '../services/sse'
import {
  normalizePermissionRequest,
  removePermission,
  upsertPermission,
  type PendingPermission,
  type PermissionReply,
} from '../utils/permission-requests'

const RESYNC_INTERVAL_MS = 15000

/**
 * Tracks the daemon's pending tool-permission requests (SSE `permission.asked` / `permission.replied`)
 * with a slow `GET /permission` resync as a safety net (missed events, reconnects, other clients).
 */
export function usePermissionRequests() {
  const [pending, setPending] = useState<PendingPermission[]>([])
  const [replying, setReplying] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  const resync = useCallback(async () => {
    const list = await api.listPermissions()
    if (mountedRef.current) setPending(list)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void resync()
    const onAsked = (props: unknown) => {
      const p = normalizePermissionRequest(props)
      if (p) setPending((prev) => upsertPermission(prev, p))
    }
    const onReplied = (props: unknown) => {
      const id = (props as { requestID?: unknown } | null)?.requestID
      if (typeof id === 'string') setPending((prev) => removePermission(prev, id))
    }
    const offAsked = sseManager.on('permission.asked', onAsked)
    const offReplied = sseManager.on('permission.replied', onReplied)
    const offConn = sseManager.on('connection.change', (d: { connected?: boolean }) => {
      if (d?.connected) void resync()
    })
    const timer = window.setInterval(() => void resync(), RESYNC_INTERVAL_MS)
    return () => {
      mountedRef.current = false
      offAsked()
      offReplied()
      offConn()
      window.clearInterval(timer)
    }
  }, [resync])

  const reply = useCallback(
    async (requestID: string, answer: PermissionReply) => {
      setError(null)
      setReplying((prev) => new Set(prev).add(requestID))
      try {
        await api.replyPermission(requestID, answer)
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

  return { pending, replying, error, reply }
}
