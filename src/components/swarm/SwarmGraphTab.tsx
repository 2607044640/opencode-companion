import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play, Radio, SkipBack } from 'lucide-react'
import { useI18n } from '../../utils/i18n'
import {
  buildSwarmMentionGraph,
  type SwarmBoardMessage,
  type SwarmMember,
} from '../../utils/swarm-helpers'

export interface SwarmGraphTabProps {
  members: SwarmMember[]
  board: SwarmBoardMessage[]
  onInspectWorker: (member: SwarmMember) => void
  onJumpToBoardSeq: (seq: number) => void
}

function nodeColors(state: SwarmMember['state'], isCoord: boolean) {
  if (state === 'killed') {
    return {
      fill: '#181a22',
      stroke: '#52525b',
      text: '#a1a1aa',
      ring: 'none',
    }
  }
  if (isCoord) {
    return {
      fill: '#231c12',
      stroke: '#f59e0b',
      text: '#fef3c7',
      ring: '#f59e0b',
    }
  }
  if (state === 'working') {
    return {
      fill: '#112520',
      stroke: '#10b981',
      text: '#d1fae5',
      ring: '#34d399',
    }
  }
  if (state === 'stopped') {
    return {
      fill: '#251d12',
      stroke: '#d97706',
      text: '#fde68a',
      ring: 'none',
    }
  }
  return {
    fill: '#151b2b',
    stroke: '#38bdf8',
    text: '#e0f2fe',
    ring: 'none',
  }
}

export function SwarmGraphTab({
  members,
  board,
  onInspectWorker,
  onJumpToBoardSeq,
}: SwarmGraphTabProps) {
  const { tr } = useI18n()
  const [isLive, setIsLive] = useState(true)
  const [replayStep, setReplayStep] = useState(board.length)
  const [isPlaying, setIsPlaying] = useState(false)

  useEffect(() => {
    if (!isPlaying) return
    const timer = setInterval(() => {
      setReplayStep((prev) => {
        const next = prev + 1
        if (next >= board.length) {
          setIsPlaying(false)
          setIsLive(true)
          return board.length
        }
        return next
      })
    }, 850)
    return () => clearInterval(timer)
  }, [isPlaying, board.length])

  const effectiveLimit = isLive ? board.length : Math.min(replayStep, board.length)
  const graph = useMemo(
    () => buildSwarmMentionGraph(members, board, effectiveLimit),
    [members, board, effectiveLimit],
  )

  const nodeMap = useMemo(() => {
    const map = new Map<string, (typeof graph.nodes)[number]>()
    for (const n of graph.nodes) map.set(n.name, n)
    return map
  }, [graph.nodes])

  const memberByName = useMemo(() => {
    const map = new Map<string, SwarmMember>()
    for (const m of members) map.set(m.name, m)
    return map
  }, [members])

  const stepTo = (nextStep: number) => {
    const clamped = Math.max(0, Math.min(board.length, nextStep))
    setIsPlaying(false)
    setReplayStep(clamped)
    setIsLive(clamped >= board.length)
  }

  const togglePlay = () => {
    if (board.length === 0) return
    if (isPlaying) {
      setIsPlaying(false)
      return
    }
    if (isLive || replayStep >= board.length) {
      setReplayStep(0)
      setIsLive(false)
    }
    setIsPlaying(true)
  }

  return (
    <div className="flex flex-col h-full min-h-0 gap-3">
      {/* Replay & Live Controls */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#141720] border border-[#232736] flex-wrap shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={board.length === 0 || effectiveLimit === 0}
            onClick={() => stepTo(0)}
            className="p-1.5 rounded-lg bg-[#1a1e2a] hover:bg-[#23293a] text-zinc-300 disabled:opacity-40 cursor-pointer"
            title={tr('回到起点', 'Reset to start')}
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={board.length === 0 || effectiveLimit <= 0}
            onClick={() => stepTo(effectiveLimit - 1)}
            className="p-1.5 rounded-lg bg-[#1a1e2a] hover:bg-[#23293a] text-zinc-300 disabled:opacity-40 cursor-pointer"
            title={tr('上一条发言', 'Previous post')}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={board.length === 0}
            onClick={togglePlay}
            className="p-1.5 rounded-lg bg-[#1a1e2a] hover:bg-[#23293a] text-sky-300 disabled:opacity-40 cursor-pointer"
            title={isPlaying ? tr('暂停回放', 'Pause replay') : tr('回放协同消息流', 'Play message timeline')}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            disabled={board.length === 0 || effectiveLimit >= board.length}
            onClick={() => stepTo(effectiveLimit + 1)}
            className="p-1.5 rounded-lg bg-[#1a1e2a] hover:bg-[#23293a] text-zinc-300 disabled:opacity-40 cursor-pointer"
            title={tr('下一条发言', 'Next post')}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-[120px] px-1">
          <input
            type="range"
            min={0}
            max={board.length}
            value={effectiveLimit}
            disabled={board.length === 0}
            onChange={(e) => stepTo(Number(e.target.value))}
            className="w-full accent-sky-400 cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
          />
          <span className="text-[10px] font-mono text-zinc-400 shrink-0 tabular-nums">
            {effectiveLimit}/{board.length}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsPlaying(false)
            setIsLive(true)
            setReplayStep(board.length)
          }}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
            isLive
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-[#1a1e2a] border-[#293044] text-zinc-300 hover:text-white'
          }`}
        >
          <Radio className="w-3 h-3" />
          <span>Live</span>
        </button>
      </div>

      {/* Interactive SVG Topology Graph */}
      <div className="flex-1 min-h-[250px] rounded-xl bg-[#0e1017] border border-[#222636] relative overflow-hidden flex items-center justify-center">
        <svg viewBox="0 0 420 290" className="w-full h-full max-h-[380px] select-none">
          <defs>
            <marker
              id="swarm-arrow-base"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#818cf8" />
            </marker>
            <marker
              id="swarm-arrow-active"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
          </defs>

          {/* Subtle dot grid */}
          <pattern id="swarm-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" fill="#1e2332" />
          </pattern>
          <rect width="420" height="290" fill="url(#swarm-grid)" />

          {/* Edges */}
          {graph.edges.map((edge) => {
            const fromNode = nodeMap.get(edge.from)
            const toNode = nodeMap.get(edge.to)
            if (!fromNode || !toNode) return null

            const dx = toNode.x - fromNode.x
            const dy = toNode.y - fromNode.y
            const dist = Math.hypot(dx, dy) || 1
            const ux = dx / dist
            const uy = dy / dist
            const pad = 24
            const x1 = fromNode.x + ux * pad
            const y1 = fromNode.y + uy * pad
            const x2 = toNode.x - ux * pad
            const y2 = toNode.y - uy * pad

            const curveOffset = edge.isBidirectional ? 22 : 8
            const nx = -uy
            const ny = ux
            const mx = (x1 + x2) / 2 + nx * curveOffset
            const my = (y1 + y2) / 2 + ny * curveOffset
            const labelX = (x1 + 2 * mx + x2) / 4
            const labelY = (y1 + 2 * my + y2) / 4

            const isHighlighted = graph.activePost && edge.latestSeq === graph.activePost.seq
            const strokeColor = isHighlighted ? '#38bdf8' : '#818cf8'
            const strokeOpacity = isHighlighted ? 0.95 : 0.6
            const strokeWidth = Math.min(3.5, 1.3 + edge.count * 0.45)

            return (
              <g
                key={`${edge.from}->${edge.to}`}
                onClick={() => onJumpToBoardSeq(edge.latestSeq)}
                className="cursor-pointer"
              >
                <path
                  d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                  fill="none"
                  stroke={strokeColor}
                  strokeOpacity={strokeOpacity}
                  strokeWidth={strokeWidth}
                  markerEnd={isHighlighted ? 'url(#swarm-arrow-active)' : 'url(#swarm-arrow-base)'}
                />
                <circle
                  cx={labelX}
                  cy={labelY}
                  r="8"
                  fill="#11141d"
                  stroke={strokeColor}
                  strokeWidth="1"
                />
                <text
                  x={labelX}
                  y={labelY + 3}
                  textAnchor="middle"
                  fill="#e2e8f0"
                  fontSize="9"
                  fontFamily="monospace"
                  fontWeight="600"
                >
                  {edge.count}
                </text>
              </g>
            )
          })}

          {/* Nodes */}
          {graph.nodes.map((node) => {
            const isCoord = node.role === 'coordinator' || node.name === 'coordinator'
            const colors = nodeColors(node.state, isCoord)
            const memberObj = memberByName.get(node.name)
            const label = node.name.length > 14 ? `${node.name.slice(0, 12)}…` : node.name

            return (
              <g
                key={node.name}
                onClick={() => memberObj && onInspectWorker(memberObj)}
                className={memberObj ? 'cursor-pointer' : ''}
              >
                {node.state === 'working' && (
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r="24"
                    fill="none"
                    stroke="#10b981"
                    strokeWidth="1.5"
                    strokeOpacity="0.45"
                  />
                )}
                <circle
                  cx={node.x}
                  cy={node.y}
                  r="19"
                  fill={colors.fill}
                  stroke={colors.stroke}
                  strokeWidth={isCoord ? '2' : '1.6'}
                  strokeDasharray={node.killed ? '3 3' : undefined}
                />
                <text
                  x={node.x}
                  y={node.y + 3.5}
                  textAnchor="middle"
                  fill={colors.text}
                  fontSize="10.5"
                  fontFamily="monospace"
                  fontWeight="700"
                >
                  {isCoord ? 'CO' : node.name.slice(0, 2).toUpperCase()}
                </text>
                <rect
                  x={node.x - 42}
                  y={node.y + 23}
                  width="84"
                  height="16"
                  rx="4"
                  fill="#12151f"
                  fillOpacity="0.9"
                />
                <text
                  x={node.x}
                  y={node.y + 34}
                  textAnchor="middle"
                  fill={node.killed ? '#71717a' : '#e4e4e7'}
                  fontSize="10"
                  fontFamily="monospace"
                >
                  @{label}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Active Replay Post Strip */}
      <div className="shrink-0 px-3 py-2 rounded-xl bg-[#141720] border border-[#232736] text-xs">
        {graph.activePost ? (
          <button
            type="button"
            onClick={() => onJumpToBoardSeq(graph.activePost!.seq)}
            className="w-full text-left flex items-start gap-2 cursor-pointer group"
          >
            <span className="px-1.5 py-0.5 rounded bg-[#1d2230] text-sky-300 font-mono text-[10px] font-semibold shrink-0">
              #{graph.activePost.seq}
            </span>
            <span className="font-mono text-zinc-200 font-medium shrink-0">@{graph.activePost.agent}</span>
            <span className="text-zinc-400 group-hover:text-zinc-200 truncate">
              {graph.activePost.text}
            </span>
          </button>
        ) : (
          <div className="text-[11px] text-zinc-500">
            {tr('暂无发言，发起 /swarm 后将在此实时绘制 @mention 拓扑流向。', 'No posts yet. @mention communication edges appear here live.')}
          </div>
        )}
      </div>
    </div>
  )
}
