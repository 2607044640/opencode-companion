import { useState, useEffect } from 'react'
import { Archive, Folder, GripVertical, Pin, PinOff } from 'lucide-react'
import type { Session } from '../../types/opencode'
import { SessionTrailingIndicator } from '../common/SessionStatusIndicator'
import { formatPinnedShortcutLabel, reorderPinnedSessionIds } from '../../utils/pinning'
import { formatCompactTime } from '../../utils/sidebar-helpers'
import { isSessionUnread } from '../../utils/session-unread'
import type { SidebarContextMenuTarget } from './SidebarContextMenu'

export interface SidebarPinnedSectionProps {
  pinnedSessions: Session[]
  activeSessionId: string | null
  editingSessionId: string | null
  searchQuery: string
  showStatusDots: boolean
  showTimestamps: boolean
  busySessionIds: string[]
  unreadSessionIds: string[]
  isZh: boolean
  getSessionProjectName: (session: Session) => string
  onReorderPinned: (nextIds: string[]) => void
  onSelectSession: (id: string) => void
  onPreviewSession: (session: Session, mouseX: number, mouseY: number) => void
  onOpenContextMenu: (target: SidebarContextMenuTarget) => void
  onArchiveSession: (sessionId: string, e?: React.MouseEvent) => void
  onTogglePinSession: (sessionId: string, e?: React.MouseEvent) => void
}

// Renders draggable pinned sessions with Ctrl-held shortcut hint badges (Ctrl+1..0).
export function SidebarPinnedSection({
  pinnedSessions,
  activeSessionId,
  editingSessionId,
  searchQuery,
  showStatusDots,
  showTimestamps,
  busySessionIds,
  unreadSessionIds,
  isZh,
  getSessionProjectName,
  onReorderPinned,
  onSelectSession,
  onPreviewSession,
  onOpenContextMenu,
  onArchiveSession,
  onTogglePinSession,
}: SidebarPinnedSectionProps) {
  const [isCtrlHeld, setIsCtrlHeld] = useState(false)
  const [draggingSessionId, setDraggingSessionId] = useState<string | null>(null)
  const [dragOverSessionId, setDragOverSessionId] = useState<string | null>(null)
  const hasPinned = pinnedSessions.length > 0

  useEffect(() => {
    if (!hasPinned) {
      return
    }
    const clearCtrl = () => setIsCtrlHeld(false)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (document.querySelector('[role="dialog"], [data-floating-modal]')) {
        setIsCtrlHeld(false)
        return
      }
      if ((e.key === 'Control' || e.key === 'Meta' || e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        setIsCtrlHeld(true)
      } else if (e.altKey || e.shiftKey) {
        setIsCtrlHeld(false)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        setIsCtrlHeld(false)
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        setIsCtrlHeld(false)
      }
    }
    const onVisibilityChange = () => {
      if (document.hidden) setIsCtrlHeld(false)
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', clearCtrl)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      setIsCtrlHeld(false)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', clearCtrl)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [hasPinned])

  if (pinnedSessions.length === 0) {
    return null
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-[#8b949e] uppercase tracking-wider">
        <span className="flex items-center gap-1.5">
          <Pin className="w-3 h-3 text-zinc-400 rotate-45" />
          {isZh ? '置顶会话' : 'Pinned Conversations'}
        </span>
        <span className="text-[10px] text-zinc-500 font-mono">
          {pinnedSessions.length}
        </span>
      </div>

      <div className="space-y-1">
        {pinnedSessions.map((session, idx) => {
          const isActive = activeSessionId === session.id
          const projectName = getSessionProjectName(session)
          const timeLabel = formatCompactTime(session.time?.updated || session.time?.created)
          const isDragging = draggingSessionId === session.id
          const isDragOver = dragOverSessionId === session.id && !isDragging
          const safeTitle = (session.title && session.title.trim()) || (isZh ? '未命名会话' : 'Untitled session')
          const shortcutLabel = !searchQuery.trim() ? formatPinnedShortcutLabel(idx) : null
          const showShortcutBadge = isCtrlHeld && Boolean(shortcutLabel)

          return (
            <div
              key={`pinned-${session.id}`}
              draggable={editingSessionId !== session.id}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-opencode-pinned-id', session.id)
                e.dataTransfer.effectAllowed = 'move'
                setDraggingSessionId(session.id)
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-opencode-pinned-id')) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (dragOverSessionId !== session.id) {
                    setDragOverSessionId(session.id)
                  }
                }
              }}
              onDragLeave={() => {
                if (dragOverSessionId === session.id) {
                  setDragOverSessionId(null)
                }
              }}
              onDrop={(e) => {
                if (e.dataTransfer.types.includes('application/x-opencode-pinned-id')) {
                  e.preventDefault()
                  const sourceId = e.dataTransfer.getData('application/x-opencode-pinned-id')
                  if (sourceId && sourceId !== session.id) {
                    const nextIds = reorderPinnedSessionIds(sourceId, session.id)
                    onReorderPinned(nextIds)
                  }
                  setDraggingSessionId(null)
                  setDragOverSessionId(null)
                }
              }}
              onDragEnd={() => {
                setDraggingSessionId(null)
                setDragOverSessionId(null)
              }}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault()
                  e.stopPropagation()
                  onPreviewSession(session, e.clientX, e.clientY)
                  return
                }
                onSelectSession(session.id)
              }}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onOpenContextMenu({
                  sessionId: session.id,
                  title: safeTitle,
                  x: e.clientX,
                  y: e.clientY,
                })
              }}
              className={`group relative flex flex-col px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-all ${
                isActive
                  ? 'bg-[#1f202b] text-white border border-transparent shadow-sm'
                  : 'text-[#c9d1d9] hover:bg-[#161920] hover:text-white border border-transparent'
              } ${isDragging ? 'opacity-40 border-dashed border-sky-500/60' : ''} ${
                isDragOver ? 'ring-2 ring-sky-500/80 bg-sky-950/20 border-sky-500/60' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span title={isZh ? '拖拽调整置顶顺序' : 'Drag to reorder'} className="shrink-0 flex items-center">
                    <GripVertical className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-400 cursor-grab active:cursor-grabbing opacity-0 group-hover:opacity-100 transition-opacity" />
                  </span>
                  <span className="truncate flex-1 font-medium text-left" title={safeTitle}>
                    {safeTitle}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {showShortcutBadge ? (
                    <kbd
                      data-testid={`pinned-shortcut-${idx === 9 ? 0 : idx + 1}`}
                      className="px-2 py-0.5 rounded-full bg-[#1e222e] border border-[#343b50] text-[10px] font-mono font-medium text-zinc-300 shadow-xs shrink-0 select-none"
                    >
                      {shortcutLabel}
                    </kbd>
                  ) : (
                    <>
                      <SessionTrailingIndicator
                        isRunning={showStatusDots && Boolean(busySessionIds.includes(session.id))}
                        isUnread={showStatusDots && isSessionUnread(session.id, unreadSessionIds)}
                        runningTitle={isZh ? '正在进行中…' : 'In progress…'}
                        unreadTitle={isZh ? '新消息未读' : 'Unread'}
                        fallback={
                          showTimestamps ? (
                            <span className="text-[10px] text-zinc-500 font-mono">{timeLabel}</span>
                          ) : null
                        }
                      />
                      <button
                        type="button"
                        onClick={(e) => onArchiveSession(session.id, e)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-400 hover:text-zinc-200 rounded transition-opacity cursor-pointer"
                        title={isZh ? '归档会话' : 'Archive session'}
                      >
                        <Archive className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => onTogglePinSession(session.id, e)}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-zinc-400 hover:text-zinc-200 rounded transition-opacity cursor-pointer"
                        title={isZh ? '取消置顶' : 'Unpin'}
                      >
                        <PinOff className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 mt-0.5">
                <Folder className="w-3 h-3 text-zinc-500" />
                <span className="truncate">{projectName}</span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
