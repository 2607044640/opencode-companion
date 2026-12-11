import React, { useState, useEffect } from 'react'
import { Keyboard, Search, X } from 'lucide-react'
import {
  getShortcuts,
  resetShortcuts,
  saveShortcuts,
  filterShortcutKeys,
  SHORTCUT_CATEGORIES,
  DEFAULT_SHORTCUTS,
  type ShortcutsMap,
  type ShortcutItem,
  type ShortcutFilterCategory,
  type ShortcutCategory,
  type RecordedKeyFilter,
} from '../../utils/shortcuts'
import { useI18n } from '../../utils/i18n'
import { CountdownConfirmDialog } from '../common/CountdownConfirmDialog'

export const ShortcutsSettingsTab: React.FC = () => {
  const { lang } = useI18n()
  const isZh = lang === 'zh-CN'

  const [shortcuts, setShortcuts] = useState<ShortcutsMap>(getShortcuts())
  const [recordingKey, setRecordingKey] = useState<keyof ShortcutsMap | null>(null)
  const [shortcutSearch, setShortcutSearch] = useState('')
  const [shortcutCategory, setShortcutCategory] = useState<ShortcutFilterCategory>('all')
  const [isRecordingFilterKey, setIsRecordingFilterKey] = useState(false)
  const [recordedFilter, setRecordedFilter] = useState<RecordedKeyFilter | null>(null)
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false)

  // Interactive keyboard shortcut recorder (M5)
  useEffect(() => {
    if (!recordingKey) return

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
        return
      }

      if (e.key === 'Escape') {
        setRecordingKey(null)
        return
      }

      const hasCtrl = e.ctrlKey || e.metaKey
      const hasShift = e.shiftKey
      const hasAlt = e.altKey

      const parts: string[] = []
      if (hasCtrl) parts.push('Ctrl')
      if (hasAlt) parts.push('Alt')
      if (hasShift) parts.push('Shift')
      parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key)
      const label = parts.join(' + ')

      const updatedShortcut: ShortcutItem = {
        ...shortcuts[recordingKey],
        key: e.key,
        ctrlKey: hasCtrl || undefined,
        shiftKey: hasShift || undefined,
        altKey: hasAlt || undefined,
        description: shortcuts[recordingKey].description,
        category: shortcuts[recordingKey].category || DEFAULT_SHORTCUTS[recordingKey]?.category || 'general',
        label,
      }

      const next = {
        ...shortcuts,
        [recordingKey]: updatedShortcut,
      }

      setShortcuts(next)
      saveShortcuts(next)
      setRecordingKey(null)
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [recordingKey, shortcuts])

  // Interactive keystroke filter recorder
  useEffect(() => {
    if (!isRecordingFilterKey) return

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
        return
      }

      if (e.key === 'Escape') {
        setIsRecordingFilterKey(false)
        return
      }

      const hasCtrl = e.ctrlKey || e.metaKey
      const hasShift = e.shiftKey
      const hasAlt = e.altKey

      const parts: string[] = []
      if (hasCtrl) parts.push('Ctrl')
      if (hasAlt) parts.push('Alt')
      if (hasShift) parts.push('Shift')
      parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key)
      const label = parts.join(' + ')

      setRecordedFilter({
        key: e.key,
        ctrlKey: hasCtrl || undefined,
        shiftKey: hasShift || undefined,
        altKey: hasAlt || undefined,
        label,
      })
      setIsRecordingFilterKey(false)
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [isRecordingFilterKey])

  const filteredShortcuts = filterShortcutKeys(shortcuts, shortcutCategory, shortcutSearch, recordedFilter)

  return (
    <>
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Keyboard Shortcuts & Customizations</h3>
            <p className="text-[11px] text-zinc-400">
              Configure custom keyboard shortcuts and execution preferences.
            </p>
          </div>
          <button
            onClick={() => setIsResetConfirmOpen(true)}
            className="px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200 border border-zinc-700 rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            Reset All
          </button>
        </div>

        {/* Search Bar with Keystroke Recording Filter */}
        <div className="flex items-center gap-2">
          <div
            className={`relative flex-1 flex items-center bg-[#161820] border rounded-xl transition-all ${
              isRecordingFilterKey
                ? 'border-sky-500 ring-2 ring-sky-500/20 shadow-lg'
                : 'border-[#272a32] focus-within:border-zinc-500'
            }`}
          >
            <Search className="w-3.5 h-3.5 absolute left-3 text-zinc-500 pointer-events-none" />

            {recordedFilter ? (
              <div className="flex items-center gap-1.5 pl-8 pr-2 py-1.5 w-full">
                <span className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-300 font-mono text-xs shadow-xs">
                  <Keyboard className="w-3 h-3 text-sky-400" />
                  <span>{recordedFilter.label}</span>
                  <button
                    type="button"
                    onClick={() => setRecordedFilter(null)}
                    className="ml-1 hover:text-white hover:bg-sky-500/30 rounded p-0.5 cursor-pointer transition-colors"
                    title={isZh ? '清除按键筛选' : 'Clear key filter'}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
                <input
                  type="text"
                  placeholder={isZh ? '叠加文字搜索...' : 'Filter further by text...'}
                  value={shortcutSearch}
                  onChange={(e) => setShortcutSearch(e.target.value)}
                  className="flex-1 bg-transparent text-xs text-zinc-200 outline-none px-1"
                />
              </div>
            ) : (
              <input
                type="text"
                placeholder={
                  isRecordingFilterKey
                    ? isZh
                      ? '请在键盘上按下快捷键组合 (如 Ctrl+Shift+A，按 Esc 取消)...'
                      : 'Press key combination (e.g. Ctrl+Shift+A, Esc to cancel)...'
                    : isZh
                    ? '搜索快捷键，或点击右侧按钮按键筛选...'
                    : 'Search shortcuts, or record keystroke to filter...'
                }
                value={shortcutSearch}
                onChange={(e) => setShortcutSearch(e.target.value)}
                readOnly={isRecordingFilterKey}
                className="w-full bg-transparent text-xs text-zinc-200 pl-8 pr-10 py-2 outline-none"
              />
            )}

            {shortcutSearch && !recordedFilter && (
              <button
                type="button"
                onClick={() => setShortcutSearch('')}
                className="absolute right-2.5 text-zinc-500 hover:text-zinc-300 p-0.5 cursor-pointer"
                title={isZh ? '清空输入' : 'Clear text'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsRecordingFilterKey((prev) => !prev)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer shrink-0 border ${
              isRecordingFilterKey
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 shadow-md animate-pulse'
                : recordedFilter
                ? 'bg-sky-950/40 text-sky-300 border-sky-800 hover:bg-sky-900/50'
                : 'bg-[#181a22] text-zinc-300 border-[#272a32] hover:bg-[#20232d] hover:text-white'
            }`}
            title={isZh ? '按下快捷键直接筛选对应功能 (如 Ctrl+Shift+A)' : 'Record keystrokes to filter (e.g. Ctrl+Shift+A)'}
          >
            <Keyboard
              className={`w-3.5 h-3.5 ${
                isRecordingFilterKey ? 'animate-bounce text-sky-400' : 'text-zinc-400'
              }`}
            />
            <span>
              {isRecordingFilterKey
                ? isZh
                  ? '正在监听按键...'
                  : 'Listening...'
                : isZh
                ? '按快捷键筛选'
                : 'Record Keys'}
            </span>
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div
          className="flex flex-wrap items-center gap-1.5 bg-[#14171f] p-1.5 rounded-xl border border-[#232733]"
          role="tablist"
          aria-label="Shortcut Categories"
        >
          {SHORTCUT_CATEGORIES.map((cat) => {
            const count = filterShortcutKeys(shortcuts, cat.id, shortcutSearch, recordedFilter).length
            const isActive = shortcutCategory === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-shortcut-category={cat.id}
                onClick={() => setShortcutCategory(cat.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  isActive
                    ? cat.id === 'map'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                      : 'bg-[#282d3d] text-white border border-zinc-600/60 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#1c202b] border border-transparent'
                }`}
              >
                <span>{isZh ? cat.labelZh : cat.labelEn}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    isActive
                      ? cat.id === 'map'
                        ? 'bg-cyan-500/30 text-cyan-200'
                        : 'bg-zinc-700/80 text-zinc-200'
                      : 'bg-zinc-800/80 text-zinc-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        {/* Shortcuts List */}
        <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
          {filteredShortcuts.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-[#232733] rounded-xl space-y-1">
              <div>{isZh ? '该分类下暂无匹配的快捷键' : 'No matching shortcuts in this category'}</div>
              {recordedFilter && (
                <div>
                  <button
                    type="button"
                    onClick={() => setRecordedFilter(null)}
                    className="text-sky-400 hover:underline text-[11px] cursor-pointer inline-block mt-1"
                  >
                    {isZh ? `清除按键筛选「${recordedFilter.label}」` : `Clear key filter "${recordedFilter.label}"`}
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredShortcuts.map((key) => {
              const item = shortcuts[key]
              const isRecording = recordingKey === key
              const itemCat: ShortcutCategory =
                item.category || DEFAULT_SHORTCUTS[key]?.category || 'general'
              const badgeStyles: Record<ShortcutCategory, string> = {
                map: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
                dialogue: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                workspace: 'bg-zinc-800 text-zinc-300 border-zinc-700/60',
                general: 'bg-zinc-500/15 text-zinc-400 border-zinc-600/30',
              }
              const badgeLabels: Record<ShortcutCategory, string> = {
                map: isZh ? 'Map 地图' : 'Map',
                dialogue: isZh ? 'Dialogue 对话' : 'Dialogue',
                workspace: isZh ? 'Tabs 标签' : 'Tabs',
                general: isZh ? 'General 通用' : 'General',
              }

              return (
                <div
                  key={key}
                  className="flex items-center justify-between p-3 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors"
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-medium text-zinc-200">{item.description}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${badgeStyles[itemCat]}`}
                      >
                        {badgeLabels[itemCat]}
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-500 font-mono mt-0.5">{key}</div>
                  </div>

                  <button
                    onClick={() => setRecordingKey(isRecording ? null : key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-all cursor-pointer shrink-0 ${
                      isRecording
                        ? 'bg-sky-600 text-white animate-pulse border border-sky-400'
                        : 'bg-[#20232d] text-zinc-300 border border-zinc-700 hover:bg-[#2b2f3d]'
                    }`}
                  >
                    {isRecording ? 'Press keys...' : item.label}
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Countdown Reset Confirm Dialog */}
      <CountdownConfirmDialog
        isOpen={isResetConfirmOpen}
        title={isZh ? '重置所有快捷键' : 'Reset All Shortcuts'}
        description={isZh ? '此操作将清除所有自定义快捷键设置并恢复系统默认值，确定继续吗？' : 'This will restore all shortcuts to factory defaults. Continue?'}
        countdownSeconds={3}
        onConfirm={() => {
          resetShortcuts()
          setShortcuts(getShortcuts())
          setIsResetConfirmOpen(false)
        }}
        onClose={() => setIsResetConfirmOpen(false)}
      />
    </>
  )
}
