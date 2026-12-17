import type { Project, Session } from '../types/opencode'
import { matchCanonicalWorkspace } from '../services/api'
import { isSameOrSubdirectory } from './sidebar-helpers'

export const PROJECT_COLOR_MAP: Record<string, string> = {
  cyan: 'bg-sky-950/60 text-sky-300 border-sky-700/50',
  blue: 'bg-sky-950/60 text-sky-300 border-sky-700/50',
  green: 'bg-sky-950/40 text-sky-200 border-sky-700/40',
  purple: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  magenta: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  pink: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  amber: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  orange: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  mint: 'bg-sky-950/40 text-sky-200 border-sky-700/40',
}

export interface SessionProjectBadge {
  readonly id: string
  readonly name: string
  readonly colorClass: string
  readonly abbreviation?: string
}

const FALLBACK_BADGE: SessionProjectBadge = {
  id: 'global',
  name: 'Global',
  colorClass: 'bg-zinc-800/80 text-zinc-400 border-zinc-700',
  abbreviation: 'GL',
}

function colorClassFor(colorKey: string): string {
  return PROJECT_COLOR_MAP[colorKey] || 'bg-zinc-800 text-zinc-300 border-zinc-700'
}

function projectDisplayName(project: Project): string {
  const canonical = matchCanonicalWorkspace(project.worktree, project.name)
  return (
    canonical?.name ||
    project.name ||
    project.worktree.split('/').filter(Boolean).pop() ||
    'Project'
  )
}

export type SessionWorkspaceTarget = {
  readonly projectID?: string
  readonly directory?: string
}

function findProjectForSession(
  session: SessionWorkspaceTarget,
  projects: readonly Project[]
): Project | null {
  const projectID = session.projectID
  if (projectID) {
    const matchedById = projects.find(
      (p) =>
        p.id !== 'global' &&
        (p.id === projectID || Boolean(p.associatedIds && p.associatedIds.includes(projectID)))
    )
    if (matchedById) return matchedById
  }

  const directory = session.directory
  if (!directory) return null

  const matchedByDir = projects.find(
    (p) => p.worktree && p.worktree !== '/' && isSameOrSubdirectory(p.worktree, directory)
  )
  if (matchedByDir) return matchedByDir

  const canonicalDirect = matchCanonicalWorkspace(directory)
  if (canonicalDirect) {
    const byCanonical = projects.find((p) => {
      const meta = matchCanonicalWorkspace(p.worktree, p.name)
      return meta?.name === canonicalDirect.name || p.id === canonicalDirect.fallbackId
    })
    return byCanonical ?? null
  }

  return null
}

export function resolveCanonicalProjectId(
  session: SessionWorkspaceTarget,
  projects: readonly Project[]
): string | null {
  const matched = findProjectForSession(session, projects)
  if (matched) return matched.id

  if (session.directory) {
    const canonicalDirect = matchCanonicalWorkspace(session.directory)
    if (canonicalDirect) return canonicalDirect.fallbackId
  }

  return null
}

/**
 * Generates an automated 2-letter project abbreviation for UI tabs and badges.
 * Automatically detects capital letters, splits words across PascalCase/camelCase,
 * acronym boundaries, kebab-case, snake_case, and leaf folder names.
 *
 * Examples:
 *   - "ObsidianNote" -> "OB"
 *   - "ObsidianDev"  -> "OB"
 *   - "APISpace"     -> "AP"
 *   - "AISpace"      -> "AI"
 *   - "AICore"       -> "AC"
 *   - "my-cool-app"  -> "MC"
 */
export function getProjectAbbreviation(name?: string): string {
  if (!name || !name.trim()) return '--'

  const cleanName = name.replace(/\\/g, '/').split('/').filter(Boolean).pop() || name.trim()
  const lower = cleanName.toLowerCase().replace(/[-_\s.]+/g, '')

  // Explicit project abbreviation specifications:
  // APISpace -> AP
  if (lower === 'apispace') return 'AP'
  // AISpace -> AI
  if (lower === 'aispace') return 'AI'
  // ObsidianNote / ObsidianDev / Obsidian -> OB
  if (lower === 'obsidiannote' || lower === 'obsidiandev' || lower === 'obsidian') return 'OB'
  // AICore -> AC
  if (lower === 'aicore') return 'AC'

  // 1. Replace delimiters (hyphens, underscores, dots, whitespace) with space
  let formatted = cleanName.replace(/[-_.\s]+/g, ' ').trim()

  // 2. Acronym followed by PascalCase: e.g. "APISpace" -> "API Space", "AISpace" -> "AI Space"
  formatted = formatted.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')

  // 3. camelCase / PascalCase boundary: e.g. "ObsidianNote" -> "Obsidian Note"
  formatted = formatted.replace(/([a-z0-9])([A-Z])/g, '$1 $2')

  const words = formatted.split(/\s+/).filter(Boolean)
  if (words.length === 0) return '--'

  // Special recognition for 2-letter acronym as first word (e.g. "AI" in "AI Space") -> "AI"
  if (words.length >= 2 && words[0].length === 2 && /^[A-Z]{2}$/.test(words[0])) {
    return words[0]
  }

  // If 2 or more words, take first letter of word 1 and first letter of word 2
  if (words.length >= 2) {
    const first = words[0].charAt(0).toUpperCase()
    const second = words[1].charAt(0).toUpperCase()
    return `${first}${second}`
  }

  // Single word:
  const single = words[0]
  const uppers = single.replace(/[^A-Z]/g, '')
  if (uppers.length >= 2) {
    return uppers.slice(0, 2)
  }

  return single.slice(0, 2).toUpperCase()
}

export function resolveSessionProject(
  session: SessionWorkspaceTarget,
  projects: readonly Project[]
): SessionProjectBadge {
  const matched = findProjectForSession(session, projects)
  if (matched) {
    const canonical = matchCanonicalWorkspace(matched.worktree, matched.name)
    const colorKey = matched.icon?.color || canonical?.defaultColor || 'blue'
    const name = projectDisplayName(matched)
    return {
      id: matched.id,
      name,
      colorClass: colorClassFor(colorKey),
      abbreviation: getProjectAbbreviation(name),
    }
  }

  if (session.directory) {
    const canonicalDirect = matchCanonicalWorkspace(session.directory)
    if (canonicalDirect) {
      return {
        id: canonicalDirect.fallbackId,
        name: canonicalDirect.name,
        colorClass: colorClassFor(canonicalDirect.defaultColor),
        abbreviation: getProjectAbbreviation(canonicalDirect.name),
      }
    }

    const dirParts = session.directory.replace(/\\/g, '/').split('/').filter(Boolean)
    const dirBase = dirParts.pop() || 'Workspace'
    return {
      id: 'dir-' + dirBase,
      name: dirBase,
      colorClass: 'bg-zinc-800/80 text-zinc-300 border-zinc-700',
      abbreviation: getProjectAbbreviation(dirBase),
    }
  }

  return FALLBACK_BADGE
}

export function formatProjectPill(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '[Global]'
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed
  return `[${trimmed}]`
}

export function sessionBelongsToProjectFilter(
  session: Pick<Session, 'id' | 'projectID' | 'directory'>,
  projectFilterId: string,
  projects: readonly Project[],
  badge: SessionProjectBadge
): boolean {
  if (projectFilterId === 'ALL' || projectFilterId === '') return true

  const targetProj = projects.find((p) => p.id === projectFilterId)
  if (!targetProj) return badge.id === projectFilterId

  if (targetProj.associatedIds && targetProj.associatedIds.includes(session.projectID)) {
    return true
  }
  if (targetProj.id === session.projectID) return true
  if (targetProj.worktree && session.directory && isSameOrSubdirectory(targetProj.worktree, session.directory)) {
    return true
  }
  return badge.id === projectFilterId || badge.name.toLowerCase() === (targetProj.name || '').toLowerCase()
}

export function selectSearchCorpus<T>(
  items: readonly T[],
  query: string,
  projectFilterId: string,
  belongsToFilter: (item: T) => boolean
): readonly T[] {
  const hasKeyword = query.trim().length > 0
  if (hasKeyword || projectFilterId === 'ALL' || projectFilterId === '') {
    return items
  }
  return items.filter(belongsToFilter)
}

export interface SessionActivationPlan {
  readonly session: Session | null
  readonly projectId: string | null
  readonly shouldInsert: boolean
}

export function planSessionActivation(input: {
  readonly sessionId: string
  readonly localSessions: readonly Session[]
  readonly fetchedSession: Session | null
  readonly projects: readonly Project[]
}): SessionActivationPlan {
  const local = input.localSessions.find((s) => s.id === input.sessionId) ?? null
  if (local && !input.fetchedSession) {
    return {
      session: local,
      projectId: resolveCanonicalProjectId(local, input.projects),
      shouldInsert: false,
    }
  }

  if (input.fetchedSession && input.fetchedSession.id === input.sessionId) {
    const merged = local ? { ...local, ...input.fetchedSession } : input.fetchedSession
    return {
      session: merged,
      projectId: resolveCanonicalProjectId(merged, input.projects),
      shouldInsert: !local,
    }
  }

  if (local) {
    return {
      session: local,
      projectId: resolveCanonicalProjectId(local, input.projects),
      shouldInsert: false,
    }
  }

  return { session: null, projectId: null, shouldInsert: false }
}

/** Local stand-in used until `planSessionActivation` can insert the daemon row. Not a list member. */
export function pendingSessionPlaceholder(sessionId: string, projectID = 'global'): Session {
  return {
    id: sessionId,
    slug: sessionId,
    projectID,
    directory: '',
    title: '',
    agent: 'build',
    model: { id: '', providerID: '' },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    time: { created: 0, updated: 0 },
    pending: true,
  }
}

export function isPendingSession(session: { pending?: boolean } | null | undefined): boolean {
  return session?.pending === true
}

/** A cold deep link stays pinned until that exact session is applied. */
export function shouldAcceptSessionActivation(
  pinnedSessionId: string | null,
  nextSessionId: string
): boolean {
  if (!pinnedSessionId) return true
  return nextSessionId === pinnedSessionId
}

/** Keeps the first occurrence of each non-empty session ID so lists never duplicate rows. */
export function dedupeSessionsById(sessions: readonly Session[]): Session[] {
  const seen = new Set<string>()
  const out: Session[] = []
  for (const s of sessions) {
    if (!s?.id || seen.has(s.id)) continue
    seen.add(s.id)
    out.push(s)
  }
  return out
}

/** Inserts or promotes a session to the front while preserving any richer existing fields and deduplicating by ID. */
export function upsertSessionFront(prev: readonly Session[], incoming: Session): Session[] {
  if (!incoming?.id) return dedupeSessionsById(prev)
  const existing = prev.find((s) => s.id === incoming.id)
  const merged = existing ? { ...existing, ...incoming } : incoming
  return [merged, ...dedupeSessionsById(prev.filter((s) => s.id !== incoming.id))]
}

/**
 * Applies a partial SSE `session.updated` payload to the session list while preserving
 * unmentioned fields, promoting newly unflagged side-question sessions, and guaranteeing unique IDs.
 */
export function applySessionUpdate(
  prev: readonly Session[],
  normalized: Session,
  rawSession: Record<string, any>
): Session[] {
  if (!normalized?.id) return dedupeSessionsById(prev)
  const exists = prev.some((s) => s.id === normalized.id)
  if (exists) {
    return dedupeSessionsById(
      prev.map((s) => {
        if (s.id !== normalized.id) return s
        const mergedModel = rawSession.model ? normalized.model : s.model
        const mergedTokens = rawSession.tokens ? normalized.tokens : s.tokens
        const mergedRevert = 'revert' in rawSession ? normalized.revert : s.revert
        return {
          ...s,
          ...(rawSession.projectID || rawSession.project_id ? { projectID: normalized.projectID } : {}),
          ...('parentID' in rawSession ? { parentID: normalized.parentID } : {}),
          ...(rawSession.directory || rawSession.location?.directory ? { directory: normalized.directory } : {}),
          ...(rawSession.title ? { title: normalized.title } : {}),
          ...('agent' in rawSession ? { agent: normalized.agent } : {}),
          ...(mergedModel ? { model: mergedModel } : {}),
          ...(mergedTokens ? { tokens: mergedTokens } : {}),
          ...('cost' in rawSession ? { cost: normalized.cost } : {}),
          ...('metadata' in rawSession ? { metadata: normalized.metadata } : {}),
          revert: mergedRevert,
          time: {
            created: rawSession.time?.created ? normalized.time.created : s.time.created,
            updated: rawSession.time?.updated ? normalized.time.updated : s.time.updated,
          },
        }
      })
    )
  }
  if (!normalized.parentID && normalized.metadata?.sideQuestion === false) {
    return upsertSessionFront(prev, normalized)
  }
  return dedupeSessionsById(prev)
}

/** Applies a shallow local patch to a session by ID while maintaining unique session rows. */
export function patchSessionInList(
  prev: readonly Session[],
  sessionId: string,
  patch: Partial<Session>
): Session[] {
  return dedupeSessionsById(
    prev.map((s) => (s.id === sessionId ? { ...s, ...patch } : s))
  )
}
