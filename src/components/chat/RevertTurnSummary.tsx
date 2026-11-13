import { useEffect, useState } from 'react'
import { getRevertTurns, type RevertTurn } from '../../services/revert-api'
import { useI18n } from '../../utils/i18n'

interface TurnCache {
  loaded: boolean
  turns: RevertTurn[]
  request?: Promise<RevertTurn[]>
}

const turnsBySession = new Map<string, TurnCache>()
const subscribersBySession = new Map<string, Set<(turns: RevertTurn[]) => void>>()

function readTurns(sessionId: string): RevertTurn[] {
  return turnsBySession.get(sessionId)?.turns || []
}

function subscribeToTurns(sessionId: string, callback: (turns: RevertTurn[]) => void): () => void {
  const subscribers = subscribersBySession.get(sessionId) || new Set<(turns: RevertTurn[]) => void>()
  subscribers.add(callback)
  subscribersBySession.set(sessionId, subscribers)
  return () => {
    subscribers.delete(callback)
    if (subscribers.size === 0) subscribersBySession.delete(sessionId)
  }
}

function notifyTurnSubscribers(sessionId: string, turns: RevertTurn[]) {
  subscribersBySession.get(sessionId)?.forEach((callback) => callback(turns))
}

function loadTurns(sessionId: string, refresh = false): Promise<RevertTurn[]> {
  const cached = turnsBySession.get(sessionId)
  if (cached?.request) return cached.request
  if (!refresh && cached?.loaded) return Promise.resolve(cached.turns)

  const entry: TurnCache = cached || { loaded: false, turns: [] }
  const request = getRevertTurns(sessionId)
    .catch(() => [])
    .then((turns) => {
      entry.loaded = true
      entry.turns = turns
      notifyTurnSubscribers(sessionId, turns)
      return turns
    })
    .finally(() => {
      entry.request = undefined
    })
  entry.request = request
  turnsBySession.set(sessionId, entry)
  return request
}

function isSessionDetail(event: Event): string | undefined {
  const detail: unknown = (event as CustomEvent<unknown>).detail
  if (!detail || typeof detail !== 'object') return undefined
  const payload = detail as { sessionId?: unknown; sessionID?: unknown }
  if (typeof payload.sessionId === 'string') return payload.sessionId
  return typeof payload.sessionID === 'string' ? payload.sessionID : undefined
}

function formatCount(value: unknown, unavailable: string): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : unavailable
}

export function RevertTurnSummary({ sessionId, userMessageId }: { sessionId?: string; userMessageId: string }) {
  const { tr } = useI18n()
  const [turns, setTurns] = useState<RevertTurn[]>(() => sessionId ? readTurns(sessionId) : [])

  useEffect(() => {
    if (!sessionId) {
      setTurns([])
      return
    }

    setTurns(readTurns(sessionId))
    const unsubscribe = subscribeToTurns(sessionId, setTurns)
    const refreshOnSeal = (event: Event) => {
      const eventSessionId = isSessionDetail(event)
      if (!eventSessionId || eventSessionId === sessionId) void loadTurns(sessionId, true)
    }
    window.addEventListener('opencode-revert-turn-sealed', refreshOnSeal)
    void loadTurns(sessionId)

    return () => {
      unsubscribe()
      window.removeEventListener('opencode-revert-turn-sealed', refreshOnSeal)
    }
  }, [sessionId])

  const turn = turns.find((item) => item.userMessageId === userMessageId)
  if (!turn) return null

  const unavailable = tr('不可用', 'unavailable', 'nicht verfügbar')
  const label = tr(
    '改动：{files} 个文件，+{additions} / −{deletions}',
    '{files} files changed, +{additions} / −{deletions}',
    '{files} Dateien geändert, +{additions} / −{deletions}'
  )
    .replace('{files}', formatCount(turn.files, unavailable))
    .replace('{additions}', formatCount(turn.additions, unavailable))
    .replace('{deletions}', formatCount(turn.deletions, unavailable))

  return (
    <div className="mt-1 text-[10px] text-zinc-500" title={tr('此条消息对应的文件改动记录', 'Recorded file changes for this message', 'Aufgezeichnete Dateiänderungen für diese Nachricht')}>
      {label}
    </div>
  )
}
