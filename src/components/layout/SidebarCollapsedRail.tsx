import {
  Columns3,
  PanelLeftOpen,
  PanelTopClose,
  PanelTopOpen,
  Settings,
} from 'lucide-react'
import type { Project, Session, TodoItem } from '../../types/opencode'
import type { SettingsTab } from '../settings/SettingsModal'
import { TokenStatsWidget } from './TokenStatsWidget'
import { RelayHubDropdown } from './RelayHubDropdown'
import { ShortcutMenu } from './ShortcutMenu'
import { TodoButton } from '../chat/TodoButton'
import { SessionPreviewPopover } from '../search/SessionPreviewPopover'
import type { SidebarSharedChromeProps } from './SidebarTopBar'

export interface SidebarCollapsedRailProps extends SidebarSharedChromeProps {
  isZh: boolean
  isStealthActive: boolean
  collapseNavRailTopButtons?: boolean
  projects: Project[]
  todos?: TodoItem[] | null
  previewTarget: { session: Session; mouseX: number; mouseY: number } | null
  onClosePreview: () => void
  onSelectSession: (id: string) => void
  onOpenSettings: (tab?: SettingsTab) => void
  onOpenRelayHub?: () => void
}

// Renders the collapsed 48px icon rail with quick layout toggles and compact status popovers.
export function SidebarCollapsedRail({
  isZh,
  isStealthActive,
  collapseNavRailTopButtons,
  isHeaderVisible = true,
  projects,
  activeSessionId,
  activeSession,
  messages = [],
  todos,
  previewTarget,
  onClosePreview,
  onSelectSession,
  onOpenSettings,
  onOpenSearch,
  onOpenSessionBoard,
  onOpenBackgroundTasks,
  onOpenSubagentTopology,
  onToggleSidebar,
  onOpenMapAndLocate,
  onAddSessionToMap,
  onOpenModelRouter,
  onOpenRelayHub,
  onGetSessionJson,
  onToggleZenMode,
  onOpenFind,
  onToggleHeader,
  onOpenColorTheme,
}: SidebarCollapsedRailProps) {
  return (
    <aside
      className={`w-12 h-full flex flex-col items-center py-2 shrink-0 border-r border-[#1f1f2c] bg-[#0f0f15] text-[#c9d1d9] select-none justify-between ${
        isStealthActive ? 'opacity-25 hover:opacity-100 focus-within:opacity-100 transition-all duration-300' : ''
      }`}
    >
      {/* Top: Expand Sidebar Icon + Top Bar Toggle (hidden when collapseNavRailTopButtons is active) */}
      {!collapseNavRailTopButtons ? (
        <div className="flex flex-col items-center gap-1.5">
          {/* Toggle Sidebar [|] */}
          <button
            type="button"
            onClick={onToggleSidebar}
            className="p-2 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] transition-colors cursor-pointer"
            title={isZh ? '展开侧边栏 (Ctrl+B)' : 'Show Sidebar (Ctrl+B)'}
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenSessionBoard}
            className="p-2 rounded-md text-[#8b949e] hover:text-sky-400 hover:bg-[#1f232b]"
            title={isZh ? '会话整理看板 (Ctrl+Shift+S)' : 'Session board (Ctrl+Shift+S)'}
            aria-label={isZh ? '会话整理看板' : 'Session board'}
          >
            <Columns3 className="w-4 h-4" />
          </button>

          {/* Toggle Top Bar (Ctrl+Alt+B) */}
          <button
            type="button"
            onClick={onToggleHeader}
            className={`p-2 rounded-md transition-colors cursor-pointer ${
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
        </div>
      ) : (
        <div />
      )}

      {/* Bottom Cluster: Todo List + Token Stats + Relay Hub + Three-Dot Tools/Export Menu + Settings */}
      <div className="flex flex-col items-center gap-2">
        {/* Todo List Button (strictly shown only when active session has todos) */}
        {todos && todos.length > 0 && (
          <TodoButton
            todos={todos}
            compact
            placement="right"
          />
        )}

        {/* Token Stats Ring (compact with hover popover) */}
        <TokenStatsWidget
          activeSession={activeSession}
          messages={messages}
          compact
          popoverPlacement="right"
        />

        {/* Relay Hub Billing (compact with hover popover) */}
        <RelayHubDropdown
          onOpenSettings={() => (onOpenRelayHub ? onOpenRelayHub() : onOpenSettings?.('relays'))}
          onOpenTrustSettings={() => onOpenSettings?.('relays')}
          compact
          popoverPlacement="right"
          activeSessionId={activeSessionId}
          activeSession={activeSession}
          messages={messages}
        />

        <div className="w-6 border-t border-[#21242b] my-0.5" />

        {/* Three-dot Tools & Export Menu (···) directly above Settings */}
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
          onToggleSidebar={onToggleSidebar}
          isSidebarOpen={false}
          onOpenSessionBoard={onOpenSessionBoard}
          onOpenColorTheme={onOpenColorTheme}
          compact
          popoverPlacement="right-bottom"
        />

        {/* Settings */}
        <button
          type="button"
          onClick={() => onOpenSettings()}
          className="p-2 rounded-md text-[#8b949e] hover:text-[#f0f6fc] hover:bg-[#1f232b] transition-colors cursor-pointer"
          title={isZh ? '设置' : 'Settings'}
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      {previewTarget && (
        <SessionPreviewPopover
          session={previewTarget.session}
          mouseX={previewTarget.mouseX}
          mouseY={previewTarget.mouseY}
          projects={projects}
          onClose={onClosePreview}
          onSelectSession={(id) => {
            onClosePreview()
            onSelectSession(id)
          }}
        />
      )}
    </aside>
  )
}
