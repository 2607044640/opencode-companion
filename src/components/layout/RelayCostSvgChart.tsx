import React, { useState, useMemo, useCallback, useRef } from 'react'
import { LineChart, RefreshCw } from 'lucide-react'
import { formatDelta, type RelayBalanceSnapshot } from '../../utils/relay-history'
import { formatTimeAgo } from '../../utils/time'

export const PROVIDER_PALETTE = [
  '#38bdf8', // sky-400
  '#34d399', // emerald-400
  '#a78bfa', // purple-400
  '#fbbf24', // amber-400
  '#fb7185', // rose-400
  '#22d3ee', // cyan-400
  '#818cf8', // indigo-400
  '#f472b6', // pink-400
]

export function getProviderColor(index: number): string {
  return PROVIDER_PALETTE[index % PROVIDER_PALETTE.length]
}

export function generateSmoothSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]

    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

export interface RelayProviderMeta {
  id: string
  name: string
}

export interface RelayCostSvgChartProps {
  filteredHistory: RelayBalanceSnapshot[]
  allProviderMetas: RelayProviderMeta[]
  curveMode: 'single' | 'multi'
  disabledProviders: Record<string, boolean>
  isZh: boolean
  isRefreshing: boolean
  onRefreshAll?: () => Promise<void>
}

export const RelayCostSvgChart: React.FC<RelayCostSvgChartProps> = ({
  filteredHistory,
  allProviderMetas,
  curveMode,
  disabledProviders,
  isZh,
  isRefreshing,
  onRefreshAll,
}) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [hoverPosition, setHoverPosition] = useState<{ x: number; y: number } | null>(null)
  const chartSvgRef = useRef<SVGSVGElement>(null)

  const svgWidth = 840
  const svgHeight = 320
  const padLeft = 65
  const padRight = 30
  const padTop = 30
  const padBottom = 45
  const chartW = svgWidth - padLeft - padRight
  const chartH = svgHeight - padTop - padBottom

  const chartMetrics = useMemo(() => {
    if (filteredHistory.length === 0) {
      return { minVal: 0, maxVal: 10, ticksY: [0, 2.5, 5, 7.5, 10] }
    }

    let min = Infinity
    let max = -Infinity

    if (curveMode === 'single') {
      for (const s of filteredHistory) {
        min = Math.min(min, s.totalNormalizedUsd)
        max = Math.max(max, s.totalNormalizedUsd)
      }
    } else {
      let hasVal = false
      for (const s of filteredHistory) {
        for (const [id, prov] of Object.entries(s.providers || {})) {
          if (!disabledProviders[id]) {
            hasVal = true
            min = Math.min(min, prov.balance)
            max = Math.max(max, prov.balance)
          }
        }
      }
      if (!hasVal) {
        min = 0
        max = 10
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0
      max = 10
    }

    if (min === max) {
      min = Math.max(0, min - 1)
      max = max + 1
    } else {
      const pad = (max - min) * 0.08
      min = Math.max(0, min - pad)
      max = max + pad
    }

    const step = (max - min) / 4
    const ticksY = [
      Number(max.toFixed(2)),
      Number((max - step).toFixed(2)),
      Number((max - step * 2).toFixed(2)),
      Number((max - step * 3).toFixed(2)),
      Number(min.toFixed(2)),
    ]

    return { minVal: min, maxVal: max, ticksY }
  }, [filteredHistory, curveMode, disabledProviders])

  const getX = useCallback(
    (index: number, total: number) => {
      if (total <= 1) return padLeft + chartW / 2
      return padLeft + (index / (total - 1)) * chartW
    },
    [padLeft, chartW]
  )

  const getY = useCallback(
    (val: number) => {
      const { minVal, maxVal } = chartMetrics
      if (maxVal === minVal) return padTop + chartH / 2
      const ratio = (val - minVal) / (maxVal - minVal)
      return padTop + chartH - ratio * chartH
    },
    [chartMetrics, padTop, chartH]
  )

  const singleLinePoints = useMemo(() => {
    if (filteredHistory.length === 0) return []
    return filteredHistory.map((s, idx) => ({
      x: getX(idx, filteredHistory.length),
      y: getY(s.totalNormalizedUsd),
      snapshot: s,
    }))
  }, [filteredHistory, getX, getY])

  const multiLineSeries = useMemo(() => {
    if (filteredHistory.length === 0) return []

    return allProviderMetas
      .filter((meta) => !disabledProviders[meta.id])
      .map((meta, provIndex) => {
        const points = filteredHistory.map((s, idx) => {
          const val = s.providers?.[meta.id]?.balance ?? 0
          return {
            x: getX(idx, filteredHistory.length),
            y: getY(val),
            val,
            snapshot: s,
          }
        })

        return {
          id: meta.id,
          name: meta.name,
          color: getProviderColor(provIndex),
          points,
        }
      })
  }, [filteredHistory, allProviderMetas, disabledProviders, getX, getY])

  const singlePath = useMemo(() => generateSmoothSvgPath(singleLinePoints), [singleLinePoints])
  const singleFillPath = useMemo(() => {
    if (singleLinePoints.length <= 1) return ''
    const firstX = singleLinePoints[0].x
    const lastX = singleLinePoints[singleLinePoints.length - 1].x
    const bottomY = padTop + chartH
    return `${singlePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`
  }, [singlePath, singleLinePoints, padTop, chartH])

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!chartSvgRef.current || filteredHistory.length === 0) return
    const rect = chartSvgRef.current.getBoundingClientRect()
    const mouseX = ((e.clientX - rect.left) / rect.width) * svgWidth
    const mouseY = ((e.clientY - rect.top) / rect.height) * svgHeight

    let closestIdx = 0
    let closestDist = Infinity

    for (let i = 0; i < filteredHistory.length; i++) {
      const px = getX(i, filteredHistory.length)
      const dist = Math.abs(mouseX - px)
      if (dist < closestDist) {
        closestDist = dist
        closestIdx = i
      }
    }

    setHoverIndex(closestIdx)
    setHoverPosition({ x: mouseX, y: mouseY })
  }

  const handleSvgMouseLeave = () => {
    setHoverIndex(null)
    setHoverPosition(null)
  }

  const hoveredSnapshot =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < filteredHistory.length
      ? filteredHistory[hoverIndex]
      : null

  return (
    <div className="relative flex-1 min-h-0 bg-[#0d0f14] p-4 flex flex-col justify-center">
      {filteredHistory.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center text-center p-6 select-none">
          <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-400 mb-3">
            <LineChart className="w-6 h-6 text-zinc-500" />
          </div>
          <h3 className="text-sm font-semibold text-zinc-200 mb-1">
            {isZh ? '暂无该时间区间的走势记录' : 'No Balance History In Range'}
          </h3>
          <p className="text-xs text-zinc-400 max-w-sm mb-4">
            {isZh
              ? '点击左下角或右上角刷新按钮后，系统将自动记录各中转站余额并生成连续平滑曲线。'
              : 'Click the refresh button to record provider balances and generate trend curves.'}
          </p>
          {onRefreshAll && (
            <button
              type="button"
              onClick={() => onRefreshAll()}
              disabled={isRefreshing}
              className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isZh ? '立即采样记录当前额度' : 'Record Initial Snapshot'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="relative w-full h-full flex flex-col">
          <svg
            ref={chartSvgRef}
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-full overflow-visible"
            onMouseMove={handleSvgMouseMove}
            onMouseLeave={handleSvgMouseLeave}
          >
            <defs>
              <linearGradient id="singleLineAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.25" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {chartMetrics.ticksY.map((tickVal, tIdx) => {
              const y = getY(tickVal)
              return (
                <g key={tIdx} className="text-zinc-600">
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={padLeft + chartW}
                    y2={y}
                    stroke="#1f242e"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="text-[10px] font-mono fill-zinc-500 select-none"
                  >
                    ${tickVal.toFixed(2)}
                  </text>
                </g>
              )
            })}

            {filteredHistory.map((s, idx) => {
              const step = Math.max(1, Math.floor(filteredHistory.length / 5))
              const isVisibleTick = idx === 0 || idx === filteredHistory.length - 1 || idx % step === 0
              if (!isVisibleTick) return null

              const x = getX(idx, filteredHistory.length)
              const timeStr = new Date(s.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })

              return (
                <text
                  key={s.id}
                  x={x}
                  y={padTop + chartH + 20}
                  textAnchor="middle"
                  className="text-[10px] font-mono fill-zinc-500 select-none"
                >
                  {timeStr}
                </text>
              )
            })}

            <line
              x1={padLeft}
              y1={padTop + chartH}
              x2={padLeft + chartW}
              y2={padTop + chartH}
              stroke="#272c38"
              strokeWidth="1"
            />

            {curveMode === 'single' && (
              <>
                {singleFillPath && <path d={singleFillPath} fill="url(#singleLineAreaGrad)" />}

                {singlePath && (
                  <path
                    d={singlePath}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {singleLinePoints.map((pt, pIdx) => {
                  const isHovered = hoverIndex === pIdx
                  return (
                    <circle
                      key={pIdx}
                      cx={pt.x}
                      cy={pt.y}
                      r={isHovered ? 5 : 3}
                      fill={isHovered ? '#ffffff' : '#38bdf8'}
                      stroke="#0e1015"
                      strokeWidth="2"
                      className="transition-all duration-75"
                    />
                  )
                })}
              </>
            )}

            {curveMode === 'multi' &&
              multiLineSeries.map((series) => {
                const pathD = generateSmoothSvgPath(series.points)
                if (!pathD) return null

                return (
                  <g key={series.id}>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={series.color}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={0.9}
                    />
                    {series.points.map((pt, pIdx) => {
                      const isHovered = hoverIndex === pIdx
                      return (
                        <circle
                          key={pIdx}
                          cx={pt.x}
                          cy={pt.y}
                          r={isHovered ? 4.5 : 2.5}
                          fill={series.color}
                          stroke="#0e1015"
                          strokeWidth="1.5"
                        />
                      )
                    })}
                  </g>
                )
              })}

            {hoverIndex !== null && hoverPosition && (
              <line
                x1={getX(hoverIndex, filteredHistory.length)}
                y1={padTop}
                x2={getX(hoverIndex, filteredHistory.length)}
                y2={padTop + chartH}
                stroke="#38bdf8"
                strokeWidth="1"
                strokeDasharray="3 3"
                className="opacity-75"
              />
            )}
          </svg>

          {hoveredSnapshot && hoverPosition && (
            <div
              className="absolute z-20 pointer-events-none p-3 rounded-xl bg-[#141720]/95 backdrop-blur-md border border-[#2b3140] shadow-2xl text-xs space-y-1.5 transition-all duration-75"
              style={{
                left: `${Math.min(chartW - 60, Math.max(10, hoverPosition.x - 70))}px`,
                top: '15px',
                minWidth: '220px',
              }}
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-[#252a36] text-[11px] text-zinc-400">
                <span className="font-mono" title={new Date(hoveredSnapshot.timestamp).toLocaleString()}>
                  {formatTimeAgo(hoveredSnapshot.timestamp)} (
                  {new Date(hoveredSnapshot.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                  )
                </span>
                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-300">
                  {hoveredSnapshot.trigger === 'manual_click'
                    ? isZh
                      ? '手动点击'
                      : 'Manual'
                    : isZh
                    ? '自动刷新'
                    : 'Auto'}
                </span>
              </div>

              {curveMode === 'single' ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">{isZh ? '总余额' : 'Total'}:</span>
                    <span className="font-mono font-bold text-sky-300">
                      ${hoveredSnapshot.totalNormalizedUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">
                      {isZh
                        ? hoveredSnapshot.delta > 0
                          ? '单次充值'
                          : hoveredSnapshot.delta < 0
                          ? '单次扣费'
                          : '单次变动'
                        : hoveredSnapshot.delta > 0
                        ? 'Recharge'
                        : hoveredSnapshot.delta < 0
                        ? 'Cost Delta'
                        : 'Delta'}
                      :
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        hoveredSnapshot.delta > 0
                          ? 'text-emerald-400'
                          : hoveredSnapshot.delta < 0
                          ? 'text-sky-300'
                          : 'text-zinc-400'
                      }`}
                    >
                      {formatDelta(hoveredSnapshot.delta)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1 max-h-[160px] overflow-y-auto no-scrollbar">
                  {allProviderMetas
                    .filter((m) => !disabledProviders[m.id])
                    .map((m, idx) => {
                      const bal = hoveredSnapshot.providers?.[m.id]?.balance ?? 0
                      const color = getProviderColor(idx)
                      return (
                        <div key={m.id} className="flex items-center justify-between text-[11px]">
                          <span className="flex items-center gap-1.5 text-zinc-300 truncate max-w-[120px]">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span>{m.name}</span>
                          </span>
                          <span className="font-mono font-semibold text-zinc-100">${bal.toFixed(2)}</span>
                        </div>
                      )
                    })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
