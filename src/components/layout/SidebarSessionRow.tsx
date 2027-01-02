import { Archive, ArchiveRestore, MoreHorizontal, Pin, Trash2 } from 'lucide-react'
import type { Session } from '../../types/opencode'
import { SessionTrailingIndicator } from '../common/SessionStatusIndicator'
import { formatCompactTime } from '../../utils/sidebar-helpers'
import type { SidebarContextMenuTarget } from './SidebarContextMenu'

export interface SidebarSessionRowProps {
  session: Session
  isActive: boolean
  isPinned: boolean
  isArchivedRow: boolean
  isEditing: boolean
  editingTitle: string
  isRunning: boolean
  isUnread: boolean
  showTimestamps: boolean
  showWorktreeSubtitle: boolean
  projectBadgeName?: string
  isZh: boolean
  onSelectSession: (id: string) => void
  onStartRename: (sessionId: string, initialTitle: string) => void
  onEditingTitleChange: (nextTitle: string) => void
  onCommitTitle: () => void
  onCancelEdit: () => void
  onPreviewSession: (session: Session, mouseX: number, mouseY: number) => void
  onOpenContextMenu: (target: SidebarContextMenuTarget) => void
  onTogglePin: (sessionId: string, e?: React.MouseEvent) => void
  onArchive: (sessionId: string, e?: React.MouseEvent) => void
  onUnarchive: (sessionId: string, e?: React.MouseEvent) => void
  onDeleteSession: (id: string) => void
}

// Renders a sidebar session row with status indicators, inline rename, and hover quick actions.
export function SidebarSessionRow({
  session,
  isActive,
  isPinned,
  isArchivedRow,
  isEditing,
  editingTitle,
  isRunning,
  isUnread,
  showTimestamps,
  showWorktreeSubtitle,
  projectBadgeName,
  isZh,
  onSelectSession,
  onStartRename,
  onEditingTitleChange,
  onCommitTitle,
  onCancelEdit,
  onPreviewSession,
  onOpenContextMenu,
  onTogglePin,
  onArchive,
  onUnarchive,
  onDeleteSession,
}: SidebarSessionRowProps) {
  const timeLabel = formatCompactTime(session.time?.updated || session.time?.created)
  const fallbackTitle = isZh ? '未命名会话' : 'Untitled session'
  const displayTitle = (session.title && session.title.trim()) || fallbackTitle

  const subtitleParts: string[] = []
  if (projectBadgeName) {
    subtitleParts.push(projectBadgeName)
  }
  if (showWorktreeSubtitle && session.directory) {
    const parts = session.directory.replace(/\\/g, '/').split('/').filter(Boolean)
    const shortDir = parts.slice(-2).join('/')
    if (shortDir) subtitleParts.push(shortDir)
  }
  const subtitleText = subtitleParts.join(' · ')

  return (
    <div
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          e.stopPropagation()
          onPreviewSession(session, e.clientX, e.clientY)
          return
        }
        if (isActive && !isArchivedRow) {
          onStartRename(session.id, session.title || '')
        } else {
          onSelectSession(session.id)
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onOpenContextMenu({
          sessionId: session.id,
          title: displayTitle,
          x: e.clientX,
          y: e.clientY,
        })
      }}
      className={`group relative flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md text-xs cursor-pointer transition-all ${
        isActive
          ? 'bg-[#1f202b] text-white border border-transparent font-medium'
          : isArchivedRow
            ? 'text-zinc-400 hover:bg-[#15181e] hover:text-zinc-200 border border-transparent'
            : 'text-[#8b949e] hover:bg-[#15181e] hover:text-[#c9d1d9] border border-transparent'
      }`}
    >
      <div className="min-w-0 flex-1 flex flex-col">
        <div className="flex items-center gap-1.5 min-w-0">
          {isArchivedRow && (
            <Archive className="w-3 h-3 text-sky-500/70 shrink-0" />
          )}
          {isEditing ? (
            <input
              type="text"
              value={editingTitle}
              onChange={(e) => onEditingTitleChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  onCommitTitle()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  onCancelEdit()
                }
              }}
              onBlur={onCommitTitle}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              autoFocus
              className="bg-[#14171d] text-[#f0f6fc] border border-zinc-600 focus:border-sky-400 rounded px-1.5 py-0.5 text-xs outline-none flex-1 min-w-0 focus:ring-1 focus:ring-sky-400/30"
            />
          ) : (
            <span className="truncate text-left" title={displayTitle}>
              {displayTitle}
            </span>
          )}
        </div>
        {subtitleText && (
          <span className="text-[10px] text-zinc-500 font-mono truncate mt-0.5">
            {subtitleText}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <SessionTrailingIndicator
          isRunning={isRunning}
          isUnread={isUnread}
          runningTitle={isZh ? '正在进行中…' : 'In progress…'}
          unreadTitle={isZh ? '新消息未读' : 'Unread'}
          fallback={
            showTimestamps ? (
              <span className={`text-[10px] text-zinc-500 font-mono ${!isArchivedRow && isPinned ? 'hidden' : 'group-hover:hidden'}`}>
                {timeLabel}
              </span>
            ) : null
          }
        />

        {isArchivedRow ? (
          <>
            <button
              type="button"
              onClick={(e) => onUnarchive(session.id, e)}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-400 hover:text-sky-400 transition-opacity cursor-pointer"
              title={isZh ? '恢复会话 (取消归档)' : 'Unarchive session'}
            >
              <ArchiveRestore className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                if (confirm(isZh ? `确定彻底删除归档会话 "${session.title}" 吗？此操作无法撤销。` : `Permanently delete "${session.title}"?`)) {
                  onDeleteSession(session.id)
                }
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-400 hover:text-rose-400 transition-opacity cursor-pointer"
              title={isZh ? '彻底删除' : 'Delete permanently'}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={(e) => onTogglePin(session.id, e)}
              className={`p-0.5 rounded transition-all cursor-pointer ${
                isPinned
                  ? 'text-zinc-300 opacity-100'
                  : 'opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-zinc-200'
              }`}
              title={isPinned ? (isZh ? '取消置顶' : 'Unpin') : (isZh ? '置顶此会话' : 'Pin session')}
            >
              <Pin className={`w-3 h-3 ${isPinned ? 'fill-zinc-300' : ''}`} />
            </button>
            <button
              type="button"
              onClick={(e) => onArchive(session.id, e)}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-500 hover:text-zinc-200 transition-opacity cursor-pointer"
              title={isZh ? '归档会话' : 'Archive session'}
            >
              <Archive className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenContextMenu({
                  sessionId: session.id,
                  title: session.title || fallbackTitle,
                  x: e.clientX,
                  y: e.clientY,
                })
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-500 hover:text-white transition-opacity"
              title={isZh ? '更多操作' : 'More options'}
            >
              <MoreHorizontal className="w-3 h-3" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
