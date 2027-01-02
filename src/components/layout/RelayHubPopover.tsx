import React from 'react'
import {
  Coins,
  RefreshCw,
  Settings,
  ExternalLink,
  Plus,
  AlertCircle,
  LineChart,
  Check,
} from 'lucide-react'
import {
  aggregateBalances,
  formatBalance,
  type RelayProvider,
} from '../../utils/relay-billing'
import {
  formatRemainingTrustTime,
  formatTrustDurationLabel,
  getSessionTrustStatus,
} from '../../utils/permission-trust'

export interface RelayHubPopoverProps {
  popoverStyle: React.CSSProperties
  autoRefreshRelayQuota: boolean
  summary: ReturnType<typeof aggregateBalances>
  providers: RelayProvider[]
  isRefreshingAll: boolean
  floatingDelta: { id: number; text: string } | null
  trustedRelayIdSet: Set<string>
  activeSessionId: string | null
  hasConcreteSession: boolean
  nowMs: number
  configuredTrustMinutes: number
  formatTime: (ts?: number) => string
  onMouseEnter: () => void
  onMouseLeave: () => void
  onOpenAnalytics: () => void
  onRefreshAllClick: () => Promise<void>
  onOpenSettings?: () => void
  onOpenTrustSettings?: () => void
  onRefreshProvider: (provider: RelayProvider) => Promise<void>
  onTogglePermanentTrust: (providerId: string) => void
  onToggleCardSessionTrust: (provider: RelayProvider) => void
  onClosePopover: () => void
}

export const RelayHubPopover: React.FC<RelayHubPopoverProps> = ({
  popoverStyle,
  autoRefreshRelayQuota,
  summary,
  providers,
  isRefreshingAll,
  floatingDelta,
  trustedRelayIdSet,
  activeSessionId,
  hasConcreteSession,
  nowMs,
  configuredTrustMinutes,
  formatTime,
  onMouseEnter,
  onMouseLeave,
  onOpenAnalytics,
  onRefreshAllClick,
  onOpenSettings,
  onOpenTrustSettings,
  onRefreshProvider,
  onTogglePermanentTrust,
  onToggleCardSessionTrust,
  onClosePopover,
}) => {
  return (
    <div
      style={popoverStyle}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="absolute z-50 w-80 rounded-xl border border-[#2a2e38] bg-[#12141a]/98 backdrop-blur-md p-3.5 shadow-2xl animate-in fade-in slide-in-from-top-1 duration-150 text-xs select-none before:absolute before:-left-3.5 before:top-0 before:bottom-0 before:w-4 before:content-['']"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-[#242832]">
        <div className="flex items-center gap-1.5">
          <Coins className="w-4 h-4 text-zinc-400" />
          <span className="font-semibold text-xs text-zinc-100">中转站额度中心</span>
          {autoRefreshRelayQuota ? (
            <span
              className="text-[9px] text-sky-400 font-mono bg-sky-950/60 px-1.5 py-0.5 rounded border border-sky-700/60"
              title="已开启：打开软件时每10分钟自动刷新，关闭或切换后台时不消耗资源"
            >
              10m自动刷新
            </span>
          ) : (
            <span
              className="text-[9px] text-zinc-500 font-mono bg-[#1c202a] px-1.5 py-0.5 rounded border border-[#2d3240]"
              title="默认禁用：可在系统设置中开启每10分钟自动刷新"
            >
              手动刷新
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenAnalytics}
            className="p-1 text-zinc-400 hover:text-sky-300 hover:bg-[#1f232d] rounded transition-colors cursor-pointer"
            title="打开中转站额度与消费走势分析曲线 (大屏分析)"
          >
            <LineChart className="w-3.5 h-3.5" />
          </button>

          {summary.hasProviders && (
            <div className="relative">
              <button
                onClick={onRefreshAllClick}
                disabled={isRefreshingAll}
                className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-[#1f232d] rounded transition-colors cursor-pointer"
                title="刷新全部中转站额度 (应用开启时每10分钟自动刷新)"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRefreshingAll ? 'animate-spin text-sky-400' : ''}`}
                />
              </button>
              {floatingDelta && (
                <div
                  key={`hdr-${floatingDelta.id}`}
                  className={`pointer-events-none absolute -bottom-7 right-0 z-[80] whitespace-nowrap px-2 py-0.5 rounded-full bg-[#0d111a]/95 border font-mono font-bold text-[10px] select-none animate-relay-cost-float ${
                    floatingDelta.text.startsWith('+')
                      ? 'border-emerald-400/90 text-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.7)]'
                      : floatingDelta.text.startsWith('-')
                      ? 'border-sky-400/80 text-sky-300 shadow-[0_0_14px_rgba(56,189,248,0.65)]'
                      : 'border-zinc-600/80 text-zinc-300 shadow-[0_0_14px_rgba(113,113,122,0.5)]'
                  }`}
                >
                  {floatingDelta.text}
                </div>
              )}
            </div>
          )}
          <button
            onClick={() => {
              onClosePopover()
              onOpenSettings?.()
            }}
            className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-[#1f232d] rounded transition-colors cursor-pointer"
            title="中转站设置与管理"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Providers List or Empty State */}
      {!summary.hasProviders ? (
        <div className="py-5 text-center space-y-3">
          <div className="w-10 h-10 mx-auto rounded-full bg-[#1a1e27] border border-[#292e39] flex items-center justify-center text-zinc-400">
            <Coins className="w-5 h-5 text-zinc-400" />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-medium text-zinc-200">暂未配置中转站</div>
            <div className="text-[11px] text-zinc-400 max-w-[220px] mx-auto leading-relaxed">
              添加中转站 API Key，实时掌握可用余额与一键充值兑换。
            </div>
          </div>
          <button
            onClick={() => {
              onClosePopover()
              onOpenSettings?.()
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors cursor-pointer shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>添加中转站</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2 max-h-[300px] overflow-y-auto pr-0.5 no-scrollbar">
          {providers.map((p) => {
            const isItemLoading = p.status === 'loading'
            const isItemError = p.status === 'error'
            const isPermTrusted = trustedRelayIdSet.has(p.id)
            const vendorKey = `relay:${p.id}`
            const cardTempStatus = getSessionTrustStatus(activeSessionId, vendorKey, nowMs)
            const isCardTempTrusted = cardTempStatus.trusted

            return (
              <div
                key={p.id}
                className="p-2.5 rounded-lg border border-[#222630] bg-[#161820] hover:border-zinc-700 transition-colors"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isItemError
                          ? 'bg-rose-500'
                          : isItemLoading
                          ? 'bg-sky-400 animate-pulse'
                          : 'bg-sky-400'
                      }`}
                    />
                    <span className="text-xs font-medium text-zinc-200 truncate" title={p.name}>
                      {p.name}
                    </span>
                  </div>

                  <div
                    className={`text-xs font-mono font-semibold shrink-0 ${
                      isItemError ? 'text-rose-400' : 'text-sky-300'
                    }`}
                  >
                    {isItemError
                      ? p.error?.includes('错误获取')
                        ? '错误获取'
                        : p.error || '错误获取'
                      : formatBalance(p.balance, p.currency)}
                  </div>
                </div>

                {/* Metadata & Actions Row */}
                <div className="flex items-center justify-between text-[10px] text-zinc-400 pt-1 border-t border-[#1f232c]">
                  <span className="truncate max-w-[130px]" title={p.error || formatTime(p.lastUpdated)}>
                    {isItemError ? (
                      <span className="text-rose-400 flex items-center gap-1 truncate" title={p.error}>
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        {p.error || '错误获取'}
                      </span>
                    ) : (
                      `更新: ${formatTime(p.lastUpdated)}`
                    )}
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.redeemUrl && (
                      <a
                        href={p.redeemUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-0.5 text-sky-400 hover:text-sky-300 hover:underline"
                        title="前往充值或兑换点卡"
                      >
                        <span>兑换</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}

                    <button
                      onClick={() => onRefreshProvider(p)}
                      disabled={isItemLoading}
                      className="p-0.5 hover:text-zinc-200 transition-colors"
                      title="刷新此中转站余额"
                    >
                      <RefreshCw
                        className={`w-2.5 h-2.5 ${isItemLoading ? 'animate-spin text-sky-400' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Per-API Permanent & This-Session Trust Checkboxes */}
                <div className="mt-1.5 pt-1.5 border-t border-[#1f232c] flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isPermTrusted}
                    onClick={() => onTogglePermanentTrust(p.id)}
                    title={isPermTrusted ? '点击取消永久信任此 API' : '永久信任此 API（所有对话自动允许一次）'}
                    className={`flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                      isPermTrusted ? 'text-emerald-300' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors shrink-0 ${
                        isPermTrusted
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                          : 'border-zinc-600 bg-[#11131a]'
                      }`}
                    >
                      {isPermTrusted && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <span>永久信任此 API</span>
                  </button>

                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isCardTempTrusted}
                    disabled={!hasConcreteSession}
                    onClick={() => onToggleCardSessionTrust(p)}
                    title={
                      !hasConcreteSession
                        ? '请先进入具体对话后开启'
                        : isCardTempTrusted
                          ? `点击取消此对话对 ${p.name} 的临时信任`
                          : `仅在当前对话临时信任 ${p.name}（自动允许一次）`
                    }
                    className={`flex items-center gap-1.5 transition-colors shrink-0 ${
                      !hasConcreteSession
                        ? 'text-zinc-600 cursor-not-allowed'
                        : isCardTempTrusted
                          ? 'text-sky-300 cursor-pointer'
                          : 'text-zinc-400 hover:text-zinc-200 cursor-pointer'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors shrink-0 ${
                        isCardTempTrusted
                          ? 'bg-sky-500/25 border-sky-400 text-sky-300'
                          : 'border-zinc-600 bg-[#11131a]'
                      }`}
                    >
                      {isCardTempTrusted && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <span>
                      {isCardTempTrusted && cardTempStatus.entry
                        ? `此对话信任 · ${formatRemainingTrustTime(cardTempStatus.entry.expiresAt, nowMs)}`
                        : '此对话信任'}
                    </span>
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Card Footer Link to Settings */}
      {summary.hasProviders && (
        <div className="mt-2.5 pt-2 border-t border-[#242832] flex items-center justify-between gap-2 text-[11px]">
          <span className="text-zinc-400 font-mono truncate">共 {providers.length} 个中转站</span>
          <div className="flex items-center gap-2.5 shrink-0">
            {onOpenTrustSettings && (
              <button
                type="button"
                onClick={() => {
                  onClosePopover()
                  onOpenTrustSettings()
                }}
                className="text-zinc-400 hover:text-sky-300 transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                title="调整「此对话信任」默认持续时长"
              >
                <Settings className="w-3 h-3" />
                <span>信任时长 · {formatTrustDurationLabel(configuredTrustMinutes, true)}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onClosePopover()
                onOpenSettings?.()
              }}
              className="text-sky-400 hover:text-sky-300 font-medium hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>管理中转站</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
