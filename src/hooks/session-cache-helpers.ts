import type { Project, Session } from "../types/opencode";
import { canonicalizeDirectory } from "../services/api";
import { findSelectedProject } from "../utils/app-helpers";
import { calculateCloseTabState } from "../utils/tab-navigation";
import {
  type CachedTabInfo,
  getStoredTabTitles,
  resolveInitialTabsState,
  saveStoredTabTitles,
} from "../utils/tab-persistence";
import { dedupeSessionsById } from "../utils/session-workspace";
import { isSameOrSubdirectory } from "../utils/sidebar-helpers";
import { isUnpromotedSideQuestionSession } from "../utils/side-question-helpers";
import { isSwarmWorkerSession } from "../utils/swarm-helpers";

// Sentinel tab ID representing an unsent local draft session before POST /session.
export const DRAFT_SESSION_ID = "__draft__";

// Date-bucketed session collection rendered in the sidebar history list.
export interface SessionGroup {
  label: string;
  sessions: Session[];
}

type InitTabOptions = { storage?: Storage; urlSearch?: string };

function readInitialTabs(options?: InitTabOptions) {
  return resolveInitialTabsState({
    draftSessionId: DRAFT_SESSION_ID,
    storage: options?.storage,
    urlSearch: options?.urlSearch,
  });
}

// Reconstructs a minimal fallback Session row from persisted tab-title cache metadata.
export function buildCachedSessionFallback(
  id: string,
  info: {
    title: string;
    directory?: string;
    projectID?: string;
    model?: Session["model"];
    agent?: string;
    time?: Partial<Session["time"]>;
  },
): Session {
  return {
    id,
    slug: id,
    projectID: info.projectID || "global",
    directory: info.directory || "",
    title: info.title,
    agent: info.agent || "Default Agent",
    model: info.model || { id: "", providerID: "" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    time: { created: info.time?.created || 0, updated: info.time?.updated || 0 },
  };
}

// Merges incoming session metadata into opencode_tab_titles while preserving non-empty cached fields.
export function persistSessionTabMetadata(
  sessionId: string,
  incoming: Partial<Pick<Session, "title" | "directory" | "projectID" | "model" | "agent" | "time">>,
  options?: { onlyIfPresentOrTitled?: boolean; fallback?: Session; storage?: Storage },
): void {
  if (!sessionId || sessionId === DRAFT_SESSION_ID) return;
  try {
    const stored = getStoredTabTitles(options?.storage);
    const prev = stored[sessionId];
    const fb = options?.fallback;
    if (options?.onlyIfPresentOrTitled && !prev && !incoming.title) return;
    stored[sessionId] = {
      title: incoming.title || fb?.title || prev?.title || "",
      directory: incoming.directory || fb?.directory || prev?.directory,
      projectID: incoming.projectID || fb?.projectID || prev?.projectID,
      model: incoming.model?.id ? incoming.model : fb?.model || prev?.model,
      agent: incoming.agent && incoming.agent !== "Default Agent" ? incoming.agent : fb?.agent || prev?.agent,
      time: incoming.time || fb?.time || prev?.time,
    };
    saveStoredTabTitles(stored, options?.storage);
  } catch {}
}

// Removes a deleted session's cached tab metadata from opencode_tab_titles.
export function removeStoredSessionTabMetadata(sessionId: string, storage?: Storage): void {
  if (!sessionId || sessionId === DRAFT_SESSION_ID) return;
  try {
    const stored = getStoredTabTitles(storage);
    delete stored[sessionId];
    saveStoredTabTitles(stored, storage);
  } catch {}
}

// Syncs all loaded session titles into opencode_tab_titles while preserving cached model and agent.
export function syncStoredTabTitlesFromSessions(
  sessions: readonly Session[],
  storedCache?: Record<string, CachedTabInfo>,
  storage?: Storage,
): { updated: Record<string, CachedTabInfo>; changed: boolean } {
  const updated: Record<string, CachedTabInfo> = { ...(storedCache ?? getStoredTabTitles(storage)) };
  let changed = false;

  for (const s of sessions) {
    if (!s.id || s.id === DRAFT_SESSION_ID) continue;
    const title = s.title?.trim();
    const prev = updated[s.id];
    const nextModel = s.model?.id ? s.model : prev?.model;
    const nextAgent = s.agent && s.agent !== "Default Agent" ? s.agent : prev?.agent;
    if (
      title &&
      (!prev ||
        prev.title !== title ||
        prev.directory !== s.directory ||
        prev.projectID !== s.projectID ||
        prev.model?.id !== nextModel?.id ||
        prev.agent !== nextAgent)
    ) {
      updated[s.id] = {
        ...prev,
        title,
        directory: s.directory || prev?.directory,
        projectID: s.projectID || prev?.projectID,
        model: nextModel,
        agent: nextAgent,
        time: s.time || prev?.time,
      };
      changed = true;
    }
  }

  if (changed) saveStoredTabTitles(updated, storage);
  return { updated, changed };
}

// Hydrates initial fallback Session objects for restored open tabs from local tab-title cache.
export function resolveInitialCachedSessions(options?: InitTabOptions): Session[] {
  try {
    const stored = getStoredTabTitles(options?.storage);
    const { initialTabs } = readInitialTabs(options);
    const cachedSessions: Session[] = [];
    for (const id of initialTabs) {
      if (id === DRAFT_SESSION_ID) continue;
      const info = stored[id];
      if (info && info.title) cachedSessions.push(buildCachedSessionFallback(id, info));
    }
    return dedupeSessionsById(cachedSessions);
  } catch {
    return [];
  }
}

// Resolves the initial non-archived, non-draft active session ID from URL or localStorage.
export function resolveInitialActiveSessionId(
  archivedIds: readonly string[],
  options?: InitTabOptions,
): string | null {
  try {
    const archivedSet = new Set(archivedIds);
    const { initialActiveId, initialTabs } = readInitialTabs(options);
    const candidate =
      initialActiveId && !archivedSet.has(initialActiveId)
        ? initialActiveId
        : (initialTabs.find((tid) => !archivedSet.has(tid)) ?? null);
    return candidate && candidate !== DRAFT_SESSION_ID ? candidate : null;
  } catch {
    return null;
  }
}

// Resolves the initial open tab list excluding archived session IDs.
export function resolveInitialOpenTabIds(
  archivedIds: readonly string[],
  options?: InitTabOptions,
): string[] {
  try {
    const archivedSet = new Set(archivedIds);
    return readInitialTabs(options).initialTabs.filter((id) => !archivedSet.has(id));
  } catch {
    return [];
  }
}

// Resolves which non-draft session ID should be prioritized for prefetch/activation during refresh.
export function resolveRefreshTargetSessionId(
  urlSessionId: string | null,
  activeSessionId: string | null,
): string | null {
  if (urlSessionId) return urlSessionId;
  return activeSessionId && activeSessionId !== DRAFT_SESSION_ID ? activeSessionId : null;
}

// Appends preserved in-memory or cached fallback rows for open tabs not returned by the daemon.
export function appendFallbackCachedTabs(
  nextSessions: readonly Session[],
  currentTabs: readonly string[],
  existingSessions: readonly Session[],
  storedCache: Record<string, CachedTabInfo>,
): Session[] {
  const stillMissing = currentTabs.filter(
    (id) => id !== DRAFT_SESSION_ID && !nextSessions.some((s) => s.id === id),
  );
  if (stillMissing.length === 0) return [...nextSessions];

  const fallbacks: Session[] = [];
  for (const id of stillMissing) {
    const prev = existingSessions.find((s) => s.id === id);
    if (prev) fallbacks.push(prev);
    else if (storedCache[id]) fallbacks.push(buildCachedSessionFallback(id, storedCache[id]));
  }
  return fallbacks.length > 0 ? [...nextSessions, ...fallbacks] : [...nextSessions];
}

// Returns true for internal shadow sessions (unpromoted side questions or swarm workers) hidden from main lists.
export function isHiddenInternalSession(session: Session): boolean {
  return isUnpromotedSideQuestionSession(session) || isSwarmWorkerSession(session);
}

// Returns true for abandoned auto-created empty sessions excluded from history and default selection.
export function isAbandonedEmptySession(session: Session): boolean {
  return (
    Boolean(session.title?.startsWith("New session - ")) &&
    (!session.tokens || (session.tokens.input === 0 && session.tokens.output === 0)) &&
    (!session.summary || session.summary.files === 0)
  );
}

// Filters sessions for the sidebar history list by archive state, internal flags, project scope, and search query.
export function filterVisibleSessions(params: {
  sessions: readonly Session[];
  archivedIds: readonly string[];
  projects: Project[];
  selectedProjectId: string | null;
  searchQuery: string;
}): Session[] {
  const { sessions, archivedIds, projects, selectedProjectId, searchQuery } = params;
  const selectedProject = findSelectedProject(projects, selectedProjectId);
  const queryLower = searchQuery.toLowerCase();

  return sessions.filter((s) => {
    if (s.id === DRAFT_SESSION_ID || archivedIds.includes(s.id)) return false;
    if (s.parentID || isSwarmWorkerSession(s) || isAbandonedEmptySession(s)) return false;

    let matchProject = true;
    if (selectedProject && selectedProject.id !== "global" && selectedProject.worktree !== "/") {
      const dirMatch = Boolean(
        s.directory && selectedProject.worktree && isSameOrSubdirectory(selectedProject.worktree, s.directory),
      );
      const idMatch =
        s.projectID === selectedProject.id ||
        Boolean(selectedProject.associatedIds?.includes(s.projectID));
      matchProject = dirMatch || idMatch;
    }

    const matchQuery = searchQuery
      ? (s.title || "").toLowerCase().includes(queryLower) || s.id.toLowerCase().includes(queryLower)
      : true;
    return matchProject && matchQuery;
  });
}

// Groups visible sessions into non-empty Today, Yesterday, and Older buckets.
export function groupSessionsByDate(sessions: readonly Session[], now: Date = new Date()): SessionGroup[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const groups: Record<string, Session[]> = { Today: [], Yesterday: [], Older: [] };
  for (const session of sessions) {
    const date = new Date(session.time?.updated || session.time?.created || 0);
    if (date >= today) groups.Today.push(session);
    else if (date >= yesterday) groups.Yesterday.push(session);
    else groups.Older.push(session);
  }

  return (["Today", "Yesterday", "Older"] as const)
    .filter((label) => groups[label].length > 0)
    .map((label) => ({ label, sessions: groups[label] }));
}

// Builds the synthetic local draft Session object bound to the currently selected workspace.
export function buildDraftSessionPlaceholder(projects: Project[], selectedProjectId: string | null): Session {
  const selectedProject = findSelectedProject(projects, selectedProjectId);
  return {
    id: DRAFT_SESSION_ID,
    slug: "draft",
    projectID: selectedProjectId || "global",
    directory: selectedProject?.worktree
      ? canonicalizeDirectory(selectedProject.worktree) || ""
      : canonicalizeDirectory("APISpace") || "/home/developer/projects/APISpace",
    title: "新会话",
    agent: "build",
    model: { id: "", providerID: "" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    time: { created: Date.now(), updated: Date.now() },
  };
}

// Replaces an open draft tab in place with the newly created session ID, or appends it if absent.
export function replaceDraftOrAppendTab(openTabIds: readonly string[], newSessionId: string): string[] {
  if (openTabIds.includes(DRAFT_SESSION_ID)) {
    return openTabIds.map((id) => (id === DRAFT_SESSION_ID ? newSessionId : id));
  }
  return openTabIds.includes(newSessionId) ? [...openTabIds] : [...openTabIds, newSessionId];
}

// Computes the next open tabs and active session ID after newly archived sessions are closed.
export function closeArchivedTabsState(
  openTabIds: readonly string[],
  activeSessionId: string | null,
  newlyArchivedIds: readonly string[],
): { nextTabs: string[]; nextActiveId: string | null; changed: boolean } {
  const toClose = newlyArchivedIds.filter((id) => openTabIds.includes(id));
  if (toClose.length === 0) {
    return { nextTabs: [...openTabIds], nextActiveId: activeSessionId, changed: false };
  }

  const archivedSet = new Set(toClose);
  let nextActive = activeSessionId;
  let nextTabs = [...openTabIds];
  for (const targetId of toClose) {
    const res = calculateCloseTabState(nextTabs, nextActive, targetId);
    nextTabs = res.nextTabs;
    nextActive = res.nextActiveId;
  }
  return { nextTabs: nextTabs.filter((id) => !archivedSet.has(id)), nextActiveId: nextActive, changed: true };
}
