import { useMemo } from 'react'
import {
  Sparkles,
  MessageSquare,
  Loader2,
  Cpu,
  Folder,
  FolderPlus,
  FolderX,
  Check,
} from 'lucide-react'
import type { Project } from '../../types/opencode'
import { getAgentBadge } from './MarkdownRenderers'
import { isProjectSelected } from '../../utils/app-helpers'
import { useI18n } from '../../utils/i18n'

// Props for the live assistant generating placeholder bubble.
export interface GeneratingBubbleProps {
  agent?: string
  modelID?: string
  isZenMode?: boolean
}

// Displays the animated assistant thinking/generating card while awaiting the first streamed response.
export function GeneratingBubble({ agent, modelID, isZenMode }: GeneratingBubbleProps) {
  const { tr } = useI18n()
  const badge = getAgentBadge(agent)
  const modelName = modelID || ''

  return (
    <div
      data-message-role="assistant-generating"
      className="w-full max-w-3xl mr-auto my-4 animate-in fade-in slide-in-from-bottom-2 duration-200"
    >
      <div
        className={`w-full rounded-2xl border border-zinc-800 bg-[#161722]/95 shadow-xl backdrop-blur-sm transition-all ${
          isZenMode ? 'p-5' : 'p-4'
        }`}
      >
        {/* Header: Agent badge, Model badge, Generating badge */}
        <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-[#242436] text-xs text-zinc-400">
          <div className="flex items-center gap-2">
            <div
              className={`w-5 h-5 rounded flex items-center justify-center text-[10px] font-bold ${badge.bg}`}
              title={`Agent: ${badge.label}`}
            >
              {badge.initial}
            </div>
            {modelName && (
              <span className="flex items-center gap-1 text-[10px] font-mono text-zinc-400 select-none">
                <Cpu className="w-2.5 h-2.5 text-zinc-500" />
                <span>{modelName}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-950/60 border border-sky-600/50 text-[11px] text-sky-200 font-medium animate-pulse shadow-sm shadow-sky-900/30">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            <span>{tr('生成中…', 'Generating…', 'Generieren…')}</span>
          </div>
        </div>

        {/* Prominent Generating Body */}
        <div className="py-3 px-3.5 rounded-lg bg-[#13141c] border border-zinc-800/80 flex items-center gap-3.5 shadow-inner">
          <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-zinc-800/90 border border-zinc-700/60 shrink-0 text-sky-400 shadow-sm">
            <Sparkles className="w-4 h-4 text-sky-400 animate-pulse" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-zinc-100">
                {tr(
                  '正在思考与生成回复',
                  'Thinking & Generating Response',
                  'Denkt nach und generiert Antwort'
                )}
              </span>
              <span className="flex items-center gap-1">
                <span
                  className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
                  style={{ animationDelay: '0ms' }}
                />
                <span
                  className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
                  style={{ animationDelay: '150ms' }}
                />
                <span
                  className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
                  style={{ animationDelay: '300ms' }}
                />
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5 truncate">
              {tr(
                '模型正在解析对话上下文并准备输出方案…',
                'Analyzing dialogue context and preparing solution…',
                'Analysiert Dialogkontext und bereitet Lösung vor…'
              )}
            </p>
          </div>
        </div>

        {/* Breathing glowing gradient line */}
        <div className="w-full h-0.5 mt-3 rounded-full bg-gradient-to-r from-sky-500/10 via-sky-400/50 to-sky-500/10 animate-pulse" />
      </div>
    </div>
  )
}

// Props for the timeline transcript loading state indicator.
export interface TimelineLoadingStateProps {
  sessionTitle?: string
}

// Displays the centered loading spinner while an active session transcript is fetched.
export function TimelineLoadingState({ sessionTitle }: TimelineLoadingStateProps) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center p-6 select-none">
      {/* Centered Icon with Spinning Ring Animation (转圈动画) */}
      <div className="relative w-16 h-16 flex items-center justify-center mb-4">
        <div className="absolute inset-0 rounded-full border-2 border-zinc-700/60 border-t-sky-400 animate-spin" />
        <div
          className="absolute inset-1.5 rounded-full border border-zinc-700/40 border-b-sky-300/70 animate-spin"
          style={{ animationDirection: 'reverse', animationDuration: '1.6s' }}
        />
        <div className="w-11 h-11 rounded-2xl bg-zinc-800/90 border border-zinc-700/70 flex items-center justify-center text-zinc-200 shadow-inner">
          <MessageSquare className="w-5 h-5 animate-pulse" />
        </div>
      </div>

      <h2 className="text-lg font-semibold text-zinc-200 mb-1">OpenCode Companion</h2>
      <p className="text-xs text-zinc-400 max-w-sm mb-4">
        {sessionTitle ? `正在加载「${sessionTitle}」的对话记录…` : '正在加载会话对话记录…'}
      </p>

      {/* Three Floating / Bouncing Dots Animation (三个点上下浮动等待) */}
      <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-[#14161a] border border-[#24272c] shadow-sm">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
        <span className="text-xs text-zinc-300 font-medium">正在加载对话</span>
        <span className="inline-flex items-center gap-1 ml-0.5">
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
            style={{ animationDelay: '0ms', animationDuration: '0.9s' }}
          />
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
            style={{ animationDelay: '160ms', animationDuration: '0.9s' }}
          />
          <span
            className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce"
            style={{ animationDelay: '320ms', animationDuration: '0.9s' }}
          />
        </span>
      </div>
    </div>
  )
}

// Props for the empty/draft workspace selector rendered when a timeline has no messages.
export interface TimelineEmptyWorkspaceProps {
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject?: (projectId: string | null) => void
  onPromptSuggestion?: (text: string) => void
  onOpenNewProject: () => void
}

// Renders the canonical project picker and quick-start actions for empty/draft timelines.
export function TimelineEmptyWorkspace({
  projects,
  selectedProjectId,
  onSelectProject,
  onPromptSuggestion,
  onOpenNewProject,
}: TimelineEmptyWorkspaceProps) {
  const { isZh } = useI18n()

  const orderedProjects = useMemo(() => {
    const canonicalOrder = ['APISpace', 'ObsidianNote', 'ObsidianDev', 'AISpace']
    const canonicalList: Project[] = []
    const others: Project[] = []

    for (const name of canonicalOrder) {
      const found = projects.find(
        (p) =>
          p.name?.toLowerCase() === name.toLowerCase() ||
          p.worktree?.toLowerCase().endsWith(name.toLowerCase())
      )
      if (found) {
        canonicalList.push(found)
      } else {
        canonicalList.push({
          id: name.toLowerCase(),
          name,
          worktree: name === 'AISpace' ? 'C:\\Godot\\AISpace' : `C:\\${name}`,
        } as Project)
      }
    }

    for (const p of projects) {
      if (p.id === 'global' || p.worktree === '/') continue
      const pName = (p.name || '').toLowerCase()
      const pWorktree = (p.worktree || '').toLowerCase()
      if (pName === 'aicore' || pWorktree.endsWith('/aicore') || pWorktree === 'c:/aicore') continue
      if (!canonicalList.some((cp) => cp.id === p.id || cp.name?.toLowerCase() === pName)) {
        others.push(p)
      }
    }
    return [...canonicalList, ...others]
  }, [projects])

  return (
    <div className="h-full flex flex-col items-center justify-center p-6 select-none animate-in fade-in duration-200">
      {/* Header */}
      <div className="text-center mb-6">
        <h2 className="text-base font-semibold text-zinc-100 tracking-wide">
          {isZh ? '选择本次会话工作区' : 'Select Workspace'}
        </h2>
        <p className="text-xs text-zinc-500 mt-1 max-w-md">
          {isZh
            ? '点击卡片切换目标项目，发送首条消息时正式在此工作区创建会话'
            : 'Choose a workspace below. Your session will be created once you send the first prompt.'}
        </p>
      </div>

      {/* Canonical Workspace Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-lg mb-4">
        {orderedProjects.map((proj) => {
          const pName = proj.name || proj.id
          const isSelected = isProjectSelected(proj, selectedProjectId)

          return (
            <button
              type="button"
              key={proj.id}
              onClick={() => onSelectProject?.(proj.id)}
              className={`flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer group ${
                isSelected
                  ? 'bg-sky-500/10 border-sky-500/60 shadow-lg shadow-sky-950/20 ring-1 ring-sky-500/30'
                  : 'bg-[#151722]/90 border-[#242636] hover:bg-[#1c1f2e] hover:border-zinc-700'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-sky-500/20 text-sky-400'
                    : 'bg-zinc-800/80 text-zinc-400 group-hover:text-zinc-200'
                }`}
              >
                <Folder className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span
                    className={`text-sm font-semibold truncate ${
                      isSelected ? 'text-sky-300' : 'text-zinc-200'
                    }`}
                  >
                    {pName}
                  </span>
                  {isSelected && (
                    <span className="flex items-center gap-1 text-[11px] text-sky-400 font-mono font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>{isZh ? '当前' : 'Active'}</span>
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-500 truncate mt-0.5 font-mono">
                  {proj.worktree || `C:\\${pName}`}
                </p>
              </div>
            </button>
          )
        })}
      </div>

      {/* Action Row: New Project, Quick Start, No Project */}
      <div className="flex flex-wrap items-center justify-center gap-2 max-w-lg w-full pt-1">
        <button
          type="button"
          onClick={onOpenNewProject}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181824] hover:bg-[#202030] border border-[#262638] hover:border-zinc-700 text-xs text-zinc-300 hover:text-white transition-all cursor-pointer shadow-xs"
        >
          <FolderPlus className="w-3.5 h-3.5 text-sky-400" />
          <span>{isZh ? '新建项目' : 'New Project'}</span>
        </button>
        <button
          type="button"
          onClick={() => onPromptSuggestion?.('快速分析当前代码库与架构')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181824] hover:bg-[#202030] border border-[#262638] hover:border-zinc-700 text-xs text-zinc-300 hover:text-white transition-all cursor-pointer shadow-xs"
        >
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          <span>{isZh ? '快速开始' : 'Quick Start'}</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectProject?.(null)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-all cursor-pointer shadow-xs ${
            !selectedProjectId
              ? 'bg-zinc-800 text-zinc-200 border-zinc-600'
              : 'bg-[#181824] hover:bg-[#202030] border-[#262638] hover:border-zinc-700 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <FolderX className="w-3.5 h-3.5 text-zinc-400" />
          <span>{isZh ? '无特定项目' : 'No Project'}</span>
        </button>
      </div>
    </div>
  )
}
