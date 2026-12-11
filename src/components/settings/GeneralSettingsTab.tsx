import React, { useState } from 'react'
import { Search, X } from 'lucide-react'
import { usePreferences } from '../../utils/preferences'
import { useI18n, type LanguagePreference } from '../../utils/i18n'
import { toggleAllDialogues } from '../../utils/dialogue-collapse-cache'
import { DEFAULT_TRUST_MINUTES } from '../../utils/permission-trust'
import {
  GENERAL_SETTING_CATEGORIES,
  GENERAL_SETTINGS_CATALOG,
  filterGeneralSettings,
  getGeneralCategoryMeta,
  type GeneralSettingCategory,
  type GeneralSettingFilter,
  type GeneralSettingId,
} from './settings-catalog'
import { ToggleSwitch, TrustDurationCard } from './SettingsPrimitives'

export const GeneralSettingsTab: React.FC = () => {
  const { prefs, updatePreferences } = usePreferences()
  const { lang, preferenceLang, setLanguage, t, tr } = useI18n()
  const isZh = lang === 'zh-CN'

  const [generalCategory, setGeneralCategory] = useState<GeneralSettingFilter>('all')
  const [generalSearch, setGeneralSearch] = useState('')

  const visibleGeneralIds = filterGeneralSettings(generalCategory, generalSearch)
  const hasActiveFilter = generalCategory !== 'all' || generalSearch.trim().length > 0

  const renderCategoryBadge = (cat: GeneralSettingCategory) => {
    const meta = getGeneralCategoryMeta(cat)
    return (
      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${meta.badgeClass}`}>
        {isZh ? meta.labelZh : meta.labelEn}
      </span>
    )
  }

  const renderGeneralCard = (id: GeneralSettingId) => {
    const meta = GENERAL_SETTINGS_CATALOG.find((item) => item.id === id)
    const badge = meta ? renderCategoryBadge(meta.category) : null

    switch (id) {
      case 'permissionTrustMinutes':
        return (
          <TrustDurationCard
            key={id}
            minutes={prefs.permissionTrustMinutes ?? DEFAULT_TRUST_MINUTES}
            onChangeMinutes={(nextMinutes) => updatePreferences({ permissionTrustMinutes: nextMinutes })}
            isZh={isZh}
            tr={tr}
            badge={badge}
          />
        )
      case 'autoGitCheckpoint':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.autoGitCheckpointLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.autoGitCheckpointDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.autoGitCheckpoint !== false}
              onChange={() => updatePreferences({ autoGitCheckpoint: !(prefs.autoGitCheckpoint !== false) })}
            />
          </div>
        )
      case 'autoSendGoOn':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.autoSendGoOnLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.autoSendGoOnDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.autoSendGoOn !== false}
              onChange={() => updatePreferences({ autoSendGoOn: !(prefs.autoSendGoOn !== false) })}
            />
          </div>
        )
      case 'showReasoning':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.showReasoningLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.showReasoningDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.showReasoning}
              onChange={() => updatePreferences({ showReasoning: !prefs.showReasoning })}
            />
          </div>
        )
      case 'verboseAgentChat':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('详细代理思考过程 (Verbose Agent Chat)', 'Verbose Agent Chat')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr('保留并展示模型调用工具与思考的中间过程。', 'Display and preserve intermediate thinking steps.')}
              </div>
            </div>
            <ToggleSwitch
              checked={prefs.verboseAgentChat}
              onChange={() => updatePreferences({ verboseAgentChat: !prefs.verboseAgentChat })}
            />
          </div>
        )
      case 'autoCollapsePrompt':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.autoCollapsePromptLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.autoCollapsePromptDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.autoCollapsePrompt}
              onChange={() => updatePreferences({ autoCollapsePrompt: !prefs.autoCollapsePrompt })}
            />
          </div>
        )
      case 'autoCollapseResponse':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('自动折叠超长 AI 回答', 'Auto Collapse Long AI Responses', 'Lange KI-Antworten automatisch einklappen')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr('超长模型回答默认折叠显示，可通过右侧长按钮或快捷键展开。', 'Long responses collapsed by default, expandable via right button or shortcut.', 'Lange Antworten standardmäßig einklappen')}
              </div>
            </div>
            <ToggleSwitch
              checked={prefs.autoCollapseResponse ?? true}
              onChange={() => updatePreferences({ autoCollapseResponse: !(prefs.autoCollapseResponse ?? true) })}
            />
          </div>
        )
      case 'collapseToolBatch':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.collapseToolBatchLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.collapseToolBatchDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.collapseToolBatch}
              onChange={() => updatePreferences({ collapseToolBatch: !prefs.collapseToolBatch })}
            />
          </div>
        )
      case 'floatingDiffView':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.floatingDiffViewLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.floatingDiffViewDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.floatingDiffView !== false}
              onChange={() => updatePreferences({ floatingDiffView: !(prefs.floatingDiffView !== false) })}
            />
          </div>
        )
      case 'dialogueExpandActions':
        return (
          <div key={id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('对话全屏伸缩快捷操作', 'Dialogue Expand / Collapse Actions', 'Dialog-Ein-/Ausklappen')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr('Ctrl+Shift+O 展开所有对话，Ctrl+Shift+C 切换全部折叠/展开。', 'Ctrl+Shift+O expands all dialogues; Ctrl+Shift+C toggles collapse/expand all.')}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('opencode-expand-all-dialogues'))}
                className="px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white bg-[#20232d] hover:bg-[#2b2f3d] border border-zinc-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                title="Ctrl + Shift + O"
              >
                <span>{tr('展开全部', 'Expand All', 'Alle ausklappen')}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-[#14161d] border border-zinc-700 text-[10px] font-mono text-zinc-400">Ctrl+Shift+O</kbd>
              </button>
              <button
                type="button"
                onClick={() => toggleAllDialogues()}
                className="px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white bg-[#20232d] hover:bg-[#2b2f3d] border border-zinc-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                title="Ctrl + Shift + C"
              >
                <span>{tr('折叠/展开开关', 'Toggle All', 'Umschalten')}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-[#14161d] border border-zinc-700 text-[10px] font-mono text-zinc-400">Ctrl+Shift+C</kbd>
              </button>
            </div>
          </div>
        )
      case 'toggleCenterDialogueAction':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('伸缩屏幕中央对话 (Ctrl+Shift+D)', 'Toggle Center Dialogue (Ctrl+Shift+D)', 'Dialog in Bildschirmmitte umschalten')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr('自动定位并展开/折叠屏幕正中间的对话块。', 'Automatically toggle the dialogue block in the center of your screen.')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('opencode-toggle-center-dialogue'))}
              className="px-2.5 py-1.5 text-xs text-zinc-300 hover:text-white bg-[#20232d] hover:bg-[#2b2f3d] border border-zinc-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Ctrl + Shift + D"
            >
              <span>{tr('测试切换', 'Test Toggle', 'Testen')}</span>
              <kbd className="px-1.5 py-0.5 rounded bg-[#14161d] border border-zinc-700 text-[10px] font-mono text-zinc-400">Ctrl+Shift+D</kbd>
            </button>
          </div>
        )
      case 'mouseSideButtonNavigation':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('鼠标侧键与 Alt+点击导航会话历史', 'Mouse Side Buttons & Alt+Click Session Navigation', 'Maus-Seitentasten & Alt+Klick Sitzungsnavigation')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr('支持鼠标侧键（后退/前进）、Alt+左/右键及 Alt+←/→ 在会话历史记录间快速穿梭。', 'Supports mouse side buttons, Alt+Left/Right Click, and Alt+←/→ to navigate session history.')}
              </div>
            </div>
            <ToggleSwitch
              checked={prefs.mouseSideButtonNavigation ?? true}
              onChange={() => updatePreferences({ mouseSideButtonNavigation: !(prefs.mouseSideButtonNavigation ?? true) })}
            />
          </div>
        )
      case 'showTimelineQuickJump':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.showTimelineQuickJumpLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.showTimelineQuickJumpDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.showTimelineQuickJump ?? true}
              onChange={() => updatePreferences({ showTimelineQuickJump: !(prefs.showTimelineQuickJump ?? true) })}
            />
          </div>
        )
      case 'showTimelineZoomWidget':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.showTimelineZoomWidgetLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.showTimelineZoomWidgetDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.showTimelineZoomWidget ?? false}
              onChange={() => updatePreferences({ showTimelineZoomWidget: !(prefs.showTimelineZoomWidget ?? false) })}
            />
          </div>
        )
      case 'language':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.languageLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.languageDesc}</div>
            </div>
            <select
              value={preferenceLang}
              onChange={(e) => setLanguage(e.target.value as LanguagePreference)}
              className="shrink-0 bg-[#1b1e27] border border-[#272b36] text-xs text-zinc-200 rounded-lg px-3 py-1.5 focus:outline-none focus:border-zinc-500 cursor-pointer"
            >
              <option value="system">{tr('跟随系统 (System Default)', 'System Default', 'Systemstandard (System Default)')}</option>
              <option value="zh-CN">简体中文 (Simplified Chinese)</option>
              <option value="en-US">English</option>
              <option value="de-DE">Deutsch (German)</option>
            </select>
          </div>
        )
      case 'collapseSidebarOnStartup':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">{t.settings.collapseSidebarOnStartupLabel}</span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{t.settings.collapseSidebarOnStartupDesc}</div>
            </div>
            <ToggleSwitch
              checked={prefs.collapseSidebarOnStartup || false}
              onChange={() => updatePreferences({ collapseSidebarOnStartup: !(prefs.collapseSidebarOnStartup || false) })}
            />
          </div>
        )
      case 'antigravitySidePanelMode':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('Antigravity 右侧边栏 Side Question 模式', 'Antigravity Right Side Panel Mode', 'Antigravity Seitenpanel-Modus')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr(
                  '启用后 Ctrl+Shift+B 或 /btw 在右侧多标签边栏分叉完整权限会话，未 Promote 前不进入左侧工程列表。',
                  'Ctrl+Shift+B or /btw forks Side Questions into the multi-tab right panel until Promoted.'
                )}
              </div>
            </div>
            <ToggleSwitch
              checked={Boolean(prefs.antigravitySidePanelMode)}
              onChange={() => updatePreferences({ antigravitySidePanelMode: !prefs.antigravitySidePanelMode })}
            />
          </div>
        )
      case 'enableSwarmMode':
        return (
          <div key={id} className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-zinc-200">
                  {tr('Antigravity Swarm 多代理蜂群模式', 'Antigravity Swarm Mode', 'Antigravity Swarm-Modus')}
                </span>
                {badge}
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                {tr(
                  '显示顶部 Swarm 入口与 Ctrl+Shift+G 蜂群总览/留言板/花名册，并将 Swarm Worker 会话从左侧列表隔离。',
                  'Shows the Swarm Board toggle & Ctrl+Shift+G panel and isolates Swarm worker sessions.'
                )}
              </div>
            </div>
            <ToggleSwitch
              checked={prefs.enableSwarmMode !== false}
              onChange={() => updatePreferences({ enableSwarmMode: prefs.enableSwarmMode === false })}
            />
          </div>
        )
    }
  }

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">
            {tr('通用与行为设置', 'General & Behavior Settings')}
          </h3>
          <p className="text-[11px] text-zinc-400">
            {tr('按分类浏览或搜索权限信任、对话阅读、导航与工作区行为设置。', 'Browse by category or search trust duration, dialogue, navigation, and workspace preferences.')}
          </p>
        </div>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              setGeneralCategory('all')
              setGeneralSearch('')
            }}
            className="px-2.5 py-1 text-xs text-zinc-400 hover:text-zinc-200 border border-zinc-700 rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
          >
            {tr('清除筛选', 'Clear Filters')}
          </button>
        )}
      </div>

      {/* Search Input */}
      <div className="relative flex items-center bg-[#161820] border border-[#272a32] focus-within:border-zinc-500 rounded-xl transition-all">
        <Search className="w-3.5 h-3.5 absolute left-3 text-zinc-500 pointer-events-none" />
        <input
          type="text"
          placeholder={tr(
            '搜索设置项，例如“信任时间”、“折叠”、“侧键”、“Swarm”...',
            'Search settings (e.g. "trust duration", "collapse", "side button", "swarm")...'
          )}
          value={generalSearch}
          onChange={(e) => setGeneralSearch(e.target.value)}
          className="w-full bg-transparent text-xs text-zinc-200 pl-8 pr-9 py-2 outline-none"
        />
        {generalSearch && (
          <button
            type="button"
            onClick={() => setGeneralSearch('')}
            className="absolute right-2.5 text-zinc-500 hover:text-zinc-300 p-0.5 cursor-pointer"
            title={tr('清空搜索', 'Clear search')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Category Filter Tabs */}
      <div
        className="flex flex-wrap items-center gap-1.5 bg-[#14171f] p-1.5 rounded-xl border border-[#232733]"
        role="tablist"
        aria-label={tr('设置分类', 'Settings Categories')}
      >
        {GENERAL_SETTING_CATEGORIES.map((cat) => {
          const count = filterGeneralSettings(cat.id, generalSearch).length
          const isActive = generalCategory === cat.id
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setGeneralCategory(cat.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                isActive
                  ? cat.id === 'trust'
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 shadow-sm'
                    : 'bg-[#282d3d] text-white border border-zinc-600/60 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#1c202b] border border-transparent'
              }`}
            >
              <span>{isZh ? cat.labelZh : cat.labelEn}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  isActive
                    ? cat.id === 'trust'
                      ? 'bg-sky-500/30 text-sky-200'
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

      {/* Settings Cards List */}
      <div className="space-y-2.5">
        {visibleGeneralIds.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500 border border-dashed border-[#232733] rounded-xl space-y-2">
            <div>{tr('当前分类或关键词下没有匹配的设置项', 'No matching settings found')}</div>
            <button
              type="button"
              onClick={() => {
                setGeneralCategory('all')
                setGeneralSearch('')
              }}
              className="text-sky-400 hover:underline text-[11px] cursor-pointer"
            >
              {tr('显示全部设置项', 'Show all settings')}
            </button>
          </div>
        ) : (
          visibleGeneralIds.map(renderGeneralCard)
        )}
      </div>
    </div>
  )
}
