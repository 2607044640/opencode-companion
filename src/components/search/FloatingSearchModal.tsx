import { useState, useCallback } from 'react'
import { X, Loader2 } from 'lucide-react'
import { ModalPortal } from '../common/ModalPortal'
import { AntigravityRunningIndicator } from '../common/SessionStatusIndicator'
import type { Session, Project } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import { useFloatingSearch } from './useFloatingSearch'
import { SearchModeMenu, SearchOptionsMenu } from './SearchToolbarMenus'
import { SearchResultRows } from './SearchResultRows'

export interface FloatingSearchModalProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly onSelectSession: (sessionId: string, messageId?: string) => void
  readonly sessions: readonly Session[]
  readonly projects: readonly Project[]
  readonly initialSelectedProjectId?: string | null
  readonly unreadSessionIds?: readonly string[]
  readonly busySessionIds?: readonly string[]
  readonly swarmWorkerSessions?: readonly Session[]
  readonly onSelectSwarmWorker?: (session: Session) => void
}

export { AntigravityRunningIndicator }

export function FloatingSearchModal(props: FloatingSearchModalProps) {
  if (!props.isOpen) {
    return null
  }

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        data-modal="floating-search"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none"
        style={{
          backdropFilter: 'blur(6px)',
          background: 'rgba(0, 0, 0, 0.42)',
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            props.onClose()
          }
        }}
      >
        <div
          className="flex flex-col bg-[#111318]/80 backdrop-blur-2xl border border-white/[0.08] text-[#e6edf3] overflow-hidden"
          style={{
            width: '85vw',
            height: '85vh',
            maxWidth: '98vw',
            maxHeight: '96vh',
            borderRadius: '14px',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
          }}
        >
          <FloatingSearchContent {...props} />
        </div>
      </div>
    </ModalPortal>
  )
}

function FloatingSearchContent({
  onClose,
  onSelectSession,
  sessions,
  projects,
  initialSelectedProjectId,
  unreadSessionIds,
  busySessionIds,
  swarmWorkerSessions,
  onSelectSwarmWorker,
}: FloatingSearchModalProps) {
  const { t, lang } = useI18n()
  const isZh = lang === 'zh-CN'
  const [activeMenu, setActiveMenu] = useState<'mode' | 'options' | null>(null)

  const closeMenus = useCallback(() => setActiveMenu(null), [])
  const toggleModeMenu = useCallback(
    () => setActiveMenu((prev) => (prev === 'mode' ? null : 'mode')),
    []
  )
  const toggleOptionsMenu = useCallback(
    () => setActiveMenu((prev) => (prev === 'options' ? null : 'options')),
    []
  )
  const closeModeMenu = useCallback(
    () => setActiveMenu((prev) => (prev === 'mode' ? null : prev)),
    []
  )
  const closeOptionsMenu = useCallback(
    () => setActiveMenu((prev) => (prev === 'options' ? null : prev)),
    []
  )

  const {
    archivedIds,
    pinnedIds,
    includeSwarmWorkers,
    statusFilter,
    searchMode,
    query,
    selectedProjectIdFilter,
    isSearchingMessages,
    searchInputRef,
    listContainerRef,
    searchableSwarmWorkers,
    sessionProjectMap,
    filterProjectOptions,
    filteredSessions,
    filteredSessionIds,
    messageHits,
    safeIndex,
    handleCompositionStart,
    handleCompositionEnd,
    handleSwitchMode,
    handleQueryChange,
    handleClearQuery,
    handleToggleStatusFilter,
    handleSelectProjectFilter,
    handleToggleSwarmWorkers,
    handleSelectSessionAction,
    handleTogglePinRow,
    handleToggleArchiveRow,
    handleSearchKeyDown,
    handleNonInteractiveMouseDown,
  } = useFloatingSearch({
    onClose,
    onSelectSession,
    sessions,
    projects,
    initialSelectedProjectId,
    unreadSessionIds,
    swarmWorkerSessions,
    onSelectSwarmWorker,
    hasOpenMenu: activeMenu !== null,
    onCloseMenus: closeMenus,
  })

  const activeResultCount =
    searchMode === 'titles'
      ? filteredSessions.length
      : searchMode === 'session_id'
        ? filteredSessionIds.length
        : messageHits.length

  return (
    <>
      <style>{`
        /* Native WebKit Search Artifact Elimination */
        .a1-search-input::-webkit-search-cancel-button,
        .a1-search-input::-webkit-search-decoration,
        .a1-search-input::-webkit-search-results-button,
        .a1-search-input::-webkit-search-results-decoration {
          display: none !important;
          -webkit-appearance: none;
        }
        @keyframes searchPopoverIn {
          from {
            opacity: 0;
            transform: scale(0.95) translateY(-4px);
          }
          to {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
        .search-popover-menu {
          animation: searchPopoverIn 0.16s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @media (prefers-reduced-motion: reduce) {
          .search-popover-menu {
            animation: none;
          }
        }
      `}</style>

      {/* Minimalist Single-Row Top Bar */}
      <div
        className="h-12 border-b border-white/[0.06] px-3.5 flex items-center gap-2.5 bg-transparent shrink-0 relative z-20"
        onMouseDown={handleNonInteractiveMouseDown}
      >
        <SearchModeMenu
          isOpen={activeMenu === 'mode'}
          onToggle={toggleModeMenu}
          onClose={closeModeMenu}
          searchMode={searchMode}
          onSwitchMode={handleSwitchMode}
          t={t}
          isZh={isZh}
        />

        {/* Middle: Clean Borderless Search Input */}
        <div className="relative flex-1 min-w-[160px] flex items-center">
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            placeholder={
              searchMode === 'titles'
                ? t.search.placeholderTitles
                : searchMode === 'session_id'
                  ? t.search.placeholderSessionId
                  : t.search.placeholderMessages
            }
            className="a1-search-input w-full bg-transparent text-zinc-100 pr-7 py-1.5 text-[13px] border-0 focus:outline-none placeholder:text-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={handleClearQuery}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 p-1 rounded-md hover:bg-white/[0.06] transition-colors cursor-pointer"
              title={t.search.clearInput}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right: Loading indicator, Three-Dots (...) Options Popover, Minimal Close */}
        <div className="flex items-center gap-1 shrink-0">
          {searchMode === 'messages' && isSearchingMessages && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 mr-1" />
          )}

          <SearchOptionsMenu
            isOpen={activeMenu === 'options'}
            onToggle={toggleOptionsMenu}
            onClose={closeOptionsMenu}
            statusFilter={statusFilter}
            onToggleStatusFilter={handleToggleStatusFilter}
            selectedProjectIdFilter={selectedProjectIdFilter}
            onSelectProjectFilter={handleSelectProjectFilter}
            filterProjectOptions={filterProjectOptions}
            includeSwarmWorkers={includeSwarmWorkers}
            onToggleSwarmWorkers={handleToggleSwarmWorkers}
            swarmWorkerCount={searchableSwarmWorkers.length}
            searchMode={searchMode}
            resultCount={activeResultCount}
            totalSessionCount={sessions.length}
            t={t}
            isZh={isZh}
          />

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.07] rounded-lg transition-colors cursor-pointer"
            title={t.search.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main List Body Canvas */}
      <div
        ref={listContainerRef}
        className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5 bg-transparent"
        onMouseDown={handleNonInteractiveMouseDown}
      >
        <SearchResultRows
          searchMode={searchMode}
          query={query}
          filteredSessions={filteredSessions}
          filteredSessionIds={filteredSessionIds}
          messageHits={messageHits}
          isSearchingMessages={isSearchingMessages}
          safeIndex={safeIndex}
          sessionProjectMap={sessionProjectMap}
          pinnedIds={pinnedIds}
          archivedIds={archivedIds}
          unreadSessionIds={unreadSessionIds}
          busySessionIds={busySessionIds}
          t={t}
          isZh={isZh}
          onSelectSessionAction={handleSelectSessionAction}
          onTogglePinRow={handleTogglePinRow}
          onToggleArchiveRow={handleToggleArchiveRow}
        />
      </div>
    </>
  )
}
