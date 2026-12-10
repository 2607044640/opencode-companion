import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ChevronUp, Copy, Loader2, RefreshCw, X } from 'lucide-react'
import { api } from '../../services/api'

export interface OpencodeUpdateErrorInfo {
  message: string
  phase: string
  code: string
  detail?: string
  occurredAt: string
}

export interface OpencodeUpdateStatus {
  state: 'idle' | 'checking' | 'updating' | 'updated' | 'up_to_date' | 'error'
  phase: string
  currentVersion: string | null
  daemonVersion: string | null
  daemonApiMode: string | null
  latestVersion: string | null
  targetVersion: string | null
  lastCheckAt: string | null
  lastSuccessAt: string | null
  lastErrorAt: string | null
  lastAttemptAt: string | null
  nextCheckAt: string | null
  checkIntervalMs: number
  autoUpdate: boolean
  error: OpencodeUpdateErrorInfo | null
}

export type BannerKind = 'error' | 'updating' | 'updated' | 'none'

/** The green "auto-updated" banner hides itself after this long. */
export const UPDATED_BANNER_AUTO_HIDE_MS = 5000

export function deriveUpdateBannerPresentation(
  status: OpencodeUpdateStatus | null,
  dismissedErrorAt: string | null,
  dismissedUpdatedAt: string | null,
): BannerKind {
  if (!status) return 'none'
  if (status.state === 'error' && status.error) {
    if (dismissedErrorAt && dismissedErrorAt === status.error.occurredAt) {
      return 'none'
    }
    return 'error'
  }
  if (status.state === 'updating') {
    return 'updating'
  }
  if (status.state === 'updated' && status.lastSuccessAt) {
    if (dismissedUpdatedAt && dismissedUpdatedAt === status.lastSuccessAt) {
      return 'none'
    }
    return 'updated'
  }
  return 'none'
}

export const OpencodeUpdateBanner: React.FC<{ isZh?: boolean }> = ({ isZh = true }) => {
  const [status, setStatus] = useState<OpencodeUpdateStatus | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [showDetail, setShowDetail] = useState(true)
  const [copied, setCopied] = useState(false)
  const [dismissedErrorAt, setDismissedErrorAt] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('oc_update_dismissed_err')
    } catch {
      return null
    }
  })
  const [dismissedUpdatedAt, setDismissedUpdatedAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem('oc_update_dismissed_ok')
    } catch {
      return null
    }
  })

  const refreshStatus = useCallback(async () => {
    const next = await api.getOpencodeUpdateStatus()
    if (next) {
      setStatus(next as OpencodeUpdateStatus)
    }
  }, [])

  useEffect(() => {
    void refreshStatus()
    const isActivelyPolling = status?.state === 'checking' || status?.state === 'updating'
    const intervalMs = isActivelyPolling ? 5_000 : 60_000
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void refreshStatus()
    }, intervalMs)
    const onExternalRefresh = () => {
      void refreshStatus()
    }
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void refreshStatus()
      }
    }
    window.addEventListener('opencode:update-status-refresh', onExternalRefresh)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('opencode:update-status-refresh', onExternalRefresh)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [refreshStatus, status?.state])

  const bannerKind = useMemo(
    () => deriveUpdateBannerPresentation(status, dismissedErrorAt, dismissedUpdatedAt),
    [status, dismissedErrorAt, dismissedUpdatedAt],
  )

  const handleRetry = async () => {
    if (retrying) return
    setRetrying(true)
    try {
      setDismissedErrorAt(null)
      try {
        sessionStorage.removeItem('oc_update_dismissed_err')
      } catch {}
      const res = await api.triggerOpencodeUpdateCheck({ force: true })
      if (res?.status) {
        setStatus(res.status as OpencodeUpdateStatus)
      } else {
        await refreshStatus()
      }
    } finally {
      setRetrying(false)
    }
  }

  const handleCopyError = async () => {
    if (!status?.error) return
    const text = [
      `OpenCode Auto-Update Error (${status.error.occurredAt})`,
      `Phase: ${status.error.phase} | Code: ${status.error.code}`,
      `Current: ${status.currentVersion || 'unknown'} | Daemon: ${status.daemonVersion || 'unknown'} | Latest: ${status.latestVersion || 'unknown'}`,
      `Message: ${status.error.message}`,
      status.error.detail ? `\nDetail:\n${status.error.detail}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore clipboard blocked
    }
  }

  const dismissUpdated = useCallback(() => {
    const at = status?.lastSuccessAt
    if (!at) return
    setDismissedUpdatedAt(at)
    try {
      localStorage.setItem('oc_update_dismissed_ok', at)
    } catch {}
  }, [status?.lastSuccessAt])

  // Success banner is informational only: hide it by itself after 5s (and remember it was seen).
  useEffect(() => {
    if (bannerKind !== 'updated') return
    const timer = window.setTimeout(dismissUpdated, UPDATED_BANNER_AUTO_HIDE_MS)
    return () => window.clearTimeout(timer)
  }, [bannerKind, dismissUpdated])

  if (bannerKind === 'none' || !status) return null

  if (bannerKind === 'error' && status.error) {
    const err = status.error
    return (
      <div
        role="alert"
        data-testid="opencode-update-error-banner"
        className="w-full bg-rose-950/95 border-b-2 border-rose-500 text-rose-50 px-4 py-2.5 shrink-0 z-50 shadow-[0_4px_20px_rgba(244,63,94,0.35)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 animate-pulse" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                <span>{isZh ? 'OpenCode 自动更新失败 — 请排查修复' : 'OpenCode Auto-Update Failed'}</span>
                <span className="px-1.5 py-0.5 rounded bg-rose-900/90 border border-rose-500/50 text-[10px] font-mono text-rose-200">
                  {err.phase} / {err.code}
                </span>
                <span className="text-[11px] font-mono text-rose-200/80">
                  {status.currentVersion || '?'} → {status.latestVersion || status.targetVersion || '?'}
                </span>
              </div>
              <p className="text-xs text-rose-100 mt-0.5 break-all">{err.message}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {err.detail && (
              <button
                type="button"
                onClick={() => setShowDetail((v) => !v)}
                className="flex items-center gap-1 px-2 py-1 rounded bg-rose-900/70 hover:bg-rose-800/80 border border-rose-500/40 text-[11px] text-rose-100 cursor-pointer"
              >
                {showDetail ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>{showDetail ? (isZh ? '收起详情' : 'Hide Detail') : (isZh ? '查看详情' : 'Details')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyError}
              className="flex items-center gap-1 px-2 py-1 rounded bg-rose-900/70 hover:bg-rose-800/80 border border-rose-500/40 text-[11px] text-rose-100 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? (isZh ? '已复制' : 'Copied') : (isZh ? '复制报错' : 'Copy')}</span>
            </button>
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span>{retrying ? (isZh ? '重试中...' : 'Retrying...') : (isZh ? '立即重试' : 'Retry Now')}</span>
            </button>
            <button
              type="button"
              title={isZh ? '暂时关闭本条提示（刷新或下次失败时重新显示）' : 'Dismiss until next error'}
              onClick={() => {
                setDismissedErrorAt(err.occurredAt)
                try {
                  sessionStorage.setItem('oc_update_dismissed_err', err.occurredAt)
                } catch {}
              }}
              className="p-1 rounded hover:bg-rose-800/70 text-rose-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {showDetail && err.detail && (
          <pre className="mt-2 max-h-36 overflow-auto rounded bg-black/50 border border-rose-500/40 p-2 text-[11px] leading-relaxed font-mono text-rose-100 whitespace-pre-wrap break-all">
            {err.detail}
          </pre>
        )}
      </div>
    )
  }

  if (bannerKind === 'updating') {
    return (
      <div
        data-testid="opencode-update-progress-banner"
        className="w-full bg-sky-950/90 border-b border-sky-500/50 text-sky-100 px-4 py-1.5 flex items-center justify-between text-xs shrink-0 z-40"
      >
        <div className="flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
          <span>
            {isZh
              ? `正在自动更新 OpenCode (${status.currentVersion || '?'} → ${status.targetVersion || status.latestVersion || '...'}) [${status.phase}]...`
              : `Updating OpenCode (${status.currentVersion || '?'} → ${status.targetVersion || status.latestVersion || '...'}) [${status.phase}]...`}
          </span>
        </div>
      </div>
    )
  }

  if (bannerKind === 'updated') {
    return (
      <div
        data-testid="opencode-update-success-banner"
        className="w-full bg-emerald-950/85 border-b border-emerald-500/40 text-emerald-100 px-4 py-1.5 flex items-center justify-between text-xs shrink-0 z-40"
      >
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>
            {isZh
              ? `OpenCode 已自动升级并校验通过：v${status.currentVersion}`
              : `OpenCode auto-updated and verified: v${status.currentVersion}`}
          </span>
        </div>
        <button
          type="button"
          onClick={dismissUpdated}
          title={isZh ? '隐藏' : 'Hide'}
          aria-label={isZh ? '隐藏' : 'Hide'}
          className="p-1 rounded hover:bg-emerald-800/70 text-emerald-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    )
  }

  return null
}
