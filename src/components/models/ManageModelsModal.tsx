import React, { useState, useMemo } from 'react'
import { X, Search, Plus, Cpu, Server, RefreshCw, RotateCcw } from 'lucide-react'
import type { ProviderInfo } from '../../types/opencode'
import { usePreferences } from '../../utils/preferences'
import { useI18n } from '../../utils/i18n'
import { isModelVisible } from '../../utils/model-filter'
import { ModalPortal } from '../common/ModalPortal'

export interface ManageModelsContentProps {
  providers: ProviderInfo[]
  activeRoutingModelIds?: Set<string>
  onRefreshProviders?: () => Promise<void> | void
  onConnectProvider?: () => void
  showHeaderActions?: boolean
  onClose?: () => void
}

export const ManageModelsContent: React.FC<ManageModelsContentProps> = ({
  providers,
  activeRoutingModelIds,
  onRefreshProviders,
  onConnectProvider,
  showHeaderActions = true,
  onClose,
}) => {
  const { prefs, updatePreferences } = usePreferences()
  const { t, lang } = useI18n()
  const isZh = lang?.startsWith('zh') ?? true
  const [searchQuery, setSearchQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const hasCustomVisibility =
    Object.keys(prefs.modelVisibility || {}).length > 0 ||
    Object.keys(prefs.providerVisibility || {}).length > 0

  const sortedProviders = useMemo(
    () => [
      ...providers.filter((p) => p.id !== 'opencode'),
      ...providers.filter((p) => p.id === 'opencode'),
    ],
    [providers]
  )

  const filteredProviders = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return sortedProviders

    return sortedProviders
      .map((p) => {
        const matchesProvider = (p.name || p.id).toLowerCase().includes(q)
        const matchedModels: Record<string, (typeof p.models)[string]> = {}

        Object.entries(p.models || {}).forEach(([mId, mObj]) => {
          const name = (mObj.name || mId).toLowerCase()
          if (matchesProvider || mId.toLowerCase().includes(q) || name.includes(q)) {
            matchedModels[mId] = mObj
          }
        })

        return {
          ...p,
          models: matchedModels,
        }
      })
      .filter((p) => Object.keys(p.models).length > 0)
  }, [sortedProviders, searchQuery])

  const handleToggleModel = (providerId: string, modelId: string, modelName?: string) => {
    const currentVis = prefs.modelVisibility || {}
    const isCurrentlyVisible = isModelVisible(
      providerId,
      modelId,
      modelName,
      prefs.modelVisibility,
      prefs.providerVisibility,
      activeRoutingModelIds
    )
    const nextVis = {
      ...currentVis,
      [`${providerId}/${modelId}`]: !isCurrentlyVisible,
    }
    updatePreferences({ modelVisibility: nextVis })
  }

  const handleToggleProvider = (provider: ProviderInfo) => {
    const models = Object.entries(provider.models || {})
    const allOn = models.every(([mId, mObj]) =>
      isModelVisible(
        provider.id,
        mId,
        mObj.name,
        prefs.modelVisibility,
        prefs.providerVisibility,
        activeRoutingModelIds
      )
    )

    const nextVis = { ...(prefs.modelVisibility || {}) }
    models.forEach(([mId]) => {
      nextVis[`${provider.id}/${mId}`] = !allOn
    })
    updatePreferences({ modelVisibility: nextVis })
  }

  const handleResetDefaults = () => {
    updatePreferences({
      modelVisibility: {},
      providerVisibility: {},
    })
  }

  const handleRefresh = async () => {
    if (!onRefreshProviders || refreshing) return
    setRefreshing(true)
    try {
      await onRefreshProviders()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden text-xs">
      {/* Header */}
      <div className="p-5 pb-3 border-b border-[#21242a]">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">{t.models.manageTitle}</h2>
            <p className="text-[11px] text-zinc-400 mt-1">{t.models.manageSubtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            {onRefreshProviders && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1b1f27] hover:bg-[#252a35] border border-[#2c313a] text-zinc-300 hover:text-white transition-colors cursor-pointer text-xs font-medium disabled:opacity-60"
                title={isZh ? '从当前后端重新读取模型列表' : 'Reload models from active daemon'}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{isZh ? '刷新模型' : 'Refresh'}</span>
              </button>
            )}
            {hasCustomVisibility && (
              <button
                type="button"
                onClick={handleResetDefaults}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1b1f27] hover:bg-[#252a35] border border-[#2c313a] text-zinc-300 hover:text-white transition-colors cursor-pointer text-xs font-medium"
                title={isZh ? '恢复为当前路由配置推荐的默认可见模型' : 'Reset to routing SSOT defaults'}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isZh ? '恢复默认' : 'Reset'}</span>
              </button>
            )}
            {showHeaderActions && (
              <>
                {onConnectProvider && (
                  <button
                    type="button"
                    onClick={onConnectProvider}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1f232b] hover:bg-[#282d38] border border-[#2c313a] text-zinc-200 hover:text-white transition-colors cursor-pointer text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t.models.connectProvider}</span>
                  </button>
                )}
                {onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="p-1 text-zinc-400 hover:text-white rounded-md hover:bg-zinc-800 transition-colors cursor-pointer"
                    title={t.common.close}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Search Box */}
        <div className="relative mt-4">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.models.searchPlaceholder}
            autoFocus
            className="w-full pl-9 pr-3 py-2 bg-[#0d0f13] border border-[#272a32] focus:border-sky-500/80 focus:ring-1 focus:ring-sky-500/30 rounded-lg text-zinc-200 text-xs placeholder:text-zinc-500 focus:outline-none transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Providers & Models List */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {filteredProviders.length === 0 ? (
          <div className="text-center py-10 text-zinc-500 text-xs">
            {t.models.noModelsFound}
          </div>
        ) : (
          filteredProviders.map((provider) => {
            const modelEntries = Object.entries(provider.models || {})
            const allModelsOn =
              modelEntries.length > 0 &&
              modelEntries.every(([mId, mObj]) =>
                isModelVisible(
                  provider.id,
                  mId,
                  mObj.name,
                  prefs.modelVisibility,
                  prefs.providerVisibility,
                  activeRoutingModelIds
                )
              )

            return (
              <div key={provider.id} className="space-y-2">
                {/* Provider Header with Master Toggle */}
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2 text-zinc-200 font-medium text-xs">
                    {provider.id === 'opencode' ? (
                      <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                    ) : (
                      <Server className="w-3.5 h-3.5 text-zinc-400" />
                    )}
                    <span>{provider.name || provider.id}</span>
                  </div>

                  {/* Master Provider Toggle */}
                  <button
                    type="button"
                    onClick={() => handleToggleProvider(provider)}
                    className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                      allModelsOn ? 'bg-sky-500' : 'bg-zinc-700/80'
                    }`}
                    title={`Toggle all ${provider.name || provider.id} models`}
                  >
                    <div
                      className={`w-3.5 h-3.5 bg-white rounded-full transition-transform absolute top-[3px] left-[3px] shadow-xs ${
                        allModelsOn ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Model Items */}
                <div className="space-y-1 pl-1">
                  {modelEntries.map(([mId, mObj]) => {
                    const isVisible = isModelVisible(
                      provider.id,
                      mId,
                      mObj.name,
                      prefs.modelVisibility,
                      prefs.providerVisibility,
                      activeRoutingModelIds
                    )

                    return (
                      <div
                        key={`${provider.id}-${mId}`}
                        className="flex items-center justify-between py-2 px-2.5 rounded-lg hover:bg-[#1a1d24] transition-colors"
                      >
                        <div className="flex flex-col">
                          <span className="text-zinc-200 font-medium text-xs">
                            {mObj.name || mId}
                          </span>
                          {mObj.name && mObj.name !== mId && (
                            <span className="text-[10px] text-zinc-500 font-mono">{mId}</span>
                          )}
                        </div>

                        {/* Individual Model Switch */}
                        <button
                          type="button"
                          onClick={() => handleToggleModel(provider.id, mId, mObj.name)}
                          className={`w-9 h-5 rounded-full transition-colors relative cursor-pointer ${
                            isVisible ? 'bg-sky-500' : 'bg-zinc-700/80'
                          }`}
                          title={`Toggle ${mObj.name || mId}`}
                        >
                          <div
                            className={`w-3.5 h-3.5 bg-white rounded-full transition-transform absolute top-[3px] left-[3px] shadow-xs ${
                              isVisible ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

export interface ManageModelsModalProps {
  isOpen: boolean
  onClose: () => void
  providers: ProviderInfo[]
  activeRoutingModelIds?: Set<string>
  onRefreshProviders?: () => Promise<void> | void
  onConnectProvider?: () => void
}

export const ManageModelsModal: React.FC<ManageModelsModalProps> = ({
  isOpen,
  onClose,
  providers,
  activeRoutingModelIds,
  onRefreshProviders,
  onConnectProvider,
}) => {
  React.useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        data-modal="manage-models"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs select-none"
      >
        <div className="w-[620px] max-h-[85vh] bg-[#14161c] border border-[#272a31] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-xs">
          <ManageModelsContent
            providers={providers}
            activeRoutingModelIds={activeRoutingModelIds}
            onRefreshProviders={onRefreshProviders}
            onConnectProvider={onConnectProvider}
            showHeaderActions={true}
            onClose={onClose}
          />
        </div>
      </div>
    </ModalPortal>
  )
}
