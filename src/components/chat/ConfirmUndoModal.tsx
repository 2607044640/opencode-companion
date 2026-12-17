import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  X,
  CornerDownLeft,
  Loader2,
  GitBranch,
  MessageSquare,
  FileCode,
  Sparkles,
  CheckCircle2,
  Circle,
  FileCheck,
} from 'lucide-react'
import { useI18n } from '../../utils/i18n'
import { FileTypeIcon } from '../common/FileTypeIcon'
import type { RevertMode, RevertConflictPolicy, RevertPlan } from '../../services/revert-api'

export interface ConfirmUndoFileDiff {
  file: string
  status?: 'added' | 'deleted' | 'modified'
  additions: number
  deletions: number
}

export interface ConfirmUndoModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (mode: RevertMode, onConflict: RevertConflictPolicy) => void
  targetMessageId?: string
  targetMessageTime?: string
  plan: RevertPlan | null
  loading?: boolean
  isReverting?: boolean
  error?: string | null
  previewFailed?: boolean
  recoveryAvailable?: boolean
  recoveryLoading?: boolean
  onRecover?: () => void
}

interface ModeOption {
  id: RevertMode
  title: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
  affectsFiles: boolean
}

const REVERT_ACTION_LABELS: Record<string, [string, string, string]> = {
  delete: ['删除新建', 'Delete created', 'Neu erstellte löschen'],
  recreate: ['重建', 'Recreate', 'Wiederherstellen'],
  write: ['恢复修改', 'Restore', 'Zurückschreiben'],
}

const REVERT_REASON_LABELS: Record<string, [string, string, string]> = {
  'external-change': ['外部已修改', 'Modified externally', 'Extern geändert'],
  protected: ['受保护路径', 'Protected path', 'Geschützt'],
  pending: ['记录未闭合', 'Pending capture', 'Ausstehend'],
  'blob-corrupt': ['快照损坏或缺失', 'Blob missing/corrupt', 'Snapshot defekt'],
  'jail-local': ['沙箱内临时路径', 'Jail-local path', 'Sandbox-lokal'],
  'read-only-mount': ['只读挂载目录', 'Read-only mount', 'Schreibgeschützt'],
  'too-large': ['文件超过 32MiB', 'Exceeds 32MiB', 'Zu groß'],
  'not-regular': ['非常规文件', 'Not regular file', 'Keine Datei'],
}

function localizeMappedText(
  table: Record<string, [string, string, string]>,
  key: unknown,
  tr: (zh: string, en: string, de: string) => string
): string {
  if (typeof key !== 'string' || !key) return ''
  const entry = table[key]
  return entry ? tr(entry[0], entry[1], entry[2]) : key
}

export function ConfirmUndoModal({
  isOpen,
  onClose,
  onConfirm,
  targetMessageTime,
  plan,
  loading = false,
  isReverting = false,
  error = null,
  previewFailed = false,
  recoveryAvailable = false,
  recoveryLoading = false,
  onRecover,
}: ConfirmUndoModalProps) {
  const { t, tr } = useI18n()
  const modalRef = useRef<HTMLDivElement>(null)
  const [selectedModeIndex, setSelectedModeIndex] = useState<number>(0)
  const [onConflict, setOnConflict] = useState<RevertConflictPolicy>('abort')
  const [isPending, setIsPending] = useState(false)
  const [hasExecAttempt, setHasExecAttempt] = useState(false)
  const pendingRef = useRef(false)
  const wasReverting = useRef(false)
  const busy = isReverting || isPending

  const modes = useMemo<ModeOption[]>(() => [
    {
      id: 'both',
      title: t.chat.revertModeBothTitle,
      desc: t.chat.revertModeBothDesc,
      icon: GitBranch,
      affectsFiles: true,
    },
    {
      id: 'conversation_only',
      title: t.chat.revertModeConvOnlyTitle,
      desc: t.chat.revertModeConvOnlyDesc,
      icon: MessageSquare,
      affectsFiles: false,
    },
    {
      id: 'code_only',
      title: t.chat.revertModeCodeOnlyTitle,
      desc: t.chat.revertModeCodeOnlyDesc,
      icon: FileCode,
      affectsFiles: true,
    },
    {
      id: 'summarize',
      title: t.chat.revertModeSummarizeTitle,
      desc: t.chat.revertModeSummarizeDesc,
      icon: Sparkles,
      affectsFiles: false,
    },
  ], [t])

  const currentMode = modes[selectedModeIndex] || modes[0]

  // Reset to default mode on open
  useEffect(() => {
    if (isOpen) {
      setSelectedModeIndex(previewFailed ? 1 : 0)
      setOnConflict('abort')
      setIsPending(false)
      setHasExecAttempt(false)
      pendingRef.current = false
    }
  }, [isOpen, previewFailed])

  useEffect(() => {
    if (wasReverting.current && !isReverting) {
      setIsPending(false)
      pendingRef.current = false
    }
    wasReverting.current = isReverting
  }, [isReverting])

  useEffect(() => {
    if (error) {
      setIsPending(false)
      pendingRef.current = false
    }
  }, [error])

  const submit = useCallback((mode: RevertMode) => {
    if (isReverting || pendingRef.current) return
    if ((mode === 'both' || mode === 'code_only') && (previewFailed || loading || !plan)) return
    setHasExecAttempt(true)
    pendingRef.current = true
    setIsPending(true)
    onConfirm(mode, onConflict)
  }, [isReverting, onConfirm, onConflict, previewFailed, loading, plan])

  const files = plan?.files || []
  const hasConflicts = files.some((item) => item.status === 'conflict' || item.status === 'unrestorable')
  const modeIsAvailable = useCallback(
    (mode: ModeOption) => !mode.affectsFiles || (!previewFailed && !loading && Boolean(plan)),
    [previewFailed, loading, plan]
  )

  // Keyboard navigation: ArrowUp/Down cycle modes, Enter confirms, Escape closes
  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (e: KeyboardEvent) => {
      // Allow IME composition without triggering actions
      if (e.isComposing || e.keyCode === 229) return

      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        if (!busy) onClose()
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          setSelectedModeIndex((prev) => {
            for (let step = 1; step <= modes.length; step++) {
              const next = (prev - step + modes.length) % modes.length
              if (modeIsAvailable(modes[next])) return next
            }
            return prev
          })
        } else if (e.key === 'ArrowDown') {
          e.preventDefault()
          e.stopPropagation()
          e.stopImmediatePropagation()
          setSelectedModeIndex((prev) => {
            for (let step = 1; step <= modes.length; step++) {
              const next = (prev + step) % modes.length
              if (modeIsAvailable(modes[next])) return next
            }
            return prev
          })
      } else if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        submit(currentMode.id)
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [isOpen, busy, currentMode.id, modes, modeIsAvailable, submit, onClose])

  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-modal="confirm-undo"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose()
        }
      }}
    >
      <div
        ref={modalRef}
        className="w-full max-w-[540px] bg-[#15171e] border border-zinc-800 rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden select-none animate-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-zinc-800/40">
          <div>
            <h2 className="text-base font-semibold text-zinc-100 tracking-tight">
              {t.chat.confirmUndoTitle}
            </h2>
            {targetMessageTime && (
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Target Checkpoint: <span className="font-medium text-zinc-300">{targetMessageTime}</span>
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            className="text-zinc-400 hover:text-zinc-200 p-1 rounded-md transition-colors hover:bg-zinc-800/60 disabled:opacity-40"
            title={t.common.cancel}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body: Mode Selection & File Diff */}
        <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5 custom-scrollbar">
          {/* Mode Selector List (Claude Code / Cursor style) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 font-medium">
              <span>选择回退模式 (↑ / ↓ 切换)</span>
              <span className="text-[10px] text-zinc-500 font-mono">Mode {selectedModeIndex + 1} of {modes.length}</span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {modes.map((mode, idx) => {
                const isSelected = selectedModeIndex === idx
                const Icon = mode.icon

                return (
                  <div
                    key={mode.id}
                    onClick={() => modeIsAvailable(mode) && setSelectedModeIndex(idx)}
                    aria-disabled={!modeIsAvailable(mode)}
                    className={`flex items-start gap-3 p-2.5 rounded-lg transition-all border ${
                      isSelected
                        ? 'bg-[#5b68ff]/10 border-[#5b68ff]/60 shadow-[0_0_12px_rgba(91,104,255,0.15)] ring-1 ring-[#5b68ff]/40'
                        : 'bg-[#1a1d24]/50 border-zinc-800/80 hover:bg-[#1a1d24] hover:border-zinc-700'
                    } ${modeIsAvailable(mode) ? 'cursor-pointer' : 'cursor-not-allowed opacity-45'}`}
                  >
                    <div className="shrink-0 mt-0.5">
                      {isSelected ? (
                        <CheckCircle2 className="w-4 h-4 text-[#5b68ff]" />
                      ) : (
                        <Circle className="w-4 h-4 text-zinc-600" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Icon className={`w-3.5 h-3.5 ${isSelected ? 'text-[#7d88ff]' : 'text-zinc-400'}`} />
                        <span className={`text-xs font-semibold ${isSelected ? 'text-zinc-100' : 'text-zinc-300'}`}>
                          {mode.title}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                        {mode.desc}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Diff / Files Affected Section */}
          {plan?.uncovered?.shellCalls ? (
            <div className="text-[11px] text-amber-300" role="status">
              {tr('本回合包含可能有未追踪写入的 shell 调用：', 'Shell calls with potentially untracked writes: ', 'Shell-Aufrufe mit möglicherweise nicht erfassten Schreibvorgängen: ')}{plan.uncovered.shellCalls}
            </div>
          ) : null}
          <div className="pt-2 border-t border-zinc-800/40">
            {currentMode.affectsFiles ? (
              <>
                <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-2 font-medium">
                  <span>受影响文件列表 (Affected Files)</span>
                  {files.length > 0 && (
                    <span className="text-[10px] text-zinc-500 font-mono">{files.length} 个文件</span>
                  )}
                </div>

                <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scrollbar rounded-lg border border-zinc-800/60 bg-[#121319]/60 p-2">
                  {loading ? (
                    <div className="h-20 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                      <span>{t.chat.loadingDiff}</span>
                    </div>
                  ) : previewFailed ? (
                    <div className="h-16 flex items-center justify-center text-xs text-amber-300 font-sans">
                      {tr('主机回退预览不可用。', 'Host revert preview is unavailable.', 'Host-Rollback-Vorschau nicht verfügbar.')}
                    </div>
                  ) : files.length === 0 ? (
                    <div className="h-16 flex items-center justify-center text-xs text-zinc-400 font-sans">
                      {t.chat.noFilesAffected}
                    </div>
                  ) : (
                    files.map((item, idx) => {
                      const path = item.win || item.file || String(item.display || '')
                      const filename = path.replace(/\\/g, '/').split('/').pop() || path
                      const countsAvailable = item.additions !== null && item.deletions !== null
                      const actionLabel = localizeMappedText(REVERT_ACTION_LABELS, item.action, tr)
                      const reasonLabel = localizeMappedText(REVERT_REASON_LABELS, item.reason, tr)
                      const statusLabel = item.status === 'ready'
                        ? (actionLabel || tr('可恢复', 'Ready', 'Bereit'))
                        : item.status === 'noop'
                          ? tr('无需更改', 'No change', 'Keine Änderung')
                        : item.status === 'conflict'
                          ? `${tr('冲突', 'Conflict', 'Konflikt')}${reasonLabel ? ` · ${reasonLabel}` : ''}`
                        : item.status === 'unrestorable'
                          ? `${tr('不可恢复', 'Unrestorable', 'Nicht wiederherstellbar')}${reasonLabel ? ` · ${reasonLabel}` : ''}`
                          : tr('状态未知', 'Unknown status', 'Unbekannter Status')
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between py-1 px-2 rounded hover:bg-zinc-800/40 text-xs font-mono group transition-colors"
                        >
                          <div className="flex items-center gap-2 min-w-0 pr-3">
                            <FileTypeIcon filename={filename} />
                            <span
                              className="truncate text-zinc-300 font-normal tracking-tight"
                              title={`${path}${reasonLabel ? ` (${reasonLabel})` : ''}`}
                            >
                              {filename}
                            </span>
                          </div>

                          <div className="shrink-0 flex items-center text-xs font-mono font-medium">
                            <span className={item.status === 'conflict' || item.status === 'unrestorable' ? 'text-amber-300' : item.action === 'delete' ? 'text-rose-300/90' : 'text-zinc-400'}>{statusLabel}</span>
                            <span className="ml-2 text-zinc-500">
                              {countsAvailable ? `+${item.additions} -${item.deletions}` : tr('行数不可用', 'Counts unavailable', 'Anzahl nicht verfügbar')}
                            </span>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-zinc-800/30 border border-zinc-800/50 text-xs text-zinc-400">
                <FileCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{t.chat.noFilesModifiedBadge}</span>
              </div>
            )}
          </div>
          {currentMode.affectsFiles && plan && hasConflicts && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-zinc-400">{tr('冲突处理', 'Conflict handling', 'Konfliktbehandlung')}</span>
              {(['abort', 'skip', 'force'] as const).map((policy) => (
                <button
                  type="button"
                  key={policy}
                  onClick={() => setOnConflict(policy)}
                  aria-pressed={onConflict === policy}
                  className={`rounded border px-2 py-1 ${onConflict === policy ? 'border-[#5b68ff] text-white' : 'border-zinc-700 text-zinc-400'}`}
                >
                  {policy === 'abort' ? tr('中止', 'Abort', 'Abbrechen') : policy === 'skip' ? tr('跳过', 'Skip', 'Überspringen') : tr('强制', 'Force', 'Erzwingen')}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (currentMode.affectsFiles || !previewFailed || hasExecAttempt) ? (
          <div className="px-5 py-2 text-[11px] text-rose-300 border-t border-rose-900/40 bg-rose-950/40">
            {error}
          </div>
        ) : null}

        {recoveryAvailable && (
          <div className="px-5 py-2 border-t border-amber-900/40 bg-amber-950/30 flex items-center justify-between gap-3">
            <span className="text-[11px] text-amber-200">{tr('文件回退仍可撤销。', 'The file rollback can still be undone.', 'Der Datei-Rollback kann noch rückgängig gemacht werden.')}</span>
            <button type="button" onClick={onRecover} disabled={busy || recoveryLoading} className="px-2.5 py-1 rounded bg-amber-700/70 text-white text-xs disabled:opacity-50">
              {recoveryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : tr('撤销回退', 'Undo revert', 'Rollback rückgängig')}
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 flex items-center justify-between border-t border-zinc-800/60 bg-[#121319]/80">
          <div className="text-[11px] text-zinc-500 hidden sm:block">
            按 <kbd className="px-1 py-0.5 bg-zinc-800 rounded text-zinc-400 font-mono text-[10px]">Enter</kbd> 确认，<kbd className="px-1 py-0.5 bg-zinc-800 rounded text-zinc-400 font-mono text-[10px]">Esc</kbd> 取消
          </div>
          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors rounded-md hover:bg-zinc-800/50 disabled:opacity-40"
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              onClick={() => submit(currentMode.id)}
              disabled={busy || !modeIsAvailable(currentMode)}
              className="px-4 py-1.5 text-xs font-medium text-white bg-[#5b68ff] hover:bg-[#4d5af0] active:bg-[#434fc9] disabled:opacity-50 rounded-lg flex items-center gap-1.5 shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t.chat.reverting}</span>
                </>
              ) : (
                <>
                  <span>{t.chat.confirmUndoBtn}</span>
                  <CornerDownLeft className="w-3 h-3 opacity-90" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
