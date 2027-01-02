import { useState, useEffect } from 'react'
import {
  X,
  Sliders,
  AppWindow,
  Palette,
  Cpu,
  Keyboard,
  Globe,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  Lock,
  Coins,
  Archive,
} from 'lucide-react'
import { api, BASE_URL, getAuthToken, setAuthToken } from '../../services/api'
import { usePreferences } from '../../utils/preferences'
import { useI18n } from '../../utils/i18n'
import type { ProviderInfo } from '../../types/opencode'
import { ManageModelsContent } from '../models/ManageModelsModal'
import { ArchivedSessionsSettings } from './ArchivedSessionsSettings'
import { DEFAULT_TRUST_MINUTES } from '../../utils/permission-trust'
import { ToggleSwitch, TrustDurationCard } from './SettingsPrimitives'
import { AppearanceSettingsTab } from './AppearanceSettingsTab'
import { GeneralSettingsTab } from './GeneralSettingsTab'
import { ShortcutsSettingsTab } from './ShortcutsSettingsTab'
import { ModalPortal } from '../common/ModalPortal'

export type SettingsTab =
  | 'general'
  | 'application'
  | 'appearance'
  | 'models'
  | 'relays'
  | 'customizations'
  | 'browser'
  | 'archived'

interface SettingsModalProps {
  isOpen: boolean
  onClose: () => void
  initialTab?: SettingsTab
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, initialTab }) => {
  const { prefs, updatePreferences } = usePreferences()
  const { lang, tr } = useI18n()
  const isZh = lang === 'zh-CN'

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab || 'general')

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab)
    }
  }, [isOpen, initialTab])

  // Daemon / Application state
  const [testingHealth, setTestingHealth] = useState(false)
  const [healthStatus, setHealthStatus] = useState<string | null>(null)
  const [daemonInfo, setDaemonInfo] = useState<{ version: string; mode: string } | null>(null)
  const [updateStatus, setUpdateStatus] = useState<any | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [authToken, setAuthTokenState] = useState(getAuthToken())

  // Models state
  const [providers, setProviders] = useState<ProviderInfo[]>([])

  useEffect(() => {
    if (isOpen) {
      api.getProviders().then(setProviders).catch(() => {})
      api.getDaemonInfo().then((info) => {
        if (info?.ok) setDaemonInfo({ version: info.version, mode: info.mode })
      }).catch(() => {})
      api.getOpencodeUpdateStatus().then(setUpdateStatus).catch(() => {})
    }
  }, [isOpen])

  // Sync theme variables to document root
  useEffect(() => {
    if (prefs.themeColors) {
      document.documentElement.style.setProperty('--theme-bg', prefs.themeColors.background)
      document.documentElement.style.setProperty('--theme-fg', prefs.themeColors.foreground)
      document.documentElement.style.setProperty('--theme-accent', prefs.themeColors.accent)
    }
  }, [prefs.themeColors])

  if (!isOpen) return null

  const handleTestHealth = async () => {
    setTestingHealth(true)
    setHealthStatus(null)
    try {
      const healthy = await api.checkHealth()
      setHealthStatus(healthy ? 'ok' : 'error')
    } catch {
      setHealthStatus('error')
    } finally {
      setTestingHealth(false)
    }
  }

  const handleSaveToken = () => {
    setAuthToken(authToken)
    alert(isZh ? '授权令牌已保存' : 'Auth token saved successfully')
  }

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-4xl h-[640px] flex flex-col rounded-2xl border border-[#272a32] bg-[#111317] text-[#e6edf3] shadow-2xl overflow-hidden">
        {/* Modal Header Bar */}
        <div className="h-12 px-5 flex items-center justify-between border-b border-[#21242a] bg-[#14171d]">
          <div className="flex items-center gap-2 text-zinc-300 font-semibold text-xs tracking-wide">
            <span>Settings</span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body: Left Sidebar + Right Content */}
        <div className="flex-1 flex flex-row min-h-0">
          {/* Left Navigation */}
          <div className="w-52 shrink-0 border-r border-[#21242a] bg-[#0d0f13] flex flex-col justify-between select-none">
            <div className="p-3 space-y-1">
              <div className="px-2 py-1 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider mb-1">
                {isZh ? '设置' : 'Settings'}
              </div>

              <button
                onClick={() => setActiveTab('general')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'general'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Sliders className="w-4 h-4 shrink-0" />
                <span>{isZh ? '通用设置' : 'General'}</span>
              </button>

              <button
                onClick={() => setActiveTab('application')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'application'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <AppWindow className="w-4 h-4 shrink-0" />
                <span>{isZh ? '应用与服务' : 'Application'}</span>
              </button>

              <button
                onClick={() => setActiveTab('appearance')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'appearance'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Palette className="w-4 h-4 shrink-0" />
                <span>{isZh ? '外观与主题' : 'Appearance'}</span>
              </button>

              <button
                onClick={() => setActiveTab('models')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'models'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Cpu className="w-4 h-4 shrink-0" />
                <span>{isZh ? '模型管理' : 'Models'}</span>
              </button>

              <button
                onClick={() => setActiveTab('relays')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'relays'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Coins className="w-4 h-4 shrink-0 text-sky-400" />
                <span>{isZh ? '中转站与信任' : 'Relay Hub & Trust'}</span>
              </button>

              <button
                onClick={() => setActiveTab('customizations')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'customizations'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Keyboard className="w-4 h-4 shrink-0" />
                <span>{isZh ? '快捷键' : 'Customizations'}</span>
              </button>

              <button
                onClick={() => setActiveTab('browser')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'browser'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Globe className="w-4 h-4 shrink-0" />
                <span>{isZh ? '浏览器' : 'Browser'}</span>
              </button>

              <button
                onClick={() => setActiveTab('archived')}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'archived'
                    ? 'bg-[#252834] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#16181f]'
                }`}
              >
                <Archive className="w-4 h-4 shrink-0 text-sky-400" />
                <span>{isZh ? '已归档会话' : 'Archived Sessions'}</span>
              </button>
            </div>

            {/* Bottom Profile Card */}
            <div className="p-3 border-t border-[#21242a] flex items-center gap-2.5 bg-[#0a0c0f]">
              <div className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-tr from-sky-500 to-blue-600 flex items-center justify-center text-white font-bold text-xs shadow-sm shrink-0">
                <span>SJ</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-zinc-200 truncate">
                  {prefs.userProfile?.name || 'Developer'}
                </div>
                <div className="text-[10px] text-zinc-500 truncate">
                  {prefs.userProfile?.email || 'developer@example.com'}
                </div>
              </div>
            </div>
          </div>

          {/* Right Content Panel */}
          <div className="flex-1 p-7 overflow-y-auto bg-[#111317]">
            {/* 1. APPEARANCE TAB */}
            {activeTab === 'appearance' && <AppearanceSettingsTab />}

            {/* 2. GENERAL TAB */}
            {activeTab === 'general' && <GeneralSettingsTab />}

            {/* 3. APPLICATION TAB */}
            {activeTab === 'application' && (
              <div className="space-y-6 max-w-3xl">
                <h3 className="text-sm font-semibold text-zinc-100">Application & Daemon Server</h3>

                {/* Daemon Status Card */}
                <div className="p-4 rounded-xl border border-[#272a32] bg-[#161820] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-200">OpenCode Daemon</span>
                    <span className="flex items-center gap-1.5 text-xs text-emerald-400 font-mono">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Active (WSL2)
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono bg-[#0e1014] p-2.5 rounded-lg border border-[#21242b] space-y-1">
                    <div>{BASE_URL}</div>
                    {daemonInfo && (
                      <div className="text-sky-300">
                        OpenCode v{daemonInfo.version} ({daemonInfo.mode.toUpperCase()})
                      </div>
                    )}
                  </div>

                  {/* Auto-Update Status Row */}
                  <div className="pt-2 border-t border-[#22252e] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-zinc-300">
                        {isZh ? 'OpenCode 自动更新 (启动 + 每日)' : 'OpenCode Auto-Update'}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {updateStatus?.state === 'error'
                          ? 'ERROR'
                          : updateStatus?.currentVersion
                            ? `v${updateStatus.currentVersion}`
                            : 'Idle'}
                      </span>
                    </div>
                    {updateStatus?.error && (
                      <div className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-500/40 rounded p-2 font-mono break-all">
                        [{updateStatus.error.phase}] {updateStatus.error.message}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={checkingUpdate}
                        onClick={async () => {
                          setCheckingUpdate(true)
                          try {
                            const res = await api.triggerOpencodeUpdateCheck({ force: true })
                            if (res?.status) setUpdateStatus(res.status)
                            window.dispatchEvent(new Event('opencode:update-status-refresh'))
                          } finally {
                            setCheckingUpdate(false)
                          }
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#212530] hover:bg-[#2b3040] text-xs font-medium transition-colors border border-zinc-700 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                        <span>{checkingUpdate ? (isZh ? '检查更新中...' : 'Checking...') : (isZh ? '立即检查并更新' : 'Check & Update Now')}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={handleTestHealth}
                      disabled={testingHealth}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#212530] hover:bg-[#2b3040] text-xs font-medium transition-colors border border-zinc-700 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${testingHealth ? 'animate-spin' : ''}`} />
                      <span>{testingHealth ? 'Testing...' : 'Test Connection'}</span>
                    </button>
                    {healthStatus === 'ok' && (
                      <span className="flex items-center gap-1 text-xs text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Connected
                      </span>
                    )}
                    {healthStatus === 'error' && (
                      <span className="flex items-center gap-1 text-xs text-rose-400">
                        <AlertCircle className="w-3.5 h-3.5" />
                        Failed to connect
                      </span>
                    )}
                  </div>
                </div>

                {/* Auth Token Card */}
                <div className="p-4 rounded-xl border border-[#272a32] bg-[#161820] space-y-3">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-semibold text-zinc-200">Daemon Auth Token</span>
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Optional authentication token if daemon is protected by OPENCODE_TOKEN.
                  </p>
                  <input
                    type="password"
                    placeholder="Enter auth token if required..."
                    value={authToken}
                    onChange={(e) => setAuthTokenState(e.target.value)}
                    className="w-full bg-[#0e1014] border border-[#272a32] text-xs text-zinc-200 px-3 py-2 rounded-lg font-mono focus:outline-none focus:border-zinc-500"
                  />
                  <button
                    onClick={handleSaveToken}
                    className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    Save Token
                  </button>
                </div>
              </div>
            )}

            {/* 4. MODELS TAB */}
            {activeTab === 'models' && (
              <ManageModelsContent
                providers={providers}
                onRefreshProviders={async () => {
                  const list = await api.getProviders()
                  setProviders(list)
                }}
                onClose={() => {}}
              />
            )}

            {/* 4.5 RELAY HUB TAB */}
            {activeTab === 'relays' && (
              <div className="space-y-4 max-w-3xl text-sm text-zinc-300">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {tr('中转站与权限信任', 'Relay Hub & Permission Trust')}
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    {tr('调整临时信任自动授权时长与中转站额度自动刷新策略。', 'Configure temporary permission trust duration and relay quota refresh behavior.')}
                  </p>
                </div>

                <TrustDurationCard
                  minutes={prefs.permissionTrustMinutes ?? DEFAULT_TRUST_MINUTES}
                  onChangeMinutes={(nextMinutes) => updatePreferences({ permissionTrustMinutes: nextMinutes })}
                  isZh={isZh}
                  tr={tr}
                />

                <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl border border-[#21242b] bg-[#151820] hover:border-zinc-700 transition-colors">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-zinc-200">
                      {tr('每 10 分钟自动刷新中转站额度', 'Auto-refresh relay quota every 10 minutes', 'Relay-Guthaben alle 10 Minuten aktualisieren')}
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                      {tr(
                        '默认禁用。开启后，在伴侣端处于前台时，每 10 分钟自动向各中转站请求一次最新额度并记录走势点',
                        'Disabled by default. When enabled, auto-refreshes relay quota every 10 minutes when the app is active in foreground',
                        'Standardmäßig deaktiviert. Wenn aktiviert, wird das Guthaben alle 10 Minuten aktualisiert'
                      )}
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(prefs.autoRefreshRelayQuota)}
                    onChange={() => updatePreferences({ autoRefreshRelayQuota: !prefs.autoRefreshRelayQuota })}
                  />
                </div>

                <div className="p-3.5 rounded-xl border border-[#21242b] bg-[#13151b] space-y-1 text-xs text-zinc-400">
                  <p>中转站额度、Key 和兑换地址已并入模型路由悬浮面板（Ctrl+Shift+3）的「中转额度」页。</p>
                  <p className="text-[11px] text-zinc-500">顶栏金币按钮的设置入口也会打开那一页；各中转卡片的「永久信任此 API / 此对话信任」按钮位于左侧边栏中转站浮窗内。</p>
                </div>
              </div>
            )}

            {/* 5. CUSTOMIZATIONS TAB (Shortcuts Manager) */}
            {activeTab === 'customizations' && <ShortcutsSettingsTab />}

            {/* 6. BROWSER TAB */}
            {activeTab === 'browser' && (
              <div className="space-y-6 max-w-3xl">
                <h3 className="text-sm font-semibold text-zinc-100">Browser & Automation</h3>
                <div className="p-4 rounded-xl border border-[#272a32] bg-[#161820] space-y-3">
                  <span className="text-xs font-semibold text-zinc-200">Browser Automation Profile</span>
                  <p className="text-[11px] text-zinc-400">
                    Companion browser automation uses CDP and headless Chromium for web scraping, visual verification, and deep research.
                  </p>
                  <div className="flex items-center gap-2 text-xs text-emerald-400 font-mono">
                    <ShieldCheck className="w-4 h-4" />
                    BrowserAutomation Skill Active
                  </div>
                </div>
              </div>
            )}

            {/* 7. ARCHIVED SESSIONS TAB */}
            {activeTab === 'archived' && <ArchivedSessionsSettings />}
          </div>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
