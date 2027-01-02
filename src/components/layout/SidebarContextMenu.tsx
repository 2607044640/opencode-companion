import { useState, useEffect, useRef } from 'react'
import {
  Archive,
  ArchiveRestore,
  Bookmark,
  Check,
  Copy,
  Edit3,
  FileDown,
  FileText,
  MapPin,
  Pin,
  Trash2,
} from 'lucide-react'
import type { Message, Session } from '../../types/opencode'
import { api } from '../../services/api'
import { exportSessionToMarkdown, extractSessionPrompts } from '../../utils/export-markdown'
import { isSessionPinned } from '../../utils/pinning'
import { isSessionArchived } from '../../utils/archiving'
import { isSessionUnread, markSessionRead, markSessionUnread } from '../../utils/session-unread'

// Coordinates and metadata for an active sidebar session context menu.
export interface SidebarContextMenuTarget {
  sessionId: string
  title: string
  x: number
  y: number
}

export interface SidebarContextMenuProps {
  contextMenu: SidebarContextMenuTarget
  sessions: Session[]
  activeSessionId: string | null
  activeSession?: Session | null
  messages: Message[]
  pinnedIds: string[]
  archivedIds: string[]
  unreadSessionIds: string[]
  isZh: boolean
  onClose: () => void
  onTogglePin: (sessionId: string) => void
  onToggleArchive: (sessionId: string) => void
  onStartRename: (sessionId: string, title: string) => void
  onShowInMap?: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => void
}

// Renders the viewport-clamped right-click session context menu with export, copy, pin, archive, and delete actions.
export function SidebarContextMenu({
  contextMenu,
  sessions,
  activeSessionId,
  activeSession,
  messages,
  pinnedIds,
  archivedIds,
  unreadSessionIds,
  isZh,
  onClose,
  onTogglePin,
  onToggleArchive,
  onStartRename,
  onShowInMap,
  onDeleteSession,
}: SidebarContextMenuProps) {
  const [copiedId, setCopiedId] = useState(false)
  const [copiedMd, setCopiedMd] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const contextMenuRef = useRef<HTMLDivElement>(null)

  // Dismiss context menu on outside click or Escape
  useEffect(() => {
    const handleDown = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') {
        onClose()
      } else if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    window.addEventListener('mousedown', handleDown, true)
    window.addEventListener('keydown', handleDown, true)
    return () => {
      window.removeEventListener('mousedown', handleDown, true)
      window.removeEventListener('keydown', handleDown, true)
    }
  }, [onClose])

  return (
    <div
      ref={contextMenuRef}
      style={{
        left: Math.min(contextMenu.x, window.innerWidth - 210),
        top: Math.min(contextMenu.y, window.innerHeight - 220),
      }}
      className="fixed z-50 min-w-[190px] rounded-xl border border-[#2a2e38] bg-[#12141a]/95 backdrop-blur-md p-1 shadow-2xl text-xs select-none animation-fade-in"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-2.5 py-1.5 text-[11px] text-zinc-400 font-mono truncate border-b border-zinc-800/60 mb-1 max-w-[200px]">
        {contextMenu.title}
      </div>

      {/* Toggle Pin in Context Menu */}
      <button
        type="button"
        onClick={() => {
          onTogglePin(contextMenu.sessionId)
          onClose()
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-sky-300 hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <Pin className="w-3.5 h-3.5 text-sky-400" />
        <span>
          {isSessionPinned(contextMenu.sessionId, pinnedIds)
            ? (isZh ? '取消置顶' : 'Unpin')
            : (isZh ? '置顶会话' : 'Pin Session')}
        </span>
      </button>

      {/* Mark Unread / Mark Read */}
      <button
        type="button"
        onClick={() => {
          const targetId = contextMenu.sessionId
          if (isSessionUnread(targetId, unreadSessionIds)) {
            markSessionRead(targetId)
          } else {
            markSessionUnread(targetId)
          }
          onClose()
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-sky-300 hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <Bookmark className="w-3.5 h-3.5 text-sky-400" />
        <span>
          {isSessionUnread(contextMenu.sessionId, unreadSessionIds)
            ? (isZh ? '标为已读' : 'Mark as Read')
            : (isZh ? '标为未读' : 'Mark Unread')}
        </span>
      </button>

      {/* Toggle Archive in Context Menu */}
      <button
        type="button"
        onClick={() => {
          onToggleArchive(contextMenu.sessionId)
          onClose()
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-sky-300 hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        {isSessionArchived(contextMenu.sessionId, archivedIds) ? (
          <>
            <ArchiveRestore className="w-3.5 h-3.5 text-sky-400" />
            <span>{isZh ? '恢复会话 (取消归档)' : 'Restore Session'}</span>
          </>
        ) : (
          <>
            <Archive className="w-3.5 h-3.5 text-sky-400" />
            <span>{isZh ? '归档会话' : 'Archive Session'}</span>
          </>
        )}
      </button>

      {/* Rename */}
      <button
        type="button"
        onClick={() => {
          onStartRename(contextMenu.sessionId, contextMenu.title)
          onClose()
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-white hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <Edit3 className="w-3.5 h-3.5 text-zinc-400" />
        <span>{isZh ? '重命名' : 'Rename'}</span>
      </button>

      {/* Put into Map */}
      {onShowInMap && (
        <button
          type="button"
          onClick={() => {
            onShowInMap(contextMenu.sessionId)
            onClose()
          }}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-sky-300 hover:bg-sky-950/30 transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <MapPin className="w-3.5 h-3.5 text-sky-400" />
            <span>{isZh ? '放入地图' : 'Add to Map'}</span>
          </span>
          <span className="text-[10px] font-mono text-sky-500/70">Ctrl+M</span>
        </button>
      )}

      {/* Export Markdown */}
      <button
        type="button"
        onClick={async () => {
          try {
            const targetId = contextMenu.sessionId
            const targetSession =
              sessions.find((s) => s.id === targetId) || (activeSession?.id === targetId ? activeSession : null)
            const targetMsgs =
              activeSessionId === targetId && messages.length > 0
                ? messages
                : await api.getMessages(targetId)
            const md = exportSessionToMarkdown(targetSession, targetMsgs)
            if (navigator.clipboard) {
              await navigator.clipboard.writeText(md)
            }
            setCopiedMd(true)
            window.dispatchEvent(
              new CustomEvent('opencode:toast', {
                detail: { message: isZh ? '已导出并复制会话 Markdown' : 'Copied Session Markdown' },
              })
            )
            setTimeout(() => {
              setCopiedMd(false)
              onClose()
            }, 500)
          } catch (err) {
            console.error('Failed to export markdown:', err)
            onClose()
          }
        }}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-white hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          {copiedMd ? (
            <Check className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <FileDown className="w-3.5 h-3.5 text-sky-400" />
          )}
          <span>{copiedMd ? (isZh ? '已导出 Markdown' : 'Exported Markdown') : (isZh ? '导出 Markdown' : 'Export Markdown')}</span>
        </div>
        <span className="text-[10px] font-mono text-zinc-500">.md</span>
      </button>

      {/* Copy Prompt */}
      <button
        type="button"
        onClick={async () => {
          try {
            const targetId = contextMenu.sessionId
            const targetMsgs =
              activeSessionId === targetId && messages.length > 0
                ? messages
                : await api.getMessages(targetId)
            const prompts = extractSessionPrompts(targetMsgs)
            if (prompts.length > 0) {
              if (navigator.clipboard) {
                await navigator.clipboard.writeText(prompts.join('\n\n---\n\n'))
              }
              setCopiedPrompt(true)
              window.dispatchEvent(
                new CustomEvent('opencode:toast', {
                  detail: {
                    message:
                      prompts.length === 1
                        ? (isZh ? '已复制会话 Prompt' : 'Copied prompt')
                        : (isZh ? `已复制全部 ${prompts.length} 条 Prompt` : `Copied ${prompts.length} prompts`),
                  },
                })
              )
              setTimeout(() => {
                setCopiedPrompt(false)
                onClose()
              }, 500)
            } else {
              window.dispatchEvent(
                new CustomEvent('opencode:toast', {
                  detail: { message: isZh ? '当前会话暂无用户 Prompt' : 'No prompt found in session' },
                })
              )
              onClose()
            }
          } catch (err) {
            console.error('Failed to copy prompt:', err)
            onClose()
          }
        }}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-white hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2">
          {copiedPrompt ? (
            <Check className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-cyan-400" />
          )}
          <span>{copiedPrompt ? (isZh ? '已复制 Prompt' : 'Copied Prompt') : (isZh ? '复制会话 Prompt' : 'Copy Prompt')}</span>
        </div>
        <span className="text-[10px] font-mono text-zinc-500">Prompt</span>
      </button>

      {/* Copy Session ID */}
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(contextMenu.sessionId)
            setCopiedId(true)
            setTimeout(() => {
              setCopiedId(false)
              onClose()
            }, 500)
          } catch {
            onClose()
          }
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-zinc-200 hover:text-white hover:bg-zinc-800/80 transition-colors cursor-pointer"
      >
        {copiedId ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-emerald-400">{isZh ? '已复制会话 ID' : 'Copied Session ID'}</span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5 text-zinc-400" />
            <span>{isZh ? '复制会话 ID' : 'Copy Session ID'}</span>
          </>
        )}
      </button>

      <div className="h-px bg-zinc-800/60 my-1" />

      {/* Delete Session */}
      <button
        type="button"
        onClick={() => {
          const targetId = contextMenu.sessionId
          const targetTitle = contextMenu.title
          onClose()
          if (confirm(isZh ? `确定要删除会话 "${targetTitle}" 吗？` : `Delete session "${targetTitle}"?`)) {
            onDeleteSession(targetId)
          }
        }}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-rose-400 hover:text-rose-200 hover:bg-rose-950/40 transition-colors cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>{isZh ? '删除会话' : 'Delete Session'}</span>
      </button>
    </div>
  )
}
