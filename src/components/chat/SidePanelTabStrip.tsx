import { useEffect, useState } from 'react'
import { HelpCircle, Maximize2, Minimize2, Network, Plus, X } from 'lucide-react'
import { useI18n } from '../../utils/i18n'
import { calculateDropPosition, type DropPosition } from '../../utils/tab-reorder'
import type { SidePanelViewMode, SideQuestionThreadRecord } from '../../utils/side-panel-tabs'
import { AntigravityRunningIndicator } from '../common/SessionStatusIndicator'
import { TabContextMenu } from '../layout/TabContextMenu'

// Props for the right side panel WCO-aware tab strip and tab context menu.
export interface SidePanelTabStripProps {
  isOpen: boolean
  isMaximized: boolean
  panelWidth: number
  isActivePane: boolean
  viewMode: SidePanelViewMode
  openTabIds: string[]
  activeSideSessionId: string | null
  threadMap: Map<string, SideQuestionThreadRecord>
  busySessionIds: string[]
  canReopenClosedTab: boolean
  hasSwarmTab: boolean
  isSwarmLive: boolean
  swarmWorkingCount: number
  swarmActiveCount: number
  maximizeShortcutLabel: string
  editingTab: { id: string; title: string } | null
  onStartRename: (tabId: string, currentTitle: string) => void
  onChangeEditingTitle: (title: string) => void
  onCommitRename: (tabId: string) => void
  onCancelRename: () => void
  onToggleMaximize: () => void
  onSetViewMode: (mode: SidePanelViewMode) => void
  onSelectTab: (sessionId: string) => void
  onCloseTab: (
    sessionId: string,
    options?: { collapseIfEmpty?: boolean; hasSwarmTab?: boolean }
  ) => void
  onCloseOtherTabs?: (sessionId: string) => void
  onCloseTabsToRight?: (sessionId: string) => void
  onReopenClosedTab: () => void
  onReorderTabs: (sourceId: string, targetId: string, position: DropPosition) => void
}

// Renders the right side panel tab strip with WCO inset layout, drag reorder, inline rename, and context menu.
export function SidePanelTabStrip({
  isOpen,
  isMaximized,
  panelWidth,
  isActivePane,
  viewMode,
  openTabIds,
  activeSideSessionId,
  threadMap,
  busySessionIds,
  canReopenClosedTab,
  hasSwarmTab,
  isSwarmLive,
  swarmWorkingCount,
  swarmActiveCount,
  maximizeShortcutLabel,
  editingTab,
  onStartRename,
  onChangeEditingTitle,
  onCommitRename,
  onCancelRename,
  onToggleMaximize,
  onSetViewMode,
  onSelectTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onReopenClosedTab,
  onReorderTabs,
}: SidePanelTabStripProps) {
  const { tr } = useI18n()
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{
    tabId: string
    position: DropPosition
  } | null>(null)
  const [wcoRightInsetPx, setWcoRightInsetPx] = useState(0)
  const [tabContextMenu, setTabContextMenu] = useState<{
    tabId: string
    title: string
    x: number
    y: number
  } | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const nav = navigator as Navigator & {
      windowControlsOverlay?: {
        visible?: boolean
        getTitlebarAreaRect?: () => DOMRect
        addEventListener?: (type: string, listener: EventListener) => void
        removeEventListener?: (type: string, listener: EventListener) => void
      }
    }
    const computeInset = () => {
      const wco = nav.windowControlsOverlay
      if (wco?.visible && typeof wco.getTitlebarAreaRect === 'function') {
        const rect = wco.getTitlebarAreaRect()
        const inset = Math.max(0, Math.ceil(window.innerWidth - rect.right))
        setWcoRightInsetPx(inset > 0 ? inset : 220)
        return
      }
      const matchesWco =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: window-controls-overlay)').matches
      setWcoRightInsetPx(matchesWco ? 220 : 0)
    }
    computeInset()
    window.addEventListener('resize', computeInset)
    const wco = nav.windowControlsOverlay
    wco?.addEventListener?.('geometrychange', computeInset)
    return () => {
      window.removeEventListener('resize', computeInset)
      wco?.removeEventListener?.('geometrychange', computeInset)
    }
  }, [isOpen, isMaximized, panelWidth])

  const isWcoActive = wcoRightInsetPx > 0
  const cssWcoInset = 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))'
  const topStripPaddingRight =
    wcoRightInsetPx > 0 ? `max(${wcoRightInsetPx}px, ${cssWcoInset})` : cssWcoInset

  const maximizeButtonNode = (
    <button
      type="button"
      onClick={onToggleMaximize}
      className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#1a1d26] transition-colors cursor-pointer shrink-0"
      title={
        isMaximized
          ? `${tr('还原右侧边栏宽度', 'Restore Pane')} (${maximizeShortcutLabel})`
          : `${tr('全屏放大右侧边栏', 'Maximize Pane')} (${maximizeShortcutLabel})`
      }
    >
      {isMaximized ? (
        <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
      ) : (
        <Maximize2 className="w-3.5 h-3.5" />
      )}
    </button>
  )

  const swarmTabButtonNode = hasSwarmTab ? (
    <button
      type="button"
      onClick={() => onSetViewMode('swarm')}
      className={`group flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-all shrink-0 border ${
        viewMode === 'swarm'
          ? 'bg-[#1b1f2c] text-zinc-100 border-[#2e354a] shadow-sm'
          : 'bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-[#161822] border-transparent'
      }`}
      title={tr(
        'Swarm 蜂群协作总览 / 留言板 / 成员 / 拓扑 (Ctrl+Shift+G)',
        'Swarm Overview / Board / Members / Graph (Ctrl+Shift+G)'
      )}
    >
      <Network
        className={`w-3.5 h-3.5 shrink-0 ${
          swarmWorkingCount > 0
            ? 'text-emerald-400 animate-pulse'
            : isSwarmLive
              ? 'text-amber-400'
              : viewMode === 'swarm'
                ? 'text-amber-300'
                : 'text-zinc-400'
        }`}
      />
      <span className="font-medium">Swarm</span>
      {isSwarmLive && swarmActiveCount > 0 && (
        <span className="px-1 py-0.2 rounded bg-violet-500/20 text-violet-200 text-[10px] font-mono leading-none">
          {swarmWorkingCount > 0 ? `${swarmWorkingCount}/${swarmActiveCount}` : swarmActiveCount}
        </span>
      )}
    </button>
  ) : null

  const scrollableTabsNode = (
    <div
      onWheel={(e) => {
        if (e.deltaY !== 0 && e.currentTarget) {
          e.currentTarget.scrollLeft += e.deltaY
        }
      }}
      className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar"
    >
      {openTabIds.map((tabId) => {
        const thread = threadMap.get(tabId)
        const title = thread?.title || 'Side Question'
        const isActive = viewMode === 'chat' && activeSideSessionId === tabId
        const isRunning = busySessionIds.includes(tabId)
        const isEditing = editingTab?.id === tabId
        const dropPos = dropTarget?.tabId === tabId ? dropTarget.position : null

        return (
          <div
            key={tabId}
            draggable={!isEditing}
            onDragStart={(e) => {
              if (isEditing) {
                e.preventDefault()
                return
              }
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', tabId)
              setDraggedTabId(tabId)
            }}
            onDragOver={(e) => {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (!draggedTabId || draggedTabId === tabId) return
              const pos = calculateDropPosition(
                e.clientX,
                e.currentTarget.getBoundingClientRect()
              )
              setDropTarget({ tabId, position: pos })
            }}
            onDragLeave={() => {
              if (dropTarget?.tabId === tabId) setDropTarget(null)
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (draggedTabId && draggedTabId !== tabId) {
                const pos = calculateDropPosition(
                  e.clientX,
                  e.currentTarget.getBoundingClientRect()
                )
                onReorderTabs(draggedTabId, tabId, pos)
              }
              setDraggedTabId(null)
              setDropTarget(null)
            }}
            onDragEnd={() => {
              setDraggedTabId(null)
              setDropTarget(null)
            }}
            onClick={() => onSelectTab(tabId)}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setTabContextMenu({
                tabId,
                title,
                x: e.clientX,
                y: e.clientY,
              })
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              onStartRename(tabId, title)
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                e.stopPropagation()
                onCloseTab(tabId, { collapseIfEmpty: false, hasSwarmTab })
              }
            }}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault()
              }
            }}
            className={`group relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-all max-w-[190px] shrink-0 border ${
              dropPos === 'before'
                ? 'border-l-2 border-l-sky-400'
                : dropPos === 'after'
                  ? 'border-r-2 border-r-sky-400'
                  : ''
            } ${
              isActive
                ? 'bg-[#1b1f2c] text-zinc-100 border-[#2e354a] shadow-sm'
                : 'bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-[#161822] border-transparent'
            }`}
            title={`${title} (${tr('双击重命名 / 中键关闭', 'Double-click to rename / Middle-click to close')})`}
          >
            {isRunning ? (
              <AntigravityRunningIndicator />
            ) : thread?.kind === 'swarm-worker' ? (
              <Network
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-violet-400' : 'text-violet-400/75'
                }`}
              />
            ) : (
              <HelpCircle
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-sky-400' : 'text-zinc-500'
                }`}
              />
            )}

            {isEditing ? (
              <input
                type="text"
                value={editingTab.title}
                onChange={(e) => onChangeEditingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.stopPropagation()
                    onCommitRename(tabId)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    onCancelRename()
                  }
                }}
                onBlur={() => onCommitRename(tabId)}
                onClick={(e) => e.stopPropagation()}
                autoFocus
                className="bg-[#0f1115] text-zinc-100 border border-sky-500/60 rounded px-1 py-0.5 text-xs outline-none w-[110px]"
              />
            ) : (
              <span className="truncate font-medium">{title}</span>
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onCloseTab(tabId, { collapseIfEmpty: false, hasSwarmTab })
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-zinc-700/70 hover:text-zinc-100 text-zinc-400 transition-opacity shrink-0 cursor-pointer"
              title={tr('关闭标签 (Ctrl+W)', 'Close tab (Ctrl+W)')}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )
      })}

      {/* + New Side Question / Overview Toggle */}
      <button
        type="button"
        onClick={() =>
          onSetViewMode(viewMode === 'overview' && activeSideSessionId ? 'chat' : 'overview')
        }
        className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer flex items-center gap-1 text-xs ${
          viewMode === 'overview'
            ? 'bg-sky-950/60 text-sky-300 border border-sky-700/50'
            : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#1a1d26]'
        }`}
        title={tr('新建 Side Question / 打开列表总览', 'New Side Question / Overview')}
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  )

  return (
    <>
      {isWcoActive ? (
        <div className="shrink-0 flex flex-col bg-[#0f0f15]">
          {/* Row 1 (WCO Titlebar Level): ONLY 1 Maximize/Restore button + pinned [Swarm], leaving right ~220px clear for Edge OS caption buttons */}
          <div
            style={{
              paddingRight: topStripPaddingRight,
              minHeight: 'env(titlebar-area-height, 40px)',
            }}
            className={`h-10 border-b border-[#191b27] flex items-center px-2 gap-1.5 shrink-0 ${
              isActivePane ? 'shadow-[inset_0_2px_0_rgba(56,189,248,0.55)]' : ''
            }`}
          >
            {swarmTabButtonNode}
            <span className="ml-auto flex items-center">{maximizeButtonNode}</span>
          </div>

          {/* Row 2 (Full-width Tab Strip below Edge caption bar): zero overlap at any width */}
          <div
            className={`h-10 border-b flex items-center px-2 gap-1.5 shrink-0 transition-colors ${
              isActivePane ? 'border-b-sky-500/45' : 'border-b-[#1f1f2c]'
            }`}
          >
            {scrollableTabsNode}
          </div>
        </div>
      ) : (
        <div
          style={{ paddingRight: topStripPaddingRight }}
          className={`h-12 border-b bg-[#0f0f15] flex items-center px-2 gap-1.5 shrink-0 transition-colors ${
            isActivePane
              ? 'border-b-sky-500/45 shadow-[inset_0_2px_0_rgba(56,189,248,0.55)]'
              : 'border-b-[#1f1f2c]'
          }`}
        >
          {swarmTabButtonNode}
          {scrollableTabsNode}
          <span className="ml-auto flex items-center shrink-0">{maximizeButtonNode}</span>
        </div>
      )}

      {tabContextMenu && (
        <TabContextMenu
          tabId={tabContextMenu.tabId}
          sessionTitle={tabContextMenu.title}
          x={tabContextMenu.x}
          y={tabContextMenu.y}
          showPinOption={false}
          showUnreadOption={false}
          onClose={() => setTabContextMenu(null)}
          onCloseTab={(sid) => onCloseTab(sid, { collapseIfEmpty: false, hasSwarmTab })}
          onCloseOtherTabs={(sid) => onCloseOtherTabs?.(sid)}
          onCloseTabsToRight={(sid) => onCloseTabsToRight?.(sid)}
          onReopenClosedTab={onReopenClosedTab}
          canReopen={canReopenClosedTab}
          onRename={(sid) => {
            const targetThread = threadMap.get(sid)
            onStartRename(sid, targetThread?.title || '')
          }}
        />
      )}
    </>
  )
}
