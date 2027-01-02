import {
  ArrowLeft,
  ArrowRight,
  Clock,
  Columns3,
  History,
  PanelLeftClose,
  PanelTopClose,
  PanelTopOpen,
  Plus,
  Search,
} from 'lucide-react'
import type { Message, Session } from '../../types/opencode'
import type { BackendMode } from '../../utils/backend-mode'
import { BackendModeToggle } from './BackendModeToggle'
import { ShortcutMenu } from './ShortcutMenu'

// Shared navigation and overlay-trigger props used by both expanded and collapsed sidebar chrome.
export interface SidebarSharedChromeProps {
  activeSessionId: string | null
  activeSession?: Session | null
  messages?: Message[]
  isHeaderVisible?: boolean
  onOpenSearch?: () => void
  onOpenSessionBoard?: () => void
  onOpenBackgroundTasks?: () => void
  onOpenSubagentTopology?: () => void
  onToggleSidebar?: () => void
  onOpenMapAndLocate?: (sessionId?: string) => void
  onAddSessionToMap?: (sessionId: string) => void
  onOpenModelRouter?: () => void
  onGetSessionJson?: () => Promise<string>
  onToggleZenMode?: () => void
  onOpenFind?: () => void
  onToggleHeader?: () => void
  onOpenColorTheme?: () => void
}

export interface SidebarTopBarProps extends SidebarSharedChromeProps {
  isZh: boolean
  searchQuery: string
  onSearchChange: (q: string) => void
  onNewSession: (directory?: string) => void
  onOpenScheduledTasks?: () => void
  canGoBack: boolean
  canGoForward: boolean
  onHistoryBack?: () => void
  onHistoryForward?: () => void
  backendMode: BackendMode
  backendSwitching: boolean
  onSelectBackendMode?: (mode: BackendMode) => void
}

// Renders the expanded sidebar top action bar, runtime mode switch, and compact search trigger.
export function SidebarTopBar({
  isZh,
  activeSessionId,
  activeSession,
  messages = [],
  searchQuery,
  onSearchChange,
  onNewSession,
  onOpenSearch,
  onOpenSessionBoard,
  onOpenScheduledTasks,
  onOpenBackgroundTasks,
  onOpenSubagentTopology,
  onToggleSidebar,
  canGoBack,
  canGoForward,
  onHistoryBack,
  onHistoryForward,
  onOpenMapAndLocate,
  onAddSessionToMap,
  onOpenModelRouter,
  onGetSessionJson,
  onToggleZenMode,
  onOpenFind,
  isHeaderVisible = true,
  onToggleHeader,
  onOpenColorTheme,
  backendMode,
  backendSwitching,
  onSelectBackendMode,
}: SidebarTopBarProps) {
  return (
    <>
      {/* 1. Top Action Buttons Bar (icon-only row with hover tooltips) */}
      <div className="h-11 px-2.5 flex items-center justify-between border-b border-[#1f1f2c] bg-[#12121a]">
        {/* Left: Sidebar Toggle, Top Bar Toggle, Back, Forward */}
        <div className="flex items-center gap-1">
          {/* Toggle Sidebar [|] */}
          <div className="relative group">
            <button
              type="button"
              onClick={onToggleSidebar}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] transition-colors cursor-pointer"
              title={isZh ? '收起侧边栏 (Ctrl+B)' : 'Hide Sidebar (Ctrl+B)'}
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
            <div className="absolute left-0 top-full mt-1.5 hidden group-hover:flex items-center gap-1 px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '收起侧边栏' : 'Hide Sidebar'}</span>
              <kbd className="text-[9px] font-mono text-zinc-400 bg-zinc-800 px-1 py-0.5 rounded">Ctrl+B</kbd>
            </div>
          </div>

          {/* Toggle Top Bar (Ctrl+Alt+B) */}
          <div className="relative group">
            <button
              type="button"
              onClick={onToggleHeader}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                !isHeaderVisible
                  ? 'text-sky-400 hover:text-sky-300 hover:bg-[#1f232b]'
                  : 'text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b]'
              }`}
              title={
                isZh
                  ? isHeaderVisible
                    ? '隐藏上方栏 (Ctrl+Alt+B)'
                    : '显示上方栏 (Ctrl+Alt+B)'
                  : isHeaderVisible
                  ? 'Hide Top Bar (Ctrl+Alt+B)'
                  : 'Show Top Bar (Ctrl+Alt+B)'
              }
            >
              {isHeaderVisible ? <PanelTopClose className="w-4 h-4" /> : <PanelTopOpen className="w-4 h-4" />}
            </button>
            <div className="absolute left-0 top-full mt-1.5 hidden group-hover:flex items-center gap-1 px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? (isHeaderVisible ? '隐藏上方栏' : '显示上方栏') : (isHeaderVisible ? 'Hide Top Bar' : 'Show Top Bar')}</span>
              <kbd className="text-[9px] font-mono text-zinc-400 bg-zinc-800 px-1 py-0.5 rounded">Ctrl+Alt+B</kbd>
            </div>
          </div>

          {/* History Back (←) */}
          <div className="relative group">
            <button
              type="button"
              onClick={onHistoryBack}
              disabled={!canGoBack}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
              title={isZh ? '后退到上一个会话 (Alt+← / 侧键后退 / Alt+左键)' : 'Back to previous session (Alt+← / Side Button Back / Alt+Left Click)'}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="absolute left-0 top-full mt-1.5 hidden group-hover:flex items-center px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '后退 (Alt+← / 侧键 / Alt+左键)' : 'Back (Alt+← / Side / Alt+Left)'}</span>
            </div>
          </div>

          {/* History Forward (→) */}
          <div className="relative group">
            <button
              type="button"
              onClick={onHistoryForward}
              disabled={!canGoForward}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] disabled:opacity-30 disabled:hover:bg-transparent transition-colors cursor-pointer"
              title={isZh ? '前进到下一个会话 (Alt+→ / 侧键前进 / Alt+右键)' : 'Forward to next session (Alt+→ / Side Button Forward / Alt+Right Click)'}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <div className="absolute left-0 top-full mt-1.5 hidden group-hover:flex items-center px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '前进 (Alt+→ / 侧键 / Alt+右键)' : 'Forward (Alt+→ / Side / Alt+Right)'}</span>
            </div>
          </div>
        </div>

        {/* Right: New Session (+), Conversation History (Ctrl+K), Session Board, Scheduled Tasks, Tools */}
        <div className="flex items-center gap-1">
          {/* New Conversation (+) */}
          <div className="relative group">
            <button
              type="button"
              onClick={() => onNewSession()}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-sky-400 hover:bg-[#1f232b] transition-colors cursor-pointer"
              title={isZh ? '新建会话 (Ctrl+N)' : 'New Conversation (Ctrl+N)'}
            >
              <Plus className="w-4 h-4" />
            </button>
            <div className="absolute right-0 top-full mt-1.5 hidden group-hover:flex items-center gap-1 px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '新建对话' : 'New Conversation'}</span>
              <kbd className="text-[9px] font-mono text-zinc-400 bg-zinc-800 px-1 py-0.5 rounded">Ctrl+N</kbd>
            </div>
          </div>

          {/* Conversation History (Clock-arrow / Ctrl+K) */}
          <div className="relative group">
            <button
              type="button"
              onClick={onOpenSearch}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] transition-colors cursor-pointer"
              title={isZh ? '历史记录与搜索 (Ctrl+K)' : 'Conversation History (Ctrl+K)'}
            >
              <History className="w-4 h-4" />
            </button>
            <div className="absolute right-0 top-full mt-1.5 hidden group-hover:flex items-center gap-1 px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '对话历史' : 'Conversation History'}</span>
              <kbd className="text-[9px] font-mono text-zinc-400 bg-zinc-800 px-1 py-0.5 rounded">Ctrl+K</kbd>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSessionBoard}
            className="p-1.5 rounded-md text-[#8b949e] hover:text-sky-400 hover:bg-[#1f232b] transition-colors"
            title={isZh ? '会话整理看板 (Ctrl+Shift+S)' : 'Session board (Ctrl+Shift+S)'}
            aria-label={isZh ? '会话整理看板' : 'Session board'}
          >
            <Columns3 className="w-4 h-4" />
          </button>

          {/* Scheduled Tasks */}
          <div className="relative group">
            <button
              type="button"
              onClick={onOpenScheduledTasks}
              className="p-1.5 rounded-md text-[#8b949e] hover:text-sky-400 hover:bg-[#1f232b] transition-colors cursor-pointer"
              title={isZh ? '计划任务调度 (Scheduled Tasks)' : 'Scheduled Tasks'}
            >
              <Clock className="w-4 h-4" />
            </button>
            <div className="absolute right-0 top-full mt-1.5 hidden group-hover:flex items-center px-2 py-1 rounded bg-[#1c1f26] border border-[#2d323d] text-[11px] text-[#f0f6fc] whitespace-nowrap z-50 shadow-xl pointer-events-none">
              <span>{isZh ? '计划任务' : 'Scheduled Tasks'}</span>
            </div>
          </div>

          {/* Shortcuts & Tools Menu (···) */}
          <ShortcutMenu
            activeSession={activeSession}
            activeSessionId={activeSessionId}
            messages={messages}
            onOpenMapAndLocate={onOpenMapAndLocate}
            onAddSessionToMap={onAddSessionToMap}
            onOpenSearch={onOpenSearch}
            onOpenModelRouter={onOpenModelRouter}
            onOpenBackgroundTasks={onOpenBackgroundTasks}
            onOpenSubagentTopology={onOpenSubagentTopology}
            onGetSessionJson={onGetSessionJson}
            onToggleZenMode={onToggleZenMode}
            onOpenFind={onOpenFind}
            isHeaderVisible={isHeaderVisible}
            onToggleHeader={onToggleHeader}
            onOpenColorTheme={onOpenColorTheme}
            compact
            popoverPlacement="bottom"
          />
        </div>
      </div>

      {/* 2. Runtime Mode Switch & Compact Search Input Bar */}
      <div className="p-2 border-b border-[#21242b] bg-[#0e1014] space-y-1.5">
        {onSelectBackendMode && (
          <BackendModeToggle
            mode={backendMode}
            switching={backendSwitching}
            isZh={isZh}
            onSelectMode={onSelectBackendMode}
          />
        )}
        <div
          className="relative cursor-pointer group"
          onClick={() => onOpenSearch?.()}
        >
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[#656d76] group-hover:text-zinc-300 transition-colors" />
          <input
            id="session-search-input"
            type="text"
            readOnly={Boolean(onOpenSearch)}
            placeholder={isZh ? '搜索会话...' : 'Search conversations...'}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onClick={(e) => {
              if (onOpenSearch) {
                e.preventDefault()
                e.stopPropagation()
                onOpenSearch()
              }
            }}
            onFocus={(e) => {
              if (onOpenSearch) {
                e.target.blur()
                onOpenSearch()
              }
            }}
            className="w-full bg-[#15181d] border border-[#242830] text-xs text-[#e6edf3] pl-8 pr-12 py-1.5 rounded-md placeholder-[#656d76] focus:outline-none focus:border-[#388bfd] cursor-pointer"
          />
          <kbd className="absolute right-2 top-2 px-1 py-0.5 text-[9px] font-mono text-zinc-500 bg-zinc-800/80 border border-zinc-700/60 rounded pointer-events-none group-hover:text-zinc-300 transition-colors">
            Ctrl K
          </kbd>
        </div>
      </div>
    </>
  )
}
