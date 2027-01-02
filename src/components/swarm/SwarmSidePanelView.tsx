import { useMemo, useState } from 'react'
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  FolderGit2,
  Image as ImageIcon,
  Loader2,
  Network,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react'
import type { ProviderInfo } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import { swarmApi } from '../../services/swarmApi'
import {
  computeSwarmProgress,
  formatRelativeSwarmTime,
  type SwarmListItem,
  type SwarmMember,
  type SwarmScreenshotItem,
  type SwarmStateSnapshot,
  type SwarmWorkspaceMode,
} from '../../utils/swarm-helpers'
import { SwarmBoardTab } from './SwarmBoardTab'
import { SwarmRosterTab } from './SwarmRosterTab'
import { SwarmGraphTab } from './SwarmGraphTab'
import { ModalPortal } from '../common/ModalPortal'

export type SwarmSubTab = 'overview' | 'board' | 'members' | 'graph'

export interface SwarmSidePanelViewProps {
  swarmState: SwarmStateSnapshot | null
  swarmList: SwarmListItem[]
  selectedSwarmId: string | null
  onSelectSwarmId: (swarmId: string | null) => void
  effectiveMembers: SwarmMember[]
  workingCount: number
  activeCount: number
  loading: boolean
  error: string | null
  providers: ProviderInfo[]
  activeSessionId: string | null
  onRefresh: () => Promise<void>
  onStartSwarm: (params: { title?: string; initialBrief?: string }) => Promise<unknown>
  onPostBoard: (text: string, channel?: string) => Promise<unknown>
  onAddWorker: (params: {
    name: string
    brief: string
    model?: string
    workspace?: SwarmWorkspaceMode
  }) => Promise<unknown>
  onSwitchModel: (name: string, model: string) => Promise<void>
  onStopWorker: (name: string) => Promise<void>
  onKillWorker: (name: string) => Promise<void>
  onNudgeWorker: (name: string) => Promise<void>
  onInspectWorker: (member: SwarmMember) => void
  onInsertSlashSwarm?: () => void
  openSideTabIds?: string[]
  onJumpToMainSession?: (sessionId: string) => void
}

export function SwarmSidePanelView({
  swarmState,
  swarmList,
  selectedSwarmId,
  onSelectSwarmId,
  effectiveMembers,
  workingCount,
  activeCount,
  loading,
  error,
  providers,
  activeSessionId,
  onRefresh,
  onStartSwarm,
  onPostBoard,
  onAddWorker,
  onSwitchModel,
  onStopWorker,
  onKillWorker,
  onNudgeWorker,
  onInspectWorker,
  onInsertSlashSwarm,
  openSideTabIds,
  onJumpToMainSession,
}: SwarmSidePanelViewProps) {
  const { tr } = useI18n()
  const [subTab, setSubTab] = useState<SwarmSubTab>('overview')
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null)
  const [tasksExpanded, setTasksExpanded] = useState(false)
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null)
  const [showRetired, setShowRetired] = useState(false)
  const [zoomedShot, setZoomedShot] = useState<SwarmScreenshotItem | null>(null)

  const [launchTitle, setLaunchTitle] = useState('')
  const [launchGoal, setLaunchGoal] = useState('')
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)

  const isFound = Boolean(swarmState?.found && swarmState.swarm)
  const board = useMemo(() => swarmState?.board || [], [swarmState?.board])
  const plan = swarmState?.plan || null
  const screenshots = swarmState?.screenshots || []
  const title = plan?.goal?.title || swarmState?.members?.title || 'OpenCode Swarm'
  const openSideTabSet = useMemo(() => new Set(openSideTabIds || []), [openSideTabIds])

  const progress = useMemo(
    () => computeSwarmProgress(effectiveMembers, board, plan),
    [effectiveMembers, board, plan],
  )

  const sortedTeam = useMemo(() => {
    const live = effectiveMembers.filter((m) => !m.killed)
    const retired = effectiveMembers.filter((m) => m.killed)
    live.sort((a, b) => {
      const aCoord = a.role === 'coordinator' || a.name === 'coordinator' ? 0 : 1
      const bCoord = b.role === 'coordinator' || b.name === 'coordinator' ? 0 : 1
      if (aCoord !== bCoord) return aCoord - bCoord
      return a.name.localeCompare(b.name)
    })
    return { live, retired }
  }, [effectiveMembers])

  const owningCoordinatorId =
    swarmState?.swarm?.coordinator_session_id ||
    sortedTeam.live.find((m) => m.role === 'coordinator' || m.name === 'coordinator')?.session_id ||
    ''
  const isViewingOtherSwarm = Boolean(owningCoordinatorId && activeSessionId !== owningCoordinatorId)

  const latestPostByAgent = useMemo(() => {
    const map = new Map<string, string>()
    for (let i = board.length - 1; i >= 0; i--) {
      const msg = board[i]
      if (msg.agent && !map.has(msg.agent)) {
        map.set(msg.agent, msg.text.replace(/\s+/g, ' ').trim())
      }
    }
    return map
  }, [board])

  const memberBriefPreview = (member: SwarmMember): string => {
    const planTask = plan?.tasks?.[member.name]
    if (planTask) return planTask
    const boardPreview = latestPostByAgent.get(member.name)
    if (boardPreview) return boardPreview
    if (member.role === 'coordinator' || member.name === 'coordinator') {
      return plan?.goal?.line || tr('协调任务拆解、审查结果并汇总给用户', 'Coordinating workers, reviewing board results, reporting to user')
    }
    return tr('等待任务简报或留言板更新', 'Standing by on board')
  }

  const handleJumpToSeq = (seq: number) => {
    setHighlightedSeq(seq)
    setSubTab('board')
  }

  const handleLaunchSwarm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (launching) return
    setLaunchError(null)
    setLaunching(true)
    try {
      await onStartSwarm({
        title: launchTitle.trim() || undefined,
        initialBrief: launchGoal.trim() || undefined,
      })
      setLaunchTitle('')
      setLaunchGoal('')
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : String(err))
    } finally {
      setLaunching(false)
    }
  }

  if (!isFound) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-[#111219] flex flex-col gap-4 select-text">
        <div className="rounded-xl bg-[#151722] border border-[#242838] p-4 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 shrink-0">
                <Network className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  {tr('当前对话暂无 Swarm', 'No swarm in this conversation')}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  {tr(
                    '在主输入框输入 `/swarm <任务>`（与 Antigravity 相同）即可自动拆解并行团队，或在下方直接启动。',
                    'Run `/swarm <task>` in the main chat composer (matching Antigravity), or launch one below.',
                  )}
                </p>
              </div>
            </div>
            {swarmList.length > 0 && (
              <select
                value={selectedSwarmId || ''}
                onChange={(e) => onSelectSwarmId(e.target.value || null)}
                className="px-2 py-1 rounded-lg bg-[#0d0f16] border border-[#262b3d] text-[11px] text-zinc-200 max-w-[140px]"
              >
                <option value="">{tr('选择历史 Swarm', 'Select Swarm')}</option>
                {swarmList.map((item) => (
                  <option key={item.swarmId} value={item.swarmId}>
                    {item.title} ({item.workingCount}/{item.activeCount})
                  </option>
                ))}
              </select>
            )}
          </div>

          {onInsertSlashSwarm && (
            <button
              type="button"
              onClick={onInsertSlashSwarm}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/45 text-violet-100 text-xs font-medium cursor-pointer transition-colors"
            >
              <Terminal className="w-3.5 h-3.5 text-violet-300" />
              <span>{tr('在主输入框预填 /swarm 命令', 'Type /swarm in main composer')}</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => void handleLaunchSwarm(e)}
          className="rounded-xl bg-[#141720] border border-[#232736] p-3.5 flex flex-col gap-3"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Rocket className="w-3.5 h-3.5 text-sky-400" />
            <span>{tr('直接初始化 Swarm 面板', 'Initialize Swarm Directly')}</span>
          </div>

          <input
            type="text"
            value={launchTitle}
            onChange={(e) => setLaunchTitle(e.target.value)}
            placeholder={tr('Swarm 标题（可选）', 'Swarm title (optional)')}
            className="px-2.5 py-1.5 rounded-lg bg-[#0d0f16] border border-[#252a3a] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-sky-500/50"
          />

          <textarea
            rows={3}
            value={launchGoal}
            onChange={(e) => setLaunchGoal(e.target.value)}
            placeholder={tr(
              '可选：输入初始协同目标（提交后立即唤醒 Coordinator 拆解派发）…',
              'Optional initial brief (wakes Coordinator immediately)…',
            )}
            className="px-2.5 py-1.5 rounded-lg bg-[#0d0f16] border border-[#252a3a] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-sky-500/50 resize-none"
          />

          {(launchError || error) && (
            <div className="text-[11px] text-rose-400">{launchError || error}</div>
          )}

          <button
            type="submit"
            disabled={launching || !activeSessionId || activeSessionId === '__draft__'}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-medium cursor-pointer"
          >
            {launching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
            <span>
              {!activeSessionId || activeSessionId === '__draft__'
                ? tr('请先开始或选择会话', 'Start a conversation first')
                : launching
                  ? tr('正在初始化…', 'Starting…')
                  : tr('启动 Swarm', 'Start Swarm')}
            </span>
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#111219] select-text">
      {/* Figure 2 Header: Swarm Title + Live Dot */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-zinc-100 truncate" title={title}>
            {title}
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
              workingCount > 0 ? 'text-emerald-300' : 'text-emerald-400/90'
            }`}
            title={`${workingCount} working · ${Math.max(0, activeCount - workingCount)} waiting`}
          >
            <span
              className={`w-2 h-2 rounded-full bg-emerald-400 ${
                workingCount > 0 ? 'animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.7)]' : ''
              }`}
            />
            <span>Live</span>
          </span>

          {swarmList.length > 1 && (
            <select
              value={selectedSwarmId || swarmState?.swarm?.swarm_id || ''}
              onChange={(e) => onSelectSwarmId(e.target.value || null)}
              className="px-1.5 py-0.5 rounded bg-[#161924] border border-[#262b3d] text-[10px] text-zinc-300 max-w-[115px]"
              title={tr('切换 Swarm 实例', 'Switch active swarm')}
            >
              <option value="">{tr('当前会话', 'Current')}</option>
              {swarmList.map((item) => (
                <option key={item.swarmId} value={item.swarmId}>
                  {item.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void onRefresh()}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#1a1d28] cursor-pointer"
            title={tr('刷新 Swarm 状态', 'Refresh Swarm State')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Owning Main Conversation Quick Jump Banner (when viewing another/historical Swarm) */}
      {owningCoordinatorId && onJumpToMainSession && isViewingOtherSwarm && (
        <div className="mx-3.5 mb-2 px-2.5 py-1.5 rounded-lg bg-amber-950/25 border border-amber-500/30 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-amber-200/90 truncate font-mono" title={owningCoordinatorId}>
            {tr('所属主对话：', 'Main chat: ')}
            {owningCoordinatorId.slice(0, 16)}…
          </span>
          <button
            type="button"
            onClick={() => onJumpToMainSession(owningCoordinatorId)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-100 text-[10px] font-medium cursor-pointer shrink-0 transition-colors"
            title={tr('在左侧主窗格打开此 Swarm 的主对话', 'Switch left main pane to owning main conversation')}
          >
            <ExternalLink className="w-2.5 h-2.5" />
            <span>{tr('跳到所属主对话', 'Jump to Main')}</span>
          </button>
        </div>
      )}

      {/* Figure 2 Underline Sub-Tabs: Overview | Board N | Members M | Graph */}
      <div className="px-4 border-b border-[#202432] flex items-center gap-5 shrink-0">
        <button
          type="button"
          onClick={() => setSubTab('overview')}
          className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
            subTab === 'overview'
              ? 'border-zinc-200 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Overview
        </button>

        <button
          type="button"
          onClick={() => setSubTab('board')}
          className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
            subTab === 'board'
              ? 'border-zinc-200 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span>Board</span>
          <span className="text-[11px] font-mono text-zinc-400">{board.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('members')}
          className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
            subTab === 'members'
              ? 'border-zinc-200 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span>Members</span>
          <span className="text-[11px] font-mono text-zinc-400">{effectiveMembers.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('graph')}
          className={`py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
            subTab === 'graph'
              ? 'border-zinc-200 text-zinc-100'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Graph
        </button>
      </div>

      {/* Sub-Tab Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-4">
        {error && (
          <div className="px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-800/50 text-xs text-rose-200">
            {error}
          </div>
        )}

        {subTab === 'overview' && (
          <>
            {/* Figure 2 Task Completion Summary Banner */}
            <div className="rounded-xl bg-[#161923] border border-[#242838] overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => setTasksExpanded((p) => !p)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#1a1e2a] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-5 h-5 rounded-full bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  </span>
                  <span className="text-xs text-zinc-200 truncate">
                    <strong className="font-semibold text-white">{progress.doneCount}</strong> of{' '}
                    <strong className="font-semibold text-white">{progress.totalCount}</strong>{' '}
                    {tr('项任务已完成', 'tasks done')}
                  </span>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                    tasksExpanded ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {tasksExpanded && (
                <div className="px-3.5 pb-3 pt-1 border-t border-[#222635] space-y-2 text-xs">
                  {plan?.goal?.line && <p className="text-zinc-400 leading-relaxed">{plan.goal.line}</p>}
                  {Object.entries(plan?.tasks || {}).map(([mName, summary]) => (
                    <div key={mName} className="flex items-start gap-2 text-[11px]">
                      <span
                        className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                          progress.doneMemberNames.includes(mName) ? 'bg-emerald-400' : 'bg-sky-400'
                        }`}
                      />
                      <span className="font-mono text-zinc-200 shrink-0">@{mName}</span>
                      <span className="text-zinc-400">{summary}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Figure 2 Threads Section */}
            {progress.threads.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-xs font-medium text-zinc-400 px-0.5">Threads</div>
                {progress.threads.map((thread) => {
                  const pct = thread.total > 0 ? Math.round((thread.done / thread.total) * 100) : 0
                  const isExp = expandedThreadId === thread.id
                  return (
                    <div
                      key={thread.id}
                      className="rounded-xl bg-[#151722] border border-[#232736] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedThreadId(isExp ? null : thread.id)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#191c29] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              thread.isDone ? 'bg-emerald-400' : 'bg-sky-400 animate-pulse'
                            }`}
                          />
                          <span className="text-xs font-semibold text-zinc-100 truncate">
                            {thread.title}
                          </span>
                          <span className="text-[11px] text-zinc-400 shrink-0">
                            {thread.isDone ? 'Done' : 'Active'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="w-14 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                thread.isDone ? 'bg-emerald-500' : 'bg-sky-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono text-zinc-400 tabular-nums">
                            {thread.done}/{thread.total}
                          </span>
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-zinc-500 transition-transform ${
                              isExp ? 'rotate-90' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {isExp && (
                        <div className="px-3.5 pb-3 pt-1.5 border-t border-[#202432] flex flex-col gap-1.5">
                          {thread.goal && (
                            <div className="text-[11px] text-zinc-400">{thread.goal}</div>
                          )}
                          {thread.taskNames.map((tName) => {
                            const m = effectiveMembers.find((item) => item.name === tName)
                            return (
                              <div
                                key={tName}
                                className="flex items-center justify-between gap-2 text-[11px] py-1 px-2 rounded-lg bg-[#10121a]"
                              >
                                <span className="font-mono text-zinc-200 truncate">
                                  @{tName} {plan?.tasks?.[tName] ? `· ${plan.tasks[tName]}` : ''}
                                </span>
                                {m && (
                                  <button
                                    type="button"
                                    onClick={() => onInspectWorker(m)}
                                    className="text-sky-300 hover:text-sky-200 shrink-0 cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Figure 2 The Team Section */}
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-zinc-400 px-0.5">The team</div>
              {sortedTeam.live.map((member) => {
                const isCoord = member.role === 'coordinator' || member.name === 'coordinator'
                const isVerifier = member.name.includes('verifier') || member.name.includes('review')
                const modelBadge = (member.applied_model || member.desired_model || member.model || '')
                  .split('/')
                  .pop()
                const preview = memberBriefPreview(member)
                const isTabOpen = !isCoord && openSideTabSet.has(member.session_id)

                return (
                  <button
                    key={member.name}
                    type="button"
                    onClick={() => {
                      if (isCoord && onJumpToMainSession && member.session_id) {
                        onJumpToMainSession(member.session_id)
                        return
                      }
                      onInspectWorker(member)
                    }}
                    className={`w-full text-left p-3 rounded-xl bg-[#151722] hover:bg-[#191d2b] border transition-all flex items-center gap-3 cursor-pointer group ${
                      isTabOpen
                        ? 'border-sky-500/40 hover:border-sky-400/60'
                        : 'border-[#232736] hover:border-violet-500/40'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 relative ${
                        isCoord
                          ? 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                          : isVerifier
                            ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                            : 'bg-violet-500/10 border-violet-500/35 text-violet-300'
                      }`}
                    >
                      {isCoord ? (
                        <Bot className="w-5 h-5" />
                      ) : isVerifier ? (
                        <ShieldCheck className="w-5 h-5" />
                      ) : (
                        <Network className="w-5 h-5" />
                      )}
                      {member.state === 'working' && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#151722] animate-pulse" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-zinc-100 truncate">
                            {isCoord ? 'Coordinator' : `@${member.name}`}
                          </span>
                          {isCoord && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-500/15 border border-amber-500/35 text-[9px] font-medium text-amber-200 shrink-0">
                              {tr('主对话', 'Main')}
                            </span>
                          )}
                          {isTabOpen && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-500/15 border border-sky-500/35 text-[9px] font-medium text-sky-300 shrink-0">
                              {tr('已打开', 'Open')}
                            </span>
                          )}
                          {modelBadge && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-[#1d2130] text-[10px] font-mono text-zinc-300 shrink-0 max-w-[125px] truncate">
                              <Cpu className="w-2.5 h-2.5 text-zinc-500 shrink-0" />
                              <span className="truncate">{modelBadge}</span>
                            </span>
                          )}
                          {member.workspace_mode !== 'inherit' && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-indigo-500/15 text-[9px] font-mono text-indigo-300 shrink-0">
                              <FolderGit2 className="w-2.5 h-2.5" />
                              {member.workspace_mode}
                            </span>
                          )}
                        </div>
                        <ExternalLink className="w-3 h-3 text-zinc-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div className="text-xs text-zinc-400 truncate mt-0.5" title={preview}>
                        {preview}
                      </div>
                    </div>
                  </button>
                )
              })}

              {sortedTeam.retired.length > 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowRetired((p) => !p)}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronRight className={`w-3 h-3 transition-transform ${showRetired ? 'rotate-90' : ''}`} />
                    <span>{tr(`已退出成员 (${sortedTeam.retired.length})`, `Retired (${sortedTeam.retired.length})`)}</span>
                  </button>
                  {showRetired && (
                    <div className="mt-1.5 space-y-1.5">
                      {sortedTeam.retired.map((m) => (
                        <button
                          key={m.name}
                          type="button"
                          onClick={() => onInspectWorker(m)}
                          className="w-full text-left px-3 py-2 rounded-lg bg-[#12141c] border border-[#202432] text-xs text-zinc-500 hover:text-zinc-300 flex items-center justify-between cursor-pointer"
                        >
                          <span className="font-mono">@{m.name}</span>
                          <span className="text-[10px]">killed</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Screenshot Timeline */}
            {screenshots.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400 px-0.5">
                  <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                  <span>{tr(`截图 (${screenshots.length})`, `Screenshots (${screenshots.length})`)}</span>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {screenshots.map((shot) => (
                    <div
                      key={`${shot.seq}-${shot.path}`}
                      className="w-44 shrink-0 rounded-xl bg-[#151722] border border-[#242838] overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => setZoomedShot(shot)}
                        className="h-24 w-full bg-[#0c0e14] overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={swarmApi.getScreenshotUrl(shot.path)}
                          alt={shot.caption}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      </button>
                      <div className="p-2 text-[10px] space-y-0.5">
                        <div className="flex items-center justify-between text-zinc-400 font-mono">
                          <span className="text-sky-300">@{shot.agent}</span>
                          <button
                            type="button"
                            onClick={() => handleJumpToSeq(shot.seq)}
                            className="hover:text-white cursor-pointer"
                          >
                            #{shot.seq} · {formatRelativeSwarmTime(shot.time)}
                          </button>
                        </div>
                        <div className="text-zinc-200 line-clamp-2">{shot.caption || shot.path}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {subTab === 'board' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <SwarmBoardTab
              board={board}
              members={effectiveMembers}
              highlightedSeq={highlightedSeq}
              onSelectSeq={setHighlightedSeq}
              onPostBoard={(text, ch) => onPostBoard(text, ch)}
            />
          </div>
        )}

        {subTab === 'members' && (
          <SwarmRosterTab
            members={effectiveMembers}
            providers={providers}
            openSideTabIds={openSideTabIds}
            onJumpToMainSession={onJumpToMainSession}
            onInspectWorker={onInspectWorker}
            onAddWorker={onAddWorker}
            onSwitchModel={onSwitchModel}
            onNudgeWorker={onNudgeWorker}
            onStopWorker={onStopWorker}
            onKillWorker={onKillWorker}
          />
        )}

        {subTab === 'graph' && (
          <div className="flex-1 min-h-0 flex flex-col">
            <SwarmGraphTab
              members={effectiveMembers}
              board={board}
              onInspectWorker={onInspectWorker}
              onJumpToBoardSeq={handleJumpToSeq}
            />
          </div>
        )}
      </div>

      {/* Screenshot Lightbox */}
      {zoomedShot && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
            onClick={() => setZoomedShot(null)}
          >
            <div
              className="max-w-5xl w-full max-h-[90vh] rounded-2xl bg-[#13151d] border border-[#2d3346] overflow-hidden flex flex-col shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-2.5 border-b border-[#242938] flex items-center justify-between gap-3">
                <div className="text-xs text-zinc-200 truncate">
                  <span className="font-mono text-sky-300 mr-2">
                    #{zoomedShot.seq} @{zoomedShot.agent}
                  </span>
                  <span>{zoomedShot.caption}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setZoomedShot(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-auto p-4 flex items-center justify-center bg-[#0b0d12]">
                <img
                  src={swarmApi.getScreenshotUrl(zoomedShot.path)}
                  alt={zoomedShot.caption}
                  className="max-w-full max-h-[75vh] object-contain rounded-lg"
                />
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  )
}
