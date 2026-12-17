import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Bot, Check, ChevronDown, Search, Sliders, Sparkles } from 'lucide-react'
import type { AgentInfo, ProviderInfo } from '../../types/opencode'
import { useI18n } from '../../utils/i18n'
import { ManageModelsModal } from '../models/ManageModelsModal'
import type { PromptModelRef } from './prompt-input-helpers'

export interface GroupedDropdownProvider {
  providerID: string
  providerName: string
  models: { id: string; name: string }[]
}

interface PromptSelectorsProps {
  isZenMode?: boolean
  openMenu: 'agent' | 'model' | null
  onOpenMenuChange: (menu: 'agent' | 'model' | null) => void
  agents: AgentInfo[]
  selectedAgent: string
  onSelectAgent: (agentName: string) => void
  providers: ProviderInfo[]
  activeRoutingModelIds: Set<string>
  selectedModel: PromptModelRef
  currentModelDisplayName: string
  modelSearchQuery: string
  onModelSearchQueryChange: (query: string) => void
  groupedModelsForDropdown: GroupedDropdownProvider[]
  onSelectModel: (model: PromptModelRef) => void
  onRefreshProviders: () => void
}

/**
 * Renders the composer's Primary Agent dropdown, searchable Model dropdown, and ManageModelsModal.
 */
export function PromptSelectors({
  isZenMode,
  openMenu,
  onOpenMenuChange,
  agents,
  selectedAgent,
  onSelectAgent,
  providers,
  activeRoutingModelIds,
  selectedModel,
  currentModelDisplayName,
  modelSearchQuery,
  onModelSearchQueryChange,
  groupedModelsForDropdown,
  onSelectModel,
  onRefreshProviders,
}: PromptSelectorsProps) {
  const { t } = useI18n()
  const [isManageModelsOpen, setIsManageModelsOpen] = useState(false)

  const showAgentMenu = openMenu === 'agent'
  const showModelMenu = openMenu === 'model'

  return (
    <>
      {/* Agent Selector Dropdown (Primary agents only, M1) */}
      <div className="relative">
        <button
          type="button"
          onClick={() => onOpenMenuChange(showAgentMenu ? null : 'agent')}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md ${
            isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'
          } hover:bg-zinc-800/60 border border-zinc-800 text-zinc-300 hover:text-white transition-colors text-xs`}
        >
          <Bot className="w-3 h-3 text-zinc-400" />
          <span className="font-medium truncate max-w-[140px]">{selectedAgent}</span>
          <ChevronDown className="w-3 h-3 text-zinc-500" />
        </button>

        {showAgentMenu && (
          <div className="absolute left-0 bottom-full mb-1.5 w-60 rounded-xl border border-zinc-800 bg-[#161622] shadow-xl z-50 p-1 max-h-56 overflow-y-auto">
            <div className="px-2 py-1 text-[10px] font-semibold text-zinc-500 uppercase">
              Select Primary Agent
            </div>
            {agents.length === 0 ? (
              <div className="px-2 py-1 text-zinc-500 text-[11px]">No primary agents found</div>
            ) : (
              agents.map((agent) => (
                <button
                  key={agent.name}
                  onClick={() => {
                    onSelectAgent(agent.name)
                    onOpenMenuChange(null)
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded text-xs flex flex-col ${
                    selectedAgent === agent.name
                      ? 'bg-zinc-800 text-sky-300 font-medium'
                      : 'text-zinc-300 hover:bg-[#222234]'
                  }`}
                >
                  <span className="truncate">{agent.name}</span>
                  {agent.description && (
                    <span className="text-[10px] text-zinc-500 truncate">{agent.description}</span>
                  )}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Model Selector Dropdown */}
      <div className="relative">
        <button
          type="button"
          onClick={() => onOpenMenuChange(showModelMenu ? null : 'model')}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md ${
            isZenMode ? 'bg-[#101016]' : 'bg-[#13131a]'
          } hover:bg-zinc-800/60 border border-zinc-800 text-zinc-300 hover:text-white transition-colors cursor-pointer text-xs`}
          title="Select model"
        >
          <Sparkles className="w-3 h-3 text-zinc-400" />
          <span className="font-medium truncate max-w-[150px]">{currentModelDisplayName}</span>
          <ChevronDown className="w-3 h-3 text-zinc-500" />
        </button>

        {showModelMenu && (
          <div className="absolute left-0 bottom-full mb-2 w-72 rounded-xl border border-zinc-800 bg-[#161622] shadow-2xl z-50 overflow-hidden flex flex-col">
            {/* Search Box at top */}
            <div className="p-2 border-b border-[#242436] bg-[#12121a]">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 absolute left-2.5 text-zinc-500 pointer-events-none" />
                <input
                  type="text"
                  value={modelSearchQuery}
                  onChange={(e) => onModelSearchQueryChange(e.target.value)}
                  placeholder={t.models.searchPlaceholder}
                  autoFocus
                  className="w-full pl-8 pr-2.5 py-1 bg-[#0f0f15] border border-[#242436] focus:border-sky-500/80 focus:ring-1 focus:ring-sky-500/30 rounded-md text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none transition-all"
                />
                {modelSearchQuery && (
                  <button
                    type="button"
                    onClick={() => onModelSearchQueryChange('')}
                    className="absolute right-2 text-zinc-500 hover:text-zinc-300 text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            {/* Grouped Model List by Provider */}
            <div className="p-1 max-h-64 overflow-y-auto space-y-2">
              {groupedModelsForDropdown.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-zinc-500">
                  {t.models.noModelsFound}
                </div>
              ) : (
                groupedModelsForDropdown.map((group) => (
                  <div key={group.providerID} className="space-y-0.5">
                    <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">
                      {group.providerName}
                    </div>
                    {group.models.map((m) => {
                      const isSelected =
                        selectedModel.providerID === group.providerID &&
                        selectedModel.modelID === m.id

                      return (
                        <button
                          key={`${group.providerID}-${m.id}`}
                          onClick={() => {
                            onSelectModel({
                              providerID: group.providerID,
                              modelID: m.id,
                              name: m.name,
                            })
                            onOpenMenuChange(null)
                            onModelSearchQueryChange('')
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs flex items-center justify-between transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-zinc-800 text-sky-300 font-medium'
                              : 'text-zinc-300 hover:bg-[#1e222a]'
                          }`}
                        >
                          <span className="truncate pr-2">{m.name || m.id}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                ))
              )}
            </div>

            {/* Manage Models Action Button at Bottom */}
            <div className="p-1 border-t border-[#21242b] bg-[#111317]">
              <button
                type="button"
                onClick={() => {
                  onOpenMenuChange(null)
                  setIsManageModelsOpen(true)
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-md text-xs flex items-center gap-2 text-zinc-400 hover:text-white hover:bg-[#1e222a] transition-colors cursor-pointer font-medium"
              >
                <Sliders className="w-3.5 h-3.5 text-zinc-400" />
                <span>{t.models.manageBtn}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Manage Models Modal Dialog (portaled to body so dimmed/backdrop-blur parents cannot trap fixed positioning) */}
      {isManageModelsOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <ManageModelsModal
            isOpen={isManageModelsOpen}
            onClose={() => setIsManageModelsOpen(false)}
            providers={providers}
            activeRoutingModelIds={activeRoutingModelIds}
            onRefreshProviders={onRefreshProviders}
          />,
          document.body
        )}
    </>
  )
}
