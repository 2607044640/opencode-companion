import type {
  SwarmBoardMessage,
  SwarmListItem,
  SwarmMember,
  SwarmMembersDoc,
  SwarmPlan,
  SwarmScreenshotItem,
  SwarmStateSnapshot,
  SwarmWorkspaceMode,
} from '../utils/swarm-helpers'

function normalizeMember(raw: any, fallbackName: string): SwarmMember {
  const m = raw && typeof raw === 'object' ? raw : {}
  const state =
    m.state === 'working' || m.state === 'waiting' || m.state === 'stopped' || m.state === 'killed'
      ? m.state
      : m.killed
        ? 'killed'
        : 'waiting'
  return {
    name: String(m.name || fallbackName),
    session_id: String(m.session_id || ''),
    role: String(m.role || 'worker'),
    added_by: typeof m.added_by === 'string' ? m.added_by : undefined,
    desired_state: String(m.desired_state || 'RUNNING'),
    phase: String(m.phase || 'RUNNING'),
    state,
    killed: Boolean(m.killed),
    model: String(m.model || ''),
    desired_model: String(m.desired_model || m.model || ''),
    applied_model: String(m.applied_model || ''),
    pinned_model:
      m.pinned_model && typeof m.pinned_model === 'object' && m.pinned_model.modelID
        ? {
            providerID: String(m.pinned_model.providerID || 'obsidian'),
            modelID: String(m.pinned_model.modelID),
          }
        : null,
    workspace_mode:
      m.workspace_mode === 'share' || m.workspace_mode === 'branch' ? m.workspace_mode : 'inherit',
    workspace_dir: String(m.workspace_dir || ''),
    worktree_branch: typeof m.worktree_branch === 'string' ? m.worktree_branch : undefined,
    wake_mode: m.wake_mode === 'anything' || m.wake_mode === 'working' ? m.wake_mode : 'mentions',
    wait_since: Number(m.wait_since) || 0,
    last_read_seq: Number(m.last_read_seq) || 0,
    last_nudged_seq: Number(m.last_nudged_seq) || 0,
    last_post_seq: Number(m.last_post_seq) || 0,
    last_post_time: String(m.last_post_time || ''),
    channels: Array.isArray(m.channels) ? m.channels.map(String) : ['main'],
    last_error: typeof m.last_error === 'string' ? m.last_error : undefined,
    created_at: String(m.created_at || ''),
    updated_at: String(m.updated_at || ''),
  }
}

export function normalizeSwarmSnapshot(raw: any): SwarmStateSnapshot {
  if (!raw || typeof raw !== 'object' || !raw.found || !raw.swarm) {
    return {
      ok: Boolean(raw?.ok),
      found: false,
      swarm: null,
      members: null,
      plan: null,
      board: [],
      screenshots: [],
    }
  }

  const rawMembersObj = raw.members?.members && typeof raw.members.members === 'object' ? raw.members.members : {}
  const normalizedMembers: Record<string, SwarmMember> = {}
  for (const [k, v] of Object.entries(rawMembersObj)) {
    normalizedMembers[k] = normalizeMember(v, k)
  }

  const membersDoc: SwarmMembersDoc = {
    title: String(raw.members?.title || 'OpenCode Swarm'),
    monitor: raw.members?.monitor && typeof raw.members.monitor === 'object' ? raw.members.monitor : undefined,
    members: normalizedMembers,
  }

  const plan: SwarmPlan | null =
    raw.plan && typeof raw.plan === 'object' && raw.plan.goal
      ? {
          goal: {
            title: String(raw.plan.goal.title || ''),
            line: String(raw.plan.goal.line || ''),
          },
          tasks: raw.plan.tasks && typeof raw.plan.tasks === 'object' ? raw.plan.tasks : {},
          threads: Array.isArray(raw.plan.threads)
            ? raw.plan.threads.map((t: any, i: number) => ({
                id: String(t?.id || `thread-${i + 1}`),
                title: String(t?.title || ''),
                goal: String(t?.goal || ''),
                tasks: Array.isArray(t?.tasks) ? t.tasks.map(String) : [],
              }))
            : [],
          updated_at: typeof raw.plan.updated_at === 'string' ? raw.plan.updated_at : undefined,
        }
      : null

  const board: SwarmBoardMessage[] = Array.isArray(raw.board)
    ? raw.board
        .filter((m: any) => m && typeof m === 'object' && typeof m.seq === 'number')
        .map((m: any) => ({
          seq: Number(m.seq),
          agent: String(m.agent || 'system'),
          text: String(m.text || ''),
          time: String(m.time || ''),
          request_id: String(m.request_id || ''),
          kind: typeof m.kind === 'string' ? m.kind : undefined,
          channel: typeof m.channel === 'string' ? m.channel : undefined,
        }))
    : []

  const screenshots: SwarmScreenshotItem[] = Array.isArray(raw.screenshots)
    ? raw.screenshots.map((s: any) => ({
        seq: Number(s?.seq) || 0,
        agent: String(s?.agent || ''),
        time: String(s?.time || ''),
        path: String(s?.path || ''),
        caption: String(s?.caption || ''),
      }))
    : []

  return {
    ok: true,
    found: true,
    swarm: {
      version: Number(raw.swarm.version) || 1,
      backend: String(raw.swarm.backend || 'opencode-local'),
      swarm_id: String(raw.swarm.swarm_id || ''),
      coordinator_session_id: String(raw.swarm.coordinator_session_id || ''),
      directory: String(raw.swarm.directory || ''),
      created_at: String(raw.swarm.created_at || ''),
      updated_at: String(raw.swarm.updated_at || ''),
    },
    members: membersDoc,
    plan,
    board,
    screenshots,
  }
}

async function requestSwarmJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  })
  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    throw new Error(`Swarm Host API unavailable on ${url} (${res.status}). Host server restart may be needed.`)
  }
  const data = await res.json()
  if (!res.ok) {
    throw new Error(data?.error || `Swarm API failed (${res.status})`)
  }
  return data as T
}

export const swarmApi = {
  async listSwarms(): Promise<SwarmListItem[]> {
    const res = await requestSwarmJson<{ ok: boolean; swarms?: SwarmListItem[] }>('/api/swarm/list')
    return Array.isArray(res.swarms) ? res.swarms : []
  },

  async getState(opts: { swarmId?: string; sessionId?: string }): Promise<SwarmStateSnapshot> {
    const params = new URLSearchParams()
    if (opts.swarmId) params.set('swarmId', opts.swarmId)
    else if (opts.sessionId) params.set('sessionId', opts.sessionId)
    const raw = await requestSwarmJson<any>(`/api/swarm/state?${params.toString()}`)
    return normalizeSwarmSnapshot(raw)
  },

  async startSwarm(params: {
    sessionId: string
    directory?: string
    title?: string
    initialBrief?: string
    agent?: string
    model?: string
  }): Promise<SwarmStateSnapshot> {
    const raw = await requestSwarmJson<any>('/api/swarm/start', {
      method: 'POST',
      body: JSON.stringify(params),
    })
    return normalizeSwarmSnapshot(raw)
  },

  async postBoard(params: {
    swarmId: string
    text: string
    channel?: string
    target?: string
  }): Promise<{ ok: boolean; message: SwarmBoardMessage; woken: string[] }> {
    return requestSwarmJson('/api/swarm/post', {
      method: 'POST',
      body: JSON.stringify(params),
    })
  },

  async addWorker(params: {
    swarmId: string
    name: string
    brief: string
    model?: string
    workspace?: SwarmWorkspaceMode
  }): Promise<{ ok: boolean; worker: SwarmMember }> {
    return requestSwarmJson('/api/swarm/worker/action', {
      method: 'POST',
      body: JSON.stringify({ ...params, action: 'add' }),
    })
  },

  async switchWorkerModel(swarmId: string, name: string, model: string): Promise<void> {
    await requestSwarmJson('/api/swarm/worker/action', {
      method: 'POST',
      body: JSON.stringify({ swarmId, action: 'model', name, model }),
    })
  },

  async stopWorker(swarmId: string, name: string): Promise<void> {
    await requestSwarmJson('/api/swarm/worker/action', {
      method: 'POST',
      body: JSON.stringify({ swarmId, action: 'stop', name }),
    })
  },

  async killWorker(swarmId: string, name: string): Promise<void> {
    await requestSwarmJson('/api/swarm/worker/action', {
      method: 'POST',
      body: JSON.stringify({ swarmId, action: 'kill', name }),
    })
  },

  async nudgeWorker(swarmId: string, name: string): Promise<void> {
    await requestSwarmJson('/api/swarm/worker/action', {
      method: 'POST',
      body: JSON.stringify({ swarmId, action: 'nudge', name }),
    })
  },

  getScreenshotUrl(rawPath: string): string {
    return `/api/swarm/screenshot?path=${encodeURIComponent(rawPath)}`
  },

  subscribeEvents(swarmId: string | undefined, onChange: () => void): () => void {
    if (typeof EventSource === 'undefined') return () => {}
    const query = swarmId ? `?swarmId=${encodeURIComponent(swarmId)}` : ''
    const es = new EventSource(`/api/swarm/events${query}`)
    const handleChanged = () => {
      onChange()
    }
    es.addEventListener('swarm.changed', handleChanged)
    return () => {
      es.removeEventListener('swarm.changed', handleChanged)
      es.close()
    }
  },
}
