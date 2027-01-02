import { useEffect, useRef, type RefObject } from 'react'
import {
  Folder, MessageSquare, FileText, Hash, Network, MoreHorizontal, ChevronDown, Check,
} from 'lucide-react'
import type { TranslationDictionary } from '../../utils/i18n'
import type { SearchMode } from './search-types'
import type { SearchStatusFilter } from './session-status-filter'
import type { SearchProjectFilterOption } from './useFloatingSearch'

function useOutsideClickDismiss(
  isOpen: boolean,
  containerRef: RefObject<HTMLDivElement | null>,
  onClose: () => void
) {
  useEffect(() => {
    if (!isOpen) return
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        onClose()
      }
    }
    window.addEventListener('mousedown', handlePointerDown)
    return () => window.removeEventListener('mousedown', handlePointerDown)
  }, [isOpen, containerRef, onClose])
}

// Props for the compact search mode selector pill and dropdown menu.
export interface SearchModeMenuProps {
  readonly isOpen: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly searchMode: SearchMode
  readonly onSwitchMode: (mode: SearchMode) => void
  readonly t: TranslationDictionary
  readonly isZh: boolean
}

// Renders the left search mode switcher pill and popover with outside-click cleanup.
export function SearchModeMenu({
  isOpen,
  onToggle,
  onClose,
  searchMode,
  onSwitchMode,
  t,
  isZh,
}: SearchModeMenuProps) {
  const modeMenuRef = useRef<HTMLDivElement | null>(null)
  useOutsideClickDismiss(isOpen, modeMenuRef, onClose)

  return (
    <div className="relative shrink-0" ref={modeMenuRef}>
      <button
        type="button"
        onClick={onToggle}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-xs font-medium transition-colors cursor-pointer"
        title={isZh ? '切换搜索模式' : 'Switch search mode'}
      >
        <span>
          {searchMode === 'titles'
            ? t.search.modeTitles
            : searchMode === 'session_id'
              ? t.search.modeSessionId
              : t.search.modeMessages}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
      </button>

      {isOpen && (
        <div className="search-popover-menu absolute left-0 top-full mt-1.5 w-44 rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1 z-50">
          {(
            [
              { id: 'titles', label: t.search.modeTitles, icon: MessageSquare },
              { id: 'session_id', label: t.search.modeSessionId, icon: Hash },
              { id: 'messages', label: t.search.modeMessages, icon: FileText },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = searchMode === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onSwitchMode(id)
                  onClose()
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-white/[0.09] text-white font-medium'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{label}</span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-sky-400" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Props for the three-dots status/project/swarm filter popover and result stats footer.
export interface SearchOptionsMenuProps {
  readonly isOpen: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly statusFilter: SearchStatusFilter
  readonly onToggleStatusFilter: (target: Exclude<SearchStatusFilter, 'all'>) => void
  readonly selectedProjectIdFilter: string
  readonly onSelectProjectFilter: (projectId: string) => void
  readonly filterProjectOptions: readonly SearchProjectFilterOption[]
  readonly includeSwarmWorkers: boolean
  readonly onToggleSwarmWorkers: () => void
  readonly swarmWorkerCount: number
  readonly searchMode: SearchMode
  readonly resultCount: number
  readonly totalSessionCount: number
  readonly t: TranslationDictionary
  readonly isZh: boolean
}

// Renders the three-dots filter/options dropdown popover with outside-click cleanup.
export function SearchOptionsMenu({
  isOpen,
  onToggle,
  onClose,
  statusFilter,
  onToggleStatusFilter,
  selectedProjectIdFilter,
  onSelectProjectFilter,
  filterProjectOptions,
  includeSwarmWorkers,
  onToggleSwarmWorkers,
  swarmWorkerCount,
  searchMode,
  resultCount,
  totalSessionCount,
  t,
  isZh,
}: SearchOptionsMenuProps) {
  const optionsMenuRef = useRef<HTMLDivElement | null>(null)
  useOutsideClickDismiss(isOpen, optionsMenuRef, onClose)

  const hasActiveFilter =
    selectedProjectIdFilter !== 'ALL' || includeSwarmWorkers || statusFilter !== 'all'

  return (
    <div className="relative" ref={optionsMenuRef}>
      <button
        type="button"
        onClick={onToggle}
        className={`relative p-1.5 rounded-lg transition-colors cursor-pointer ${
          isOpen
            ? 'bg-white/[0.1] text-zinc-100'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]'
        }`}
        title={isZh ? '筛选与更多选项' : 'Filters & options'}
      >
        <MoreHorizontal className="w-4 h-4" />
        {hasActiveFilter && (
          <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400" />
        )}
      </button>

      {isOpen && (
        <div className="search-popover-menu origin-top-right absolute right-0 top-full mt-1.5 w-64 max-h-[70vh] overflow-y-auto rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1.5 z-50 space-y-1.5">
          {/* Status Filter Section (Unread / Archived) */}
          <div>
            <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              {isZh ? '状态筛选' : 'Filter'}
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => onToggleStatusFilter('unread')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  statusFilter === 'unread'
                    ? 'bg-white/[0.09] text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="truncate">{isZh ? '仅看未读' : 'Only Unread'}</span>
                {statusFilter === 'unread' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
              </button>
              <button
                type="button"
                onClick={() => onToggleStatusFilter('archived')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  statusFilter === 'archived'
                    ? 'bg-white/[0.09] text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="truncate">{isZh ? '仅看已归档' : 'Only Archived'}</span>
                {statusFilter === 'archived' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
              </button>
            </div>
          </div>

          {/* Project Filter Section */}
          <div className="border-t border-white/[0.06] pt-1.5">
            <div className="px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              {t.search.filterByProject}
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              <button
                type="button"
                onClick={() => onSelectProjectFilter('ALL')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  selectedProjectIdFilter === 'ALL'
                    ? 'bg-white/[0.09] text-white font-medium'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="truncate">{t.search.allProjects}</span>
                {selectedProjectIdFilter === 'ALL' && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
              </button>
              {filterProjectOptions.map((opt) => {
                const active = selectedProjectIdFilter === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSelectProjectFilter(opt.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-white/[0.09] text-white font-medium'
                        : 'text-zinc-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Folder className="w-3 h-3 text-zinc-500 shrink-0" />
                      <span className="truncate">{opt.name}</span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Swarm Worker Toggle */}
          {swarmWorkerCount > 0 && (
            <div className="border-t border-white/[0.06] pt-1.5">
              <button
                type="button"
                onClick={onToggleSwarmWorkers}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  includeSwarmWorkers
                    ? 'bg-violet-500/15 text-violet-200'
                    : 'text-zinc-300 hover:bg-white/[0.05]'
                }`}
                title={
                  isZh
                    ? '在搜索结果中包含未 Promote 的 Swarm Worker 子对话'
                    : 'Include unpromoted Swarm Worker sub-sessions in search'
                }
              >
                <span className="flex items-center gap-2">
                  <Network className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>{isZh ? '含 Swarm Worker' : 'Swarm Workers'}</span>
                  <span className="font-mono text-[10px] text-zinc-500">{swarmWorkerCount}</span>
                </span>
                {includeSwarmWorkers && <Check className="w-3.5 h-3.5 text-violet-400 shrink-0" />}
              </button>
            </div>
          )}

          {/* Stats Footer inside popover */}
          <div className="border-t border-white/[0.06] pt-1.5 px-2.5 pb-1 flex items-center justify-between text-[11px] text-zinc-500 font-mono">
            <span>{isZh ? '当前结果' : 'Results'}</span>
            {searchMode === 'titles' || searchMode === 'session_id' ? (
              <span>
                <strong className="text-zinc-300">{resultCount}</strong> / {totalSessionCount}
              </span>
            ) : (
              <span>
                <strong className="text-zinc-300">{resultCount}</strong> {isZh ? '条命中' : 'hits'}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
