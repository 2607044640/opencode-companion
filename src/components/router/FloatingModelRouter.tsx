import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  buildCompositeChain,
  fetchRouterDocument,
  isModelCooling,
  loadRouterSettings,
  parseSSOT,
  putRouterDocument,
  saveRouterSettings,
  type RoutingSettings,
} from '../../utils/model-router'
import { ModalPortal } from '../common/ModalPortal'
import { QueueTab, RelayTab, SsotTab, StandaloneTab, SubagentTab, WorkflowTab } from './RouterTabs'

export { GroupsTab } from './RouterGroupsSection'

type TabId = 'workflow' | 'standalone' | 'subagents' | 'queue' | 'relay' | 'ssot'

const TABS: { id: TabId; label: (settings: RoutingSettings, chainLength: number) => string }[] = [
  { id: 'workflow', label: () => '活跃工作流' },
  { id: 'standalone', label: (s) => `模型 (${s.standaloneModels.length})` },
  { id: 'subagents', label: () => 'Subagent 矩阵' },
  { id: 'queue', label: (_s, n) => `降级队列 (${n})` },
  { id: 'relay', label: () => '中转额度' },
  { id: 'ssot', label: () => 'JSON' },
]

export interface FloatingModelRouterProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly initialTab?: TabId
}

export function FloatingModelRouter({ isOpen, onClose, initialTab = 'workflow' }: FloatingModelRouterProps) {
  const [settings, setSettings] = useState<RoutingSettings>(() => loadRouterSettings())
  const [, setRevision] = useState(0)
  const [sourcePath, setSourcePath] = useState('')
  const [tab, setTab] = useState<TabId>(initialTab)
  const [now, setNow] = useState(() => Date.now())
  const [notice, setNotice] = useState<string | null>(null)
  const [jsonText, setJsonText] = useState('')
  const [jsonDirty, setJsonDirty] = useState(false)
  const jsonDirtyRef = useRef(false)
  jsonDirtyRef.current = jsonDirty
  const saveLock = useRef(false)
  const revisionRef = useRef(0)

  const chain = useMemo(() => buildCompositeChain(settings, now), [settings, now])
  const cooling = chain.some((model) => isModelCooling(model, now))

  const applyLoaded = useCallback((loaded: RoutingSettings, nextRevision: number, path = '') => {
    setSettings(loaded)
    setRevision(nextRevision)
    revisionRef.current = nextRevision
    if (path) setSourcePath(path)
    if (!jsonDirtyRef.current) setJsonText(JSON.stringify(loaded, null, 2))
  }, [])

  useEffect(() => {
    if (!isOpen) return
    setTab(initialTab)
    setJsonDirty(false)
    jsonDirtyRef.current = false
    let stop = false
    void fetchRouterDocument().then((remote) => {
      if (stop) return
      if (remote) applyLoaded(remote.settings, remote.revision, remote.path)
      else applyLoaded(loadRouterSettings(), 0)
    })
    const timer = window.setInterval(() => {
      if (saveLock.current || jsonDirtyRef.current) return
      void fetchRouterDocument().then((remote) => {
        if (!remote || remote.revision === revisionRef.current) return
        applyLoaded(remote.settings, remote.revision, remote.path)
      })
    }, 4000)
    return () => { stop = true; window.clearInterval(timer) }
  }, [isOpen, initialTab, applyLoaded])

  useEffect(() => {
    if (!isOpen || !cooling) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isOpen, cooling])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 2400)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        setTab((current) => {
          const index = TABS.findIndex((item) => item.id === current)
          const step = event.shiftKey ? -1 : 1
          return TABS[(index + step + TABS.length) % TABS.length].id
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen])

  const commit = (next: RoutingSettings, message?: string) => {
    const stamped: RoutingSettings = { ...next, updatedAt: new Date().toISOString() }
    setSettings(stamped)
    saveRouterSettings(stamped)
    if (!jsonDirty) setJsonText(JSON.stringify(stamped, null, 2))
    if (message) setNotice(message)
    if (revisionRef.current <= 0) return
    saveLock.current = true
    void putRouterDocument(stamped, revisionRef.current).then((result) => {
      saveLock.current = false
      if (result.ok) {
        applyLoaded(result.settings, result.revision, sourcePath)
        return
      }
      if (result.conflict) {
        applyLoaded(result.conflict, revisionRef.current, sourcePath)
        setNotice('文件刚被别的写入更新，已重新载入')
        return
      }
      setNotice(result.error)
    })
  }

  if (!isOpen) return null

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        data-modal="model-router"
        data-floating-modal="model-router"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <div className="flex h-[82vh] max-h-[920px] w-[min(1080px,94vw)] flex-col overflow-hidden rounded-xl border border-[#2a3140] bg-[#12151c] text-[#e6edf3] shadow-2xl">
          <div className="flex items-center gap-2 border-b border-[#2a3140] px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" role="tablist" aria-label="模型路由">
              {TABS.map((item) => {
                const active = tab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs ${
                      active
                        ? 'border-sky-500/70 bg-sky-500/15 font-semibold text-sky-200'
                        : 'border-transparent text-zinc-400 hover:bg-[#1c2230] hover:text-zinc-100'
                    }`}
                  >
                    {item.label(settings, chain.length)}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-zinc-400 hover:bg-[#1c2230] hover:text-white"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === 'workflow' && (
              <WorkflowTab settings={settings} chain={chain} now={now} cooling={cooling} onCommit={commit} />
            )}
            {tab === 'standalone' && <StandaloneTab settings={settings} now={now} onCommit={commit} />}
            {tab === 'relay' && <RelayTab />}
            {tab === 'subagents' && <SubagentTab settings={settings} onCommit={commit} />}
            {tab === 'queue' && <QueueTab settings={settings} chain={chain} now={now} onCommit={commit} />}
            {tab === 'ssot' && (
              <SsotTab
                sourcePath={sourcePath}
                jsonText={jsonText}
                onChange={(value) => {
                  setJsonText(value)
                  setJsonDirty(true)
                }}
                onCopy={() => {
                  void navigator.clipboard?.writeText(jsonText)
                  setNotice('OpenCode SSOT 配置已复制到剪贴板')
                }}
                onImport={() => {
                  const parsed = parseSSOT(jsonText)
                  if (!parsed.success) {
                    setNotice(`导入失败: ${parsed.error}`)
                    return
                  }
                  setJsonDirty(false)
                  commit(parsed.data, '配置已导入并生效')
                }}
              />
            )}
          </div>

          {notice && (
            <div className="border-t border-[#2a3140] px-4 py-2 text-xs text-emerald-300">{notice}</div>
          )}
        </div>
      </div>
    </ModalPortal>
  )
}
