import { useMemo, useState } from 'react'
import {
  BellRing,
  Cpu,
  ExternalLink,
  FolderGit2,
  Plus,
  Skull,
  Square,
  X,
} from 'lucide-react'
import type { ProviderInfo } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import type { SwarmMember, SwarmWorkspaceMode } from '../../utils/swarm-helpers'

export interface SwarmRosterTabProps {
  members: SwarmMember[]
  providers: ProviderInfo[]
  openSideTabIds?: string[]
  onJumpToMainSession?: (sessionId: string) => void
  onInspectWorker: (member: SwarmMember) => void
  onAddWorker: (params: {
    name: string
    brief: string
    model?: string
    workspace?: SwarmWorkspaceMode
  }) => Promise<unknown>
  onSwitchModel: (name: string, model: string) => Promise<void>
  onNudgeWorker: (name: string) => Promise<void>
  onStopWorker: (name: string) => Promise<void>
  onKillWorker: (name: string) => Promise<void>
}

export function SwarmRosterTab({
  members,
  providers,
  openSideTabIds,
  onJumpToMainSession,
  onInspectWorker,
  onAddWorker,
  onSwitchModel,
  onNudgeWorker,
  onStopWorker,
  onKillWorker,
}: SwarmRosterTabProps) {
  const { tr } = useI18n()
  const [showAddForm, setShowAddForm] = useState(false)
  const [newName, setNewName] = useState('')
  const [newModel, setNewModel] = useState('')
  const [newWorkspace, setNewWorkspace] = useState<SwarmWorkspaceMode>('inherit')
  const [newBrief, setNewBrief] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmKillName, setConfirmKillName] = useState<string | null>(null)
  const [busyMember, setBusyMember] = useState<string | null>(null)
  const openSideTabSet = useMemo(() => new Set(openSideTabIds || []), [openSideTabIds])

  const modelOptions = useMemo(() => {
    const out: Array<{ id: string; label: string }> = []
    for (const p of providers || []) {
      const models = p?.models || {}
      for (const [mId, info] of Object.entries(models)) {
        const fullId = `${p.id}/${mId}`
        out.push({ id: fullId, label: `${info?.displayName || info?.name || mId} (${p.id})` })
      }
    }
    return out
  }, [providers])

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setFormError(null)
    setSubmitting(true)
    try {
      await onAddWorker({
        name: newName.trim().toLowerCase(),
        brief: newBrief.trim(),
        model: newModel.trim() || undefined,
        workspace: newWorkspace,
      })
      setNewName('')
      setNewBrief('')
      setShowAddForm(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const runMemberAction = async (name: string, fn: () => Promise<void>) => {
    setBusyMember(name)
    try {
      await fn()
    } finally {
      setBusyMember(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-zinc-400">
          {tr(`共 ${members.length} 名成员`, `${members.length} roster member(s)`)}
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((p) => !p)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-sky-200 text-xs font-medium cursor-pointer transition-colors"
        >
          {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{showAddForm ? tr('收起表单', 'Close') : tr('添加 Worker', 'Add Worker')}</span>
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e) => void handleAddSubmit(e)}
          className="p-3.5 rounded-xl bg-[#141720] border border-[#2a3145] flex flex-col gap-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-zinc-400">{tr('名称 (小写字母/数字/-/_)', 'Worker Name')}</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. reviewer-1"
                className="px-2.5 py-1.5 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs font-mono text-zinc-100 focus:outline-none focus:border-sky-500/50"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-zinc-400">{tr('固定模型 (可选)', 'Pinned Model (optional)')}</label>
              <select
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
              >
                <option value="">{tr('跟随路由默认 (Auto)', 'Auto Router')}</option>
                {modelOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-zinc-400">{tr('工作区模式', 'Workspace Mode')}</label>
              <select
                value={newWorkspace}
                onChange={(e) => setNewWorkspace(e.target.value as SwarmWorkspaceMode)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
              >
                <option value="inherit">inherit ({tr('共享当前目录', 'shared dir')})</option>
                <option value="share">share ({tr('git worktree 隔离', 'git worktree')})</option>
                <option value="branch">branch ({tr('独立克隆副本', 'isolated clone')})</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-zinc-400">{tr('任务 Brief', 'Assignment Brief')}</label>
            <textarea
              required
              rows={3}
              value={newBrief}
              onChange={(e) => setNewBrief(e.target.value)}
              placeholder={tr('描述该 Worker 负责的内容和完成标准...', 'Describe scope and done criteria...')}
              className="px-2.5 py-1.5 rounded-lg bg-[#0d0f15] border border-[#242938] text-xs text-zinc-100 focus:outline-none focus:border-sky-500/50"
            />
          </div>

          {formError && <div className="text-[11px] text-rose-400">{formError}</div>}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !newName.trim() || !newBrief.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-medium cursor-pointer"
            >
              {submitting ? tr('创建中...', 'Adding...') : tr('派发 Worker', 'Launch Worker')}
            </button>
          </div>
        </form>
      )}

      {/* Member Cards */}
      <div className="flex flex-col gap-2.5">
        {members.map((m) => {
          const isCoord = m.role === 'coordinator' || m.name === 'coordinator'
          const currentModelVal = m.desired_model || m.applied_model || m.model || ''
          const isBusy = busyMember === m.name

          return (
            <div
              key={m.name}
              className="p-3.5 rounded-xl bg-[#141720] border border-[#242938] flex flex-col gap-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold font-mono text-zinc-100">@{m.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                      isCoord
                        ? 'bg-violet-500/15 border-violet-500/30 text-violet-300'
                        : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
                    }`}
                  >
                    {m.role}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[#1b1f2c] border border-[#2a3042] text-[10px] text-zinc-300">
                    {m.state}
                  </span>
                  {!isCoord && openSideTabSet.has(m.session_id) && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] text-sky-300 font-medium">
                      {tr('已打开', 'Open')}
                    </span>
                  )}
                  {m.added_by && (
                    <span className="text-[10px] text-zinc-500">by @{m.added_by}</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() =>
                      isCoord && onJumpToMainSession ? onJumpToMainSession(m.session_id) : onInspectWorker(m)
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                      isCoord
                        ? 'bg-amber-950/35 hover:bg-amber-900/45 border-amber-500/40 text-amber-200 hover:text-amber-100'
                        : 'bg-[#1b2030] hover:bg-sky-950/60 border-[#2d354b] text-zinc-200 hover:text-sky-200'
                    }`}
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{isCoord ? tr('跳到主对话', 'Main Chat') : tr('查看对话', 'Inspect')}</span>
                  </button>

                  {!m.killed && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void runMemberAction(m.name, () => onNudgeWorker(m.name))}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1b2030] hover:bg-emerald-950/60 border border-[#2d354b] text-[11px] text-zinc-200 hover:text-emerald-200 cursor-pointer disabled:opacity-45"
                      title={tr('唤醒并催促检查留言板', 'Wake member to read board')}
                    >
                      <BellRing className="w-3 h-3" />
                      <span>{tr('唤醒', 'Nudge')}</span>
                    </button>
                  )}

                  {!isCoord && !m.killed && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void runMemberAction(m.name, () => onStopWorker(m.name))}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1b2030] hover:bg-amber-950/60 border border-[#2d354b] text-[11px] text-zinc-200 hover:text-amber-200 cursor-pointer disabled:opacity-45"
                      >
                        <Square className="w-3 h-3" />
                        <span>{tr('暂停', 'Stop')}</span>
                      </button>

                      {confirmKillName === m.name ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmKillName(null)
                              void runMemberAction(m.name, () => onKillWorker(m.name))
                            }}
                            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium cursor-pointer"
                          >
                            {tr('确认终止', 'Confirm')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKillName(null)}
                            className="px-1.5 py-1 rounded bg-zinc-800 text-zinc-300 text-[11px] cursor-pointer"
                          >
                            {tr('取消', 'Cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmKillName(m.name)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1b2030] hover:bg-rose-950/60 border border-[#2d354b] text-[11px] text-rose-300 cursor-pointer disabled:opacity-45"
                        >
                          <Skull className="w-3 h-3" />
                          <span>Kill</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                <div className="flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-zinc-500" />
                  <select
                    disabled={m.killed || isBusy}
                    value={currentModelVal}
                    onChange={(e) => {
                      const nextModel = e.target.value
                      if (nextModel) {
                        void runMemberAction(m.name, () => onSwitchModel(m.name, nextModel))
                      }
                    }}
                    className="px-2 py-0.5 rounded bg-[#0e1017] border border-[#252a3a] text-[11px] font-mono text-zinc-200 max-w-[230px] disabled:opacity-50"
                  >
                    <option value="">{currentModelVal || 'auto-router'}</option>
                    {currentModelVal && !modelOptions.some((o) => o.id === currentModelVal) && (
                      <option value={currentModelVal}>{currentModelVal}</option>
                    )}
                    {modelOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <span className="inline-flex items-center gap-1" title={m.workspace_dir}>
                  <FolderGit2 className="w-3.5 h-3.5 text-zinc-500" />
                  <span className="font-mono">{m.workspace_mode}</span>
                </span>

                <span className="font-mono">
                  wake={m.wake_mode} · read=#{m.last_read_seq} · post=#{m.last_post_seq}
                </span>
              </div>

              {m.last_error && (
                <div className="text-[11px] text-rose-300 bg-rose-950/30 border border-rose-900/40 rounded px-2 py-1 truncate" title={m.last_error}>
                  {m.last_error}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
