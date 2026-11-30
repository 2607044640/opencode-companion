import { useState, useEffect, useRef } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  AlertTriangle,
  AlertCircle,
  FileCode,
} from 'lucide-react'
import type { WorkedTurn } from '../../utils/worked-summary'
import { formatWorkedLabel } from '../../utils/worked-summary'
import { HierarchicalToolList } from './HierarchicalToolList'
import { DelayedTooltip } from '../common/DelayedTooltip'
import { useDiffDrawer, editItemsToTurnFiles } from '../diff/DiffDrawerContext'
import { useI18n, tr } from '../../utils/i18n'
import {
  getWorkedCardExpandedState,
  setWorkedCardExpandedState,
} from '../../utils/dialogue-collapse-cache'

interface WorkedSummaryCardProps {
  turn: WorkedTurn
  messageId: string
  isBusy?: boolean
  /** False until the daemon answers. Do not paint the finished check or a live timer. */
  runKnown?: boolean
}

export function WorkedSummaryCard({
  turn,
  messageId,
  isBusy: _isBusy,
  runKnown = true,
}: WorkedSummaryCardProps) {
  const { isZh } = useI18n()
  const { openTurn } = useDiffDrawer()
  const editGroups = turn.groups.filter((g): g is { kind: 'edit'; item: any } => g.kind === 'edit')
  const editCount = editGroups.length

  // A turn is live based on robust part-level analysis from partitionAssistantTurn.
  // Until the daemon answers, neither the checkmark nor the live timer is honest.
  const confirming = !runKnown
  const isEffectivelyLive = !confirming && turn.isLive

  const isThinking =
    isEffectivelyLive &&
    turn.answerParts.length === 0 &&
    turn.groups.every((g) => g.kind === 'thought')

  // Operations card is collapsed by default (默认收缩，不要展开)
  const [expanded, setExpanded] = useState(() => {
    return getWorkedCardExpandedState(messageId, false)
  })
  const userInteractedRef = useRef(false)

  // When turn finishes generating, ensure operations card is collapsed
  const wasLiveRef = useRef(isEffectivelyLive)
  useEffect(() => {
    if (wasLiveRef.current && !isEffectivelyLive) {
      if (!userInteractedRef.current) {
        setExpanded(false)
        setWorkedCardExpandedState(messageId, false)
      }
    }
    wasLiveRef.current = isEffectivelyLive
  }, [isEffectivelyLive, messageId])

  useEffect(() => {
    const handleCollapseAll = () => {
      setExpanded(false)
      setWorkedCardExpandedState(messageId, false)
    }
    // Do not expand operations on expand-all-dialogues; operations stay collapsed by default
    window.addEventListener('opencode-collapse-all-dialogues', handleCollapseAll)
    return () => {
      window.removeEventListener('opencode-collapse-all-dialogues', handleCollapseAll)
    }
  }, [messageId])

  // Single source-of-truth live clock
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isEffectivelyLive) return

    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1000)

    return () => clearInterval(timer)
  }, [isEffectivelyLive])

  const displayDuration =
    isEffectivelyLive && turn.createdTime
      ? Math.max(0, now - turn.createdTime)
      : turn.durationMs

  const rawLabel = formatWorkedLabel(
    displayDuration,
    isEffectivelyLive,
    turn.finish,
    turn.isAborted,
    isThinking ? 'thinking' : 'working'
  )
  const settledLabel = isZh
    ? rawLabel
        .replace(/^Thinking for /, '思考中 ')
        .replace(/^Working for /, '执行中 ')
        .replace(/^Worked for /, '耗时 ')
        .replace(/\(Aborted\)/, '(已中断)')
    : rawLabel
  const label = confirming
    ? tr('正在确认状态…', 'Checking status…', 'Status wird geprüft…')
    : settledLabel

  const handleToggle = () => {
    userInteractedRef.current = true
    setExpanded((prev) => {
      const next = !prev
      setWorkedCardExpandedState(messageId, next)
      return next
    })
  }

  return (
    <div className="my-1.5 transition-all">
      {/* Worked Header Bar (Antigravity Minimal Style: Sleek text + chevron) */}
      <div
        onClick={handleToggle}
        className={`inline-flex items-center gap-1.5 py-1 px-2 -ml-2 rounded-lg cursor-pointer transition-colors select-none text-zinc-400 hover:text-zinc-200 hover:bg-[#1f1f2e]/60 ${
          expanded ? 'bg-[#181824] text-zinc-200 mb-2 border border-[#262638]' : ''
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs text-zinc-400 hover:text-zinc-200">
            {label}
          </span>

          {turn.totalWorkItems > 0 && (
            <span className="text-[11px] text-zinc-500 font-mono">
              ({turn.totalWorkItems} {turn.totalWorkItems === 1 ? tr('个操作', 'action') : tr('个操作', 'actions')})
            </span>
          )}

          {editCount > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                const editItems = editGroups.map((g) => g.item)
                const turnFiles = editItemsToTurnFiles(editItems, messageId)
                openTurn({
                  messageId,
                  title: 'For Turn',
                  files: turnFiles,
                })
              }}
              className="flex items-center gap-1 px-1.5 py-0.2 rounded bg-zinc-800/90 hover:bg-zinc-700/80 border border-zinc-700/60 text-zinc-300 hover:text-white font-mono text-[10px] font-medium transition-colors ml-1 cursor-pointer"
              title={tr('点击打开审查面板查看本轮差异', 'Click to review turn diffs', 'Klicken, um Runden-Diffs zu prüfen')}
            >
              <FileCode className="w-3 h-3 text-zinc-400" />
              <span>
                {editCount} {editCount === 1 ? tr('处改动', 'diff') : tr('处改动', 'diffs')}
              </span>
            </button>
          )}

          {isEffectivelyLive && (
            <span className="hidden sm:inline text-[10px] text-sky-400 animate-pulse font-mono truncate">
              {isThinking ? tr('思考中...', 'Thinking...') : tr('正在执行步骤...', 'Executing step...')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 ml-1">
          {confirming ? (
            <span className="flex items-center gap-1 text-zinc-400 font-mono text-[10px]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span className="hidden sm:inline">{tr('确认中', 'Checking', 'Prüfen')}</span>
            </span>
          ) : isEffectivelyLive ? (
            <span className="flex items-center gap-1 text-sky-400 font-mono text-[10px]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span className="hidden sm:inline">{isThinking ? tr('思考中', 'Thinking') : tr('运行中', 'Running')}</span>
            </span>
          ) : turn.isAborted ? (
            <DelayedTooltip content={tr('生成已中断', 'Generation was aborted')} variant="warning" placement="top-end">
              <span className="flex items-center gap-1 text-zinc-400 font-mono text-[10px]">
                <AlertCircle className="w-3 h-3" />
                <span className="hidden sm:inline">{tr('已中断', 'Aborted')}</span>
              </span>
            </DelayedTooltip>
          ) : turn.hasRealError ? (
            <DelayedTooltip
              content={tr(
                `遇到 ${turn.realErrorCount} 项执行问题`,
                `${turn.realErrorCount} execution ${turn.realErrorCount === 1 ? 'issue' : 'issues'} encountered`
              )}
              variant="amber"
              placement="top-end"
            >
              <span className="flex items-center gap-1 text-amber-400 font-mono text-[10px]">
                <AlertTriangle className="w-3 h-3" />
                <span>({turn.realErrorCount})</span>
              </span>
            </DelayedTooltip>
          ) : null}

          {expanded ? (
            <ChevronDown className="w-3 h-3 text-zinc-400" />
          ) : (
            <ChevronRight className="w-3 h-3 text-zinc-400" />
          )}
        </div>
      </div>

      {/* Expanded Hierarchical Breakdown */}
      {expanded && (
        <div className="rounded-xl border border-[#262638] bg-[#161622]/95 overflow-hidden text-xs shadow-lg mb-2 select-text">
          <HierarchicalToolList groups={turn.groups} messageId={messageId} isLive={confirming || isEffectivelyLive} />
        </div>
      )}
    </div>
  )
}
