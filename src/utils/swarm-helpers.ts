import type { Session } from '../types/opencode'

export const SWARM_WORKER_TITLE_PREFIX = '[Swarm:'

export type SwarmMemberState = 'working' | 'waiting' | 'stopped' | 'killed'
export type SwarmWorkspaceMode = 'inherit' | 'share' | 'branch'
export type SwarmWakeMode = 'mentions' | 'anything' | 'working'

export interface SwarmPinnedModel {
  providerID: string
  modelID: string
}

export interface SwarmInfo {
  version: number
  backend: string
  swarm_id: string
  coordinator_session_id: string
  directory: string
  created_at: string
  updated_at: string
}

export interface SwarmMember {
  name: string
  session_id: string
  role: 'coordinator' | 'worker' | string
  added_by?: string
  desired_state: 'RUNNING' | 'KILLED' | string
  phase: 'RUNNING' | 'KILLED' | string
  state: SwarmMemberState
  killed: boolean
  model: string
  desired_model: string
  applied_model: string
  pinned_model: SwarmPinnedModel | null
  workspace_mode: SwarmWorkspaceMode
  workspace_dir: string
  worktree_branch?: string
  wake_mode: SwarmWakeMode
  wait_since: number
  last_read_seq: number
  last_nudged_seq: number
  last_post_seq: number
  last_post_time: string
  channels: string[]
  last_error?: string
  created_at: string
  updated_at: string
}

export interface SwarmMonitorState {
  enabled: boolean
  interval_seconds: number
  dormant: boolean
  idle_ticks: number
  last_alert_key?: string
  repeat_count?: number
}

export interface SwarmMembersDoc {
  title: string
  monitor?: SwarmMonitorState
  members: Record<string, SwarmMember>
}

export interface SwarmBoardMessage {
  seq: number
  agent: string
  text: string
  time: string
  request_id: string
  kind?: 'brief' | 'post' | 'system' | 'monitor' | 'user' | string
  channel?: string
}

export interface SwarmPlanThread {
  id: string
  title: string
  goal: string
  tasks: string[]
}

export interface SwarmPlan {
  goal: {
    title: string
    line: string
  }
  tasks: Record<string, string>
  threads: SwarmPlanThread[]
  updated_at?: string
}

export interface SwarmScreenshotItem {
  seq: number
  agent: string
  time: string
  path: string
  caption: string
}

export interface SwarmStateSnapshot {
  ok: boolean
  found: boolean
  swarm: SwarmInfo | null
  members: SwarmMembersDoc | null
  plan: SwarmPlan | null
  board: SwarmBoardMessage[]
  screenshots: SwarmScreenshotItem[]
}

export interface SwarmListItem {
  swarmId: string
  title: string
  coordinatorSessionId: string
  directory: string
  memberCount: number
  activeCount: number
  workingCount: number
  boardHead: number
  hasPlan: boolean
  createdAt: string
  updatedAt: string
}

export interface BoardTokenSegment {
  kind: 'text' | 'mention' | 'seq'
  value: string
  refSeq?: number
  mentionName?: string
}

export function isSwarmWorkerSession(
  session: Pick<Session, 'id' | 'title' | 'metadata'> | null | undefined,
): boolean {
  if (!session || typeof session !== 'object') return false
  const meta = session.metadata as Record<string, unknown> | undefined
  if (meta?.swarmPromoted === true) return false
  if (meta?.swarmRole === 'worker') return true
  if (Boolean(meta?.swarmMember) && meta?.swarmRole !== 'coordinator') return true
  if (typeof session.title === 'string' && session.title.startsWith(SWARM_WORKER_TITLE_PREFIX)) {
    return true
  }
  return false
}

function stripSwarmTitlePrefix(rawTitle?: string): string {
  if (typeof rawTitle !== 'string') return ''
  return rawTitle
    .replace(/^\[Swarm:[^\]]+\]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clipSwarmTitle(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
}

export function buildSwarmWorkerDisplayTitle({
  memberName,
  swarmTitle,
  taskSummary,
}: {
  memberName?: string
  swarmTitle?: string
  taskSummary?: string
} = {}): string {
  const cleanMember = String(memberName || '').trim().replace(/^@+/, '')
  const handle = cleanMember ? `@${cleanMember}` : ''
  const cleanTask = stripSwarmTitlePrefix(taskSummary)
  const cleanSwarm = stripSwarmTitlePrefix(swarmTitle)
  const context = cleanTask || (cleanSwarm && cleanSwarm !== 'OpenCode Swarm' ? cleanSwarm : '')

  if (handle && context) {
    return clipSwarmTitle(`${handle} · ${context}`, 42)
  }
  if (handle) return clipSwarmTitle(handle, 42)
  if (context) return clipSwarmTitle(context, 42)
  return 'Swarm Worker'
}

export function buildPromotedSwarmWorkerTitle({
  memberName,
  swarmTitle,
  mainSessionTitle,
  taskSummary,
}: {
  memberName?: string
  swarmTitle?: string
  mainSessionTitle?: string
  taskSummary?: string
} = {}): string {
  const cleanMember = String(memberName || '').trim().replace(/^@+/, '')
  const handle = cleanMember ? `@${cleanMember}` : ''
  const cleanMain = stripSwarmTitlePrefix(mainSessionTitle)
  const cleanSwarm = stripSwarmTitlePrefix(swarmTitle)
  const baseTitle = cleanMain || cleanSwarm || 'Swarm'
  const cleanTask = stripSwarmTitlePrefix(taskSummary)

  let combined = baseTitle
  if (handle && !baseTitle.toLowerCase().includes(handle.toLowerCase())) {
    combined = `${baseTitle} · ${handle}`
  } else if (handle) {
    combined = handle
  }

  if (cleanTask && !combined.toLowerCase().includes(cleanTask.toLowerCase())) {
    const clippedTask = clipSwarmTitle(cleanTask, 24)
    combined = `${combined} (${clippedTask})`
  }
  return clipSwarmTitle(combined, 72)
}

export function parseBoardTokens(text: string): BoardTokenSegment[] {
  if (typeof text !== 'string' || !text) return []
  const segments: BoardTokenSegment[] = []
  const tokenRe = /(^|[^A-Za-z0-9_.+-])(@[a-z0-9][a-z0-9_-]{0,23})(?=$|[^a-z0-9_-])|(#\d+)\b/g
  let lastIndex = 0
  let m: RegExpExecArray | null

  while ((m = tokenRe.exec(text)) !== null) {
    if (m[2]) {
      const lead = m[1] || ''
      const mentionFull = m[2]
      const tokenStart = m.index + lead.length
      if (tokenStart > lastIndex) {
        segments.push({ kind: 'text', value: text.slice(lastIndex, tokenStart) })
      }
      segments.push({
        kind: 'mention',
        value: mentionFull,
        mentionName: mentionFull.slice(1).toLowerCase(),
      })
      lastIndex = tokenStart + mentionFull.length
    } else if (m[3]) {
      const seqFull = m[3]
      const tokenStart = m.index
      if (tokenStart > lastIndex) {
        segments.push({ kind: 'text', value: text.slice(lastIndex, tokenStart) })
      }
      const refSeq = Number(seqFull.slice(1))
      segments.push({
        kind: 'seq',
        value: seqFull,
        refSeq: Number.isFinite(refSeq) ? refSeq : undefined,
      })
      lastIndex = tokenStart + seqFull.length
    }
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) })
  }
  return segments
}

export function computeEffectiveMemberState(
  member: Pick<SwarmMember, 'session_id' | 'killed' | 'desired_state' | 'phase' | 'state'> | null | undefined,
  busySessionIds: readonly string[],
): SwarmMemberState {
  if (!member) return 'stopped'
  if (member.killed || member.desired_state === 'KILLED' || member.phase === 'KILLED' || member.state === 'killed') {
    return 'killed'
  }
  if (member.session_id && busySessionIds.includes(member.session_id)) {
    return 'working'
  }
  if (member.state === 'working' || member.state === 'waiting' || member.state === 'stopped') {
    return member.state
  }
  return 'waiting'
}

export function extractUniqueChannels(
  board: readonly SwarmBoardMessage[],
  members: Record<string, SwarmMember> | null | undefined,
): string[] {
  const custom = new Set<string>()
  for (const msg of board || []) {
    const ch = msg?.channel?.trim()
    if (ch && ch !== 'main') custom.add(ch)
  }
  if (members) {
    for (const m of Object.values(members)) {
      if (!m || !Array.isArray(m.channels)) continue
      for (const ch of m.channels) {
        const trimmed = String(ch || '').trim()
        if (trimmed && trimmed !== 'main') custom.add(trimmed)
      }
    }
  }
  return ['all', 'main', ...Array.from(custom).sort()]
}

export function formatRelativeSwarmTime(isoOrYmd: string | undefined, nowMs = Date.now()): string {
  if (!isoOrYmd || typeof isoOrYmd !== 'string') return ''
  const parsed = Date.parse(isoOrYmd.includes('T') ? isoOrYmd : isoOrYmd.replace(' ', 'T'))
  if (!Number.isFinite(parsed)) return isoOrYmd
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000))
  if (diffSec < 60) return `${diffSec}s`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  return `${Math.floor(diffHr / 24)}d`
}

export interface SwarmProgressThread {
  id: string
  title: string
  goal: string
  done: number
  total: number
  isDone: boolean
  taskNames: string[]
}

export interface SwarmProgressSummary {
  doneCount: number
  totalCount: number
  isCoordinatorDone: boolean
  doneMemberNames: string[]
  threads: SwarmProgressThread[]
}

export function extractChannelMentions(text: string): string[] {
  if (typeof text !== 'string' || !text) return []
  const scrubbed = text.replace(/https?:\/\/\S+/gi, ' ')
  const found: string[] = []
  const seen = new Set<string>()
  const re = /(?:^|[^A-Za-z0-9_.+-])@#([a-z0-9][a-z0-9_-]{0,23})(?=$|[^a-z0-9_-])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(scrubbed)) !== null) {
    const ch = m[1].toLowerCase()
    if (!seen.has(ch)) {
      seen.add(ch)
      found.push(ch)
    }
  }
  return found
}

function isInternalControlMember(member: Pick<SwarmMember, 'name' | 'role'>): boolean {
  const name = String(member.name || '').toLowerCase()
  return (
    member.role === 'monitor' ||
    member.role === 'narrator' ||
    /^monitor(-\d+)?$/.test(name) ||
    /^narrator(-\d+)?$/.test(name)
  )
}

export function computeSwarmProgress(
  members: readonly SwarmMember[],
  board: readonly SwarmBoardMessage[],
  plan: SwarmPlan | null,
): SwarmProgressSummary {
  const isCoordinatorDone = board.some(
    (m) => m.agent === 'coordinator' && /\[done\]/i.test(String(m.text || '')),
  )

  const doneSet = new Set<string>()
  for (const m of board) {
    if (m.agent && m.agent !== 'system' && m.agent !== 'monitor' && /\[done\]/i.test(String(m.text || ''))) {
      doneSet.add(m.agent)
    }
  }

  const workerMembers = members.filter(
    (m) => m.role !== 'coordinator' && m.name !== 'coordinator' && !m.killed && !isInternalControlMember(m),
  )
  const workerNames = workerMembers.map((m) => m.name)

  if (isCoordinatorDone) {
    for (const name of workerNames) doneSet.add(name)
  }

  let threads: SwarmProgressThread[] = []
  if (plan && Array.isArray(plan.threads) && plan.threads.length > 0) {
    threads = plan.threads.map((t) => {
      const taskNames = Array.isArray(t.tasks) ? t.tasks : []
      const total = taskNames.length
      const done = taskNames.filter((n) => doneSet.has(n)).length
      return {
        id: t.id,
        title: t.title,
        goal: t.goal,
        done,
        total,
        isDone: total > 0 && done === total,
        taskNames,
      }
    })
  } else if (workerNames.length > 0) {
    const done = workerNames.filter((n) => doneSet.has(n)).length
    threads = [
      {
        id: 'tasks',
        title: 'Tasks',
        goal: plan?.goal?.line || '',
        done,
        total: workerNames.length,
        isDone: done === workerNames.length,
        taskNames: workerNames,
      },
    ]
  } else if (isCoordinatorDone || members.some((m) => m.role === 'coordinator' || m.name === 'coordinator')) {
    const done = isCoordinatorDone ? 1 : 0
    threads = [
      {
        id: 'tasks',
        title: 'Tasks',
        goal: plan?.goal?.line || '',
        done,
        total: 1,
        isDone: done === 1,
        taskNames: ['coordinator'],
      },
    ]
    return {
      doneCount: done,
      totalCount: 1,
      isCoordinatorDone,
      doneMemberNames: Array.from(doneSet),
      threads,
    }
  }

  const allTrackedTasks = new Set<string>(workerNames)
  for (const t of threads) {
    for (const n of t.taskNames) {
      if (n !== 'coordinator') allTrackedTasks.add(n)
    }
  }
  const totalCount = allTrackedTasks.size
  const doneCount = Array.from(allTrackedTasks).filter((n) => doneSet.has(n)).length

  return {
    doneCount,
    totalCount,
    isCoordinatorDone,
    doneMemberNames: Array.from(doneSet),
    threads,
  }
}

export interface SwarmGraphNode {
  name: string
  role: string
  state: SwarmMemberState
  killed: boolean
  x: number
  y: number
  sentCount: number
  receivedCount: number
}

export interface SwarmGraphEdge {
  from: string
  to: string
  count: number
  latestSeq: number
  isBidirectional: boolean
}

export interface SwarmMentionGraph {
  nodes: SwarmGraphNode[]
  edges: SwarmGraphEdge[]
  activePost: SwarmBoardMessage | null
  totalSteps: number
  clampedStep: number
}

export function buildSwarmMentionGraph(
  members: readonly SwarmMember[],
  board: readonly SwarmBoardMessage[],
  stepLimit?: number,
): SwarmMentionGraph {
  const totalSteps = board.length
  const clampedStep =
    typeof stepLimit === 'number' && Number.isFinite(stepLimit)
      ? Math.max(0, Math.min(totalSteps, Math.floor(stepLimit)))
      : totalSteps
  const visiblePosts = board.slice(0, clampedStep)
  const activePost = clampedStep > 0 ? visiblePosts[clampedStep - 1] || null : null

  const rosterMap = new Map<string, SwarmMember>()
  for (const m of members) rosterMap.set(m.name, m)

  const orderedMembers = [...members].sort((a, b) => {
    const aCoord = a.role === 'coordinator' || a.name === 'coordinator' ? 0 : 1
    const bCoord = b.role === 'coordinator' || b.name === 'coordinator' ? 0 : 1
    if (aCoord !== bCoord) return aCoord - bCoord
    if (a.killed !== b.killed) return a.killed ? 1 : -1
    return a.name.localeCompare(b.name)
  })

  if (!rosterMap.has('coordinator')) {
    orderedMembers.unshift({
      name: 'coordinator',
      session_id: '',
      role: 'coordinator',
      desired_state: 'RUNNING',
      phase: 'RUNNING',
      state: 'waiting',
      killed: false,
      model: '',
      desired_model: '',
      applied_model: '',
      pinned_model: null,
      workspace_mode: 'inherit',
      workspace_dir: '',
      wake_mode: 'working',
      wait_since: 0,
      last_read_seq: 0,
      last_nudged_seq: 0,
      last_post_seq: 0,
      last_post_time: '',
      channels: ['main'],
      created_at: '',
      updated_at: '',
    })
    rosterMap.set('coordinator', orderedMembers[0])
  }

  const width = 420
  const centerX = width / 2
  const workers = orderedMembers.filter((m) => m.name !== 'coordinator')
  const coordsByName = new Map<string, { x: number; y: number }>()
  coordsByName.set('coordinator', { x: centerX, y: workers.length === 0 ? 140 : 48 })

  workers.forEach((w, idx) => {
    if (workers.length === 1) {
      coordsByName.set(w.name, { x: centerX, y: 210 })
      return
    }
    const spreadSpan = workers.length <= 3 ? Math.PI * 0.72 : Math.PI * 1.15
    const startAngle = Math.PI / 2 - spreadSpan / 2
    const t = workers.length > 1 ? idx / (workers.length - 1) : 0.5
    const angle = startAngle + t * spreadSpan
    const rx = workers.length <= 4 ? 145 : 165
    const ry = 108
    coordsByName.set(w.name, {
      x: Math.round(centerX - Math.cos(angle) * rx),
      y: Math.round(126 + Math.sin(angle) * ry),
    })
  })

  const sentMap = new Map<string, number>()
  const recvMap = new Map<string, number>()
  const edgeMap = new Map<string, { from: string; to: string; count: number; latestSeq: number }>()

  for (const post of visiblePosts) {
    const sender = String(post.agent || '').trim()
    if (!sender || !rosterMap.has(sender)) continue
    sentMap.set(sender, (sentMap.get(sender) || 0) + 1)

    const targets = new Set<string>()
    const tokens = parseBoardTokens(post.text)
    for (const seg of tokens) {
      if (seg.kind !== 'mention' || !seg.mentionName) continue
      const target = seg.mentionName
      if (target === 'all') {
        for (const candidate of orderedMembers) {
          if (candidate.name !== sender && !candidate.killed) targets.add(candidate.name)
        }
      } else if (rosterMap.has(target)) {
        if (target !== sender) targets.add(target)
      } else {
        const prefix = `${target}-`
        for (const candidate of orderedMembers) {
          if (candidate.name !== sender && candidate.name.startsWith(prefix) && /^\d+$/.test(candidate.name.slice(prefix.length))) {
            targets.add(candidate.name)
          }
        }
      }
    }

    const chMentions = extractChannelMentions(post.text)
    for (const ch of chMentions) {
      if (ch === 'main') continue
      for (const candidate of orderedMembers) {
        if (
          candidate.name !== sender &&
          !candidate.killed &&
          Array.isArray(candidate.channels) &&
          candidate.channels.includes(ch)
        ) {
          targets.add(candidate.name)
        }
      }
    }

    for (const to of targets) {
      recvMap.set(to, (recvMap.get(to) || 0) + 1)
      const key = `${sender}->${to}`
      const existing = edgeMap.get(key)
      if (existing) {
        existing.count += 1
        existing.latestSeq = post.seq
      } else {
        edgeMap.set(key, { from: sender, to, count: 1, latestSeq: post.seq })
      }
    }
  }

  const edges: SwarmGraphEdge[] = Array.from(edgeMap.values()).map((e) => ({
    ...e,
    isBidirectional: edgeMap.has(`${e.to}->${e.from}`),
  }))

  const nodes: SwarmGraphNode[] = orderedMembers.map((m) => {
    const pos = coordsByName.get(m.name) || { x: centerX, y: 150 }
    return {
      name: m.name,
      role: m.role,
      state: m.state,
      killed: m.killed,
      x: pos.x,
      y: pos.y,
      sentCount: sentMap.get(m.name) || 0,
      receivedCount: recvMap.get(m.name) || 0,
    }
  })

  return {
    nodes,
    edges,
    activePost,
    totalSteps,
    clampedStep,
  }
}
