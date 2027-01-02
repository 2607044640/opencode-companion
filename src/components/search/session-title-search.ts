import type { Session } from '../../types/opencode'
import {
  formatProjectPill,
  type SessionProjectBadge,
} from '../../utils/session-workspace'
import {
  compactSearchText,
  foldSearchText,
  prepareSearchQuery,
  searchTokens,
  textMatchesTokens,
} from './search-text'

// Default badge metadata used when a session cannot be mapped to a known project.
export const FALLBACK_SEARCH_BADGE: SessionProjectBadge = {
  id: 'unknown',
  name: 'Project',
  colorClass: 'bg-zinc-800 text-zinc-300 border-zinc-700',
  abbreviation: 'PR',
}

// Formats a resolved project badge into message-search hit metadata.
export function toMessageSearchMeta(badge: SessionProjectBadge, directory?: string) {
  return {
    projectId: badge.id,
    projectName: formatProjectPill(badge.name),
    projectColorClass: badge.colorClass,
    directory,
  }
}

// Filters and relevance-ranks sessions by title, ID, project, directory, and agent.
export function rankSessionsByTitle(
  sessions: readonly Session[],
  query: string,
  sessionProjectMap: ReadonlyMap<string, SessionProjectBadge>
): Session[] {
  const prepared = prepareSearchQuery(query)
  const foldedQuery = foldSearchText(prepared)

  if (!foldedQuery) {
    return [...sessions].sort((a, b) => {
      const timeA = a.time?.updated || a.time?.created || 0
      const timeB = b.time?.updated || b.time?.created || 0
      return timeB - timeA
    })
  }

  const compactQuery = compactSearchText(prepared)
  const tokens = searchTokens(prepared)
  const scored: { session: Session; score: number }[] = []

  // Both sides go through foldSearchText so a pasted title still matches
  // when the stored title has a newline or a variation selector.
  for (const s of sessions) {
    const titleFolded = foldSearchText(s.title) || 'untitled session'
    const titleCompact = compactSearchText(s.title) || 'untitledsession'
    const dirFolded = foldSearchText(s.directory)
    const agentFolded = foldSearchText(s.agent)
    const projFolded = foldSearchText(sessionProjectMap.get(s.id)?.name)
    const idFolded = (s.id || '').toLowerCase()

    let score = 0
    if (titleFolded.startsWith(foldedQuery) || titleCompact.startsWith(compactQuery)) score += 150
    else if (titleFolded.includes(foldedQuery) || titleCompact.includes(compactQuery)) score += 100
    else if (idFolded === foldedQuery) score += 400
    else if (idFolded.startsWith(foldedQuery)) score += 180
    else if (idFolded.includes(foldedQuery)) score += 90
    else if (projFolded.includes(foldedQuery) || compactSearchText(projFolded).includes(compactQuery)) score += 50
    else if (dirFolded.includes(foldedQuery) || compactSearchText(dirFolded).includes(compactQuery)) score += 30
    else if (agentFolded.includes(foldedQuery) || compactSearchText(agentFolded).includes(compactQuery)) score += 20

    if (tokens.length > 1) {
      let allWordsMatched = true
      let wordScore = 0
      for (const token of tokens) {
        if (titleFolded.includes(token)) wordScore += titleFolded.startsWith(token) ? 40 : 25
        else if (idFolded.includes(token)) wordScore += 30
        else if (projFolded.includes(token)) wordScore += 15
        else if (dirFolded.includes(token)) wordScore += 10
        else if (agentFolded.includes(token)) wordScore += 5
        else {
          allWordsMatched = false
          break
        }
      }
      if (
        allWordsMatched &&
        textMatchesTokens(`${titleFolded} ${idFolded} ${projFolded} ${dirFolded} ${agentFolded}`, tokens)
      ) {
        score += wordScore
      }
    }

    if (score > 0) scored.push({ session: s, score })
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const timeA = a.session.time?.updated || a.session.time?.created || 0
    const timeB = b.session.time?.updated || b.session.time?.created || 0
    return timeB - timeA
  })

  return scored.map((item) => item.session)
}
