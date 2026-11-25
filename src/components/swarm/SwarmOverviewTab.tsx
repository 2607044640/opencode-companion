import { useState } from 'react'
import {
  CheckCircle2,
  Clock3,
  Cpu,
  ExternalLink,
  FolderGit2,
  Image as ImageIcon,
  Layers,
  Loader2,
  PauseCircle,
  Skull,
  X,
} from 'lucide-react'
import { useI18n } from '../../utils/i18n'
import { swarmApi } from '../../services/swarmApi'
import {
  formatRelativeSwarmTime,
  type SwarmMember,
  type SwarmMemberState,
  type SwarmPlan,
  type SwarmScreenshotItem,
} from '../../utils/swarm-helpers'

export interface SwarmOverviewTabProps {
  title: string
  plan: SwarmPlan | null
  members: SwarmMember[]
  screenshots: SwarmScreenshotItem[]
  onInspectWorker: (member: SwarmMember) => void
  onJumpToBoardSeq: (seq: number) => void
}

function statusMeta(state: SwarmMemberState) {
  switch (state) {
    case 'working':
      return {
        label: 'working',
        badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        dot: 'bg-emerald-400 animate-pulse',
        Icon: Loader2,
        spin: true,
      }
    case 'waiting':
      return {
        label: 'waiting',
        badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
        dot: 'bg-sky-400',
        Icon: Clock3,
        spin: false,
      }
    case 'stopped':
      return {
        label: 'stopped',
        badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        dot: 'bg-amber-400',
        Icon: PauseCircle,
        spin: false,
      }
    case 'killed':
      return {
        label: 'killed',
        badge: 'bg-zinc-800/80 text-zinc-400 border-zinc-700',
        dot: 'bg-zinc-500',
        Icon: Skull,
        spin: false,
      }
  }
}

export function SwarmOverviewTab({
  title,
  plan,
  members,
  screenshots,
  onInspectWorker,
  onJumpToBoardSeq,
}: SwarmOverviewTabProps) {
  const { tr } = useI18n()
  const [zoomedShot, setZoomedShot] = useState<SwarmScreenshotItem | null>(null)

  const memberMap = new Map<string, SwarmMember>()
  for (const m of members) memberMap.set(m.name, m)

  const assignedNames = new Set<string>()
  for (const thread of plan?.threads || []) {
    for (const name of thread.tasks || []) assignedNames.add(name)
  }
  const unassignedMembers = members.filter((m) => !assignedNames.has(m.name))

  const workingCount = members.filter((m) => m.state === 'working').length
  const waitingCount = members.filter((m) => m.state === 'waiting').length
  const doneHint = members.length > 0 && workingCount === 0 && waitingCount > 0

  const renderMemberRow = (member: SwarmMember) => {
    const meta = statusMeta(member.state)
    const Icon = meta.Icon
    const taskNote = plan?.tasks?.[member.name]
    const modelLabel = member.applied_model || member.desired_model || member.model || 'auto-router'

    return (
      <div
        key={member.name}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[#11131a] border border-[#232735] hover:border-[#343b52] transition-colors"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />
            <span className="text-xs font-semibold text-zinc-100 font-mono">@{member.name}</span>
            {member.role === 'coordinator' && (
              <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-violet-300 text-[10px] font-medium">
                coordinator
              </span>
            )}
            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${meta.badge}`}>
              <Icon className={`w-2.5 h-2.5 ${meta.spin ? 'animate-spin' : ''}`} />
              <span>{meta.label}</span>
            </span>
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#181c26] border border-[#272d3d] text-zinc-300 text-[10px] font-mono">
              <Cpu className="w-2.5 h-2.5 text-zinc-400" />
              <span className="truncate max-w-[190px]">{modelLabel}</span>
            </span>
            {member.workspace_mode !== 'inherit' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-[10px]">
                <FolderGit2 className="w-2.5 h-2.5" />
                <span>{member.workspace_mode}</span>
              </span>
            )}
          </div>
          {taskNote && (
            <p className="mt-1 text-xs text-zinc-400 leading-relaxed truncate" title={taskNote}>
              {taskNote}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {member.last_post_seq > 0 && (
            <button
              type="button"
              onClick={() => onJumpToBoardSeq(member.last_post_seq)}
              className="px-2 py-1 rounded bg-[#181b25] hover:bg-[#222738] border border-[#292f42] text-[10px] font-mono text-sky-300 cursor-pointer"
              title={tr('跳转到最近发言', 'Jump to latest post')}
            >
              #{member.last_post_seq}
            </button>
          )}
          <button
            type="button"
            onClick={() => onInspectWorker(member)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1a1f2e] hover:bg-sky-950/60 border border-[#2d354b] hover:border-sky-500/40 text-zinc-200 hover:text-sky-200 text-[11px] font-medium cursor-pointer transition-colors"
            title={tr('在右侧边栏查看该成员对话记录', 'Inspect member conversation in Right Side Panel')}
          >
            <ExternalLink className="w-3 h-3" />
            <span>{tr('查看对话', 'Inspect')}</span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Goal Card */}
      <div className="p-4 rounded-xl bg-[#151822] border border-[#262b3b] flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              {plan?.goal?.title || title || tr('Swarm 协作总览', 'Swarm Overview')}
            </h3>
          </div>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              {workingCount} {tr('运行中', 'working')}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
              {waitingCount} {tr('待命中', 'waiting')}
            </span>
            {doneHint && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 border border-zinc-700">
                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                <span>{tr('全部空闲', 'all parked')}</span>
              </span>
            )}
          </div>
        </div>
        <p className="text-xs text-zinc-400 leading-relaxed">
          {plan?.goal?.line ||
            tr(
              'Coordinator 可通过 swarm({ action: "plan" }) 将子任务按结果分组并更新此概览。',
              'Coordinator can group deliverables into outcome threads via swarm({ action: "plan" }).',
            )}
        </p>
      </div>

      {/* Outcome Threads */}
      {plan && plan.threads.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1">
            {tr('成果线程 (Outcome Threads)', 'Outcome Threads')}
          </div>
          <div className="grid grid-cols-1 gap-3">
            {plan.threads.map((thread) => {
              const threadMembers = thread.tasks
                .map((name) => memberMap.get(name))
                .filter((m): m is SwarmMember => Boolean(m))
              return (
                <div
                  key={thread.id}
                  className="p-3.5 rounded-xl bg-[#141720] border border-[#242938] flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-zinc-100">{thread.title}</div>
                      {thread.goal && <div className="text-[11px] text-zinc-400 mt-0.5">{thread.goal}</div>}
                    </div>
                    <span className="text-[10px] font-mono text-zinc-500">{thread.id}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {threadMembers.map(renderMemberRow)}
                    {thread.tasks
                      .filter((name) => !memberMap.has(name))
                      .map((missing) => (
                        <div
                          key={missing}
                          className="px-3 py-2 rounded-lg bg-[#11131a] border border-dashed border-[#272c3d] text-xs text-zinc-400 flex items-center justify-between"
                        >
                          <span className="font-mono">@{missing}</span>
                          <span className="text-[11px] text-zinc-500">{plan.tasks?.[missing] || tr('待分配', 'pending')}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Unassigned / General Roster */}
      {unassignedMembers.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1">
            {plan && plan.threads.length > 0
              ? tr('其余成员 (Roster)', 'Other Members')
              : tr('活跃成员 (Active Roster)', 'Active Roster')}
          </div>
          <div className="flex flex-col gap-2">{unassignedMembers.map(renderMemberRow)}</div>
        </div>
      )}

      {/* Screenshot Timeline */}
      {screenshots.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1">
            <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
            <span>{tr(`截图时间线 (${screenshots.length})`, `Screenshot Timeline (${screenshots.length})`)}</span>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {screenshots.map((shot) => {
              const imgUrl = swarmApi.getScreenshotUrl(shot.path)
              return (
                <div
                  key={`${shot.seq}-${shot.path}`}
                  className="w-56 shrink-0 rounded-xl bg-[#141720] border border-[#242938] overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setZoomedShot(shot)}
                    className="h-32 w-full bg-[#0c0e14] flex items-center justify-center overflow-hidden cursor-zoom-in group"
                  >
                    <img
                      src={imgUrl}
                      alt={shot.caption || `Screenshot #${shot.seq}`}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      loading="lazy"
                    />
                  </button>
                  <div className="p-2.5 flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                      <span className="font-mono text-sky-300">@{shot.agent}</span>
                      <button
                        type="button"
                        onClick={() => onJumpToBoardSeq(shot.seq)}
                        className="font-mono hover:text-zinc-200 cursor-pointer"
                      >
                        #{shot.seq} · {formatRelativeSwarmTime(shot.time)}
                      </button>
                    </div>
                    <div className="text-[11px] text-zinc-200 line-clamp-2" title={shot.caption}>
                      {shot.caption || shot.path}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Zoom Modal */}
      {zoomedShot && (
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
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1e2330] cursor-pointer"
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
      )}
    </div>
  )
}
