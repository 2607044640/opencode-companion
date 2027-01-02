import { useState } from 'react'
import {
  clampPriority,
  clampTimeout,
  getModelRemainingSeconds,
  isModelCooling,
  type ModelGroup,
  type ModelItem,
  type RoutingSettings,
} from '../../utils/model-router'
import {
  addGroup,
  addModelToGroup,
  deleteGroup,
  patchGroup,
  removeModel,
  setModelPriority,
  setModelTimeout,
  toggleGroupEnabled,
  toggleModelEnabled,
} from './router-settings-ops'

type CommitHandler = (next: RoutingSettings, message?: string) => void

// Renders the deprecated legacy model-group editor kept for round-trip compatibility.
/** @deprecated Group editor is not mounted. Stored groups still round-trip through JSON. */
export function GroupsTab({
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
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onCommit(addGroup(settings), '已新增模型分组')}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
        >
          + 新增模型分组
        </button>
        <span className="text-xs text-zinc-500">各组勾选即可参与全局 Priority 降序计算，组内模型按 Priority 排序</span>
      </div>
      {settings.groups.map((group) => (
        <GroupCard
          key={group.id}
          group={group}
          chain={chain}
          now={now}
          settings={settings}
          onCommit={onCommit}
        />
      ))}
    </div>
  )
}

function GroupCard({
  group,
  chain,
  now,
  settings,
  onCommit,
}: {
  group: ModelGroup
  chain: ModelItem[]
  now: number
  settings: RoutingSettings
  onCommit: CommitHandler
}) {
  const [adding, setAdding] = useState(false)
  const [draftId, setDraftId] = useState('')
  const [draftName, setDraftName] = useState('')
  const [draftPriority, setDraftPriority] = useState(70)
  const [draftTimeout, setDraftTimeout] = useState(25)

  return (
    <section className={`rounded-lg border border-[#2a3140] bg-[#181c25] p-3 ${group.enabled ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="checkbox"
          checked={group.enabled}
          aria-label={`启用分组 ${group.name}`}
          onChange={() => onCommit(toggleGroupEnabled(settings, group.id))}
        />
        <input
          value={group.name}
          aria-label={`分组名称 ${group.name}`}
          onChange={(event) => onCommit(patchGroup(settings, group.id, { name: event.target.value }))}
          className="min-w-[180px] flex-1 rounded border border-transparent bg-transparent px-1 text-sm font-medium hover:border-[#323848]"
        />
        <label className="text-xs text-zinc-400">
          组 Priority
          <input
            type="number"
            min={1}
            max={100}
            value={group.priority}
            aria-label={`${group.name} 组优先级`}
            onChange={(event) =>
              onCommit(patchGroup(settings, group.id, { priority: clampPriority(Number(event.target.value)) }))
            }
            className="ml-1 w-16 rounded border border-[#323848] bg-[#0e1117] px-1 py-0.5 text-center"
          />
        </label>
        <span className="text-xs text-zinc-500">{group.models.length} 个模型</span>
        <button
          type="button"
          onClick={() => {
            if (window.confirm(`确认删除模型分组 [${group.name}] 吗？`)) {
              onCommit(deleteGroup(settings, group.id), '已删除模型分组')
            }
          }}
          className="text-xs text-zinc-500 hover:text-red-300"
        >
          删除分组
        </button>
      </div>
      <input
        value={group.description || ''}
        placeholder="分组说明与级联意图..."
        aria-label={`${group.name} 说明`}
        onChange={(event) => onCommit(patchGroup(settings, group.id, { description: event.target.value }))}
        className="mt-2 w-full rounded border border-[#323848] bg-[#0e1117] px-2 py-1 text-xs text-zinc-300"
      />
      <div className="mt-3 space-y-2">
        {group.models.map((model) => {
          const winner = chain.find((item) => item.id === model.id)
          const overridden = winner && winner.sourceGroupId !== group.id && winner.priority > model.priority
          return (
            <ModelEditor
              key={model.id}
              model={model}
              now={now}
              note={overridden ? `被 ${winner.sourceGroupName} P:${winner.priority} 覆盖` : undefined}
              onToggle={() => onCommit(toggleModelEnabled(settings, model.id, group.id))}
              onPriority={(priority) => onCommit(setModelPriority(settings, model.id, priority))}
              onTimeout={(timeout) => onCommit(setModelTimeout(settings, model.id, timeout))}
              onDelete={() => onCommit(removeModel(settings, model.id, group.id), '已从分组移除模型')}
            />
          )
        })}
      </div>
      {adding ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={draftId}
            placeholder="模型 ID"
            aria-label="新组内模型 ID"
            onChange={(event) => setDraftId(event.target.value)}
            className="min-w-[180px] flex-1 rounded border border-[#323848] bg-[#0e1117] px-2 py-1 text-xs"
          />
          <input
            value={draftName}
            placeholder="显示名称"
            aria-label="新组内模型名称"
            onChange={(event) => setDraftName(event.target.value)}
            className="min-w-[140px] flex-1 rounded border border-[#323848] bg-[#0e1117] px-2 py-1 text-xs"
          />
          <button
            type="button"
            onClick={() => {
              const id = draftId.trim()
              if (!id) return
              onCommit(
                addModelToGroup(settings, group.id, {
                  id,
                  name: draftName.trim() || id,
                  priority: clampPriority(draftPriority),
                  ttftTimeout: clampTimeout(draftTimeout),
                  enabled: true,
                }),
                '已添加到分组',
              )
              setAdding(false)
              setDraftId('')
              setDraftName('')
            }}
            className="rounded bg-sky-600 px-2 py-1 text-xs text-white"
          >
            保存
          </button>
          <button type="button" onClick={() => setAdding(false)} className="text-xs text-zinc-400">
            取消
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="mt-3 text-xs text-sky-300">
          + 添加组内模型
        </button>
      )}
      {adding && (
        <div className="mt-2 flex gap-3 text-xs text-zinc-400">
          <label>
            Priority
            <input
              type="number"
              value={draftPriority}
              aria-label="新组内模型优先级"
              onChange={(event) => setDraftPriority(Number(event.target.value))}
              className="ml-1 w-16 rounded border border-[#323848] bg-[#0e1117] px-1"
            />
          </label>
          <label>
            TTFT
            <input
              type="number"
              value={draftTimeout}
              aria-label="新组内模型超时"
              onChange={(event) => setDraftTimeout(Number(event.target.value))}
              className="ml-1 w-16 rounded border border-[#323848] bg-[#0e1117] px-1"
            />
            s
          </label>
        </div>
      )}
    </section>
  )
}

// Renders an inline row editor for a model's enabled toggle, priority nudges, TTFT timeout, and delete action.
export function ModelEditor({
  model,
  now,
  note,
  checked,
  onToggle,
  onPriority,
  onTimeout,
  onDelete,
}: {
  model: ModelItem
  now: number
  note?: string
  checked?: boolean
  onToggle: () => void
  onPriority: (priority: number) => void
  onTimeout: (timeout: number) => void
  onDelete: () => void
}) {
  const enabled = checked ?? model.enabled
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#2a3140] bg-[#12151c] px-3 py-2 ${enabled ? '' : 'opacity-50'}`}>
      <label className="flex min-w-[220px] items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} aria-label={`启用 ${model.name}`} onChange={onToggle} />
        <span>
          {model.name} <span className="text-xs text-zinc-500">({model.id})</span>
        </span>
        {isModelCooling(model, now) && (
          <span className="text-xs text-zinc-400">冷却中 ({getModelRemainingSeconds(model, now)}s)</span>
        )}
        {note && <span className="text-xs text-sky-400/80">{note}</span>}
      </label>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-zinc-400">Priority:</span>
        <input
          type="number"
          min={1}
          max={100}
          value={model.priority}
          aria-label={`${model.name} 优先级`}
          onChange={(event) => onPriority(clampPriority(Number(event.target.value)))}
          className="w-16 rounded border border-[#323848] bg-[#0e1117] px-1 py-0.5 text-center"
        />
        {[10, 1, -1, -10].map((delta) => (
          <button
            key={delta}
            type="button"
            onClick={() => onPriority(clampPriority(model.priority + delta))}
            className="rounded border border-[#323848] px-1.5 py-0.5 hover:bg-[#1c2230]"
          >
            {delta > 0 ? `+${delta}` : delta}
          </button>
        ))}
        <span className="text-zinc-400">TTFT:</span>
        <input
          type="number"
          min={5}
          max={300}
          value={model.ttftTimeout}
          aria-label={`${model.name} TTFT`}
          onChange={(event) => onTimeout(clampTimeout(Number(event.target.value)))}
          className="w-16 rounded border border-[#323848] bg-[#0e1117] px-1 py-0.5 text-center"
        />
        <span className="text-zinc-500">s</span>
        <button type="button" onClick={onDelete} aria-label={`删除 ${model.name}`} className="px-1 text-zinc-500 hover:text-red-300">
          ×
        </button>
      </div>
    </div>
  )
}
