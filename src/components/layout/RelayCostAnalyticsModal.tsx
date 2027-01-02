import React, { useState, useEffect, useMemo } from 'react'
import {
  LineChart, X, TrendingDown, TrendingUp, RefreshCw, Trash2, Calendar,
  Layers, Filter, Eye, EyeOff, Coins, Clock, DollarSign, RotateCcw,
} from 'lucide-react'
import { ModalPortal } from '../common/ModalPortal'
import {
  getRelayHistory,
  clearRelayHistory,
  computeTotalSpent,
  resetRelayAccumulatedSpent,
  filterHistoryByRange,
  formatDelta,
  type RelayBalanceSnapshot,
} from '../../utils/relay-history'
import { type RelayProvider } from '../../utils/relay-billing'
import { formatTimeAgo } from '../../utils/time'
import { useI18n } from '../../utils/i18n'
import {
  RelayCostSvgChart,
  PROVIDER_PALETTE,
  getProviderColor,
  generateSmoothSvgPath,
} from './RelayCostSvgChart'
import { RelayAuditLogTable } from './RelayAuditLogTable'

export { PROVIDER_PALETTE, getProviderColor, generateSmoothSvgPath }

export interface RelayCostAnalyticsModalProps {
  isOpen: boolean
  onClose: () => void
  providers: RelayProvider[]
  onRefreshAll?: () => Promise<void>
  isRefreshing?: boolean
}

export const RelayCostAnalyticsModal: React.FC<RelayCostAnalyticsModalProps> = ({
  isOpen,
  onClose,
  providers,
  onRefreshAll,
  isRefreshing = false,
}) => {
  const { isZh } = useI18n()
  const [history, setHistory] = useState<RelayBalanceSnapshot[]>(() => getRelayHistory())
  const [curveMode, setCurveMode] = useState<'single' | 'multi'>('single')
  const [timeRange, setTimeRange] = useState<'1h' | '24h' | '7d' | 'all'>('24h')
  const [disabledProviders, setDisabledProviders] = useState<Record<string, boolean>>({})

  // Reload history on updates
  useEffect(() => {
    const load = () => setHistory(getRelayHistory())
    load()
    window.addEventListener('opencode-relay-history-updated', load)
    window.addEventListener('storage', load)
    return () => {
      window.removeEventListener('opencode-relay-history-updated', load)
      window.removeEventListener('storage', load)
    }
  }, [])

  // Filter history by selected time range
  const filteredHistory = useMemo(() => {
    return filterHistoryByRange(history, timeRange)
  }, [history, timeRange])

  // Discover all distinct provider IDs seen in history and active providers
  const allProviderMetas = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>()
    for (const p of providers) {
      map.set(p.id, { id: p.id, name: p.name || p.id })
    }
    for (const snap of history) {
      if (snap.providers) {
        for (const [id, prov] of Object.entries(snap.providers)) {
          if (!map.has(id)) {
            map.set(id, { id, name: prov.name || id })
          }
        }
      }
    }
    return Array.from(map.values())
  }, [providers, history])

  const totalSpent = useMemo(() => computeTotalSpent(filteredHistory), [filteredHistory])

  const handleResetSpent = () => {
    if (
      confirm(
        isZh
          ? '确定要清零当前区间累计扣费吗？\n(这会将历史记录中的扣费差额归零，但保留所有采样点的余额走势曲线)'
          : 'Reset accumulated spent counter to $0.00? (Keeps balance history curves intact)'
      )
    ) {
      const updated = resetRelayAccumulatedSpent()
      setHistory(updated)
    }
  }

  const latestSnapshot = filteredHistory.length > 0 ? filteredHistory[filteredHistory.length - 1] : null
  const latestDelta = latestSnapshot?.delta ?? 0

  if (!isOpen) return null

  return (
    <ModalPortal>
    <div
      role="dialog"
      aria-modal="true"
      data-floating-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-5xl h-[86vh] max-h-[820px] bg-[#0e1015] border border-[#272b35] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-zinc-100 animate-in zoom-in-95 duration-150 select-none">
        {/* 1. Header Bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#222631] bg-[#12141c]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sky-950/70 border border-sky-800/60 flex items-center justify-center text-sky-400 shadow-sm shadow-sky-950">
              <LineChart className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-zinc-100">
                  {isZh ? '中转站额度与消费走势分析' : 'Relay Quota & Cost Analytics'}
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-sky-950/60 border border-sky-700/50 text-[10px] font-mono text-sky-300">
                  Live
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                {isZh
                  ? '追踪每次刷新中转站后的实时余额变动、单次扣费与历史趋势曲线'
                  : 'Track real-time balance changes, interval costs, and trend curves upon each refresh'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onRefreshAll && (
              <button
                type="button"
                onClick={() => onRefreshAll()}
                disabled={isRefreshing}
                className="px-3 py-1.5 rounded-lg bg-[#181c26] hover:bg-[#202533] border border-[#2c3242] text-xs font-medium text-zinc-200 hover:text-white transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="立即刷新所有中转站额度并记录走势点"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-sky-400' : 'text-zinc-400'}`} />
                <span>{isZh ? '刷新额度' : 'Refresh'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (
                  confirm(
                    isZh
                      ? '确定要清空中转站消费走势历史记录与累计扣费吗？'
                      : 'Clear all balance history snapshots and accumulated spent?'
                  )
                ) {
                  clearRelayHistory()
                  setHistory([])
                }
              }}
              className="p-1.5 text-zinc-400 hover:text-rose-400 hover:bg-[#1a1418] rounded-lg transition-colors cursor-pointer"
              title={isZh ? '清空全部历史走势与累计扣费' : 'Clear All History & Spent'}
            >
              <Trash2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer ml-1"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2. Top Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 py-3.5 bg-[#101218] border-b border-[#1f232d]">
          {/* Card 1: Current Total Balance */}
          <div className="p-3 rounded-xl bg-[#141720] border border-[#242936] shadow-inner">
            <div className="flex items-center justify-between text-zinc-400 text-xs">
              <span>{isZh ? '当前总额度' : 'Total Balance'}</span>
              <Coins className="w-3.5 h-3.5 text-zinc-500" />
            </div>
            <div className="text-lg font-bold font-mono text-zinc-100 mt-1">
              ${latestSnapshot ? latestSnapshot.totalNormalizedUsd.toFixed(2) : '0.00'}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
              {providers.length} {isZh ? '个中转站接入' : 'providers active'}
            </div>
          </div>

          {/* Card 2: Recent Delta Cost / Recharge */}
          <div className="p-3 rounded-xl bg-[#141720] border border-[#242936] shadow-inner">
            <div className="flex items-center justify-between text-zinc-400 text-xs">
              <span>
                {isZh
                  ? latestDelta > 0
                    ? '最近单次充值'
                    : latestDelta < 0
                    ? '最近单次扣费'
                    : '最近单次变动'
                  : latestDelta > 0
                  ? 'Recent Recharge'
                  : latestDelta < 0
                  ? 'Recent Cost'
                  : 'Recent Delta'}
              </span>
              {latestDelta > 0 ? (
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <DollarSign className="w-3.5 h-3.5 text-sky-400" />
              )}
            </div>
            <div
              className={`text-lg font-bold font-mono mt-1 ${
                latestDelta > 0
                  ? 'text-emerald-400'
                  : latestDelta < 0
                  ? 'text-sky-300'
                  : 'text-zinc-400'
              }`}
            >
              {formatDelta(latestDelta)}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5 truncate" title={latestSnapshot ? new Date(latestSnapshot.timestamp).toLocaleString() : ''}>
              {latestSnapshot ? `${formatTimeAgo(latestSnapshot.timestamp)} (${new Date(latestSnapshot.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})` : '--:--'}
            </div>
          </div>

          {/* Card 3: Tracked Period Spent */}
          <div className="p-3 rounded-xl bg-[#141720] border border-[#242936] shadow-inner relative group">
            <div className="flex items-center justify-between text-zinc-400 text-xs">
              <span>{isZh ? '区间累计扣费' : 'Total Spent'}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleResetSpent}
                  className="p-1 text-zinc-500 hover:text-amber-400 hover:bg-zinc-800/60 rounded transition-all cursor-pointer opacity-70 group-hover:opacity-100"
                  title={isZh ? '清零/重置累计扣费 (保留走势曲线)' : 'Reset Spent Counter (Keeps curves)'}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
              </div>
            </div>
            <div className="text-lg font-bold font-mono text-rose-300 mt-1 flex items-baseline justify-between">
              <span>{totalSpent > 0 ? `-$${totalSpent.toFixed(totalSpent < 0.01 ? 4 : 2)}` : '$0.00'}</span>
              {totalSpent > 0 && (
                <button
                  type="button"
                  onClick={handleResetSpent}
                  className="text-[11px] font-sans font-normal text-zinc-500 hover:text-amber-400 hover:underline cursor-pointer opacity-80 group-hover:opacity-100 transition-opacity"
                  title={isZh ? '点击清零累计扣费' : 'Reset accumulated spent'}
                >
                  {isZh ? '清零' : 'Reset'}
                </button>
              )}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              {filteredHistory.length} {isZh ? '次采样统计' : 'samples tracked'}
            </div>
          </div>

          {/* Card 4: Sampling Points */}
          <div className="p-3 rounded-xl bg-[#141720] border border-[#242936] shadow-inner">
            <div className="flex items-center justify-between text-zinc-400 text-xs">
              <span>{isZh ? '记录采样点数' : 'Data Points'}</span>
              <Clock className="w-3.5 h-3.5 text-zinc-500" />
            </div>
            <div className="text-lg font-bold font-mono text-zinc-100 mt-1">
              {filteredHistory.length}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              {isZh ? '自动截留最近 500 点' : 'Auto prunes to 500'}
            </div>
          </div>
        </div>

        {/* 3. Control & Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 bg-[#12141c] border-b border-[#20242f] text-xs">
          {/* Left: Curve Display Mode ("一段线" vs "多段线") */}
          <div className="flex items-center gap-1.5 p-0.5 rounded-lg bg-[#181a24] border border-[#292e3d]">
            <button
              type="button"
              onClick={() => setCurveMode('single')}
              className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 font-medium cursor-pointer ${
                curveMode === 'single'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
              }`}
              title="展示总余额走势的一段连续曲线"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{isZh ? '总额度走势 (一段线)' : 'Total Line'}</span>
            </button>

            <button
              type="button"
              onClick={() => setCurveMode('multi')}
              className={`px-3 py-1 rounded-md transition-all flex items-center gap-1.5 font-medium cursor-pointer ${
                curveMode === 'multi'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
              }`}
              title="切换为各中转站分开的多段独立曲线"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{isZh ? '中转站分开 (多段线)' : 'Split Lines'}</span>
            </button>
          </div>

          {/* Center/Right: Time Range Selectors */}
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400 text-xs flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-zinc-500" />
              <span>{isZh ? '范围:' : 'Range:'}</span>
            </span>

            {(['1h', '24h', '7d', 'all'] as const).map((r) => {
              const label =
                r === '1h'
                  ? isZh ? '1小时' : '1h'
                  : r === '24h'
                  ? isZh ? '24小时' : '24h'
                  : r === '7d'
                  ? isZh ? '7天' : '7d'
                  : isZh ? '全部' : 'All'

              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTimeRange(r)}
                  className={`px-2.5 py-1 rounded text-xs font-medium font-mono transition-all cursor-pointer ${
                    timeRange === r
                      ? 'bg-zinc-700 text-white border border-zinc-500 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {/* 4. Provider Filter Chips ("也可以分类，不看哪些线") */}
        {allProviderMetas.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-6 py-2 bg-[#0d0f14] border-b border-[#1c202a] text-xs">
            <span className="text-zinc-400 flex items-center gap-1 text-[11px] shrink-0">
              <Filter className="w-3 h-3 text-zinc-500" />
              <span>{isZh ? '曲线分类筛选:' : 'Filter Providers:'}</span>
            </span>

            {allProviderMetas.map((meta, idx) => {
              const isHidden = Boolean(disabledProviders[meta.id])
              const color = getProviderColor(idx)

              return (
                <button
                  key={meta.id}
                  type="button"
                  onClick={() => {
                    setDisabledProviders((prev) => ({
                      ...prev,
                      [meta.id]: !prev[meta.id],
                    }))
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono transition-all border cursor-pointer ${
                    isHidden
                      ? 'bg-zinc-900/60 border-zinc-800 text-zinc-500 opacity-60 line-through'
                      : 'bg-[#151822] border-zinc-700/80 text-zinc-200 shadow-sm'
                  }`}
                  title={isHidden ? `点击显示此中转站折线 (${meta.name})` : `点击隐藏此中转站折线 (${meta.name})`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: isHidden ? '#52525b' : color }}
                  />
                  <span className="truncate max-w-[140px]">{meta.name}</span>
                  {isHidden ? (
                    <EyeOff className="w-3 h-3 text-zinc-500 ml-0.5" />
                  ) : (
                    <Eye className="w-3 h-3 text-sky-400 ml-0.5" />
                  )}
                </button>
              )
            })}

            {/* Quick Actions */}
            <div className="flex items-center gap-1.5 ml-auto text-[11px]">
              <button
                type="button"
                onClick={() => setDisabledProviders({})}
                className="text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                {isZh ? '全选' : 'Select All'}
              </button>
              <span className="text-zinc-600">|</span>
              <button
                type="button"
                onClick={() => {
                  const allDisabled: Record<string, boolean> = {}
                  for (const m of allProviderMetas) {
                    allDisabled[m.id] = true
                  }
                  setDisabledProviders(allDisabled)
                }}
                className="text-zinc-400 hover:text-zinc-300 cursor-pointer"
              >
                {isZh ? '全部隐藏' : 'Hide All'}
              </button>
            </div>
          </div>
        )}

        {/* 5. SVG Interactive Chart Area */}
        <RelayCostSvgChart
          filteredHistory={filteredHistory}
          allProviderMetas={allProviderMetas}
          curveMode={curveMode}
          disabledProviders={disabledProviders}
          isZh={isZh}
          isRefreshing={isRefreshing}
          onRefreshAll={onRefreshAll}
        />

        {/* 6. Recent Snapshot Log Table (Footer / History List) */}
        <RelayAuditLogTable filteredHistory={filteredHistory} isZh={isZh} />
      </div>
    </div>
    </ModalPortal>
  )
}
