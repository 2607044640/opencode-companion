import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { ChevronDown, ChevronRight, Folder, Settings, HelpCircle, Plus, SlidersHorizontal } from 'lucide-react'
import type { Project, Session, SessionStatusPayload, TodoItem } from '../../types/opencode'
import type { SessionGroup } from '../../hooks/useSessions'
import type { SettingsTab } from '../settings/SettingsModal'
import { TodoButton } from '../chat/TodoButton'
import { useDaemonHeartbeat } from '../../utils/daemon-heartbeat'
import { matchCanonicalWorkspace } from '../../services/api'
import { useI18n } from '../../utils/i18n'
import { isUnpromotedSideQuestionSession } from '../../utils/side-question-helpers'
import { isSwarmWorkerSession } from '../../utils/swarm-helpers'
import { usePreferences } from '../../utils/preferences'
import { SessionPreviewPopover } from '../search/SessionPreviewPopover'
import { AntigravityRunningIndicator, SessionUnreadDot } from '../common/SessionStatusIndicator'
import { getVisiblePinnedSessions, isSessionPinned, sortProjectsByLatestActivity } from '../../utils/pinning'
import { doesSessionBelongToProject, DEFAULT_FOLDER_LIMIT, getVisibleSessions } from '../../utils/sidebar-helpers'
import { isSessionUnread } from '../../utils/session-unread'
import { isProjectSelected } from '../../utils/app-helpers'
import type { BackendMode } from '../../utils/backend-mode'
import { SidebarOptionsMenu } from './SidebarOptionsMenu'
import { filterSidebarSessions, hasActiveSidebarViewFilter, sortSidebarSessions } from './sidebar-view-options'
import { SidebarCollapsedRail } from './SidebarCollapsedRail'
import { SidebarTopBar, type SidebarSharedChromeProps } from './SidebarTopBar'
import { SidebarPinnedSection } from './SidebarPinnedSection'
import { SidebarSessionRow } from './SidebarSessionRow'
import { SidebarContextMenu, type SidebarContextMenuTarget } from './SidebarContextMenu'
import { useSidebarCollections } from './useSidebarCollections'

export interface SidebarProps extends SidebarSharedChromeProps {
  isOpen?: boolean
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (id: string | null) => void
  groupedSessions: SessionGroup[]
  sessions?: Session[]
  todos?: TodoItem[] | null
  sessionStatus?: SessionStatusPayload
  runKnown?: boolean
  unreadSessionIds?: string[]
  busySessionIds?: string[]
  onSelectSession: (id: string) => void
  onNewSession: (directory?: string) => void
  onDeleteSession: (id: string) => void
  searchQuery: string
  onSearchChange: (q: string) => void
  onOpenSettings: (tab?: SettingsTab) => void
  onOpenScheduledTasks?: () => void
  canGoBack?: boolean
  canGoForward?: boolean
  onHistoryBack?: () => void
  onHistoryForward?: () => void
  onUpdateSessionTitle?: (sessionId: string, newTitle: string) => void
  onShowInMap?: (sessionId: string) => void
  onOpenRelayHub?: () => void
  onDaemonRestored?: () => void
  onDaemonLost?: () => void
  backendMode?: BackendMode
  backendSwitching?: boolean
  onSelectBackendMode?: (mode: BackendMode) => void
}

function getProjectDisplayName(proj?: Project | null): string {
  if (!proj) return 'All Projects'
  if (proj.name) return proj.name
  if (proj.worktree && proj.worktree !== '/') {
    const parts = proj.worktree.split('/').filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return proj.id || 'Project'
}

export function Sidebar({
  isOpen = true,
  projects,
  selectedProjectId,
  onSelectProject,
  groupedSessions: _groupedSessions,
  sessions = [],
  todos,
  sessionStatus,
  runKnown = true,
  unreadSessionIds,
  busySessionIds = [],
  onSelectSession,
  onNewSession,
  onDeleteSession,
  searchQuery,
  onSearchChange,
  onOpenSettings,
  onOpenScheduledTasks,
  canGoBack = false,
  canGoForward = false,
  onHistoryBack,
  onHistoryForward,
  onUpdateSessionTitle,
  onShowInMap,
  onOpenRelayHub,
  onDaemonRestored,
  onDaemonLost,
  backendMode = 'linux',
  backendSwitching = false,
  onSelectBackendMode,
  ...chromeProps
}: SidebarProps) {
  const { activeSessionId, activeSession, messages = [], isHeaderVisible = true } = chromeProps
  const { lang } = useI18n()
  const isZh = lang === 'zh-CN'
  const { prefs } = usePreferences()
  const safeUnreadIds = unreadSessionIds || []

  // Diagnostic state monitoring for AI inspection (replacing removed visual status dots)
  const { state: daemonState, attempt: daemonAttempt } = useDaemonHeartbeat({
    onRestored: onDaemonRestored,
    onLost: onDaemonLost,
  })

  useEffect(() => {
    const diag = {
      timestamp: new Date().toISOString(),
      daemon: { state: daemonState, attempt: daemonAttempt },
      session: { status: sessionStatus?.type || 'idle', runKnown },
      loopback: '127.0.0.1 (hardened isolated loopback)',
    }
    try {
      ;(window as any).__ocCompanionDiagnostics = diag
    } catch {}
    console.log('[Companion:Diagnostics]', JSON.stringify(diag))
  }, [daemonState, daemonAttempt, sessionStatus, runKnown])

  const {
    pinnedIds,
    setPinnedIds,
    archivedIds,
    viewOptions,
    expandedProjects,
    folderLimits,
    handleChangeViewOptions,
    handleMarkAllRead,
    handleSeeMore,
    toggleProjectExpand,
    handleTogglePin,
    handleToggleArchive,
    handleArchive,
    handleUnarchive,
  } = useSidebarCollections(projects, isZh)

  const [previewTarget, setPreviewTarget] = useState<{ session: Session; mouseX: number; mouseY: number } | null>(null)
  const [isViewOptionsOpen, setIsViewOptionsOpen] = useState(false)
  const viewOptionsBtnRef = useRef<HTMLButtonElement | null>(null)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [contextMenu, setContextMenu] = useState<SidebarContextMenuTarget | null>(null)

  const canonicalProjects = useMemo(
    () => projects.filter((p) => p.id !== 'global' && Boolean(matchCanonicalWorkspace(p.worktree, p.name))),
    [projects]
  )

  const sessionMap = useMemo(() => {
    const map = new Map<string, Session>()
    sessions.forEach((s) => map.set(s.id, s))
    return map
  }, [sessions])

  // Pinned sessions list (strictly excluding archived; respects onlyUnread and searchQuery)
  const pinnedSessions = useMemo(() => {
    let list = getVisiblePinnedSessions(sessions, pinnedIds, archivedIds)
    if (viewOptions.onlyUnread) {
      const unreadSet = new Set(unreadSessionIds || [])
      list = list.filter((s) => unreadSet.has(s.id))
    }
    if (!searchQuery.trim()) return list
    const q = searchQuery.toLowerCase()
    return list.filter((s) => (s.title || '').toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
  }, [sessions, pinnedIds, archivedIds, unreadSessionIds, viewOptions.onlyUnread, searchQuery])

  // Filter sessions by viewOptions (archivedOnly hides archived by default!) and search query
  const filteredSessions = useMemo(() => {
    const base = sessions.filter((s) => !isUnpromotedSideQuestionSession(s) && !isSwarmWorkerSession(s))
    const scoped = filterSidebarSessions(base, viewOptions, archivedIds, unreadSessionIds || [])
    if (!searchQuery.trim()) return scoped
    const q = searchQuery.toLowerCase()
    return scoped.filter((s) => (s.title || '').toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
  }, [sessions, viewOptions, archivedIds, unreadSessionIds, searchQuery])

  const unpinnedFilteredSessions = useMemo(() => {
    const pinnedSet = new Set(pinnedIds)
    return filteredSessions.filter((s) => !pinnedSet.has(s.id))
  }, [filteredSessions, pinnedIds])

  const flatSortedSessions = useMemo(
    () => sortSidebarSessions(unpinnedFilteredSessions, viewOptions.sortBy),
    [unpinnedFilteredSessions, viewOptions.sortBy]
  )

  const projectSessionsMap = useMemo(() => {
    const map = new Map<string, Session[]>()
    canonicalProjects.forEach((proj) => {
      const matched = unpinnedFilteredSessions.filter((sess) => doesSessionBelongToProject(sess, proj))
      map.set(proj.id, sortSidebarSessions(matched, viewOptions.sortBy))
    })
    return map
  }, [canonicalProjects, unpinnedFilteredSessions, viewOptions.sortBy])

  const sortedCanonicalProjects = useMemo(() => {
    const sorted = sortProjectsByLatestActivity<Project, Session>(
      canonicalProjects,
      projectSessionsMap,
      (p) => matchCanonicalWorkspace(p.worktree, p.name)?.name || getProjectDisplayName(p)
    )
    if (viewOptions.archivedOnly || viewOptions.onlyUnread) {
      return sorted.filter((proj) => (projectSessionsMap.get(proj.id) || []).length > 0)
    }
    return sorted
  }, [canonicalProjects, projectSessionsMap, viewOptions.archivedOnly, viewOptions.onlyUnread])

  useEffect(() => {
    setEditingSessionId(null)
  }, [activeSessionId])

  const handleCloseContextMenu = useCallback(() => setContextMenu(null), [])
  const handleClosePreview = useCallback(() => setPreviewTarget(null), [])

  const handleStartRename = (sessionId: string, initialTitle: string) => {
    setEditingSessionId(sessionId)
    setEditingTitle(initialTitle)
  }

  const handleCommitTitle = () => {
    const trimmed = editingTitle.trim()
    if (editingSessionId && trimmed) {
      const current = sessionMap.get(editingSessionId)
      if (current && trimmed !== current.title) {
        onUpdateSessionTitle?.(editingSessionId, trimmed)
      }
    }
    setEditingSessionId(null)
  }

  const handlePreviewSession = (session: Session, mouseX: number, mouseY: number) => {
    setPreviewTarget({ session, mouseX, mouseY })
  }

  const getSessionProjectName = (session: Session): string => {
    for (const proj of canonicalProjects) {
      if (doesSessionBelongToProject(session, proj)) {
        const canonical = matchCanonicalWorkspace(proj.worktree, proj.name)
        return canonical?.name || getProjectDisplayName(proj)
      }
    }
    return 'APISpace'
  }

  const isStealthActive = Boolean(prefs.translucentUiChrome ?? prefs.translucentPromptInput) && !contextMenu

  if (isOpen === false) {
    return (
      <SidebarCollapsedRail
        {...chromeProps}
        isHeaderVisible={isHeaderVisible}
        messages={messages}
        isZh={isZh}
        isStealthActive={isStealthActive}
        collapseNavRailTopButtons={prefs.collapseNavRailTopButtons}
        projects={projects}
        todos={todos}
        previewTarget={previewTarget}
        onClosePreview={handleClosePreview}
        onSelectSession={onSelectSession}
        onOpenSettings={onOpenSettings}
        onOpenRelayHub={onOpenRelayHub}
      />
    )
  }

  const renderSessionRow = (session: Session, showProjectBadge: boolean) => (
    <SidebarSessionRow
      key={`${viewOptions.archivedOnly ? 'arch-' : ''}${session.id}`}
      session={session}
      isActive={activeSessionId === session.id}
      isPinned={isSessionPinned(session.id, pinnedIds)}
      isArchivedRow={viewOptions.archivedOnly}
      isEditing={editingSessionId === session.id}
      editingTitle={editingTitle}
      isRunning={viewOptions.showStatusDots && Boolean(busySessionIds.includes(session.id))}
      isUnread={viewOptions.showStatusDots && isSessionUnread(session.id, safeUnreadIds)}
      showTimestamps={viewOptions.showTimestamps}
      showWorktreeSubtitle={viewOptions.showWorktreeSubtitle}
      projectBadgeName={showProjectBadge ? getSessionProjectName(session) : undefined}
      isZh={isZh}
      onSelectSession={onSelectSession}
      onStartRename={handleStartRename}
      onEditingTitleChange={setEditingTitle}
      onCommitTitle={handleCommitTitle}
      onCancelEdit={() => setEditingSessionId(null)}
      onPreviewSession={handlePreviewSession}
      onOpenContextMenu={setContextMenu}
      onTogglePin={handleTogglePin}
      onArchive={handleArchive}
      onUnarchive={handleUnarchive}
      onDeleteSession={onDeleteSession}
    />
  )

  const renderSeeMoreButton = (folderKey: string, nextStep: number, remaining: number, withTooltip: boolean) => (
    <button
      type="button"
      onClick={(e) => handleSeeMore(folderKey, e)}
      className="w-full flex items-center justify-between px-2.5 py-1.5 mt-1 rounded text-[11px] font-medium text-zinc-400 hover:text-zinc-200 bg-[#161922]/60 hover:bg-[#1f2430] border border-zinc-800/50 hover:border-zinc-700/80 transition-all cursor-pointer group"
      title={
        withTooltip
          ? isZh
            ? `点击展开更多会话 (加载 +${nextStep} 个，还剩 ${remaining} 个)`
            : `Click to see more sessions (+${nextStep}, ${remaining} left)`
          : undefined
      }
    >
      <div className="flex items-center gap-1.5">
        <ChevronDown
          className={`w-3 h-3 text-zinc-500 group-hover:text-zinc-300${withTooltip ? ' transition-transform group-hover:translate-y-0.5' : ''}`}
        />
        <span>{isZh ? '查看更多 (See more)' : 'See more'}</span>
        <span className="text-[10px] text-zinc-500 font-mono">(+{nextStep})</span>
      </div>
      <span className={`text-[10px] text-zinc-500 font-mono${withTooltip ? ' group-hover:text-zinc-400' : ''}`}>
        {remaining} {isZh ? '个未显示' : 'left'}
      </span>
    </button>
  )

  const emptyListMessage = viewOptions.archivedOnly
    ? isZh ? '暂无已归档会话' : 'No archived conversations'
    : isZh ? '暂无符合条件的会话' : 'No matching conversations'

  return (
    <aside
      className={`w-64 sm:w-[260px] h-full flex flex-col shrink-0 border-r border-[#1f1f2c] bg-[#0f0f15] text-[#c9d1d9] select-none ${
        isStealthActive ? 'opacity-25 hover:opacity-100 focus-within:opacity-100 transition-all duration-300' : ''
      }`}
    >
      <SidebarTopBar
        {...chromeProps}
        isHeaderVisible={isHeaderVisible}
        messages={messages}
        isZh={isZh}
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        onNewSession={onNewSession}
        onOpenScheduledTasks={onOpenScheduledTasks}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onHistoryBack={onHistoryBack}
        onHistoryForward={onHistoryForward}
        backendMode={backendMode}
        backendSwitching={backendSwitching}
        onSelectBackendMode={onSelectBackendMode}
      />

      {/* 3. Main Tree Scroll Area */}
      <div className="flex-1 overflow-y-auto p-2 space-y-4">
        <SidebarPinnedSection
          pinnedSessions={pinnedSessions}
          activeSessionId={activeSessionId}
          editingSessionId={editingSessionId}
          searchQuery={searchQuery}
          showStatusDots={viewOptions.showStatusDots}
          showTimestamps={viewOptions.showTimestamps}
          busySessionIds={busySessionIds}
          unreadSessionIds={safeUnreadIds}
          isZh={isZh}
          getSessionProjectName={getSessionProjectName}
          onReorderPinned={setPinnedIds}
          onSelectSession={onSelectSession}
          onPreviewSession={handlePreviewSession}
          onOpenContextMenu={setContextMenu}
          onArchiveSession={handleArchive}
          onTogglePinSession={handleTogglePin}
        />

        {/* Projects / Conversations Section */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-[#8b949e] uppercase tracking-wider">
            <span className="flex items-center gap-1.5 min-w-0">
              <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="truncate">
                {viewOptions.groupBy === 'flat'
                  ? viewOptions.archivedOnly
                    ? isZh ? '会话列表 (已归档)' : 'Conversations (Archived)'
                    : isZh ? '会话列表' : 'Conversations'
                  : viewOptions.archivedOnly
                    ? isZh ? '工程列表 (已归档)' : 'Projects (Archived)'
                    : isZh ? '工程列表' : 'Projects'}
              </span>
            </span>
            <div className="flex items-center gap-1 text-zinc-500 shrink-0">
              <button
                ref={viewOptionsBtnRef}
                type="button"
                onClick={() => setIsViewOptionsOpen((prev) => !prev)}
                className={`relative p-1 rounded transition-colors cursor-pointer ${
                  isViewOptionsOpen || hasActiveSidebarViewFilter(viewOptions)
                    ? 'text-zinc-100 bg-white/[0.08]'
                    : 'hover:text-zinc-200 hover:bg-white/[0.04]'
                }`}
                title={isZh ? '分组、排序与归档筛选' : 'Group, sort & archive filters'}
              >
                <SlidersHorizontal className="w-3 h-3" />
                {hasActiveSidebarViewFilter(viewOptions) && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-sky-400" />
                )}
              </button>
              <SidebarOptionsMenu
                isOpen={isViewOptionsOpen}
                anchorEl={viewOptionsBtnRef.current}
                options={viewOptions}
                isZh={isZh}
                onChangeOptions={handleChangeViewOptions}
                onMarkAllRead={handleMarkAllRead}
                onClose={() => setIsViewOptionsOpen(false)}
              />
            </div>
          </div>

          {viewOptions.groupBy === 'flat' ? (
            (() => {
              const { visibleItems, hasMore, remaining, nextStep } = getVisibleSessions(
                flatSortedSessions,
                folderLimits['_flat'] ?? DEFAULT_FOLDER_LIMIT
              )
              return (
                <div className="space-y-1 px-1">
                  {visibleItems.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-zinc-600 italic">{emptyListMessage}</div>
                  ) : (
                    <>
                      {visibleItems.map((session) => renderSessionRow(session, true))}
                      {hasMore && renderSeeMoreButton('_flat', nextStep, remaining, false)}
                    </>
                  )}
                </div>
              )
            })()
          ) : (
            <div className="space-y-1.5">
              {sortedCanonicalProjects.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-zinc-600 italic">{emptyListMessage}</div>
              ) : (
                sortedCanonicalProjects.map((proj) => {
                  const canonical = matchCanonicalWorkspace(proj.worktree, proj.name)
                  const projName = canonical?.name || getProjectDisplayName(proj)
                  const isExpanded = expandedProjects[proj.id] ?? true
                  const projSessions = projectSessionsMap.get(proj.id) || []
                  const isSelectedProject = isProjectSelected(proj, selectedProjectId)
                  const { visibleItems, hasMore, remaining, nextStep } = getVisibleSessions(
                    projSessions,
                    folderLimits[proj.id] ?? DEFAULT_FOLDER_LIMIT
                  )

                  return (
                    <div key={proj.id} className="rounded-lg overflow-hidden">
                      <div
                        onClick={() => {
                          toggleProjectExpand(proj.id)
                          onSelectProject(proj.id)
                        }}
                        className={`group flex items-center justify-between px-2 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                          isSelectedProject
                            ? 'bg-[#1a1d24] text-white'
                            : 'text-[#8b949e] hover:bg-[#14161b] hover:text-[#e6edf3]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                          )}
                          <Folder className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          <span className="truncate">{projName}</span>
                          {viewOptions.showStatusDots &&
                            (projSessions.some((s) => busySessionIds.includes(s.id)) ? (
                              <AntigravityRunningIndicator title={isZh ? '该工程下有正在运行的会话' : 'Sessions running in project'} />
                            ) : projSessions.some((s) => isSessionUnread(s.id, safeUnreadIds)) ? (
                              <SessionUnreadDot
                                className="w-1.5 h-1.5 shadow-[0_0_6px_#3b82f6]"
                                title={isZh ? '包含未读会话' : 'Contains unread session'}
                              />
                            ) : null)}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] text-zinc-600 font-mono mr-1">{projSessions.length}</span>
                          {!viewOptions.archivedOnly && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onNewSession(proj.worktree)
                              }}
                              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-zinc-700/60 text-zinc-400 hover:text-white transition-opacity"
                              title={isZh ? `在 ${projName} 中新建对话` : `New session in ${projName}`}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pl-5 pr-1 py-1 space-y-1 border-l border-zinc-800/60 ml-3.5 mt-0.5">
                          {projSessions.length === 0 ? (
                            <div className="py-2 text-[11px] text-zinc-600 italic">{isZh ? '暂无会话' : 'No sessions'}</div>
                          ) : (
                            <>
                              {visibleItems.map((session) => renderSessionRow(session, false))}
                              {hasMore && renderSeeMoreButton(proj.id, nextStep, remaining, true)}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* 4. Bottom Action Bar with Settings & Docs */}
      <div className="p-2 border-t border-[#21242b] flex flex-col gap-2 bg-[#0e1014] text-xs text-[#8b949e]">
        <div className="flex items-center justify-between pt-0.5">
          <button
            type="button"
            onClick={() => onOpenSettings()}
            className="flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#161920] hover:text-[#f0f6fc] transition-colors cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{isZh ? '系统设置' : 'Settings'}</span>
          </button>
          <div className="flex items-center gap-1.5">
            {todos && todos.length > 0 && <TodoButton todos={todos} compact placement="top" />}
            <a
              href="https://opencode.ai/docs"
              target="_blank"
              rel="noreferrer"
              className="flex items-center p-1 rounded hover:bg-[#161920] hover:text-[#f0f6fc] transition-colors"
              title={isZh ? '帮助文档' : 'Documentation'}
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </div>

      {contextMenu && (
        <SidebarContextMenu
          contextMenu={contextMenu}
          sessions={sessions}
          activeSessionId={activeSessionId}
          activeSession={activeSession}
          messages={messages}
          pinnedIds={pinnedIds}
          archivedIds={archivedIds}
          unreadSessionIds={safeUnreadIds}
          isZh={isZh}
          onClose={handleCloseContextMenu}
          onTogglePin={handleTogglePin}
          onToggleArchive={handleToggleArchive}
          onStartRename={handleStartRename}
          onShowInMap={onShowInMap}
          onDeleteSession={onDeleteSession}
        />
      )}

      {previewTarget && (
        <SessionPreviewPopover
          session={previewTarget.session}
          mouseX={previewTarget.mouseX}
          mouseY={previewTarget.mouseY}
          projects={projects}
          onClose={handleClosePreview}
          onSelectSession={(id) => {
            handleClosePreview()
            onSelectSession(id)
          }}
        />
      )}
    </aside>
  )
}
