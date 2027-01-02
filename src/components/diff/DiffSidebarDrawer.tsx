import { useState, useEffect } from 'react'
import { X, Copy, Check, ChevronDown, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { useDiffDrawer } from './DiffDrawerContext'
import { DiffViewer } from './DiffViewer'
import { FileTypeIcon } from '../common/FileTypeIcon'
import { FileActionMenu } from '../common/FileActionMenu'
import { ModalPortal } from '../common/ModalPortal'
import { usePreferences } from '../../utils/preferences'
import { formatFileDiffMarker, formatAllDiffMarkers } from '../../utils/tool-diff'
import { toWindowsPath } from '../../utils/path-resolver'
import { useI18n } from '../../utils/i18n'

interface CopyDiffButtonProps {
  copied: boolean
  onClick: () => void
}

export function CopyDiffButton({ copied, onClick }: CopyDiffButtonProps) {
  const { tr } = useI18n()
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-medium rounded bg-emerald-950/70 hover:bg-emerald-900/90 border border-emerald-700/60 text-emerald-300 hover:text-emerald-100 transition-all cursor-pointer shadow-sm active:scale-95"
      title={tr('复制Diff标记文本 (带文件名、路径与+/-行号)', 'Copy diff markers text (with file, path, and line numbers)')}
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>{tr('已复制Diff', 'Copied Diff')}</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5" />
          <span>{tr('复制Diff', 'Copy Diff')}</span>
        </>
      )}
    </button>
  )
}

export function DiffSidebarDrawer() {
  const { mode, payload, turnPayload, isOpen, close } = useDiffDrawer()
  const { prefs } = usePreferences()
  const { tr, isZh } = useI18n()
  const [copied, setCopied] = useState(false)
  const [copiedFileKey, setCopiedFileKey] = useState<string | null>(null)
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({})
  const floating = prefs.floatingDiffView !== false

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [isOpen, close])

  const isTurnMode = mode === 'turn' && turnPayload !== null
  const turnFiles = turnPayload?.files ?? []
  const uniqueFileCount = turnFiles.length
  const totalDiffs = turnFiles.reduce((sum, file) => sum + (file.mergedEditCount ?? 1), 0)

  const handleCopyDiffAll = () => {
    const text = isTurnMode
      ? formatAllDiffMarkers(
          turnFiles.map((f) => ({
            ...f,
            filePath: toWindowsPath(f.filePath),
          }))
        )
      : payload
      ? formatFileDiffMarker({
          ...payload,
          filePath: toWindowsPath(payload.filePath),
        })
      : ''
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleCopySingleFile = (file: any, key: string) => {
    const text = formatFileDiffMarker({
      ...file,
      filePath: toWindowsPath(file.filePath),
    })
    if (!text) return
    navigator.clipboard.writeText(text)
    setCopiedFileKey(key)
    setTimeout(() => setCopiedFileKey(null), 2000)
  }

  if (!isOpen || (!payload && !turnPayload)) {
    return null
  }

  const getItemKey = (f: any, idx: number) =>
    f.partId ? `${f.partId}_${f.filePath || f.fileName}` : `${f.filePath || f.fileName}_${idx}`

  const allCollapsed =
    turnFiles.length > 0 && turnFiles.every((f, idx) => collapsedFiles[getItemKey(f, idx)] === true)

  const toggleAll = () => {
    if (allCollapsed) {
      setCollapsedFiles({})
    } else {
      const next: Record<string, boolean> = {}
      turnFiles.forEach((f, idx) => {
        next[getItemKey(f, idx)] = true
      })
      setCollapsedFiles(next)
    }
  }

  const header = isTurnMode ? (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[#272a30] bg-[#121418]/90 select-none shrink-0">
      <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
        <span className="font-semibold text-xs text-zinc-100 font-mono tracking-tight">
          {tr('差异审查', 'Review')}
        </span>
        <span className="text-zinc-600">|</span>
        <span className="text-xs text-zinc-400 font-mono">
          {turnPayload.title || tr('本轮修改', 'For Turn')}
        </span>
        {turnPayload.turnBadge && (
          <span className="px-1.5 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-[10px] font-mono text-zinc-300">
            {turnPayload.turnBadge}
          </span>
        )}
        <span className="px-2 py-0.5 rounded-full bg-emerald-950/70 border border-emerald-800/60 text-emerald-400 font-mono text-[10px] font-medium">
          {totalDiffs > uniqueFileCount
            ? isZh
              ? `${totalDiffs} 处修改 (${uniqueFileCount} 个文件)`
              : `${totalDiffs} ${totalDiffs === 1 ? 'diff' : 'diffs'} (${uniqueFileCount} ${uniqueFileCount === 1 ? 'file' : 'files'})`
            : isZh
            ? `${uniqueFileCount} 个文件`
            : `${uniqueFileCount} ${uniqueFileCount === 1 ? 'file' : 'files'}`}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={toggleAll}
          className="p-1.5 text-zinc-400 hover:text-zinc-200 rounded hover:bg-zinc-800 transition-colors cursor-pointer"
          title={allCollapsed ? tr('全部展开', 'Expand All') : tr('全部折叠', 'Collapse All')}
        >
          <ChevronsUpDown className="w-3.5 h-3.5" />
        </button>
        <CopyDiffButton copied={copied} onClick={handleCopyDiffAll} />
        <button
          onClick={close}
          className="p-1.5 text-zinc-400 hover:text-zinc-200 rounded hover:bg-zinc-800 transition-colors cursor-pointer ml-0.5"
          title={tr('关闭 (Esc)', 'Close (Esc)')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  ) : (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[#272a30] bg-[#121418]/90 select-none shrink-0">
      <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
        <FileTypeIcon filename={payload!.fileName} className="w-4 h-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-xs text-zinc-100 truncate" title={payload!.fileName}>
              {payload!.fileName}
            </span>

            {payload!.additions > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-emerald-950/70 border border-emerald-800/60 text-emerald-400 font-mono text-[10px] font-medium shrink-0">
                +{payload!.additions}
              </span>
            )}

            {payload!.deletions > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-rose-950/70 border border-rose-800/60 text-rose-400 font-mono text-[10px] font-medium shrink-0">
                -{payload!.deletions}
              </span>
            )}

            {payload!.status === 'added' && payload!.additions === 0 && (
              <span className="px-1.5 py-0.2 rounded bg-blue-950/70 border border-blue-800/60 text-blue-400 font-mono text-[10px]">
                {tr('新建', 'New')}
              </span>
            )}
          </div>
          <div className="text-[10px] font-mono text-zinc-500 truncate" title={toWindowsPath(payload!.filePath)}>
            {toWindowsPath(payload!.filePath)}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <CopyDiffButton copied={copied} onClick={handleCopyDiffAll} />
        {payload?.filePath && <FileActionMenu filePath={payload.filePath} />}
        <button
          onClick={close}
          className="p-1.5 text-zinc-400 hover:text-zinc-200 rounded hover:bg-zinc-800 transition-colors cursor-pointer ml-0.5"
          title={tr('关闭 (Esc)', 'Close (Esc)')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )

  const body = isTurnMode ? (
    <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 bg-[#090a0c] min-w-0 space-y-3">
      {turnFiles.map((file, idx) => {
        const itemKey = getItemKey(file, idx)
        const isCollapsed = collapsedFiles[itemKey] === true
        return (
          <div
            key={itemKey}
            className="rounded-lg border border-[#232730] bg-[#0e1014] overflow-hidden shadow-sm"
          >
            {/* Accordion File Header (Antigravity Style: File Icon, Name, Dir, +/- Badge, Chevron) */}
            <div
              onClick={() =>
                setCollapsedFiles((prev) => ({
                  ...prev,
                  [itemKey]: !isCollapsed,
                }))
              }
              className="flex items-center justify-between px-3 py-2 bg-[#14171d] hover:bg-[#191d24] cursor-pointer select-none transition-colors border-b border-transparent"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
                <FileTypeIcon filename={file.fileName} className="w-4 h-4 shrink-0" />
                <span className="font-semibold text-xs text-zinc-100 font-mono truncate">
                  {file.fileName}
                </span>
                {file.mergedEditCount && file.mergedEditCount > 1 && (
                  <span className="px-1.5 py-0.5 rounded bg-zinc-800/80 border border-zinc-700/60 text-[10px] font-mono text-zinc-400 shrink-0">
                    {file.mergedEditCount} {tr('次修改', 'edits')}
                  </span>
                )}
                <span
                  className="text-[11px] font-mono text-zinc-500 truncate"
                  title={toWindowsPath(file.filePath)}
                >
                  {toWindowsPath(file.filePath)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1.5 font-mono text-[10px]">
                  {file.additions > 0 && (
                    <span className="text-emerald-400 font-semibold">+{file.additions}</span>
                  )}
                  {file.deletions > 0 && (
                    <span className="text-rose-400 font-semibold">-{file.deletions}</span>
                  )}
                  {file.status === 'added' && file.additions === 0 && (
                    <span className="text-blue-400">{tr('新建', 'New')}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCopySingleFile(file, itemKey)
                  }}
                  className="p-1 text-zinc-400 hover:text-emerald-300 rounded hover:bg-zinc-800 transition-colors cursor-pointer"
                  title={tr('复制该文件Diff', 'Copy file diff')}
                >
                  {copiedFileKey === itemKey ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <div onClick={(e) => e.stopPropagation()}>
                  <FileActionMenu filePath={file.filePath} />
                </div>
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-zinc-400" />
                )}
              </div>
            </div>

            {/* Accordion File Diff Body */}
            {!isCollapsed && (
              <div className="border-t border-[#232730] p-1 bg-[#090a0c]">
                <DiffViewer payload={file} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  ) : (
    <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 bg-[#090a0c] min-w-0">
      <DiffViewer payload={payload!} />
    </div>
  )

  const footer = (
    <div className="px-3 py-1.5 border-t border-[#1f2228] bg-[#0f1115] text-[10px] text-zinc-500 flex items-center justify-between select-none">
      <span>{tr('按 Esc 或点击右上角关闭', 'Press Esc or click top-right to close')}</span>
      <span className="font-mono text-zinc-600">
        {isTurnMode
          ? totalDiffs > uniqueFileCount
            ? isZh
              ? `${totalDiffs} 处改动已修改 (${uniqueFileCount} 个文件)`
              : `${totalDiffs} DIFFS MODIFIED (${uniqueFileCount} ${uniqueFileCount === 1 ? 'FILE' : 'FILES'})`
            : isZh
            ? `${uniqueFileCount} 个文件已修改`
            : `${uniqueFileCount} ${uniqueFileCount === 1 ? 'FILE' : 'FILES'} MODIFIED`
          : payload?.tool?.toUpperCase()}
      </span>
    </div>
  )

  if (floating) {
    return (
      <ModalPortal>
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) close()
          }}
        >
          <div
            className="flex flex-col bg-[#0c0d0e] border border-[#272a30] overflow-hidden min-w-0"
            role="dialog"
            aria-modal="true"
            aria-label="File Diff Viewer"
            style={{
              width: 'min(88vw, 1100px)',
              height: 'min(86vh, 900px)',
              borderRadius: '12px',
              boxShadow: '0 20px 48px rgba(0, 0, 0, 0.45)',
            }}
          >
            {header}
            {body}
            {footer}
          </div>
        </div>
      </ModalPortal>
    )
  }

  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 w-[min(48vw,720px)] min-w-[360px] flex flex-col border-l border-[#272a30] bg-[#0c0d0e]/95 backdrop-blur-md shadow-2xl transition-transform duration-200 ease-out"
      role="dialog"
      aria-label="File Diff Viewer"
    >
      {header}
      {body}
      {footer}
    </aside>
  )
}
