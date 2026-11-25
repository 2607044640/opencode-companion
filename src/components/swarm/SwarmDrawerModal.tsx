import { useEffect, useState } from 'react'
import {
  Layers,
  MessageSquareText,
  Network,
  RefreshCw,
  Rocket,
  Users,
  X,
} from 'lucide-react'
import type { ProviderInfo } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import type {
  SwarmListItem,
  SwarmMember,
  SwarmStateSnapshot,
  SwarmWorkspaceMode,
} from '../../utils/swarm-helpers'
import { SwarmOverviewTab } from './SwarmOverviewTab'
import { SwarmBoardTab } from './SwarmBoardTab'
import { SwarmRosterTab } from './SwarmRosterTab'

export type SwarmDrawerTab = 'overview' | 'board' | 'roster'

export interface SwarmDrawerModalProps {
  isOpen: boolean
  onClose: () => void
  activeSessionId: string | null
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
}

export function SwarmDrawerModal({
  isOpen,
  onClose,
  activeSessionId,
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
  onRefresh,
  onStartSwarm,
  onPostBoard,
  onAddWorker,
  onSwitchModel,
  onStopWorker,
  onKillWorker,
  onNudgeWorker,
  onInspectWorker,
}: SwarmDrawerModalProps) {
  const { tr } = useI18n()
  const [activeTab, setActiveTab] = useState<SwarmDrawerTab>('overview')
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null)
  const [launchTitle, setLaunchTitle] = useState('')
  const [launchGoal, setLaunchGoal] = useState('')
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const isFound = Boolean(swarmState?.found && swarmState.swarm)
  const board = swarmState?.board || []
  const screenshots = swarmState?.screenshots || []
  const title = swarmState?.members?.title || 'OpenCode Swarm'

  const handleJumpToSeq = (seq: number) => {
    setHighlightedSeq(seq)
    setActiveTab('board')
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[86vh] rounded-2xl bg-[#0d0f14] border border-[#2d323e] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#212533] bg-[#12151d] flex items-center justify-between gap-3 shrink-0 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-300">
              <Network className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-zinc-100 truncate">
                  {isFound ? title : tr('Antigravity Swarm 蜂群面板', 'Antigravity Swarm Mode')}
                </h2>
                {isFound && (
                  <span className="px-2 py-0.5 rounded-full bg-[#1a1f2b] border border-[#2a3142] text-[10px] font-mono text-zinc-300">
                    {workingCount} working · {Math.max(0, activeCount - workingCount)} waiting · #{board.length}
                  </span>
                )}
              </div>
              {swarmState?.swarm?.directory && (
                <div className="text-[11px] text-zinc-500 font-mono truncate max-w-md">
                  {swarmState.swarm.directory}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {swarmList.length > 0 && (
              <select
                value={selectedSwarmId || swarmState?.swarm?.swarm_id || ''}
                onChange={(e) => onSelectSwarmId(e.target.value || null)}
                className="px-2.5 py-1 rounded-lg bg-[#0d0f15] border border-[#252a3a] text-xs text-zinc-200 max-w-[200px]"
                title={tr('切换 Swarm 实例', 'Switch active swarm')}
              >
                <option value="">{tr('当前会话 Swarm', 'Current Session Swarm')}</option>
                {swarmList.map((item) => (
                  <option key={item.swarmId} value={item.swarmId}>
                    {item.title} ({item.workingCount}/{item.activeCount})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => void onRefresh()}
              className="p-1.5 rounded-lg bg-[#181c26] hover:bg-[#222838] border border-[#282f40] text-zinc-300 cursor-pointer"
              title={tr('刷新 Swarm 状态', 'Refresh Swarm State')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1e2230] cursor-pointer"
              title={tr('关闭 (Esc)', 'Close (Esc)')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        {isFound && (
          <div className="px-4 py-2 border-b border-[#1e222f] bg-[#10131b] flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'overview'
                  ? 'bg-sky-600/20 text-sky-200 border border-sky-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#171b26] border border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{tr('总览 Overview', 'Overview')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('board')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'board'
                  ? 'bg-sky-600/20 text-sky-200 border border-sky-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#171b26] border border-transparent'
              }`}
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              <span>{tr(`留言板 Board (#${board.length})`, `Board (#${board.length})`)}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('roster')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                activeTab === 'roster'
                  ? 'bg-sky-600/20 text-sky-200 border border-sky-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#171b26] border border-transparent'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>{tr(`花名册 Roster (${effectiveMembers.length})`, `Roster (${effectiveMembers.length})`)}</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col">
          {error && (
            <div className="mb-3 px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-800/50 text-xs text-rose-200">
              {error}
            </div>
          )}

          {!isFound ? (
            <div className="flex-1 flex items-center justify-center">
              <form
                onSubmit={(e) => void handleLaunchSwarm(e)}
                className="w-full max-w-lg p-6 rounded-2xl bg-[#131620] border border-[#262c3d] flex flex-col gap-4"
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-300">
                    <Rocket className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {tr('为当前会话启动 Swarm 协作模式', 'Launch Swarm Mode for Current Session')}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        '协调器 + 命名 Worker + 共享留言板 + 非阻塞唤醒 + 右侧边栏实时透视。也可直接在对话中让 AI 调用 swarm 工具开启。',
                        'Coordinator + named workers + shared #seq board + non-blocking wakeups + live Right Side Panel inspection.',
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-zinc-400">{tr('Swarm 名称 (可选)', 'Swarm Title (optional)')}</label>
                  <input
                    type="text"
                    value={launchTitle}
                    onChange={(e) => setLaunchTitle(e.target.value)}
                    placeholder="e.g. Refactor & Test Swarm"
                    className="px-3 py-2 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-zinc-400">
                    {tr('初始协同目标 (可选；填写后立即唤醒 Coordinator 拆解派发)', 'Initial Goal Brief (optional; wakes Coordinator immediately)')}
                  </label>
                  <textarea
                    rows={3}
                    value={launchGoal}
                    onChange={(e) => setLaunchGoal(e.target.value)}
                    placeholder={tr(
                      '例如：让 researcher 调研问题，worker-1 修复代码，verifier 跑测试，汇总后汇报给我。',
                      'e.g. Have researcher investigate, coder patch, and verifier run tests.',
                    )}
                    className="px-3 py-2 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
                  />
                </div>

                {launchError && <div className="text-xs text-rose-400">{launchError}</div>}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-500 font-mono">
                    {activeSessionId && activeSessionId !== '__draft__'
                      ? activeSessionId
                      : tr('请先选择或创建对话会话', 'Select or start a session first')}
                  </span>
                  <button
                    type="submit"
                    disabled={launching || !activeSessionId || activeSessionId === '__draft__'}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer transition-colors"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>{launching ? tr('启动中...', 'Starting...') : tr('开启 Swarm', 'Start Swarm')}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : activeTab === 'overview' ? (
            <SwarmOverviewTab
              title={title}
              plan={swarmState?.plan || null}
              members={effectiveMembers}
              screenshots={screenshots}
              onInspectWorker={onInspectWorker}
              onJumpToBoardSeq={handleJumpToSeq}
            />
          ) : activeTab === 'board' ? (
            <SwarmBoardTab
              board={board}
              members={effectiveMembers}
              highlightedSeq={highlightedSeq}
              onSelectSeq={setHighlightedSeq}
              onPostBoard={onPostBoard}
            />
          ) : (
            <SwarmRosterTab
              members={effectiveMembers}
              providers={providers}
              onInspectWorker={onInspectWorker}
              onAddWorker={onAddWorker}
              onSwitchModel={onSwitchModel}
              onNudgeWorker={onNudgeWorker}
              onStopWorker={onStopWorker}
              onKillWorker={onKillWorker}
            />
          )}
        </div>
      </div>
    </div>
  )
}
