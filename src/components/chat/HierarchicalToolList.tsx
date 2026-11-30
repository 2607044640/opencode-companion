import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Search,
  Terminal,
  Brain,
  CheckCircle2,
  XCircle,
  Loader2,
  Check,
  Copy,
  SearchX,
  FileQuestion,
  ShieldAlert,
  AlertTriangle,
  AlertCircle,
} from 'lucide-react'
import type { WorkGroup, ExploreItem, CommandItem, ThoughtItem } from '../../utils/worked-summary'
import { formatWorkedLabel } from '../../utils/worked-summary'
import { EditRow } from './EditRow'
import { ToolCard } from './ToolCard'
import { FileViewModal } from './FileViewModal'
import { DelayedTooltip } from '../common/DelayedTooltip'
import { tr } from '../../utils/i18n'
import { toWindowsPath } from '../../utils/path-resolver'

interface HierarchicalToolListProps {
  groups: WorkGroup[]
  messageId?: string
  isLive?: boolean
}

function ExploreGroupCard({ items, isLive }: { items: ExploreItem[]; isLive?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const [selectedItem, setSelectedItem] = useState<ExploreItem | null>(null)

  // Count unique files and search items
  const uniqueFiles = new Set(
    items.filter((i) => i.kind === 'file').map((i) => i.pathOrQuery)
  ).size
  const searchCount = items.filter((i) => i.kind === 'search').length

  let summaryLabel = ''
  if (uniqueFiles > 0 && searchCount > 0) {
    summaryLabel = tr(
      `查看了 ${uniqueFiles} 个文件，进行了 ${searchCount} 次搜索`,
      `Explored ${uniqueFiles} ${uniqueFiles === 1 ? 'file' : 'files'}, ${searchCount} ${searchCount === 1 ? 'search' : 'searches'}`
    )
  } else if (uniqueFiles > 0) {
    summaryLabel = tr(
      `查看了 ${uniqueFiles} 个文件`,
      `Explored ${uniqueFiles} ${uniqueFiles === 1 ? 'file' : 'files'}`
    )
  } else {
    summaryLabel = tr(
      `搜索了 ${searchCount} 次`,
      `Searched ${searchCount} ${searchCount === 1 ? 'query' : 'queries'}`
    )
  }

  const hasRunning = (isLive ?? true) && items.some((i) => i.status === 'running' || i.status === 'pending')
  const hasWarnings = items.some((i) => i.status === 'error' || Boolean(i.warningKind))

  return (
    <>
      <div className="rounded border border-zinc-800/60 bg-zinc-900/40 overflow-hidden text-xs">
        <div
          onClick={() => setExpanded(!expanded)}
          className="flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/50 cursor-pointer select-none transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Eye className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="font-medium text-zinc-300 truncate">
              {summaryLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-2">
            {hasRunning ? (
              <Loader2 className="w-3 h-3 text-sky-400 animate-spin" />
            ) : hasWarnings ? (
              <DelayedTooltip
                content={tr('浏览提示 (如搜索未匹配或文件未找到)', 'Exploration notices (e.g. search misses or files not found)')}
                variant="warning"
                placement="top-end"
              >
                <span className="flex items-center text-sky-400">
                  <AlertTriangle className="w-3 h-3" />
                </span>
              </DelayedTooltip>
            ) : (
              <CheckCircle2 className="w-3 h-3 text-zinc-500" />
            )}
            <button className="text-zinc-500 hover:text-zinc-300">
              {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="px-3 py-2 border-t border-zinc-800/50 bg-[#090b0d]/70 space-y-1.5 font-mono text-[11px] select-text">
            {items.map((it, idx) => {
              const isClickable = Boolean(it.output || it.error || it.fullPath || it.kind === 'file')
              const winPath = it.kind === 'file' ? toWindowsPath(it.fullPath || it.pathOrQuery) : ''
              return (
                <div
                  key={`${it.partId}_${idx}`}
                  onClick={isClickable ? () => setSelectedItem(it) : undefined}
                  className={`group flex items-center gap-2 text-zinc-400 py-1 px-1.5 -mx-1.5 rounded transition-all ${
                    isClickable
                      ? 'cursor-pointer hover:bg-zinc-800/60 hover:text-zinc-200'
                      : ''
                  }`}
                  title={
                    isClickable
                      ? it.kind === 'file'
                        ? tr(`点击查看文件内容: ${winPath || it.pathOrQuery}`, `Click to view file: ${winPath || it.pathOrQuery}`)
                        : tr('点击查看搜索结果', 'Click to view results')
                      : winPath || it.pathOrQuery
                  }
                >
                  <div className="flex items-center gap-1.5 shrink-0 min-w-0 max-w-[32%] sm:max-w-[40%]">
                    {it.kind === 'file' ? (
                      <Eye className="w-3.5 h-3.5 text-blue-400/80 shrink-0 group-hover:text-blue-300 transition-colors" />
                    ) : (
                      <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0 group-hover:text-zinc-200 transition-colors" />
                    )}
                    <span
                      className={`truncate select-text transition-colors ${
                        isClickable
                          ? 'text-zinc-300 group-hover:text-cyan-300 group-hover:underline underline-offset-2'
                          : 'text-zinc-300'
                      }`}
                      title={winPath || it.fullPath || it.pathOrQuery}
                    >
                      {it.pathOrQuery}
                    </span>
                  </div>

                  {winPath ? (
                    <div className="flex-1 min-w-0 px-2 text-center select-text">
                      <span
                        className="inline-block max-w-full truncate font-mono text-[10px] text-zinc-400/90 group-hover:text-zinc-200 transition-colors"
                        title={winPath}
                      >
                        {winPath}
                      </span>
                    </div>
                  ) : (
                    <div className="flex-1" />
                  )}

                  <div className="ml-auto flex items-center gap-1.5 shrink-0 select-none">
                    {it.lineRange && (
                      <span className="text-[10px] font-mono text-cyan-400/80 group-hover:text-cyan-300 bg-cyan-950/40 px-1 py-0.2 rounded shrink-0 select-none">
                        #{it.lineRange}
                      </span>
                    )}

                    {it.warningKind === 'no_match' && (
                      <DelayedTooltip content={it.warningTooltip || tr('未找到匹配项', 'No matches found')} variant="warning" placement="top-end">
                        <span className="flex items-center text-sky-400 cursor-help">
                          <SearchX className="w-3.5 h-3.5" />
                        </span>
                      </DelayedTooltip>
                    )}
                    {it.warningKind === 'not_found' && (
                      <DelayedTooltip content={it.warningTooltip || tr('文件未找到', 'File not found')} variant="warning" placement="top-end">
                        <span className="flex items-center text-sky-400 cursor-help">
                          <FileQuestion className="w-3.5 h-3.5" />
                        </span>
                      </DelayedTooltip>
                    )}
                    {it.warningKind === 'blocked' && (
                      <DelayedTooltip content={it.warningTooltip || tr('操作受阻或权限不足', 'Action blocked or permission denied')} variant="warning" placement="top-end">
                        <span className="flex items-center text-sky-400 cursor-help">
                          <ShieldAlert className="w-3.5 h-3.5" />
                        </span>
                      </DelayedTooltip>
                    )}
                    {it.warningKind === 'warning' && (
                      <DelayedTooltip content={it.warningTooltip || tr('浏览提示', 'Exploration notice')} variant="warning" placement="top-end">
                        <span className="flex items-center text-sky-400 cursor-help">
                          <AlertCircle className="w-3.5 h-3.5" />
                        </span>
                      </DelayedTooltip>
                    )}
                    <span className="text-zinc-600 text-[9px] uppercase font-sans font-bold group-hover:text-zinc-400 transition-colors">
                      {it.tool}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {selectedItem && (
        <FileViewModal item={selectedItem} onClose={() => setSelectedItem(null)} />
      )}
    </>
  )
}

function CommandGroupCard({ items }: { items: CommandItem[] }) {
  const [expanded, setExpanded] = useState(false)
  const [copiedCmdId, setCopiedCmdId] = useState<string | null>(null)
  const [copiedOutId, setCopiedOutId] = useState<string | null>(null)

  const hasRunning = items.some((c) => c.status === 'running' || c.status === 'pending')
  const errorCount = items.filter((c) => c.status === 'error' && !c.warningKind).length
  const warningCount = items.filter((c) => c.status === 'error' && Boolean(c.warningKind)).length
  const hasRealError = errorCount > 0
  const hasGuardrailWarning = warningCount > 0

  const handleCopyCommand = (id: string, text?: string) => {
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopiedCmdId(id)
    setTimeout(() => setCopiedCmdId(null), 1000)
  }

  const handleCopyOutput = (id: string, text?: string) => {
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopiedOutId(id)
    setTimeout(() => setCopiedOutId(null), 1000)
  }

  return (
    <div className="rounded border border-zinc-800/60 bg-zinc-900/40 overflow-hidden text-xs">
      <div
        onClick={() => setExpanded(!expanded)}
        className="flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/50 cursor-pointer select-none transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Terminal className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="font-medium text-zinc-300 truncate font-mono text-[11px]" title={items.length === 1 ? items[0].command : undefined}>
            {items.length === 1 ? tr(`运行了 ${items[0].command}`, `Ran ${items[0].command}`) : tr(`运行了 ${items.length} 条命令`, `Ran ${items.length} commands`)}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 ml-2">
          {hasRunning ? (
            <Loader2 className="w-3 h-3 text-sky-400 animate-spin" />
          ) : hasRealError ? (
            <DelayedTooltip
              content={tr(`${errorCount} 条命令执行失败`, `${errorCount} ${errorCount === 1 ? 'command' : 'commands'} failed`)}
              variant="error"
              placement="top-end"
            >
              <span className="flex items-center gap-0.5 text-rose-400 font-mono text-[10px]">
                <XCircle className="w-3 h-3" />
                {errorCount > 1 && <span>({errorCount})</span>}
              </span>
            </DelayedTooltip>
          ) : hasGuardrailWarning ? (
            <DelayedTooltip
              content={tr(
                `安全规则自动拦截了 ${warningCount} 次命令调用（按警告处理）`,
                `${warningCount} ${warningCount === 1 ? 'command' : 'commands'} intercepted by guardrail (treated as warning)`
              )}
              variant="amber"
              placement="top-end"
            >
              <span className="flex items-center gap-0.5 text-amber-400 font-mono text-[10px]">
                <AlertTriangle className="w-3 h-3" />
                <span>({warningCount})</span>
              </span>
            </DelayedTooltip>
          ) : (
            <CheckCircle2 className="w-3 h-3 text-zinc-500" />
          )}
          <button className="text-zinc-500 hover:text-zinc-300">
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-2 border-t border-zinc-800/50 bg-[#090b0d]/70 space-y-2 font-mono text-[11px] select-text cursor-text">
          {items.map((cmd) => {
            const isGuardWarning = cmd.status === 'error' && Boolean(cmd.warningKind)
            const isRealCmdError = cmd.status === 'error' && !isGuardWarning
            return (
            <div
              key={cmd.partId}
              className={`rounded p-2.5 border ${
                isRealCmdError
                  ? 'border-rose-900/60 bg-rose-950/20'
                  : isGuardWarning
                    ? 'border-amber-700/50 bg-amber-950/20'
                    : 'bg-zinc-950 border-zinc-800/40'
              }`}
            >
              {/* Command Row: Full Command + Copy Command Button */}
              <div className="flex items-start justify-between gap-2 text-zinc-300">
                <div className="flex items-start gap-1.5 min-w-0 flex-1 leading-relaxed">
                  {isRealCmdError ? (
                    <DelayedTooltip content={cmd.error || tr('命令执行失败', 'Command execution failed')} variant="error" placement="top-end">
                      <span className="flex items-center text-rose-400 shrink-0 mt-0.5 cursor-help">
                        <XCircle className="w-3.5 h-3.5" />
                      </span>
                    </DelayedTooltip>
                  ) : isGuardWarning ? (
                    <DelayedTooltip content={cmd.warningTooltip || tr('安全护栏已拦截', 'Intercepted by guardrail')} variant="amber" placement="top-end">
                      <span className="flex items-center text-amber-400 shrink-0 mt-0.5 cursor-help">
                        <AlertTriangle className="w-3.5 h-3.5" />
                      </span>
                    </DelayedTooltip>
                  ) : (
                    <span className="text-emerald-400 shrink-0 select-none font-bold">$</span>
                  )}
                  <span className="select-text break-all whitespace-pre-wrap" title={cmd.command}>
                    {cmd.command}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCopyCommand(cmd.partId, cmd.command)
                  }}
                  className="flex items-center gap-1 px-1.5 py-0.5 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 rounded transition-colors shrink-0"
                  title={tr('复制命令 (Copy command)', 'Copy command', 'Befehl kopieren')}
                >
                  {copiedCmdId === cmd.partId ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span className="text-[10px] text-emerald-400 font-sans">{tr('已复制', 'Copied', 'Kopiert')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 shrink-0" />
                      <span className="text-[10px] font-sans text-zinc-400">{tr('复制命令', 'Copy command', 'Befehl kopieren')}</span>
                    </>
                  )}
                </button>
              </div>

              {/* Output Block: Separate Header with Copy Output Button */}
              {cmd.outputPreview && (
                <div className="mt-2 pt-1.5 border-t border-zinc-800/50">
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-[9px] uppercase font-sans font-bold select-none ${
                        isRealCmdError
                          ? 'text-rose-400'
                          : isGuardWarning
                            ? 'text-amber-400'
                            : 'text-zinc-500'
                      }`}
                    >
                      {isRealCmdError
                        ? tr('错误输出:', 'Error Output:')
                        : isGuardWarning
                          ? tr('拦截警告:', 'Guardrail Warning:')
                          : tr('输出:', 'Output:')}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleCopyOutput(cmd.partId, cmd.outputPreview)
                      }}
                      className="flex items-center gap-1 px-1.5 py-0.5 text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 rounded transition-colors"
                      title={tr('复制输出 (Copy output)', 'Copy output', 'Ausgabe kopieren')}
                    >
                      {copiedOutId === cmd.partId ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span className="text-[10px] text-emerald-400 font-sans">{tr('已复制', 'Copied', 'Kopiert')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 shrink-0" />
                          <span className="text-[10px] font-sans">{tr('复制输出', 'Copy output', 'Ausgabe kopieren')}</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className={`text-[10px] whitespace-pre-wrap break-all max-h-40 overflow-y-auto p-2 rounded border select-text cursor-text ${
                    isRealCmdError
                      ? 'text-rose-300 bg-rose-950/30 border-rose-900/40'
                      : isGuardWarning
                        ? 'text-amber-200/90 bg-amber-950/25 border-amber-800/40'
                        : 'text-zinc-400 bg-black/50 border-zinc-900'
                  }`}>
                    {cmd.outputPreview}
                  </pre>
                </div>
              )}
            </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ThoughtGroupCard({
  items,
  durationMs,
  isLive,
}: {
  items: ThoughtItem[]
  durationMs: number
  isLive?: boolean
}) {
  const [expanded, setExpanded] = useState(false)

  const durationStr = durationMs > 0 ? formatWorkedLabel(durationMs, false).replace('Worked for ', '') : ''
  const title = durationStr ? tr(`思考过程 (${durationStr})`, `Thought for ${durationStr}`) : tr('思考过程', 'Thought')
  const hasText = items.some((th) => th.text.trim().length > 0)

  return (
    <div className="rounded border border-zinc-800/60 bg-zinc-900/40 overflow-hidden text-xs">
      <div
        onClick={() => setExpanded(!expanded)}
        className="flex items-center justify-between px-2.5 py-1.5 hover:bg-zinc-800/50 cursor-pointer select-none transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Brain className={`w-3.5 h-3.5 ${isLive ? 'text-sky-400 animate-pulse' : 'text-zinc-400'} shrink-0`} />
          <span className="font-medium text-zinc-300 truncate">
            {title}
          </span>
        </div>

        <button className="text-zinc-500 hover:text-zinc-300">
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="p-3 border-t border-zinc-800/50 bg-[#090b0d]/70 text-zinc-300 font-mono text-[11px] leading-relaxed whitespace-pre-wrap max-h-80 overflow-y-auto select-text cursor-text">
          {hasText
            ? items.map((th) => th.text).filter(Boolean).join('\n\n')
            : <span className="text-zinc-500 italic">{tr('(思考中断或为空)', '(Thinking interrupted or empty)')}</span>}
        </div>
      )}
    </div>
  )
}

export function HierarchicalToolList({ groups, messageId, isLive }: HierarchicalToolListProps) {
  return (
    <div className="p-2 space-y-1.5 bg-[#0c0e11]/80">
      {groups.map((group, idx) => {
        if (group.kind === 'explore') {
          return <ExploreGroupCard key={`explore_${idx}`} items={group.items} isLive={isLive} />
        }
        if (group.kind === 'edit') {
          return <EditRow key={group.item.partId} item={group.item} messageId={messageId} />
        }
        if (group.kind === 'command') {
          return <CommandGroupCard key={`cmd_${idx}`} items={group.items} />
        }
        if (group.kind === 'thought') {
          return (
            <ThoughtGroupCard
              key={`th_${idx}`}
              items={group.items}
              durationMs={group.durationMs}
              isLive={isLive}
            />
          )
        }
        if (group.kind === 'other') {
          return (
            <div key={`other_${idx}`} className="space-y-1">
              {group.items.map((ot) => (
                <ToolCard key={ot.partId} part={ot.rawPart} isLive={isLive} />
              ))}
            </div>
          )
        }
        return null
      })}
    </div>
  )
}
