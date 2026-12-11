import React from 'react'
import { Monitor, Sun, Moon, RotateCcw } from 'lucide-react'
import {
  usePreferences,
  THEME_PRESETS,
  DEFAULT_THEME_COLORS,
  type ConversationWidth,
} from '../../utils/preferences'
import { useI18n } from '../../utils/i18n'
import { ToggleSwitch } from './SettingsPrimitives'

export const AppearanceSettingsTab: React.FC = () => {
  const { prefs, updatePreferences } = usePreferences()
  const { lang, tr } = useI18n()
  const isZh = lang === 'zh-CN'

  const handleSelectPreset = (presetKey: string) => {
    if (THEME_PRESETS[presetKey]) {
      const preset = THEME_PRESETS[presetKey]
      updatePreferences({
        darkThemePreset: presetKey,
        themeColors: { ...preset.colors },
      })
    } else if (presetKey === 'custom') {
      updatePreferences({ darkThemePreset: 'custom' })
    }
  }

  const handleResetPreset = () => {
    updatePreferences({
      darkThemePreset: 'default-dark',
      themeColors: { ...DEFAULT_THEME_COLORS },
    })
  }

  const handleColorChange = (key: 'background' | 'foreground' | 'accent', val: string) => {
    updatePreferences({
      darkThemePreset: 'custom',
      themeColors: {
        ...prefs.themeColors,
        [key]: val,
      },
    })
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-sm font-semibold text-zinc-100">
          {tr('外观与主题', 'Appearance & Theme')}
        </h2>
        <p className="text-[11px] text-zinc-400 mt-0.5">
          {tr('配置界面配色、暗色主题、对话宽度与沉浸式视窗外观。', "Configure the companion's visual theme, colors, and viewport layout.")}
        </p>
      </div>

      {/* Section: Layout & Window Chrome */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
          {tr('布局与视窗', 'Layout & Chrome')}
        </h3>

        {/* Conversation Width */}
        <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-zinc-200">
              {tr('对话内容宽度', 'Conversation Width')}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5">
              {tr('控制主时间线对话区域的最大阅读宽度。', 'Configure the maximum width of the conversation panel.')}
            </div>
          </div>

          <div className="flex items-center bg-[#1b1e27] p-1 rounded-lg border border-[#272b36] shrink-0">
            {(['default', 'narrow', 'wide'] as ConversationWidth[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => updatePreferences({ conversationWidth: w })}
                className={`px-3 py-1 text-xs rounded-md capitalize transition-all cursor-pointer whitespace-nowrap ${
                  (prefs.conversationWidth || 'default') === w
                    ? 'bg-[#2b3040] text-white font-medium shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {isZh
                  ? w === 'default'
                    ? '标准'
                    : w === 'narrow'
                      ? '窄栏'
                      : '宽屏'
                  : w}
              </button>
            ))}
          </div>
        </div>

        {/* Stealth UI Chrome Mode (Prompt, Sidebar & Topbar) */}
        <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-zinc-200">
              {tr('全局界面半隐形悬浮显现 (沉浸阅读)', 'Stealth UI Chrome (Dim when idle)', 'Transparente Benutzeroberfläche')}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
              {tr(
                '平时将输入框、左侧栏与上方顶栏保持半透明隐形，鼠标移入或聚焦时完全显现，减少视觉干扰。',
                'Keep prompt input, left sidebar, and top header semi-translucent when idle; fully reveals on hover or focus.',
                'Eingabeleiste, Seitenleiste und obere Leiste im Ruhezustand transparent halten; bei Hover/Fokus vollständig sichtbar'
              )}
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(prefs.translucentUiChrome ?? prefs.translucentPromptInput)}
            onChange={() => {
              const next = !(prefs.translucentUiChrome ?? prefs.translucentPromptInput)
              updatePreferences({ translucentUiChrome: next, translucentPromptInput: next })
            }}
          />
        </div>

        {/* Fold Nav Rail Top Buttons into Bottom Menu */}
        <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-zinc-200">
              {tr('折叠左上角导航按钮至左下角', 'Fold Nav Rail Top Buttons into Bottom Menu', 'Obere Navigations-Buttons ins untere Menü')}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
              {tr(
                '收起侧边栏时，将左上角展开侧栏、看板与顶部栏按钮收纳进左下角“···”快捷菜单中。',
                'When sidebar is collapsed, fold top navigation buttons into the bottom-left "···" shortcut menu.',
                'Versteckt obere Navigationsschaltflächen bei eingeklappter Seitenleiste und bündelt sie im "···"-Menü'
              )}
            </div>
          </div>
          <ToggleSwitch
            checked={Boolean(prefs.collapseNavRailTopButtons)}
            onChange={() => updatePreferences({ collapseNavRailTopButtons: !prefs.collapseNavRailTopButtons })}
          />
        </div>

        {/* Lighter Window Title Bar (PWA / Edge App Mode) */}
        <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-zinc-200">
              {tr('顶部窗口标题栏配色同步', 'Window Titlebar Theme Tone', 'Helle Fenster-Titelleiste')}
            </div>
            <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
              {tr(
                '在 Windows / Edge 应用模式下同步顶部窗口标题栏色调，使整体界面更协调。',
                'Styles the external window titlebar tone to match the app window in Edge app mode.',
                'Passt die Titelleiste im Edge-App-Modus an'
              )}
            </div>
          </div>
          <ToggleSwitch
            checked={prefs.lightTitlebar ?? true}
            onChange={() => updatePreferences({ lightTitlebar: !(prefs.lightTitlebar ?? true) })}
          />
        </div>
      </div>

      {/* Section: Appearance (Theme Mode) */}
      <div className="space-y-4">
        <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
          Appearance
        </h3>

        <div className="flex items-center justify-between p-3.5 rounded-xl border border-[#21242b] bg-[#151820]">
          <div>
            <div className="text-xs font-medium text-zinc-200">Theme</div>
            <div className="text-[11px] text-zinc-500">
              Select UI color theme mode.
            </div>
          </div>

          {/* Segmented Control: [System] [Light] [Dark] */}
          <div className="flex items-center bg-[#1b1e27] p-1 rounded-lg border border-[#272b36]">
            <button
              type="button"
              onClick={() => updatePreferences({ themeMode: 'system' })}
              className={`p-1.5 rounded-md transition-all cursor-pointer ${
                prefs.themeMode === 'system'
                  ? 'bg-[#2b3040] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="System Theme"
            >
              <Monitor className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => updatePreferences({ themeMode: 'light' })}
              className={`p-1.5 rounded-md transition-all cursor-pointer ${
                prefs.themeMode === 'light'
                  ? 'bg-[#2b3040] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Light Theme"
            >
              <Sun className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => updatePreferences({ themeMode: 'dark' })}
              className={`p-1.5 rounded-md transition-all cursor-pointer ${
                prefs.themeMode === 'dark'
                  ? 'bg-[#2b3040] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Dark Theme"
            >
              <Moon className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Section: Dark Theme Customization */}
      <div className="space-y-4">
        <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
          Dark Theme
        </h3>

        {/* Preset Selector */}
        <div className="flex items-center justify-between p-3.5 rounded-xl border border-[#21242b] bg-[#151820]">
          <div className="text-xs font-medium text-zinc-200">Preset</div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetPreset}
              className="p-1.5 text-zinc-400 hover:text-white rounded-md hover:bg-zinc-800 transition-colors cursor-pointer"
              title="Reset to Default Dark"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <select
              value={prefs.darkThemePreset || 'default-dark'}
              onChange={(e) => handleSelectPreset(e.target.value)}
              className="bg-[#1b1e27] border border-[#272b36] text-xs text-zinc-200 px-3 py-1.5 rounded-lg focus:outline-none focus:border-zinc-500 cursor-pointer"
            >
              {Object.entries(THEME_PRESETS).map(([key, preset]) => (
                <option key={key} value={key}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">Custom</option>
            </select>
          </div>
        </div>

        {/* Background Color Row */}
        <div className="flex items-center justify-between p-3.5 rounded-xl border border-[#21242b] bg-[#151820]">
          <div className="text-xs font-medium text-zinc-200">Background</div>
          <div className="flex items-center gap-2.5 bg-[#1b1e27] px-3 py-1.5 rounded-lg border border-[#272b36]">
            <div
              className="w-4 h-4 rounded border border-zinc-700 shadow-inner shrink-0"
              style={{ backgroundColor: prefs.themeColors?.background || '#1A1B26' }}
            />
            <input
              type="text"
              value={prefs.themeColors?.background || '#1A1B26'}
              onChange={(e) => handleColorChange('background', e.target.value)}
              className="w-20 bg-transparent text-xs font-mono text-zinc-300 outline-none uppercase"
            />
          </div>
        </div>

        {/* Foreground Color Row */}
        <div className="flex items-center justify-between p-3.5 rounded-xl border border-[#21242b] bg-[#151820]">
          <div className="text-xs font-medium text-zinc-200">Foreground</div>
          <div className="flex items-center gap-2.5 bg-[#1b1e27] px-3 py-1.5 rounded-lg border border-[#272b36]">
            <div
              className="w-4 h-4 rounded border border-zinc-700 shadow-inner shrink-0"
              style={{ backgroundColor: prefs.themeColors?.foreground || '#A9B1D6' }}
            />
            <input
              type="text"
              value={prefs.themeColors?.foreground || '#A9B1D6'}
              onChange={(e) => handleColorChange('foreground', e.target.value)}
              className="w-20 bg-transparent text-xs font-mono text-zinc-300 outline-none uppercase"
            />
          </div>
        </div>

        {/* Accent Color Row */}
        <div className="flex items-center justify-between p-3.5 rounded-xl border border-[#21242b] bg-[#151820]">
          <div className="text-xs font-medium text-zinc-200">Accent</div>
          <div className="flex items-center gap-2.5 bg-[#1b1e27] px-3 py-1.5 rounded-lg border border-[#272b36]">
            <div
              className="w-4 h-4 rounded border border-zinc-700 shadow-inner shrink-0"
              style={{ backgroundColor: prefs.themeColors?.accent || '#7AA2F7' }}
            />
            <input
              type="text"
              value={prefs.themeColors?.accent || '#7AA2F7'}
              onChange={(e) => handleColorChange('accent', e.target.value)}
              className="w-20 bg-transparent text-xs font-mono text-zinc-300 outline-none uppercase"
            />
          </div>
        </div>

        {/* Live Code Preview Box */}
        <div className="mt-4 p-4 rounded-xl border border-[#252834] bg-[#13151b] space-y-2">
          <div className="text-[10px] text-zinc-500 font-mono uppercase tracking-wider">
            Theme Code Preview
          </div>
          <pre
            className="p-3.5 rounded-lg font-mono text-xs leading-relaxed overflow-x-auto shadow-inner border border-white/5"
            style={{
              backgroundColor: prefs.themeColors?.background || '#1A1B26',
              color: prefs.themeColors?.foreground || '#A9B1D6',
            }}
          >
            <span className="text-zinc-500">// Greet a user by name</span>
            {'\n'}
            <span style={{ color: prefs.themeColors?.accent || '#7AA2F7' }}>const</span>{' '}
            <span className="text-blue-400">greet</span> = (
            <span style={{ color: prefs.themeColors?.foreground || '#A9B1D6' }}>name</span>:{' '}
            <span className="text-cyan-400">string</span>) =&gt; {'{\n'}
            {'  '}<span style={{ color: prefs.themeColors?.accent || '#7AA2F7' }}>return</span>{' '}
            <span className="text-emerald-400">`Hello, ${'{'}name{'}'}!`</span>;{'\n'}
            {'}'};
          </pre>
        </div>
      </div>
    </div>
  )
}
