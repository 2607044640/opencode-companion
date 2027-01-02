import React from 'react'
import { formatDelta, type RelayBalanceSnapshot } from '../../utils/relay-history'
import { formatTimeAgo } from '../../utils/time'

export interface RelayAuditLogTableProps {
  filteredHistory: RelayBalanceSnapshot[]
  isZh: boolean
}

export const RelayAuditLogTable: React.FC<RelayAuditLogTableProps> = ({
  filteredHistory,
  isZh,
}) => {
  return (
    <div className="h-44 border-t border-[#222631] bg-[#11131a] flex flex-col overflow-hidden text-xs">
      <div className="flex items-center justify-between px-6 py-2 border-b border-[#1d212b] bg-[#131620] text-zinc-400 text-[11px]">
        <span className="font-semibold text-zinc-200">{isZh ? '刷新日志与扣费流水' : 'Balance Audit Log'}</span>
        <span>{isZh ? `共 ${filteredHistory.length} 轮采样` : `${filteredHistory.length} records`}</span>
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar px-6 py-2">
        <table className="w-full text-left font-mono text-[11px]">
          <thead>
            <tr className="text-zinc-500 border-b border-zinc-800 pb-1">
              <th className="py-1">{isZh ? '采样时间' : 'Time'}</th>
              <th className="py-1">{isZh ? '触发方式' : 'Trigger'}</th>
              <th className="py-1">{isZh ? '刷新后总余额' : 'Balance'}</th>
              <th className="py-1">{isZh ? '单次变动差额 (扣费/充值)' : 'Delta (Cost/Recharge)'}</th>
              <th className="py-1 text-right">{isZh ? '中转站数' : 'Providers'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1c202a]">
            {filteredHistory
              .slice()
              .reverse()
              .slice(0, 50)
              .map((snap) => (
                <tr key={snap.id} className="hover:bg-[#161922] transition-colors">
                  <td className="py-1.5 text-zinc-300">
                    <div className="flex items-center gap-1.5" title={new Date(snap.timestamp).toLocaleString()}>
                      <span className="font-semibold text-zinc-200">{formatTimeAgo(snap.timestamp)}</span>
                      <span className="text-[10px] text-zinc-500 font-mono font-normal">
                        (
                        {new Date(snap.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                        )
                      </span>
                    </div>
                  </td>
                  <td className="py-1.5 text-zinc-400">
                    {snap.trigger === 'manual_click' ? (
                      <span className="text-sky-400 font-sans">{isZh ? '图标点击' : 'Click'}</span>
                    ) : (
                      <span className="text-zinc-500 font-sans">{isZh ? '10m 定时' : 'Timer'}</span>
                    )}
                  </td>
                  <td className="py-1.5 text-zinc-100 font-bold">${snap.totalNormalizedUsd.toFixed(2)}</td>
                  <td className="py-1.5 font-bold">
                    <span
                      className={
                        snap.delta > 0
                          ? 'text-emerald-400'
                          : snap.delta < 0
                          ? 'text-sky-300'
                          : 'text-zinc-400'
                      }
                    >
                      {formatDelta(snap.delta)}
                    </span>
                  </td>
                  <td className="py-1.5 text-right text-zinc-400">
                    {Object.keys(snap.providers || {}).length}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
