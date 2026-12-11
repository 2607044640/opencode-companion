import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight, ChevronUp, Info } from 'lucide-react'
import { computeFlippedPosition } from '../../utils/viewport-boundary'
import type {
  SidebarGroupBy,
  SidebarSortBy,
  SidebarViewOptions,
} from './sidebar-view-options'

type SubmenuId = 'groupBy' | 'sortBy' | 'filters' | 'subtitle' | 'decorations' | null

export interface SidebarOptionsMenuProps {
  readonly isOpen: boolean
  readonly anchorEl: HTMLElement | null
  readonly options: SidebarViewOptions
  readonly isZh: boolean
  readonly onChangeOptions: (next: SidebarViewOptions) => void
  readonly onMarkAllRead: () => void
  readonly onClose: () => void
}

function ToggleSwitch({ checked }: { readonly checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
        checked ? 'bg-sky-500' : 'bg-zinc-600/80'
      }`}
    >
      <span
        className={`h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-3' : 'translate-x-0'
        }`}
      />
    </span>
  )
}

export function SidebarOptionsMenu({
  isOpen,
  anchorEl,
  options,
  isZh,
  onChangeOptions,
  onMarkAllRead,
  onClose,
}: SidebarOptionsMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const submenuRef = useRef<HTMLDivElement | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(true)
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuId>(null)
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; maxHeight?: number }>({
    top: 80,
    left: 16,
  })
  const [submenuPos, setSubmenuPos] = useState<{ top: number; left: number }>({
    top: 80,
    left: 260,
  })

  useEffect(() => {
    if (!isOpen) {
      setActiveSubmenu(null)
      return
    }
    const handleDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (anchorEl?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      if (submenuRef.current?.contains(target)) return
      onClose()
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('mousedown', handleDown, true)
    window.addEventListener('keydown', handleKey, true)
    return () => {
      window.removeEventListener('mousedown', handleDown, true)
      window.removeEventListener('keydown', handleKey, true)
    }
  }, [isOpen, anchorEl, onClose])

  useLayoutEffect(() => {
    if (!isOpen || !anchorEl || typeof window === 'undefined') return
    const updatePosition = () => {
      const rect = anchorEl.getBoundingClientRect()
      const menuRect = menuRef.current?.getBoundingClientRect()
      const width = menuRect?.width || 228
      const height = menuRect?.height || 300
      const flipped = computeFlippedPosition({
        triggerRect: rect,
        dropdownRect: { width, height },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        defaultPlacement: 'bottom',
        defaultAlign: 'start',
        margin: 6,
        padding: 8,
      })
      const rawLeft = flipped.align === 'start' ? rect.left : rect.right - width
      const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - width - 8))
      const rawTop =
        flipped.placement === 'bottom'
          ? rect.bottom + 6
          : Math.max(8, rect.top - height - 6)
      setMenuPos({
        top: rawTop,
        left: clampedLeft,
        maxHeight: flipped.maxHeight,
      })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    return () => window.removeEventListener('resize', updatePosition)
  }, [isOpen, anchorEl, advancedOpen])

  if (!isOpen || typeof document === 'undefined') return null

  const openSubmenu = (id: Exclude<SubmenuId, null>, rowEl: HTMLElement) => {
    const rowRect = rowEl.getBoundingClientRect()
    const submenuWidth = 176
    const rightSpace = window.innerWidth - rowRect.right - 12
    const left = rightSpace >= submenuWidth ? rowRect.right + 6 : Math.max(8, rowRect.left - submenuWidth - 6)
    const top = Math.max(8, Math.min(rowRect.top - 4, window.innerHeight - 160))
    setSubmenuPos({ top, left })
    setActiveSubmenu(id)
  }

  const groupByLabel =
    options.groupBy === 'project' ? (isZh ? '按工程' : 'Project') : (isZh ? '按时间' : 'Flat')
  const sortByLabel =
    options.sortBy === 'updated'
      ? isZh
        ? '最近更新'
        : 'Updated'
      : options.sortBy === 'created'
        ? isZh
          ? '创建时间'
          : 'Created'
        : isZh
          ? '标题'
          : 'Title'

  return createPortal(
    <>
      <div
        ref={menuRef}
        data-popover="sidebar-options"
        style={{
          position: 'fixed',
          top: menuPos.top,
          left: menuPos.left,
          maxHeight: menuPos.maxHeight,
        }}
        className="z-[90] w-[228px] overflow-y-auto rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1.5 text-xs text-zinc-200 select-none animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Group By */}
        <button
          type="button"
          onMouseEnter={(e) => openSubmenu('groupBy', e.currentTarget)}
          onClick={(e) => openSubmenu('groupBy', e.currentTarget)}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
            activeSubmenu === 'groupBy' ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.06]'
          }`}
        >
          <span>{isZh ? '分组方式' : 'Group By'}</span>
          <span className="flex items-center gap-1 text-zinc-400">
            <span>{groupByLabel}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>

        {/* Sort By */}
        <button
          type="button"
          onMouseEnter={(e) => openSubmenu('sortBy', e.currentTarget)}
          onClick={(e) => openSubmenu('sortBy', e.currentTarget)}
          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
            activeSubmenu === 'sortBy' ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.06]'
          }`}
        >
          <span>{isZh ? '排序方式' : 'Sort By'}</span>
          <span className="flex items-center gap-1 text-zinc-400">
            <span>{sortByLabel}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>

        {/* Archived Only */}
        <button
          type="button"
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() =>
            onChangeOptions({ ...options, archivedOnly: !options.archivedOnly })
          }
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <span className={options.archivedOnly ? 'text-white font-medium' : ''}>
            {isZh ? '仅看已归档' : 'Archived Only'}
          </span>
          <ToggleSwitch checked={options.archivedOnly} />
        </button>

        <div className="my-1 border-t border-white/[0.08]" />

        {/* Advanced Collapsible */}
        <button
          type="button"
          onMouseEnter={() => setActiveSubmenu(null)}
          onClick={() => setAdvancedOpen((p) => !p)}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          <span>{isZh ? '高级选项' : 'Advanced'}</span>
          {advancedOpen ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        {advancedOpen && (
          <div className="mt-0.5 space-y-0.5">
            {/* Filters */}
            <button
              type="button"
              onMouseEnter={(e) => openSubmenu('filters', e.currentTarget)}
              onClick={(e) => openSubmenu('filters', e.currentTarget)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeSubmenu === 'filters' ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.06]'
              }`}
            >
              <span>{isZh ? '筛选条件' : 'Filters'}</span>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {/* Subtitle */}
            <button
              type="button"
              onMouseEnter={(e) => openSubmenu('subtitle', e.currentTarget)}
              onClick={(e) => openSubmenu('subtitle', e.currentTarget)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeSubmenu === 'subtitle' ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.06]'
              }`}
            >
              <span>{isZh ? '副标题' : 'Subtitle'}</span>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {/* Decorations */}
            <button
              type="button"
              onMouseEnter={(e) => openSubmenu('decorations', e.currentTarget)}
              onClick={(e) => openSubmenu('decorations', e.currentTarget)}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeSubmenu === 'decorations' ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.06]'
              }`}
            >
              <span>{isZh ? '界面装饰' : 'Decorations'}</span>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {/* Auto Pin */}
            <button
              type="button"
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => onChangeOptions({ ...options, autoPin: !options.autoPin })}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
              title={
                isZh
                  ? '发送新消息或创建对话时自动置顶到顶部'
                  : 'Automatically pin conversations when sending prompts'
              }
            >
              <span className="flex items-center gap-1.5">
                <span>{isZh ? '自动置顶' : 'Auto Pin'}</span>
                <Info className="w-3 h-3 text-zinc-500" />
              </span>
              <ToggleSwitch checked={options.autoPin} />
            </button>

            {/* Mark All as Read */}
            <button
              type="button"
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => {
                onMarkAllRead()
                onClose()
              }}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] text-zinc-200 hover:text-white transition-colors cursor-pointer"
            >
              <span>{isZh ? '全部标为已读' : 'Mark All as Read'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Flyout Submenu */}
      {activeSubmenu && (
        <div
          ref={submenuRef}
          data-popover="sidebar-options-submenu"
          style={{
            position: 'fixed',
            top: submenuPos.top,
            left: submenuPos.left,
          }}
          className="z-[95] w-44 rounded-xl bg-[#16181f]/95 backdrop-blur-xl border border-white/[0.1] shadow-2xl p-1.5 text-xs text-zinc-200 select-none animate-in fade-in zoom-in-95 duration-100"
        >
          {activeSubmenu === 'groupBy' &&
            (
              [
                { id: 'project', label: isZh ? '按工程分组' : 'Project' },
                { id: 'flat', label: isZh ? '按时间平铺' : 'Flat List' },
              ] as { id: SidebarGroupBy; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeOptions({ ...options, groupBy: item.id })}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <span>{item.label}</span>
                {options.groupBy === item.id && <Check className="w-3.5 h-3.5 text-sky-400" />}
              </button>
            ))}

          {activeSubmenu === 'sortBy' &&
            (
              [
                { id: 'updated', label: isZh ? '最近更新' : 'Last Updated' },
                { id: 'created', label: isZh ? '创建时间' : 'Created' },
                { id: 'title', label: isZh ? '按标题' : 'Title' },
              ] as { id: SidebarSortBy; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeOptions({ ...options, sortBy: item.id })}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <span>{item.label}</span>
                {options.sortBy === item.id && <Check className="w-3.5 h-3.5 text-sky-400" />}
              </button>
            ))}

          {activeSubmenu === 'filters' && (
            <button
              type="button"
              onClick={() => onChangeOptions({ ...options, onlyUnread: !options.onlyUnread })}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <span>{isZh ? '仅看未读' : 'Only Unread'}</span>
              <ToggleSwitch checked={options.onlyUnread} />
            </button>
          )}

          {activeSubmenu === 'subtitle' && (
            <button
              type="button"
              onClick={() =>
                onChangeOptions({
                  ...options,
                  showWorktreeSubtitle: !options.showWorktreeSubtitle,
                })
              }
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <span>{isZh ? '工作区路径' : 'Worktree'}</span>
              <ToggleSwitch checked={options.showWorktreeSubtitle} />
            </button>
          )}

          {activeSubmenu === 'decorations' && (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() =>
                  onChangeOptions({ ...options, showTimestamps: !options.showTimestamps })
                }
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <span>{isZh ? '显示时间' : 'Timestamps'}</span>
                <ToggleSwitch checked={options.showTimestamps} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeOptions({ ...options, showStatusDots: !options.showStatusDots })
                }
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <span>{isZh ? '运行与未读点' : 'Status Dots'}</span>
                <ToggleSwitch checked={options.showStatusDots} />
              </button>
            </div>
          )}
        </div>
      )}
    </>,
    document.body
  )
}
