import { useEffect, useState } from 'react'
import { getRevertStatus, type RevertStatus } from '../../services/revert-api'
import { useI18n } from '../../utils/i18n'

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

export function RevertRecorderNotice() {
  const { tr } = useI18n()
  const [status, setStatus] = useState<RevertStatus | null | undefined>(undefined)

  useEffect(() => {
    let mounted = true
    const refreshStatus = () => {
      void loadRevertStatus().then((nextStatus) => {
        if (mounted) setStatus(nextStatus)
      })
    }

    refreshStatus()
    const timer = window.setInterval(refreshStatus, STATUS_CACHE_MS)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [])

  if (status?.recorder?.alive === true) return null
  if (status === undefined) return null

  const message = status?.recorder?.alive === false
    ? tr('撤回记录器当前离线。', 'Revert recorder is currently offline.', 'Der Revert-Recorder ist derzeit offline.')
    : tr('撤回记录器状态不可用。', 'Revert recorder status is unavailable.', 'Der Status des Revert-Recorders ist nicht verfügbar.')

  return (
    <div className="px-1 pb-2 text-[11px] text-amber-300/90" role="status">
      {message}
    </div>
  )
}
