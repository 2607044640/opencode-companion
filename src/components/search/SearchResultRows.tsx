import {
  Search, Folder, MessageSquare, Loader2, User, Bot, Sparkles,
  Archive, ArchiveRestore, Hash, Pin, Network,
} from 'lucide-react'
import type { Session } from '../../types/opencode'
import type { TranslationDictionary } from '../../utils/i18n'
import { isSessionArchived } from '../../utils/archiving'
import { isSessionPinned } from '../../utils/pinning'
import type { SessionProjectBadge } from '../../utils/session-workspace'
import { isSwarmWorkerSession } from '../../utils/swarm-helpers'
import { HighlightedText } from '../map/canvas/HighlightedText'
import {
  AntigravityRunningIndicator,
  SessionUnreadDot,
} from '../common/SessionStatusIndicator'
import type { MessageSearchHit, SearchMode } from './search-types'
import { FALLBACK_SEARCH_BADGE } from './session-title-search'

function formatSessionTime(timestamp?: number, t?: TranslationDictionary): string {
  if (!timestamp) return ''
  const now = Date.now()
  const diff = now - timestamp
  const oneMinute = 60 * 1000
  const oneHour = 60 * oneMinute
  const oneDay = 24 * oneHour

  if (diff < oneMinute) return t ? t.search.timeJustNow : '刚刚'
  if (diff < oneHour) return t ? t.search.timeMinutesAgo(Math.floor(diff / oneMinute)) : `${Math.floor(diff / oneMinute)} 分钟前`
  if (diff < oneDay) return t ? t.search.timeHoursAgo(Math.floor(diff / oneHour)) : `${Math.floor(diff / oneHour)} 小时前`
  if (diff < 2 * oneDay) return t ? t.search.timeYesterday : '昨天'
  if (diff < 7 * oneDay) return t ? t.search.timeDaysAgo(Math.floor(diff / oneDay)) : `${Math.floor(diff / oneDay)} 天前`

  const date = new Date(timestamp)
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  const hours = date.getHours().toString().padStart(2, '0')
  const minutes = date.getMinutes().toString().padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}

interface SearchRowStatusAndActionsProps {
  readonly sessionId: string
  readonly timeDisplay: string
  readonly pinnedIds: string[]
  readonly archivedIds: string[]
  readonly unreadSessionIds?: readonly string[]
  readonly busySessionIds?: readonly string[]
  readonly isZh: boolean
  readonly onTogglePinRow: (e: React.MouseEvent, sessionId: string) => void
  readonly onToggleArchiveRow: (e: React.MouseEvent, sessionId: string) => void
}

function SearchRowStatusAndActions({
  sessionId,
  timeDisplay,
  pinnedIds,
  archivedIds,
  unreadSessionIds,
  busySessionIds,
  isZh,
  onTogglePinRow,
  onToggleArchiveRow,
}: SearchRowStatusAndActionsProps) {
  const pinned = isSessionPinned(sessionId, pinnedIds)
  const archived = isSessionArchived(sessionId, archivedIds)

  return (
    <div className="flex items-center gap-2 shrink-0">
      {Boolean(busySessionIds?.includes(sessionId)) && (
        <AntigravityRunningIndicator />
      )}

      {Boolean(unreadSessionIds?.includes(sessionId)) && (
        <SessionUnreadDot title={isZh ? '新消息未读' : 'Unread'} />
      )}

      {pinned && (
        <span title={isZh ? '已置顶' : 'Pinned'} className="shrink-0 flex items-center group-hover:hidden">
          <Pin className="w-3 h-3 text-zinc-500 rotate-45" />
        </span>
      )}

      <div
        className="hidden group-hover:flex items-center gap-0.5 shrink-0"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={(e) => onTogglePinRow(e, sessionId)}
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            pinned
              ? 'text-sky-400 hover:bg-white/[0.1]'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08]'
          }`}
          title={pinned ? (isZh ? '取消置顶' : 'Unpin') : (isZh ? '置顶对话' : 'Pin')}
        >
          <Pin className={`w-3.5 h-3.5 ${pinned ? 'rotate-45 fill-current' : 'rotate-45'}`} />
        </button>
        <button
          type="button"
          onClick={(e) => onToggleArchiveRow(e, sessionId)}
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            archived
              ? 'text-amber-300 hover:bg-white/[0.1]'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08]'
          }`}
          title={archived ? (isZh ? '取消归档' : 'Unarchive') : (isZh ? '归档对话' : 'Archive')}
        >
          {archived ? (
            <ArchiveRestore className="w-3.5 h-3.5" />
          ) : (
            <Archive className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      <span className="text-xs text-zinc-500 tabular-nums">
        {timeDisplay}
      </span>
    </div>
  )
}

// Props for rendering session title/ID rows or message hit rows inside the search modal.
export interface SearchResultRowsProps {
  readonly searchMode: SearchMode
  readonly query: string
  readonly filteredSessions: readonly Session[]
  readonly filteredSessionIds: readonly Session[]
  readonly messageHits: readonly MessageSearchHit[]
  readonly isSearchingMessages: boolean
  readonly safeIndex: number
  readonly sessionProjectMap: ReadonlyMap<string, SessionProjectBadge>
  readonly pinnedIds: string[]
  readonly archivedIds: string[]
  readonly unreadSessionIds?: readonly string[]
  readonly busySessionIds?: readonly string[]
  readonly t: TranslationDictionary
  readonly isZh: boolean
  readonly onSelectSessionAction: (sessionId: string, messageId?: string) => void
  readonly onTogglePinRow: (e: React.MouseEvent, sessionId: string) => void
  readonly onToggleArchiveRow: (e: React.MouseEvent, sessionId: string) => void
}

// Renders empty states and interactive session or message search hit rows with status indicators.
export function SearchResultRows({
  searchMode,
  query,
  filteredSessions,
  filteredSessionIds,
  messageHits,
  isSearchingMessages,
  safeIndex,
  sessionProjectMap,
  pinnedIds,
  archivedIds,
  unreadSessionIds,
  busySessionIds,
  t,
  isZh,
  onSelectSessionAction,
  onTogglePinRow,
  onToggleArchiveRow,
}: SearchResultRowsProps) {
  if (searchMode === 'titles' || searchMode === 'session_id') {
    const visibleSessions = searchMode === 'titles' ? filteredSessions : filteredSessionIds
    if (visibleSessions.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center py-20 text-center text-zinc-500 space-y-2">
          <Search className="w-8 h-8 text-zinc-600 mb-1" />
          <div className="text-sm font-medium text-zinc-400">
            {query ? t.search.searchNoResults(query) : t.search.noSessionsFound}
          </div>
          <div className="text-xs text-zinc-600">
            {query ? t.search.searchTryOther : t.search.noSessionsHint}
          </div>
        </div>
      )
    }

    return (
      <>
        {visibleSessions.map((session, index) => {
          const isActive = index === safeIndex
          const projMeta = sessionProjectMap.get(session.id) || FALLBACK_SEARCH_BADGE
          const timeDisplay = formatSessionTime(session.time?.updated || session.time?.created, t)
          const isSwarm = isSwarmWorkerSession(session)
          const isArchived = isSessionArchived(session.id, archivedIds)

          return (
            <div
              key={session.id}
              data-index={index}
              onClick={() => onSelectSessionAction(session.id)}
              className={`session-search-item group px-3 py-2 rounded-lg flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                isActive
                  ? 'bg-white/[0.08] text-zinc-100'
                  : 'bg-transparent hover:bg-white/[0.04] text-zinc-300'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {isSwarm ? (
                  <Network className="w-4 h-4 text-violet-400/80 shrink-0" />
                ) : isArchived ? (
                  <Archive className="w-4 h-4 text-zinc-500 shrink-0" />
                ) : (
                  <MessageSquare className={`w-4 h-4 shrink-0 ${isActive ? 'text-zinc-300' : 'text-zinc-500'}`} />
                )}

                <span
                  className={`truncate text-[13px] font-medium ${
                    isActive ? 'text-white' : 'text-zinc-200/90'
                  }`}
                  title={session.title || 'Untitled Session'}
                >
                  <HighlightedText
                    text={session.title || 'Untitled Session'}
                    query={query}
                    preset="sky"
                  />
                </span>

                <span
                  className="inline-flex items-center gap-1 text-xs text-zinc-500 shrink-0"
                  title={`工程: ${projMeta.name}`}
                >
                  <Folder className="w-3 h-3 text-zinc-500/80 shrink-0" />
                  <span className="truncate max-w-[140px]">{projMeta.name}</span>
                </span>

                {(searchMode === 'session_id' ||
                  (query.trim() && session.id.toLowerCase().includes(query.trim().toLowerCase()))) && (
                  <span
                    className="inline-flex items-center gap-0.5 font-mono text-[10px] text-zinc-400 bg-white/[0.05] px-1.5 py-0.5 rounded shrink-0 max-w-[200px] truncate"
                    title={`Session ID: ${session.id}`}
                  >
                    <Hash className="w-2.5 h-2.5 text-sky-400/80 shrink-0" />
                    <HighlightedText
                      text={session.id}
                      query={query}
                      preset="sky"
                    />
                  </span>
                )}

                {isSwarm && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-300 shrink-0"
                    title={isZh ? 'Swarm Worker 子对话（点击在右侧栏打开）' : 'Swarm Worker session (opens in Right Side Panel)'}
                  >
                    Swarm
                  </span>
                )}

                {isArchived && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] bg-white/[0.06] text-zinc-400 shrink-0"
                    title={isZh ? '此会话已归档' : 'Archived conversation'}
                  >
                    {isZh ? '已归档' : 'Archived'}
                  </span>
                )}
              </div>

              <SearchRowStatusAndActions
                sessionId={session.id}
                timeDisplay={timeDisplay}
                pinnedIds={pinnedIds}
                archivedIds={archivedIds}
                unreadSessionIds={unreadSessionIds}
                busySessionIds={busySessionIds}
                isZh={isZh}
                onTogglePinRow={onTogglePinRow}
                onToggleArchiveRow={onToggleArchiveRow}
              />
            </div>
          )
        })}
      </>
    )
  }

  if (messageHits.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center text-zinc-500 space-y-2">
        {isSearchingMessages ? (
          <>
            <Loader2 className="w-8 h-8 text-sky-400 animate-spin mb-1" />
            <div className="text-sm font-medium text-zinc-300">
              {t.search.searchingMessages}
            </div>
            <div className="text-xs text-zinc-500">
              正在扫描工作区会话消息内容并建立高速检索索引...
            </div>
          </>
        ) : !query.trim() ? (
          <>
            <Sparkles className="w-8 h-8 text-sky-400/80 mb-1" />
            <div className="text-sm font-medium text-zinc-300">
              跨会话消息全文字段搜索
            </div>
            <div className="text-xs text-zinc-500 max-w-md">
              输入任意函数名、报错堆栈、关键词或讨论片段，直接定位具体会话并高亮跳转至对应对话回合。
            </div>
          </>
        ) : (
          <>
            <Search className="w-8 h-8 text-zinc-600 mb-1" />
            <div className="text-sm font-medium text-zinc-400">
              {t.search.noMessageHits(query)}
            </div>
            <div className="text-xs text-zinc-600">
              {t.search.noMessageHitsHint}
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <>
      {messageHits.map((hit, index) => {
        const isActive = index === safeIndex
        const timeDisplay = formatSessionTime(hit.timestamp, t)

        return (
          <div
            key={`${hit.sessionId}-${hit.messageId}-${hit.turnIndex}`}
            data-index={index}
            onClick={() => onSelectSessionAction(hit.sessionId, hit.messageId)}
            className={`session-search-item group px-3 py-2 rounded-lg flex flex-col gap-1.5 cursor-pointer transition-colors ${
              isActive
                ? 'bg-white/[0.08] text-zinc-100'
                : 'bg-transparent hover:bg-white/[0.04] text-zinc-300'
            }`}
          >
            {/* Top line: Role icon + Session Title + inline Folder + Time */}
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {hit.role === 'user' ? (
                  <User className="w-3.5 h-3.5 text-cyan-400/80 shrink-0" />
                ) : (
                  <Bot className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}

                <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                  #{hit.turnIndex}
                </span>

                <span
                  className={`truncate text-[13px] font-medium ${
                    isActive ? 'text-white' : 'text-zinc-200/90'
                  }`}
                  title={hit.sessionTitle}
                >
                  {hit.sessionTitle}
                </span>

                <span className="inline-flex items-center gap-1 text-xs text-zinc-500 shrink-0">
                  <Folder className="w-3 h-3 text-zinc-500/80 shrink-0" />
                  <span className="truncate max-w-[120px]">{hit.projectName || 'Project'}</span>
                </span>

                {isSessionArchived(hit.sessionId, archivedIds) && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] bg-white/[0.06] text-zinc-400 shrink-0"
                    title={isZh ? '此会话已归档' : 'Archived conversation'}
                  >
                    {isZh ? '已归档' : 'Archived'}
                  </span>
                )}
              </div>

              <SearchRowStatusAndActions
                sessionId={hit.sessionId}
                timeDisplay={timeDisplay}
                pinnedIds={pinnedIds}
                archivedIds={archivedIds}
                unreadSessionIds={unreadSessionIds}
                busySessionIds={busySessionIds}
                isZh={isZh}
                onTogglePinRow={onTogglePinRow}
                onToggleArchiveRow={onToggleArchiveRow}
              />
            </div>

            {/* Bottom Snippet Line with highlighted matching keywords */}
            <div className="pl-5">
              <div
                className={`text-xs font-mono px-2.5 py-1.5 rounded-md transition-colors leading-relaxed break-all ${
                  isActive
                    ? 'bg-white/[0.05] text-zinc-200'
                    : 'bg-white/[0.03] text-zinc-400'
                }`}
              >
                <HighlightedText text={hit.snippet} query={query} />
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
