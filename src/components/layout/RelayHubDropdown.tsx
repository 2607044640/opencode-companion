import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { Coins } from 'lucide-react'
import type { Message, Session } from '../../types/opencode'
import {
  getRelayProviders,
  updateRelayProvider,
  fetchRelayQuota,
  syncRelayPresets,
  aggregateBalances,
  DEFAULT_REFRESH_INTERVAL_MS,
  RELAY_PROVIDERS_UPDATED_EVENT,
  type RelayProvider,
} from '../../utils/relay-billing'
import {
  DEFAULT_TRUST_MINUTES,
  PERMISSION_TRUST_UPDATED_EVENT,
  SESSION_MODEL_UPDATED_EVENT,
  clearSessionTrust,
  getSessionTrustStatus,
  getTrustedRelayIds,
  pruneExpiredSessionTrusts,
  setSessionTrust,
  toggleRelayTrusted,
} from '../../utils/permission-trust'
import { recordRelaySnapshot } from '../../utils/relay-history'
import { usePreferences } from '../../utils/preferences'
import { formatTimeAgo } from '../../utils/time'
import { RelayCostAnalyticsModal } from './RelayCostAnalyticsModal'
import { RelayHubPopover } from './RelayHubPopover'

interface RelayHubDropdownProps {
  onOpenSettings?: () => void
  onOpenTrustSettings?: () => void
  compact?: boolean
  popoverPlacement?: 'right' | 'top' | 'bottom'
  activeSessionId?: string | null
  activeSession?: Session | null
  messages?: Message[]
}

export const RelayHubDropdown: React.FC<RelayHubDropdownProps> = ({
  onOpenSettings,
  onOpenTrustSettings,
  compact = false,
  popoverPlacement = 'bottom',
  activeSessionId = null,
}) => {
  const { prefs } = usePreferences()
  const autoRefreshRelayQuota = Boolean(prefs.autoRefreshRelayQuota)
  const configuredTrustMinutes = prefs.permissionTrustMinutes ?? DEFAULT_TRUST_MINUTES
  const [providers, setProviders] = useState<RelayProvider[]>(() => getRelayProviders())
  const [trustVersion, setTrustVersion] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [isOpen, setIsOpen] = useState(false)
  const [isRefreshingAll, setIsRefreshingAll] = useState(false)
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(false)
  const [floatingDelta, setFloatingDelta] = useState<{ id: number; text: string } | null>(null)
  const deltaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isPinnedRef = useRef(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    return () => {
      if (deltaTimerRef.current) clearTimeout(deltaTimerRef.current)
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  // Listen for storage changes from settings modal
  const reloadProviders = useCallback(() => {
    setProviders(getRelayProviders())
  }, [])

  // Subscribe to permission trust & active session model updates and refresh when switching conversations
  useEffect(() => {
    const onTrustUpdate = () => {
      setNowMs(Date.now())
      setTrustVersion((v) => v + 1)
    }
    window.addEventListener(PERMISSION_TRUST_UPDATED_EVENT, onTrustUpdate)
    window.addEventListener(SESSION_MODEL_UPDATED_EVENT, onTrustUpdate)
    return () => {
      window.removeEventListener(PERMISSION_TRUST_UPDATED_EVENT, onTrustUpdate)
      window.removeEventListener(SESSION_MODEL_UPDATED_EVENT, onTrustUpdate)
    }
  }, [])

  useEffect(() => {
    const now = Date.now()
    pruneExpiredSessionTrusts(now)
    setNowMs(now)
    setTrustVersion((v) => v + 1)
  }, [activeSessionId, isOpen])

  const trustedRelayIdSet = useMemo(() => {
    void trustVersion
    return new Set(getTrustedRelayIds())
  }, [trustVersion])

  const hasConcreteSession = Boolean(activeSessionId && !activeSessionId.startsWith('__'))

  const hasAnyFiniteTempTrust = useMemo(() => {
    void trustVersion
    if (!hasConcreteSession || !activeSessionId) return false
    return providers.some((p) => {
      const st = getSessionTrustStatus(activeSessionId, `relay:${p.id}`, nowMs)
      return st.trusted && st.entry?.expiresAt !== null
    })
  }, [activeSessionId, hasConcreteSession, nowMs, providers, trustVersion])

  useEffect(() => {
    if (!isOpen || !hasAnyFiniteTempTrust) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setNowMs(now)
      pruneExpiredSessionTrusts(now)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isOpen, hasAnyFiniteTempTrust])

  const handleToggleCardSessionTrust = useCallback(
    (provider: RelayProvider) => {
      if (!hasConcreteSession || !activeSessionId) return
      const vendorKey = `relay:${provider.id}`
      const current = getSessionTrustStatus(activeSessionId, vendorKey, Date.now())
      if (current.trusted) {
        clearSessionTrust(activeSessionId, vendorKey)
      } else {
        setSessionTrust({
          sessionID: activeSessionId,
          vendorKey,
          vendorLabel: provider.name,
          durationMinutes: configuredTrustMinutes,
        })
      }
      setNowMs(Date.now())
      setTrustVersion((v) => v + 1)
    },
    [activeSessionId, configuredTrustMinutes, hasConcreteSession],
  )

  // Hover grace period management (prevents popover disappearing when moving mouse to top-right buttons)
  const handleMouseEnter = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    reloadProviders()
    setNowMs(Date.now())
    setTrustVersion((v) => v + 1)
    setIsOpen(true)
  }, [reloadProviders])

  const handleMouseLeave = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = setTimeout(() => {
      if (!isPinnedRef.current) {
        setIsOpen(false)
      }
    }, 350)
  }, [])

  // Auto-sync presets on mount: ensures any new gateway channels (e.g. 稳定中转 Flash 3.7) are auto-imported
  useEffect(() => {
    let mounted = true
    const initPresets = async () => {
      const synced = await syncRelayPresets()
      if (!mounted) return
      setProviders(synced)

      // Auto-fetch balance on mount only when auto-refresh is explicitly enabled in preferences
      const now = Date.now()
      if (autoRefreshRelayQuota) {
        const needsFetch = synced.filter((p) => p.apiKey && (!p.lastUpdated || now - p.lastUpdated >= DEFAULT_REFRESH_INTERVAL_MS))
        if (needsFetch.length > 0) {
          for (const p of needsFetch) {
            fetchRelayQuota(p).then((res) => {
              if (!mounted) return
              if (res.ok) {
                updateRelayProvider(p.id, {
                  balance: res.balance,
                  totalQuota: res.totalQuota,
                  usedQuota: res.usedQuota,
                  isUnmetered: res.isUnmetered,
                  note: res.note,
                  status: 'ok',
                  error: undefined,
                  lastUpdated: Date.now(),
                })
              } else {
                updateRelayProvider(p.id, {
                  status: 'error',
                  error: res.error || 'Fetch failed',
                })
              }
              if (mounted) reloadProviders()
            })
          }
        }
      }
    }
    initPresets()
    return () => {
      mounted = false
    }
  }, [reloadProviders, autoRefreshRelayQuota])

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'opencode_relay_providers') {
        reloadProviders()
      }
    }
    window.addEventListener('storage', handleStorage)
    window.addEventListener(RELAY_PROVIDERS_UPDATED_EVENT, reloadProviders)
    return () => {
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener(RELAY_PROVIDERS_UPDATED_EVENT, reloadProviders)
    }
  }, [reloadProviders])

  // Close dropdown on outside click
  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false)
        isPinnedRef.current = false
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  // Refresh single provider
  const refreshProvider = async (provider: RelayProvider) => {
    updateRelayProvider(provider.id, { status: 'loading' })
    reloadProviders()

    try {
      const res = await fetchRelayQuota(provider)
      if (res.ok) {
        updateRelayProvider(provider.id, {
          balance: res.balance,
          totalQuota: res.totalQuota,
          usedQuota: res.usedQuota,
          isUnmetered: res.isUnmetered,
          note: res.note,
          status: 'ok',
          error: undefined,
          lastUpdated: Date.now(),
        })
      } else {
        updateRelayProvider(provider.id, {
          status: 'error',
          error: res.error || 'Fetch failed',
        })
      }
    } catch (err) {
      updateRelayProvider(provider.id, {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      reloadProviders()
    }
  }

  // Refresh all providers concurrently and record snapshot
  const refreshAll = useCallback(
    async (
      customList?: RelayProvider[],
      trigger: 'manual_click' | 'auto_interval' = 'auto_interval'
    ) => {
      const list = customList ?? getRelayProviders()
      if (list.length === 0) return null
      setIsRefreshingAll(true)

      // Mark all loading
      for (const p of list) {
        updateRelayProvider(p.id, { status: 'loading' })
      }
      reloadProviders()

      await Promise.allSettled(
        list.map(async (p) => {
          try {
            const res = await fetchRelayQuota(p)
            if (res.ok) {
              updateRelayProvider(p.id, {
                balance: res.balance,
                totalQuota: res.totalQuota,
                usedQuota: res.usedQuota,
                isUnmetered: res.isUnmetered,
                note: res.note,
                status: 'ok',
                error: undefined,
                lastUpdated: Date.now(),
              })
            } else {
              updateRelayProvider(p.id, {
                status: 'error',
                error: res.error || 'Fetch failed',
              })
            }
          } catch (err) {
            updateRelayProvider(p.id, {
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
            })
          }
        })
      )

      const updated = getRelayProviders()
      reloadProviders()
      setIsRefreshingAll(false)

      // Record snapshot and return delta
      const snapResult = recordRelaySnapshot(updated, trigger)
      return snapResult
    },
    [reloadProviders]
  )

  // Triggered on clicking the coin icon: refreshes and plays 2-second light blue floating animation
  const handleCoinClick = async () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    reloadProviders()
    setIsOpen((prev) => {
      const next = !prev
      isPinnedRef.current = next
      return next
    })

    try {
      const snapResult = await refreshAll(undefined, 'manual_click')
      if (snapResult && snapResult.deltaFormatted) {
        setFloatingDelta({ id: Date.now(), text: snapResult.deltaFormatted })
        if (deltaTimerRef.current) clearTimeout(deltaTimerRef.current)
        deltaTimerRef.current = setTimeout(() => {
          setFloatingDelta(null)
        }, 2000)
      }
    } catch {
      // ignore
    }
  }

  // 10-minute auto refresh interval (runs strictly when enabled in preferences, app is open, and tab is visible)
  useEffect(() => {
    if (!autoRefreshRelayQuota) {
      return
    }

    let timer: ReturnType<typeof setInterval> | null = null

    const scheduleTimer = () => {
      if (timer) clearInterval(timer)
      timer = setInterval(() => {
        // Guard: only refresh if software is currently open and tab is visible
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          refreshAll()
        }
      }, DEFAULT_REFRESH_INTERVAL_MS)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Tab became visible: check if oldest provider was updated >= 10 minutes ago
        const current = getRelayProviders()
        if (current.length > 0) {
          const oldest = Math.min(...current.map((p) => p.lastUpdated || 0))
          if (Date.now() - oldest >= DEFAULT_REFRESH_INTERVAL_MS) {
            refreshAll(current)
          }
        }
        scheduleTimer()
      } else {
        // Tab is hidden / software inactive: stop interval so no phantom / midnight queries run
        if (timer) {
          clearInterval(timer)
          timer = null
        }
      }
    }

    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      scheduleTimer()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      if (timer) clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [refreshAll, autoRefreshRelayQuota])

  const summary = aggregateBalances(providers)

  // Format relative timestamp using unified time utility
  const formatTime = (ts?: number) => {
    return formatTimeAgo(ts, undefined, { fallback: '未更新' })
  }

  const popoverStyle: React.CSSProperties =
    popoverPlacement === 'right'
      ? { left: '100%', bottom: '0', marginLeft: '10px' }
      : popoverPlacement === 'top'
      ? { bottom: '100%', left: '0', marginBottom: '8px' }
      : { top: '100%', right: '0', marginTop: '8px' }

  return (
    <div
      className="relative shrink-0"
      ref={dropdownRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {/* 2-Second Floating Delta Cost / Recharge Animation Badge */}
      {floatingDelta && (
        <div
          key={floatingDelta.id}
          className={`pointer-events-none absolute z-[70] whitespace-nowrap px-2 py-0.5 rounded-full bg-[#0d111a]/95 border font-mono font-bold text-[11px] select-none ${
            floatingDelta.text.startsWith('+')
              ? 'border-emerald-400/90 text-emerald-300 shadow-[0_0_16px_rgba(52,211,153,0.7)]'
              : floatingDelta.text.startsWith('-')
              ? 'border-sky-400/80 text-sky-300 shadow-[0_0_16px_rgba(56,189,248,0.65)]'
              : 'border-zinc-600/80 text-zinc-300 shadow-[0_0_14px_rgba(113,113,122,0.5)]'
          } ${
            compact || popoverPlacement === 'right'
              ? 'left-full ml-3 bottom-1.5 animate-relay-cost-float-right'
              : '-top-6 left-1/2 -translate-x-1/2 animate-relay-cost-float'
          }`}
        >
          {floatingDelta.text}
        </div>
      )}

      {compact ? (
        <button
          type="button"
          onClick={handleCoinClick}
          className={`w-9 h-9 rounded-lg flex items-center justify-center transition-all cursor-pointer select-none relative ${
            isOpen
              ? 'bg-[#1e222a] border border-zinc-500 text-sky-300'
              : 'bg-[#14161c] hover:bg-[#1c1f26] border border-[#272a31] text-zinc-300 hover:text-white'
          }`}
          title={`点击刷新中转站额度 (Relay Hub): ${summary.hasProviders ? summary.totalFormatted : '中转额度'}`}
          aria-expanded={isOpen}
        >
          <Coins className="w-4 h-4 text-zinc-400" />
          {summary.hasProviders && (
            <span
              className={`absolute top-2 right-2 w-1.5 h-1.5 rounded-full ${
                summary.hasError
                  ? 'bg-rose-500'
                  : summary.isLoading
                  ? 'bg-sky-400 animate-ping'
                  : 'bg-sky-400'
              }`}
            />
          )}
        </button>
      ) : (
        /* Top Header Capsule Button */
        <button
          type="button"
          onClick={handleCoinClick}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-mono select-none transition-all cursor-pointer shadow-sm relative ${
            isOpen
              ? 'bg-[#1e222a] border-zinc-500 text-white'
              : 'bg-[#14161c] hover:bg-[#1c1f26] border-[#272a31] hover:border-zinc-600 text-zinc-300 hover:text-white'
          }`}
          title="中转站额度与账单监视器 (Relay Hub)"
          aria-expanded={isOpen}
        >
          <Coins className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="font-medium truncate max-w-[140px]">
            {summary.hasProviders ? summary.totalFormatted : '中转额度'}
          </span>

          {/* Dynamic Status Indicator */}
          {summary.hasProviders && (
            <span className="relative flex h-1.5 w-1.5 ml-0.5">
              {summary.isLoading ? (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
              ) : null}
              <span
                className={`relative inline-flex rounded-full h-1.5 w-1.5 ${
                  summary.hasError
                    ? 'bg-rose-500'
                    : summary.isLoading
                    ? 'bg-sky-400'
                    : 'bg-sky-400'
                }`}
              />
            </span>
          )}
        </button>
      )}

      {/* Floating Popover Card (with hit bridge to prevent closing on gap movement) */}
      {isOpen && (
        <RelayHubPopover
          popoverStyle={popoverStyle}
          autoRefreshRelayQuota={autoRefreshRelayQuota}
          summary={summary}
          providers={providers}
          isRefreshingAll={isRefreshingAll}
          floatingDelta={floatingDelta}
          trustedRelayIdSet={trustedRelayIdSet}
          activeSessionId={activeSessionId}
          hasConcreteSession={hasConcreteSession}
          nowMs={nowMs}
          configuredTrustMinutes={configuredTrustMinutes}
          formatTime={formatTime}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          onOpenAnalytics={() => {
            setIsOpen(false)
            isPinnedRef.current = false
            setIsAnalyticsOpen(true)
          }}
          onRefreshAllClick={async () => {
            const snapResult = await refreshAll(undefined, 'manual_click')
            if (snapResult && snapResult.deltaFormatted) {
              setFloatingDelta({ id: Date.now(), text: snapResult.deltaFormatted })
              if (deltaTimerRef.current) clearTimeout(deltaTimerRef.current)
              deltaTimerRef.current = setTimeout(() => {
                setFloatingDelta(null)
              }, 2000)
            }
          }}
          onOpenSettings={onOpenSettings}
          onOpenTrustSettings={onOpenTrustSettings}
          onRefreshProvider={refreshProvider}
          onTogglePermanentTrust={(providerId) => {
            toggleRelayTrusted(providerId)
            setTrustVersion((v) => v + 1)
          }}
          onToggleCardSessionTrust={handleToggleCardSessionTrust}
          onClosePopover={() => {
            setIsOpen(false)
            isPinnedRef.current = false
          }}
        />
      )}

      {/* Large Floating Analytics Modal (时间-耗费多少钱的曲线表) */}
      <RelayCostAnalyticsModal
        isOpen={isAnalyticsOpen}
        onClose={() => setIsAnalyticsOpen(false)}
        providers={providers}
        onRefreshAll={async () => {
          await refreshAll(undefined, 'manual_click')
        }}
        isRefreshing={isRefreshingAll}
      />
    </div>
  )
}
