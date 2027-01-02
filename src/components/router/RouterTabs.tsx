import { useState } from 'react'
import {
  clampPriority,
  clampTimeout,
  getModelRemainingSeconds,
  isModelCooling,
  makePrimary,
  recordFailure,
  resetAllCircuitBreakers,
  type ModelItem,
  type RoutingSettings,
} from '../../utils/model-router'
import { RelayHubSettings } from '../settings/RelayHubSettings'
import { ModelEditor } from './RouterGroupsSection'
import {
  addStandaloneModel,
  applyWorkflowSelection,
  bindSubagent,
  bindingValue,
  normalizeSelection,
  removeStandalone,
  setModelPriority,
  setModelTimeout,
  toggleStandalone,
} from './router-settings-ops'

const SUBAGENT_ORDER = ['prometheus', 'atlas', 'researcher', 'explore', 'librarian', 'scout']

type CommitHandler = (next: RoutingSettings, message?: string) => void

// Renders the active workflow selector, primary/reset controls, and live candidate chain preview.
export function WorkflowTab({
  settings,
  chain,
  now,
  cooling,
  onCommit,
}: {
  settings: RoutingSettings
  chain: ModelItem[]
  now: number
  cooling: boolean
  onCommit: CommitHandler
}) {
  const selected = normalizeSelection(settings)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-zinc-300">活跃工作流组合：</span>
        <select
          aria-label="活跃工作流组合"
          value={selected}
          onChange={(event) => onCommit(applyWorkflowSelection(settings, event.target.value))}
          className="min-w-[280px] flex-1 rounded-md border border-[#323848] bg-[#0e1117] px-2 py-1.5 text-sm"
        >
          <option value="all-active">按优先级自动降级</option>
          {settings.standaloneModels.map((model) => (
            <option key={model.id} value={`model:${model.id}`}>
              {model.name} (P:{model.priority})
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            if (!selected.startsWith('model:')) return
            onCommit(makePrimary(settings, selected), '已设为主力')
          }}
          className="rounded-md border border-sky-400/50 px-3 py-1.5 text-xs text-sky-100 hover:bg-sky-500/10"
        >
          设为主力
        </button>
        <button
          type="button"
          onClick={() => onCommit(resetAllCircuitBreakers(settings), '已重置所有熔断')}
          className={`rounded-md border px-3 py-1.5 text-xs ${
            cooling
              ? 'border-sky-400/60 bg-sky-500/10 text-sky-200'
              : 'border-[#323848] text-zinc-300 hover:bg-[#1c2230]'
          }`}
        >
          重置所有熔断
        </button>
      </div>

      <div className="rounded-lg border border-[#2a3140] bg-[#0e1117] p-3">
        <div className="mb-2 flex items-center justify-between text-sm">
          <span>最终生效候选链 (按 Priority 严格降序去重排队)</span>
          <span className="text-xs text-sky-300">{chain.length} 个模型就绪</span>
        </div>
        {chain.length === 0 ? (
          <div className="text-xs text-zinc-500">暂无激活候选模型。</div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {chain.map((model, index) => (
              <div key={model.id} className="flex items-center gap-2">
                <span
                  className={`rounded-md border px-2 py-1 text-xs ${
                    isModelCooling(model, now)
                      ? 'border-sky-500/50 text-sky-200'
                      : index === 0
                        ? 'border-sky-400/50 bg-sky-500/10'
                        : 'border-[#323848]'
                  }`}
                >
                  #{index + 1} P:{model.priority} {model.name}
                  <span className="text-zinc-500"> (来自: {model.sourceGroupName})</span>
                  <span className="ml-1 text-zinc-400">{model.ttftTimeout}s</span>
                  {isModelCooling(model, now) && (
                    <span className="ml-1 text-sky-300">冷却 {getModelRemainingSeconds(model, now)}s</span>
                  )}
                </span>
                {index < chain.length - 1 && <span className="text-zinc-500">➔</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// Renders the standalone models CRUD form and editable model list.
export function StandaloneTab({
  settings,
  now,
  onCommit,
}: {
  settings: RoutingSettings
  now: number
  onCommit: CommitHandler
}) {
  const [adding, setAdding] = useState(false)
  const [draftId, setDraftId] = useState('')
  const [draftName, setDraftName] = useState('')
  const [draftPriority, setDraftPriority] = useState(50)
  const [draftTimeout, setDraftTimeout] = useState(25)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setAdding((value) => !value)}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
        >
          {adding ? '收起添加' : '+ 新增独立模型'}
        </button>
        <span className="text-xs text-zinc-500">独立模型不属于任何组，启用时直接参与全局降级队列运算</span>
      </div>
      {adding && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#2a3140] bg-[#181c25] p-3">
          <input
            value={draftId}
            placeholder="模型 ID (如 obsidian/gpt-6.2-sol)"
            aria-label="新独立模型 ID"
            onChange={(event) => setDraftId(event.target.value)}
            className="min-w-[220px] flex-1 rounded border border-[#323848] bg-[#0e1117] px-2 py-1 text-xs"
          />
          <input
            value={draftName}
            placeholder="显示名称"
            aria-label="新独立模型名称"
            onChange={(event) => setDraftName(event.target.value)}
            className="min-w-[160px] flex-1 rounded border border-[#323848] bg-[#0e1117] px-2 py-1 text-xs"
          />
          <label className="text-xs text-zinc-400">
            Priority
            <input
              type="number"
              min={1}
              max={100}
              value={draftPriority}
              aria-label="新独立模型优先级"
              onChange={(event) => setDraftPriority(Number(event.target.value))}
              className="ml-1 w-16 rounded border border-[#323848] bg-[#0e1117] px-1"
            />
          </label>
          <label className="text-xs text-zinc-400">
            TTFT
            <input
              type="number"
              min={5}
              max={300}
              value={draftTimeout}
              aria-label="新独立模型超时"
              onChange={(event) => setDraftTimeout(Number(event.target.value))}
              className="ml-1 w-16 rounded border border-[#323848] bg-[#0e1117] px-1"
            />
            s
          </label>
          <button
            type="button"
            onClick={() => {
              const id = draftId.trim()
              if (!id) return
              const model: ModelItem = {
                id,
                name: draftName.trim() || id,
                priority: clampPriority(draftPriority),
                ttftTimeout: clampTimeout(draftTimeout),
                enabled: true,
                tags: ['standalone'],
              }
              const next = addStandaloneModel(settings, model)
              if (!next) return
              onCommit(next, `已添加独立模型 ${model.name}`)
              setAdding(false)
              setDraftId('')
              setDraftName('')
            }}
            className="rounded bg-sky-600 px-2 py-1 text-xs text-white"
          >
            保存独立模型
          </button>
        </div>
      )}
      <div className="space-y-2">
        {settings.standaloneModels.map((model) => (
          <ModelEditor
            key={model.id}
            model={model}
            now={now}
            checked={model.enabled && settings.activeStandaloneModelIds.includes(model.id)}
            onToggle={() => onCommit(toggleStandalone(settings, model.id))}
            onPriority={(priority) => onCommit(setModelPriority(settings, model.id, priority))}
            onTimeout={(timeout) => onCommit(setModelTimeout(settings, model.id, timeout))}
            onDelete={() => onCommit(removeStandalone(settings, model.id), '已移除独立模型')}
          />
        ))}
      </div>
    </div>
  )
}

// Renders the Prometheus/Atlas workflow summary and per-subagent model binding matrix.
export function SubagentTab({ settings, onCommit }: { settings: RoutingSettings; onCommit: CommitHandler }) {
  const roles = Object.values(settings.subagents).sort((a, b) => {
    const ai = SUBAGENT_ORDER.indexOf(a.role)
    const bi = SUBAGENT_ORDER.indexOf(b.role)
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
  })

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-[#2a3140] bg-[#181c25] p-3">
        <div className="mb-2 text-sm font-semibold">OpenCode 原生 Prometheus + Atlas 3 步日常流</div>
        <div className="grid gap-2 md:grid-cols-3">
          <Step n="1. 需求与计划" role="Prometheus (计划者)" text="绑定强推理模型，只读分析，产出任务清单。" />
          <Step n="2. 一键转交" role="Atlas (执行者)" text="切至代码模型改文件、跑测试、打勾。" />
          <Step n="3. 证据验收" role="Grok / Prometheus" text="只查验 exit code、测试报错与改动文件数，未通过则重改。" />
        </div>
      </div>
      {roles.map((agent) => (
        <article key={agent.role} className="rounded-lg border border-[#2a3140] bg-[#181c25] p-3">
          <div className="flex items-center gap-2">
            <span className="font-medium">{agent.name || agent.role}</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                agent.readOnly ? 'bg-sky-500/15 text-sky-200' : 'bg-emerald-500/15 text-emerald-200'
              }`}
            >
              {agent.readOnly ? '只读 (无写权限)' : '完整读写'}
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">{agent.description}</p>
          <label className="mt-2 flex items-center gap-2 text-xs">
            <span className="shrink-0 text-zinc-300">绑定模型/组：</span>
            <select
              aria-label={`${agent.name || agent.role} 绑定`}
              value={bindingValue(agent)}
              onChange={(event) => onCommit(bindSubagent(settings, agent.role, event.target.value))}
              className="min-w-0 flex-1 rounded border border-[#323848] bg-[#0e1117] px-2 py-1"
            >
              {settings.standaloneModels.map((model) => (
                <option key={model.id} value={`model:${model.id}`}>
                  {model.name}
                </option>
              ))}
            </select>
          </label>
        </article>
      ))}
    </div>
  )
}

// Renders the live priority-ordered fallback queue with breaker status and 503 fault-injection buttons.
export function QueueTab({
  settings,
  chain,
  now,
  onCommit,
}: {
  settings: RoutingSettings
  chain: ModelItem[]
  now: number
  onCommit: CommitHandler
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <div className="text-sm font-medium">实时复合模型队列 (Strictly Priority 降序排列)</div>
          <p className="mt-1 text-xs text-zinc-500">
            汇聚当前所有启用组与独立模型。按 Priority 权重自上而下逐级降级，遇 503 或超时秒切下一位。
          </p>
        </div>
        <button
          type="button"
          onClick={() => onCommit(resetAllCircuitBreakers(settings), '已重置所有熔断')}
          className="shrink-0 rounded-md border border-[#323848] px-3 py-1.5 text-xs hover:bg-[#1c2230]"
        >
          重置所有熔断
        </button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-[#2a3140]">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="bg-[#181c25] text-zinc-400">
            <tr>
              <th className="px-3 py-2 font-medium">位次</th>
              <th className="px-3 py-2 font-medium">Priority 权重</th>
              <th className="px-3 py-2 font-medium">模型名</th>
              <th className="px-3 py-2 font-medium">TTFT 超时</th>
              <th className="px-3 py-2 font-medium">熔断状态</th>
              <th className="px-3 py-2 font-medium">故障注入测试</th>
            </tr>
          </thead>
          <tbody>
            {chain.map((model, index) => {
              const open = isModelCooling(model, now)
              const half = model.circuitBreaker?.state === 'half-open'
              return (
                <tr key={model.id} className="border-t border-[#2a3140]">
                  <td className="px-3 py-2">#{index + 1}</td>
                  <td className="px-3 py-2">
                    <span className="rounded bg-sky-500/20 px-2 py-0.5 text-sky-100">{model.priority}</span>
                  </td>
                  <td className="px-3 py-2">{model.name}</td>
                  <td className="px-3 py-2">{model.ttftTimeout}s</td>
                  <td className="px-3 py-2">
                    {open ? (
                      <span className="text-zinc-400">熔断冷却中 ({getModelRemainingSeconds(model, now)}s)</span>
                    ) : half ? (
                      <span className="text-sky-300">探测中 (Half-Open)</span>
                    ) : (
                      <span className="text-emerald-300">正常活跃</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() =>
                        onCommit(recordFailure(settings, model.id, '503', Date.now()), `${model.name} 进入 60s 熔断`)
                      }
                      className="rounded border border-[#323848] px-2 py-1 hover:bg-[#1c2230]"
                    >
                      模拟 503 报错
                    </button>
                  </td>
                </tr>
              )
            })}
            {chain.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">
                  队列为空
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Mounts the relay quota settings view inside the router's Relay tab.
export function RelayTab() {
  return <RelayHubSettings />
}

// Renders the raw SSOT JSON editor with clipboard copy and validated import actions.
export function SsotTab({
  sourcePath,
  jsonText,
  onChange,
  onCopy,
  onImport,
}: {
  sourcePath: string
  jsonText: string
  onChange: (value: string) => void
  onCopy: () => void
  onImport: () => void
}) {
  return (
    <div className="flex h-full min-h-[360px] flex-col">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium">OpenCode 单一事实来源 (SSOT JSON)</div>
          <p className="mt-1 text-xs text-zinc-500">
            写入 {sourcePath || 'opencode-routing.json'}。导入前会校验 JSON。模型分组字段已停用，文件里原样保留。
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onCopy} className="rounded border border-[#323848] px-3 py-1.5 text-xs">
            复制 JSON 配置
          </button>
          <button type="button" onClick={onImport} className="rounded bg-sky-600 px-3 py-1.5 text-xs text-white">
            从下方导入并生效
          </button>
        </div>
      </div>
      <textarea
        value={jsonText}
        aria-label="SSOT JSON"
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        className="min-h-[320px] flex-1 rounded-lg border border-[#2a3140] bg-[#0e1117] p-3 font-mono text-xs text-zinc-200"
      />
    </div>
  )
}

function Step({ n, role, text }: { n: string; role: string; text: string }) {
  return (
    <div className="rounded-md border border-[#2a3140] bg-[#12151c] p-2">
      <div className="text-[11px] font-semibold text-sky-300">{n}</div>
      <div className="text-xs font-medium">{role}</div>
      <div className="text-[11px] text-zinc-500">{text}</div>
    </div>
  )
}
