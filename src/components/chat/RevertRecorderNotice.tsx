import { useEffect, useRef } from 'react'
import { getRevertStatus, type RevertStatus } from '../../services/revert-api'

const STATUS_CACHE_MS = 10_000

let cachedStatus: RevertStatus | null | undefined
let statusCheckedAt = 0
let statusRequest: Promise<RevertStatus | null> | undefined

function loadRevertStatus(): Promise<RevertStatus | null> {
  if (statusRequest) return statusRequest
  if (Date.now() - statusCheckedAt < STATUS_CACHE_MS) {
    return Promise.resolve(cachedStatus ?? null)
  }

  statusRequest = getRevertStatus()
    .then((status) => {
      cachedStatus = status
      statusCheckedAt = Date.now()
      return status
    })
    .catch(() => {
      cachedStatus = null
      statusCheckedAt = Date.now()
      return null
    })
    .finally(() => {
      statusRequest = undefined
    })

  return statusRequest
}

/**
 * Silent revert-recorder telemetry probe.
 * Reports offline/unavailable states to console diagnostics instead of rendering
 * a persistent warning line above the prompt composer.
 */
export function RevertRecorderNotice() {
  const lastLogKeyRef = useRef<string | null>(null)

  useEffect(() => {
    let mounted = true
    const refreshStatus = () => {
      void loadRevertStatus().then((nextStatus) => {
        if (!mounted) return
        const state = nextStatus?.recorder?.alive === true
          ? 'alive'
          : nextStatus?.recorder?.alive === false
            ? 'offline'
            : 'unavailable'
        const logKey = `${state}:${nextStatus?.recorder?.state || 'unknown'}`
        if (typeof window !== 'undefined') {
          const prevDiag = (window as any).__ocCompanionDiagnostics
          ;(window as any).__ocCompanionDiagnostics = {
            ...(prevDiag && typeof prevDiag === 'object' ? prevDiag : {}),
            revertRecorder: nextStatus ?? { recorder: { alive: false, state: 'unavailable' } },
          }
        }
        if (state !== 'alive' && lastLogKeyRef.current !== logKey) {
          lastLogKeyRef.current = logKey
          console.warn(
            `[Companion:Diagnostics][RevertRecorder] state=${state}`,
            nextStatus?.recorder ?? null
          )
        } else if (state === 'alive' && lastLogKeyRef.current !== logKey) {
          lastLogKeyRef.current = logKey
          console.log('[Companion:Diagnostics][RevertRecorder] state=alive', nextStatus?.recorder ?? null)
        }
      })
    }

    refreshStatus()
    const timer = window.setInterval(refreshStatus, STATUS_CACHE_MS)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [])

  return null
}
