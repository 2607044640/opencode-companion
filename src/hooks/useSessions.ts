import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { Project, Session } from "../types/opencode";
import { api, normalizeSession, sanitizeSessionTitle } from "../services/api";
import { sseManager } from "../services/sse";
import { getStoredTabTitles } from "../utils/tab-persistence";
import {
  getArchivedSessionIds,
  archiveSessionId,
  unarchiveSessionId,
  toggleArchiveSessionId,
  isSessionArchived,
} from "../utils/archiving";
import {
  applySessionUpdate,
  dedupeSessionsById,
  isPendingSession,
  patchSessionInList,
  pendingSessionPlaceholder,
  planSessionActivation,
  resolveCanonicalProjectId,
  shouldAcceptSessionActivation,
  upsertSessionFront,
} from "../utils/session-workspace";
import { isWithinInFlightSideQuestionFork } from "../utils/side-question-helpers";
import {
  DRAFT_SESSION_ID,
  appendFallbackCachedTabs,
  buildDraftSessionPlaceholder,
  closeArchivedTabsState,
  filterVisibleSessions,
  groupSessionsByDate,
  isAbandonedEmptySession,
  isHiddenInternalSession,
  persistSessionTabMetadata,
  removeStoredSessionTabMetadata,
  resolveInitialActiveSessionId,
  resolveInitialCachedSessions,
  resolveInitialOpenTabIds,
  resolveRefreshTargetSessionId,
  syncStoredTabTitlesFromSessions,
} from "./session-cache-helpers";
import { useSessionTabActions } from "./useSessionTabActions";
import {
  readUrlSessionId,
  useSessionWindowSync,
  writeSessionUrl,
} from "./useSessionWindowSync";

export { DRAFT_SESSION_ID } from "./session-cache-helpers";
export type { SessionGroup } from "./session-cache-helpers";

export function useSessions() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>(() => resolveInitialCachedSessions());
  const [archivedIds, setArchivedIds] = useState<string[]>(() => getArchivedSessionIds());
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    try {
      const candidate = resolveInitialActiveSessionId(getArchivedSessionIds());
      if (candidate) {
        api.prefetchMessages(candidate);
        return candidate;
      }
    } catch {}
    return null;
  });
  const [openTabIds, setOpenTabIds] = useState<string[]>(() =>
    resolveInitialOpenTabIds(getArchivedSessionIds()),
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  const sessionsRef = useRef<Session[]>(sessions);
  const projectsRef = useRef<Project[]>(projects);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const selectGenerationRef = useRef(0);
  const pinnedDeepLinkRef = useRef<string | null>(activeSessionId);
  const openTabIdsRef = useRef<string[]>(openTabIds);

  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { projectsRef.current = projects; }, [projects]);
  useEffect(() => { activeSessionIdRef.current = activeSessionId; }, [activeSessionId]);
  useEffect(() => { openTabIdsRef.current = openTabIds; }, [openTabIds]);

  const applySessionActivation = useCallback(
    (plan: ReturnType<typeof planSessionActivation>) => {
      if (!plan.session) return;
      const session = plan.session;
      if (!shouldAcceptSessionActivation(pinnedDeepLinkRef.current, session.id)) return;
      if (pinnedDeepLinkRef.current === session.id) pinnedDeepLinkRef.current = null;
      if (plan.shouldInsert) {
        setSessions((prev) => upsertSessionFront(prev, session));
      } else {
        setSessions((prev) => patchSessionInList(prev, session.id, session));
      }
      persistSessionTabMetadata(session.id, session, { onlyIfPresentOrTitled: true });
      setActiveSessionId(session.id);
      setOpenTabIds((prev) => (prev.includes(session.id) ? prev : [...prev, session.id]));
      if (plan.projectId) setSelectedProjectId(plan.projectId);
      writeSessionUrl(session.id);
    },
    [],
  );

  const refresh = useCallback(async () => {
    try {
      const earlyTarget = resolveRefreshTargetSessionId(readUrlSessionId(), activeSessionIdRef.current);
      if (earlyTarget) api.prefetchMessages(earlyTarget);

      const [projList, rawSessList] = await Promise.all([api.getProjects(), api.getSessions()]);
      if (typeof window !== "undefined") {
        try {
          window.dispatchEvent(new CustomEvent("opencode:daemon-sessions-refreshed", { detail: rawSessList }));
        } catch {}
      }
      const sessList = rawSessList.filter((s) => !isHiddenInternalSession(s));
      setProjects(projList);

      const urlSessionId = readUrlSessionId();
      const targetSessionId = resolveRefreshTargetSessionId(urlSessionId, activeSessionIdRef.current);
      let nextSessions = sessList;
      let fetchedMissing: Session | null = null;

      if (targetSessionId && !sessList.some((s) => s.id === targetSessionId)) {
        try {
          fetchedMissing = await api.getSession(targetSessionId);
          if (fetchedMissing && !isHiddenInternalSession(fetchedMissing)) {
            nextSessions = [fetchedMissing, ...sessList.filter((s) => s.id !== fetchedMissing?.id)];
          } else {
            fetchedMissing = null;
          }
        } catch (err) {
          console.error("Failed to fetch deep-linked session:", err);
        }
      }

      // Fetch session metadata for any open tabs not in the default project's session list
      const currentTabs = openTabIdsRef.current;
      const missingTabIds = currentTabs.filter(
        (id) => id !== DRAFT_SESSION_ID && !nextSessions.some((s) => s.id === id),
      );
      if (missingTabIds.length > 0) {
        const settled = await Promise.allSettled(missingTabIds.map((id) => api.getSession(id)));
        const newlyFetched: Session[] = [];
        for (const res of settled) {
          if (res.status === "fulfilled" && res.value?.id && !isHiddenInternalSession(res.value)) {
            newlyFetched.push(res.value);
          }
        }
        if (newlyFetched.length > 0) nextSessions = [...nextSessions, ...newlyFetched];
      }

      // Preserve cached metadata for open tabs unresolved from daemon and sync title cache
      const storedCache = getStoredTabTitles();
      nextSessions = appendFallbackCachedTabs(nextSessions, currentTabs, sessionsRef.current, storedCache);
      syncStoredTabTitlesFromSessions(nextSessions, storedCache);
      setSessions(dedupeSessionsById(nextSessions));

      if (targetSessionId) {
        const plan = planSessionActivation({
          sessionId: targetSessionId,
          localSessions: nextSessions,
          fetchedSession: fetchedMissing,
          projects: projList,
        });
        if (plan.session) {
          applySessionActivation({ ...plan, shouldInsert: false });
          return;
        }
      }

      if (nextSessions.length > 0 && !activeSessionIdRef.current && !urlSessionId) {
        const validSessions = nextSessions.filter((s) => !isAbandonedEmptySession(s));
        if (validSessions.length > 0 && !pinnedDeepLinkRef.current) {
          const first = validSessions[0];
          api.prefetchMessages(first.id);
          setActiveSessionId(first.id);
          setOpenTabIds((prev) =>
            prev.length > 0 ? (prev.includes(first.id) ? prev : [...prev, first.id]) : [first.id],
          );
          const pid = resolveCanonicalProjectId(first, projList);
          if (pid) setSelectedProjectId(pid);
        }
      }
    } catch (err) {
      console.error("Failed to load projects/sessions:", err);
    } finally {
      setLoading(false);
    }
  }, [applySessionActivation]);

  useEffect(() => {
    refresh();
    const pendingForkTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const handlePurgeSideQuestion = (e: Event) => {
      const targetId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!targetId) return;
      const pendingTimer = pendingForkTimers.get(targetId);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingForkTimers.delete(targetId);
      }
      setSessions((prev) => prev.filter((s) => s.id !== targetId));
    };
    window.addEventListener("opencode:side-question-registered", handlePurgeSideQuestion);

    const unsubCreated = sseManager.on("session.created", (rawSession: any) => {
      const session = normalizeSession(rawSession);
      if (isHiddenInternalSession(session)) return;
      // Guard against the async race window between POST /fork and PATCH metadata.sideQuestion=true
      if (!session.parentID && isWithinInFlightSideQuestionFork(session.directory)) {
        const timer = setTimeout(() => {
          pendingForkTimers.delete(session.id);
          if (isHiddenInternalSession(session)) return;
          setSessions((prev) => upsertSessionFront(prev, session));
        }, 1500);
        pendingForkTimers.set(session.id, timer);
        return;
      }
      setSessions((prev) => upsertSessionFront(prev, session));
    });

    const unsubDeleted = sseManager.on("session.deleted", (data: { id?: string; sessionID?: string }) => {
      const targetId = data.id || data.sessionID;
      if (!targetId) return;
      setSessions((prev) => prev.filter((s) => s.id !== targetId));
      const nextTabs = openTabIdsRef.current.filter((id) => id !== targetId);
      openTabIdsRef.current = nextTabs;
      setOpenTabIds(nextTabs);
      if (activeSessionIdRef.current === targetId) {
        const fallback = nextTabs.length > 0 ? nextTabs[nextTabs.length - 1] : null;
        if (shouldAcceptSessionActivation(pinnedDeepLinkRef.current, fallback || "")) {
          setActiveSessionId(fallback);
          writeSessionUrl(fallback);
        }
      }
    });

    const unsubUpdated = sseManager.on("session.updated", (rawSession: any) => {
      if (!rawSession || typeof rawSession !== "object") return;
      const incomingId = String(rawSession.id || rawSession.sessionID || "");
      if (!incomingId) return;
      const session = normalizeSession({ ...rawSession, id: incomingId });
      try {
        window.dispatchEvent(new CustomEvent("opencode:session-updated-raw", { detail: session }));
      } catch {}
      if (isHiddenInternalSession(session)) {
        setSessions((prev) => prev.filter((s) => s.id !== session.id));
        return;
      }
      setSessions((prev) => applySessionUpdate(prev, session, rawSession));
      if (session.id) persistSessionTabMetadata(session.id, session);
    });

    return () => {
      window.removeEventListener("opencode:side-question-registered", handlePurgeSideQuestion);
      for (const timer of pendingForkTimers.values()) clearTimeout(timer);
      pendingForkTimers.clear();
      unsubCreated();
      unsubDeleted();
      unsubUpdated();
    };
  }, [refresh]);

  const prevArchivedIdsRef = useRef<string[]>(archivedIds);
  useEffect(() => {
    const prevSet = new Set(prevArchivedIdsRef.current);
    prevArchivedIdsRef.current = archivedIds;
    const newlyArchived = archivedIds.filter((id) => !prevSet.has(id));
    if (newlyArchived.length === 0) return;

    const closed = closeArchivedTabsState(openTabIdsRef.current, activeSessionIdRef.current, newlyArchived);
    if (!closed.changed) return;

    setOpenTabIds(closed.nextTabs);
    if (closed.nextActiveId !== activeSessionIdRef.current) {
      setActiveSessionId(closed.nextActiveId);
      writeSessionUrl(closed.nextActiveId);
    }
  }, [archivedIds]);

  const selectSession = useCallback(
    (sessionId: string) => {
      pinnedDeepLinkRef.current = null;
      const generation = ++selectGenerationRef.current;
      if (sessionId === DRAFT_SESSION_ID) {
        setActiveSessionId(DRAFT_SESSION_ID);
        setOpenTabIds((prev) => (prev.includes(DRAFT_SESSION_ID) ? prev : [...prev, DRAFT_SESSION_ID]));
        writeSessionUrl(DRAFT_SESSION_ID);
        return;
      }

      if (sessionId) api.prefetchMessages(sessionId);
      // Immediately activate tab and select session for 0-latency UI response
      setActiveSessionId(sessionId);
      setOpenTabIds((prev) => (prev.includes(sessionId) ? prev : [...prev, sessionId]));
      writeSessionUrl(sessionId);

      const localPlan = planSessionActivation({
        sessionId,
        localSessions: sessionsRef.current,
        fetchedSession: null,
        projects: projectsRef.current,
      });
      if (localPlan.session && shouldAcceptSessionActivation(pinnedDeepLinkRef.current, sessionId)) {
        applySessionActivation(localPlan);
        if (localPlan.session.model?.id) return;
      }

      void api
        .getSession(sessionId)
        .then((fetched) => {
          if (generation !== selectGenerationRef.current) return;
          applySessionActivation(
            planSessionActivation({
              sessionId,
              localSessions: sessionsRef.current,
              fetchedSession: fetched,
              projects: projectsRef.current,
            }),
          );
        })
        .catch((err: unknown) => {
          if (generation !== selectGenerationRef.current) return;
          if (!shouldAcceptSessionActivation(pinnedDeepLinkRef.current, sessionId)) return;
          console.error("Failed to fetch session for selection:", err);
          if (pinnedDeepLinkRef.current === sessionId) pinnedDeepLinkRef.current = null;
          setActiveSessionId(sessionId);
          setOpenTabIds((prev) => (prev.includes(sessionId) ? prev : [...prev, sessionId]));
          writeSessionUrl(sessionId);
        });
    },
    [applySessionActivation],
  );

  useSessionWindowSync({
    openTabIds,
    activeSessionId,
    openTabIdsRef,
    pinnedDeepLinkRef,
    selectSession,
    onArchivedIdsChange: setArchivedIds,
  });

  const {
    recentlyClosedTabIds,
    closeTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    startDraftSession,
    promoteDraftTab,
    reorderTabs,
  } = useSessionTabActions({
    sessions,
    openTabIds,
    archivedIds,
    openTabIdsRef,
    activeSessionIdRef,
    pinnedDeepLinkRef,
    setOpenTabIds,
    setActiveSessionId,
    selectSession,
    writeSessionUrl,
  });

  const createNewSession = useCallback(
    async (params?: {
      title?: string;
      agent?: string;
      directory?: string;
      model?: { id: string; providerID: string; variant?: string };
    }) => {
      try {
        const newSession = await api.createSession(params);
        setSessions((prev) => upsertSessionFront(prev, newSession));
        promoteDraftTab(newSession.id);
        return newSession;
      } catch (err) {
        console.error("Failed to create session:", err);
        throw err;
      }
    },
    [promoteDraftTab],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      if (sessionId === DRAFT_SESSION_ID) {
        closeTab(sessionId);
        return;
      }
      try {
        await api.deleteSession(sessionId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        removeStoredSessionTabMetadata(sessionId);
        closeTab(sessionId);
      } catch (err) {
        console.error("Failed to delete session:", err);
        throw err;
      }
    },
    [closeTab],
  );

  const filteredSessions = useMemo(
    () => filterVisibleSessions({ sessions, archivedIds, projects, selectedProjectId, searchQuery }),
    [sessions, archivedIds, projects, selectedProjectId, searchQuery],
  );

  const groupedSessions = useMemo(() => groupSessionsByDate(filteredSessions), [filteredSessions]);

  const activeSession = useMemo(() => {
    if (activeSessionId === DRAFT_SESSION_ID) {
      return buildDraftSessionPlaceholder(projects, selectedProjectId);
    }
    const found = sessions.find((s) => s.id === activeSessionId);
    if (found) return found;
    return activeSessionId ? pendingSessionPlaceholder(activeSessionId, selectedProjectId || "global") : null;
  }, [sessions, activeSessionId, selectedProjectId, projects]);

  const updateSession = useCallback(async (sessionId: string, patch: Partial<Session>) => {
    if (sessionId === DRAFT_SESSION_ID) return;
    const sanitizedPatch = { ...patch };
    if (patch.title !== undefined) sanitizedPatch.title = sanitizeSessionTitle(patch.title);

    // 1. Optimistic update in local state and persistent title cache
    const currentSession = sessionsRef.current.find((s) => s.id === sessionId);
    persistSessionTabMetadata(sessionId, sanitizedPatch, { fallback: currentSession });
    setSessions((prev) => patchSessionInList(prev, sessionId, sanitizedPatch));

    // 2. Persist to backend if title, model, or metadata is being updated
    if (patch.title !== undefined || patch.model !== undefined || patch.metadata !== undefined) {
      try {
        const current = sessionsRef.current.find((s) => s.id === sessionId);
        await api.updateSession(sessionId, {
          title: sanitizedPatch.title,
          directory: current?.directory,
          model: sanitizedPatch.model
            ? { id: sanitizedPatch.model.id, providerID: sanitizedPatch.model.providerID }
            : undefined,
          ...(patch.metadata !== undefined ? { metadata: patch.metadata } : {}),
        });
      } catch (err) {
        console.error("Failed to update session on server:", err);
      }
    }
  }, []);

  const archivedSessions = useMemo(() => {
    const set = new Set(archivedIds);
    return sessions.filter((s) => set.has(s.id));
  }, [sessions, archivedIds]);

  const archiveSession = useCallback((sessionId: string) => {
    const res = archiveSessionId(sessionId);
    setArchivedIds(res.archivedIds);
    return res;
  }, []);

  const unarchiveSession = useCallback((sessionId: string) => {
    const res = unarchiveSessionId(sessionId);
    setArchivedIds(res.archivedIds);
    return res;
  }, []);

  const toggleArchiveSession = useCallback((sessionId: string) => {
    const res = toggleArchiveSessionId(sessionId);
    setArchivedIds(res.archivedIds);
    return res;
  }, []);

  const promoteSessionToMain = useCallback(
    (promoted: Session) => {
      setSessions((prev) => upsertSessionFront(prev, promoted));
      selectSession(promoted.id);
    },
    [selectSession],
  );

  const reloadAfterBackendSwitch = useCallback(async () => {
    await refresh();
  }, [refresh]);

  return {
    projects,
    sessions,
    archivedIds,
    archivedSessions,
    archiveSession,
    unarchiveSession,
    toggleArchiveSession,
    isArchived: (sessionId: string) => isSessionArchived(sessionId, archivedIds),
    selectedProjectId,
    setSelectedProjectId,
    activeSessionId,
    activeSession,
    isDraftSession: activeSessionId === DRAFT_SESSION_ID,
    isPendingSession: isPendingSession(activeSession),
    openTabIds,
    searchQuery,
    setSearchQuery,
    loading,
    groupedSessions,
    selectSession,
    startDraftSession,
    closeTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    recentlyClosedTabIds,
    reorderTabs,
    createNewSession,
    deleteSession,
    updateSession,
    promoteSessionToMain,
    reloadAfterBackendSwitch,
    refresh,
  };
}
