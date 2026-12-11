import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import type { Project, Session } from "../types/opencode";
import {
  api,
  normalizeSession,
  canonicalizeDirectory,
  sanitizeSessionTitle,
} from "../services/api";
import { sseManager } from "../services/sse";
import { findSelectedProject } from "../utils/app-helpers";
import {
  calculateCloseTabState,
  closeOtherTabsState,
  closeTabsToRightState,
} from "../utils/tab-navigation";
import {
  resolveInitialTabsState,
  saveStoredOpenTabs,
  saveStoredActiveTab,
  getStoredTabTitles,
  saveStoredTabTitles,
} from "../utils/tab-persistence";
import {
  getArchivedSessionIds,
  archiveSessionId,
  unarchiveSessionId,
  toggleArchiveSessionId,
  isSessionArchived,
} from "../utils/archiving";
import {
  isPendingSession,
  pendingSessionPlaceholder,
  planSessionActivation,
  resolveCanonicalProjectId,
  shouldAcceptSessionActivation,
} from "../utils/session-workspace";
import {
  isUnpromotedSideQuestionSession,
  isWithinInFlightSideQuestionFork,
} from "../utils/side-question-helpers";
import { isSwarmWorkerSession } from "../utils/swarm-helpers";

export const DRAFT_SESSION_ID = "__draft__";

export interface SessionGroup {
  label: string;
  sessions: Session[];
}

function normalizePath(p?: string): string {
  if (!p) return "";
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function isSameOrSubdirectory(parentPath: string, targetPath: string): boolean {
  const parent = normalizePath(parentPath);
  const target = normalizePath(targetPath);
  if (!parent || !target) return false;
  if (parent === target) return true;
  if (target.startsWith(parent + "/")) return true;

  // Support cross-OS path equivalence (e.g. C:/projects/APISpace vs /workspace/projects/APISpace)
  const parentSegments = parent.split("/").filter(Boolean);
  const parentBase = parentSegments.pop();
  if (!parentBase) return false;

  const targetSegments = target.split("/").filter(Boolean);
  if (targetSegments.includes(parentBase)) {
    return true;
  }

  return false;
}

export function useSessions() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>(() => {
    try {
      const stored = getStoredTabTitles();
      const { initialTabs } = resolveInitialTabsState({
        draftSessionId: DRAFT_SESSION_ID,
      });
      const cachedSessions: Session[] = [];
      for (const id of initialTabs) {
        if (id === DRAFT_SESSION_ID) continue;
        const info = stored[id];
        if (info && info.title) {
          cachedSessions.push({
            id,
            slug: id,
            projectID: info.projectID || "global",
            directory: info.directory || "",
            title: info.title,
            agent: info.agent || "Default Agent",
            model: info.model || { id: "", providerID: "" },
            tokens: {
              input: 0,
              output: 0,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            cost: 0,
            time: {
              created: info.time?.created || 0,
              updated: info.time?.updated || 0,
            },
          });
        }
      }
      return cachedSessions;
    } catch {
      return [];
    }
  });
  const [archivedIds, setArchivedIds] = useState<string[]>(() =>
    getArchivedSessionIds(),
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    try {
      const archivedSet = new Set(getArchivedSessionIds());
      const { initialActiveId, initialTabs } = resolveInitialTabsState({
        draftSessionId: DRAFT_SESSION_ID,
      });
      const candidate =
        initialActiveId && !archivedSet.has(initialActiveId)
          ? initialActiveId
          : initialTabs.find((tid) => !archivedSet.has(tid)) ?? null;
      if (candidate && candidate !== DRAFT_SESSION_ID) {
        api.prefetchMessages(candidate);
        return candidate;
      }
    } catch {}
    return null;
  });
  const [openTabIds, setOpenTabIds] = useState<string[]>(() => {
    try {
      const archivedSet = new Set(getArchivedSessionIds());
      const { initialTabs } = resolveInitialTabsState({
        draftSessionId: DRAFT_SESSION_ID,
      });
      return initialTabs.filter((id) => !archivedSet.has(id));
    } catch {}
    return [];
  });
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);

  const sessionsRef = useRef<Session[]>(sessions);
  const projectsRef = useRef<Project[]>(projects);
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const selectGenerationRef = useRef(0);
  const pinnedDeepLinkRef = useRef<string | null>(activeSessionId);
  const navIntentReplayedRef = useRef(false);
  const openTabIdsRef = useRef<string[]>(openTabIds);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    openTabIdsRef.current = openTabIds;
    saveStoredOpenTabs(openTabIds);
  }, [openTabIds]);

  useEffect(() => {
    saveStoredActiveTab(activeSessionId);
  }, [activeSessionId]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      openTabIdsRef.current = openTabIds;
      saveStoredOpenTabs(openTabIds);
      saveStoredActiveTab(activeSessionId);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [openTabIds, activeSessionId]);

  const writeSessionUrl = useCallback((sessionId: string | null) => {
    try {
      const url = new URL(window.location.href);
      if (!sessionId || sessionId === DRAFT_SESSION_ID) {
        url.searchParams.delete("session");
      } else {
        url.searchParams.set("session", sessionId);
      }
      window.history.replaceState({}, "", url.toString());
    } catch {
      // ignore in non-browser environments
    }
  }, []);

  const applySessionActivation = useCallback(
    (plan: ReturnType<typeof planSessionActivation>) => {
      if (!plan.session) return;
      const session = plan.session;
      if (!shouldAcceptSessionActivation(pinnedDeepLinkRef.current, session.id))
        return;
      if (pinnedDeepLinkRef.current === session.id)
        pinnedDeepLinkRef.current = null;
      if (plan.shouldInsert) {
        setSessions((prev) =>
          prev.some((s) => s.id === session.id) ? prev : [session, ...prev],
        );
      } else {
        setSessions((prev) =>
          prev.map((s) => (s.id === session.id ? { ...s, ...session } : s)),
        );
      }
      try {
        const stored = getStoredTabTitles();
        if (stored[session.id] || session.title) {
          stored[session.id] = {
            title: session.title || stored[session.id]?.title || "",
            directory: session.directory || stored[session.id]?.directory,
            projectID: session.projectID || stored[session.id]?.projectID,
            model: session.model?.id ? session.model : stored[session.id]?.model,
            agent:
              session.agent && session.agent !== "Default Agent"
                ? session.agent
                : stored[session.id]?.agent,
            time: session.time || stored[session.id]?.time,
          };
          saveStoredTabTitles(stored);
        }
      } catch {}
      setActiveSessionId(session.id);
      setOpenTabIds((prev) =>
        prev.includes(session.id) ? prev : [...prev, session.id],
      );
      if (plan.projectId) {
        setSelectedProjectId(plan.projectId);
      }
      writeSessionUrl(session.id);
    },
    [writeSessionUrl],
  );

  const refresh = useCallback(async () => {
    try {
      const urlSessionIdEarly = new URLSearchParams(window.location.search).get(
        "session",
      );
      const earlyTarget =
        urlSessionIdEarly ||
        (activeSessionIdRef.current &&
        activeSessionIdRef.current !== DRAFT_SESSION_ID
          ? activeSessionIdRef.current
          : null);
      if (earlyTarget) api.prefetchMessages(earlyTarget);

      const [projList, rawSessList] = await Promise.all([
        api.getProjects(),
        api.getSessions(),
      ]);
      if (typeof window !== "undefined") {
        try {
          window.dispatchEvent(
            new CustomEvent("opencode:daemon-sessions-refreshed", {
              detail: rawSessList,
            }),
          );
        } catch {}
      }
      const sessList = rawSessList.filter(
        (s) => !isUnpromotedSideQuestionSession(s) && !isSwarmWorkerSession(s),
      );
      setProjects(projList);

      const urlParams = new URLSearchParams(window.location.search);
      const urlSessionId = urlParams.get("session");
      const targetSessionId =
        urlSessionId ||
        (activeSessionIdRef.current &&
        activeSessionIdRef.current !== DRAFT_SESSION_ID
          ? activeSessionIdRef.current
          : null);
      let nextSessions = sessList;
      let fetchedMissing: Session | null = null;

      if (targetSessionId && !sessList.some((s) => s.id === targetSessionId)) {
        try {
          fetchedMissing = await api.getSession(targetSessionId);
          if (
            fetchedMissing &&
            !isUnpromotedSideQuestionSession(fetchedMissing) &&
            !isSwarmWorkerSession(fetchedMissing)
          ) {
            nextSessions = [
              fetchedMissing,
              ...sessList.filter((s) => s.id !== fetchedMissing?.id),
            ];
          } else {
            fetchedMissing = null;
          }
        } catch (err) {
          console.error("Failed to fetch deep-linked session:", err);
        }
      }

      // Fetch session metadata for any open tabs that were not in default project's session list
      const currentTabs = openTabIdsRef.current;
      const missingTabIds = currentTabs.filter(
        (id) =>
          id !== DRAFT_SESSION_ID && !nextSessions.some((s) => s.id === id),
      );

      if (missingTabIds.length > 0) {
        const settled = await Promise.allSettled(
          missingTabIds.map((id) => api.getSession(id)),
        );
        const newlyFetched: Session[] = [];
        settled.forEach((res) => {
          if (
            res.status === "fulfilled" &&
            res.value &&
            res.value.id &&
            !isUnpromotedSideQuestionSession(res.value) &&
            !isSwarmWorkerSession(res.value)
          ) {
            newlyFetched.push(res.value);
          }
        });
        if (newlyFetched.length > 0) {
          nextSessions = [...nextSessions, ...newlyFetched];
        }
      }

      // Preserve cached metadata for any open tabs that could not be resolved from daemon
      const storedCache = getStoredTabTitles();
      const stillMissing = currentTabs.filter(
        (id) =>
          id !== DRAFT_SESSION_ID && !nextSessions.some((s) => s.id === id),
      );
      if (stillMissing.length > 0) {
        const fallbacks: Session[] = [];
        for (const id of stillMissing) {
          const prev = sessionsRef.current.find((s) => s.id === id);
          if (prev) {
            fallbacks.push(prev);
          } else if (storedCache[id]) {
            fallbacks.push({
              id,
              slug: id,
              projectID: storedCache[id].projectID || "global",
              directory: storedCache[id].directory || "",
              title: storedCache[id].title,
              agent: "Default Agent",
              model: { id: "", providerID: "" },
              tokens: {
                input: 0,
                output: 0,
                reasoning: 0,
                cache: { read: 0, write: 0 },
              },
              cost: 0,
              time: {
                created: storedCache[id].time?.created || 0,
                updated: storedCache[id].time?.updated || 0,
              },
            });
          }
        }
        if (fallbacks.length > 0) {
          nextSessions = [...nextSessions, ...fallbacks];
        }
      }

      // Synchronize all known session titles into persistent localStorage cache
      const updatedTitlesToStore = { ...storedCache };
      let titlesChanged = false;
      for (const s of nextSessions) {
        if (!s.id || s.id === DRAFT_SESSION_ID) continue;
        const title = s.title?.trim();
        if (
          title &&
          (!updatedTitlesToStore[s.id] ||
            updatedTitlesToStore[s.id].title !== title ||
            updatedTitlesToStore[s.id].directory !== s.directory ||
            updatedTitlesToStore[s.id].projectID !== s.projectID)
        ) {
          updatedTitlesToStore[s.id] = {
            title,
            directory: s.directory,
            projectID: s.projectID,
            time: s.time,
          };
          titlesChanged = true;
        }
      }
      if (titlesChanged) {
        saveStoredTabTitles(updatedTitlesToStore);
      }

      setSessions(nextSessions);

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

      if (
        nextSessions.length > 0 &&
        !activeSessionIdRef.current &&
        !urlSessionId
      ) {
        const validSessions = nextSessions.filter((s) => {
          const isAbandoned =
            Boolean(s.title?.startsWith("New session - ")) &&
            (!s.tokens || (s.tokens.input === 0 && s.tokens.output === 0)) &&
            (!s.summary || s.summary.files === 0);
          return !isAbandoned;
        });
        if (validSessions.length > 0 && !pinnedDeepLinkRef.current) {
          const first = validSessions[0];
          api.prefetchMessages(first.id);
          setActiveSessionId(first.id);
          setOpenTabIds((prev) =>
            prev.length > 0
              ? prev.includes(first.id)
                ? prev
                : [...prev, first.id]
              : [first.id],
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

    // Listen to session lifecycle events from SSE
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
      if (isUnpromotedSideQuestionSession(session) || isSwarmWorkerSession(session)) {
        return;
      }
      // Guard against the async race window between POST /fork and PATCH metadata.sideQuestion=true
      if (!session.parentID && isWithinInFlightSideQuestionFork(session.directory)) {
        const timer = setTimeout(() => {
          pendingForkTimers.delete(session.id);
          if (isUnpromotedSideQuestionSession(session) || isSwarmWorkerSession(session)) return;
          setSessions((prev) => [
            session,
            ...prev.filter((s) => s.id !== session.id),
          ]);
        }, 1500);
        pendingForkTimers.set(session.id, timer);
        return;
      }
      setSessions((prev) => [
        session,
        ...prev.filter((s) => s.id !== session.id),
      ]);
    });

    const unsubDeleted = sseManager.on(
      "session.deleted",
      (data: { id?: string; sessionID?: string }) => {
        const targetId = data.id || data.sessionID;
        if (targetId) {
          setSessions((prev) => prev.filter((s) => s.id !== targetId));
          setOpenTabIds((prev) => {
            const next = prev.filter((id) => id !== targetId);
            setActiveSessionId((current) => {
              if (current !== targetId) return current;
              const fallback = next.length > 0 ? next[next.length - 1] : null;
              if (
                !shouldAcceptSessionActivation(
                  pinnedDeepLinkRef.current,
                  fallback || "",
                )
              ) {
                return current;
              }
              return fallback;
            });
            return next;
          });
        }
      },
    );

    const unsubUpdated = sseManager.on("session.updated", (rawSession: any) => {
      if (!rawSession || typeof rawSession !== "object") return;
      const incomingId = String(rawSession.id || rawSession.sessionID || "");
      if (!incomingId) return;
      const session = normalizeSession({ ...rawSession, id: incomingId });
      try {
        window.dispatchEvent(
          new CustomEvent("opencode:session-updated-raw", { detail: session }),
        );
      } catch {}

      if (isUnpromotedSideQuestionSession(session) || isSwarmWorkerSession(session)) {
        setSessions((prev) => prev.filter((s) => s.id !== session.id));
        return;
      }

      setSessions((prev) => {
        const exists = prev.some((s) => s.id === session.id);
        if (exists) {
          return prev.map((s) => {
            if (s.id !== session.id) return s;
            const mergedModel = rawSession.model
              ? session.model
              : s.model;
            const mergedTokens = rawSession.tokens
              ? session.tokens
              : s.tokens;
            const mergedRevert = "revert" in rawSession ? session.revert : s.revert;
            return {
              ...s,
              ...(rawSession.projectID || rawSession.project_id ? { projectID: session.projectID } : {}),
              ...("parentID" in rawSession ? { parentID: session.parentID } : {}),
              ...(rawSession.directory || rawSession.location?.directory ? { directory: session.directory } : {}),
              ...(rawSession.title ? { title: session.title } : {}),
              ...("agent" in rawSession ? { agent: session.agent } : {}),
              ...(mergedModel ? { model: mergedModel } : {}),
              ...(mergedTokens ? { tokens: mergedTokens } : {}),
              ...("cost" in rawSession ? { cost: session.cost } : {}),
              ...("metadata" in rawSession ? { metadata: session.metadata } : {}),
              revert: mergedRevert,
              time: {
                created: rawSession.time?.created ? session.time.created : s.time.created,
                updated: rawSession.time?.updated ? session.time.updated : s.time.updated,
              },
            };
          });
        }
        if (!session.parentID && session.metadata?.sideQuestion === false) {
          return [session, ...prev];
        }
        return prev;
      });
      if (session.id) {
        try {
          const stored = getStoredTabTitles();
          stored[session.id] = {
            title: session.title || stored[session.id]?.title || "",
            directory: session.directory || stored[session.id]?.directory,
            projectID: session.projectID || stored[session.id]?.projectID,
            model: session.model?.id ? session.model : stored[session.id]?.model,
            agent:
              session.agent && session.agent !== "Default Agent"
                ? session.agent
                : stored[session.id]?.agent,
            time: session.time || stored[session.id]?.time,
          };
          saveStoredTabTitles(stored);
        } catch {}
      }
    });

    return () => {
      window.removeEventListener("opencode:side-question-registered", handlePurgeSideQuestion);
      for (const timer of pendingForkTimers.values()) {
        clearTimeout(timer);
      }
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

    const toClose = newlyArchived.filter((id) =>
      openTabIdsRef.current.includes(id),
    );
    if (toClose.length === 0) return;

    const archivedSet = new Set(toClose);
    let nextActive = activeSessionIdRef.current;
    let nextTabs = [...openTabIdsRef.current];
    for (const targetId of toClose) {
      const res = calculateCloseTabState(nextTabs, nextActive, targetId);
      nextTabs = res.nextTabs;
      nextActive = res.nextActiveId;
    }
    nextTabs = nextTabs.filter((id) => !archivedSet.has(id));
    setOpenTabIds(nextTabs);
    if (nextActive !== activeSessionIdRef.current) {
      setActiveSessionId(nextActive);
      writeSessionUrl(nextActive);
    }
  }, [archivedIds, writeSessionUrl]);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "opencode_archived_sessions") {
        setArchivedIds(getArchivedSessionIds());
      }
    };
    const handleArchivedUpdate = () => setArchivedIds(getArchivedSessionIds());
    window.addEventListener("storage", handleStorage);
    window.addEventListener(
      "opencode_archived_sessions_updated",
      handleArchivedUpdate,
    );
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(
        "opencode_archived_sessions_updated",
        handleArchivedUpdate,
      );
    };
  }, []);

  const selectSession = useCallback(
    (sessionId: string) => {
      pinnedDeepLinkRef.current = null;
      const generation = ++selectGenerationRef.current;
      if (sessionId === DRAFT_SESSION_ID) {
        setActiveSessionId(DRAFT_SESSION_ID);
        setOpenTabIds((prev) =>
          prev.includes(DRAFT_SESSION_ID) ? prev : [...prev, DRAFT_SESSION_ID],
        );
        writeSessionUrl(DRAFT_SESSION_ID);
        return;
      }

      if (sessionId) api.prefetchMessages(sessionId);

      // Immediately activate tab and select session for 0-latency UI response
      setActiveSessionId(sessionId);
      setOpenTabIds((prev) =>
        prev.includes(sessionId) ? prev : [...prev, sessionId],
      );
      writeSessionUrl(sessionId);

      const localPlan = planSessionActivation({
        sessionId,
        localSessions: sessionsRef.current,
        fetchedSession: null,
        projects: projectsRef.current,
      });
      if (
        localPlan.session &&
        shouldAcceptSessionActivation(pinnedDeepLinkRef.current, sessionId)
      ) {
        applySessionActivation(localPlan);
        if (localPlan.session.model?.id) {
          return;
        }
      }

      void api
        .getSession(sessionId)
        .then((fetched) => {
          if (generation !== selectGenerationRef.current) return;
          const remotePlan = planSessionActivation({
            sessionId,
            localSessions: sessionsRef.current,
            fetchedSession: fetched,
            projects: projectsRef.current,
          });
          applySessionActivation(remotePlan);
        })
        .catch((err: unknown) => {
          if (generation !== selectGenerationRef.current) return;
          if (
            !shouldAcceptSessionActivation(pinnedDeepLinkRef.current, sessionId)
          )
            return;
          console.error("Failed to fetch session for selection:", err);
          if (pinnedDeepLinkRef.current === sessionId)
            pinnedDeepLinkRef.current = null;
          setActiveSessionId(sessionId);
          setOpenTabIds((prev) =>
            prev.includes(sessionId) ? prev : [...prev, sessionId],
          );
          writeSessionUrl(sessionId);
        });
    },
    [applySessionActivation, writeSessionUrl],
  );

  useEffect(() => {
    const handleSwitchSession = (e: Event) => {
      const customEvent = e as CustomEvent<{
        sessionID?: string;
        sessionId?: string;
      }>;
      const sid =
        customEvent.detail?.sessionID || customEvent.detail?.sessionId;
      if (sid) {
        pinnedDeepLinkRef.current = null;
        selectSession(sid);
      }
    };
    const handlePopState = () => {
      try {
        const id = new URLSearchParams(window.location.search).get("session");
        if (id) {
          pinnedDeepLinkRef.current = null;
          selectSession(id);
        }
      } catch {}
    };
    window.addEventListener("switch-session", handleSwitchSession);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("switch-session", handleSwitchSession);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [selectSession]);

  const recentlyClosedRef = useRef<string[]>([]);
  const [recentlyClosedTabIds, setRecentlyClosedTabIds] = useState<string[]>(
    [],
  );

  const recordClosedTab = useCallback((tabId: string) => {
    if (tabId === DRAFT_SESSION_ID) return;
    recentlyClosedRef.current = [
      tabId,
      ...recentlyClosedRef.current.filter((id) => id !== tabId),
    ].slice(0, 30);
    setRecentlyClosedTabIds([...recentlyClosedRef.current]);
  }, []);

  // Close a tab
  const closeTab = useCallback(
    (sessionId?: string) => {
      const targetId = sessionId ?? activeSessionId;
      if (!targetId) return;
      recordClosedTab(targetId);
      setOpenTabIds((prev) => {
        const result = calculateCloseTabState(prev, activeSessionId, targetId);
        if (activeSessionId === targetId) {
          setActiveSessionId(result.nextActiveId);
          try {
            const url = new URL(window.location.href);
            if (
              result.nextActiveId &&
              shouldAcceptSessionActivation(
                pinnedDeepLinkRef.current,
                result.nextActiveId,
              )
            ) {
              url.searchParams.set("session", result.nextActiveId);
            } else if (!pinnedDeepLinkRef.current) {
              url.searchParams.delete("session");
            }
            window.history.replaceState({}, "", url.toString());
          } catch {}
        }
        return result.nextTabs;
      });
    },
    [activeSessionId, recordClosedTab],
  );

  // Reopen the most recently closed session tab (Ctrl+Shift+T)
  const reopenClosedTab = useCallback(() => {
    const list = recentlyClosedRef.current;
    const archivedSet = new Set(archivedIds);
    const foundIdx = list.findIndex(
      (id) =>
        !archivedSet.has(id) &&
        sessions.some((s) => s.id === id) &&
        !openTabIds.includes(id),
    );
    if (foundIdx === -1) return false;
    const targetId = list[foundIdx];
    recentlyClosedRef.current = [
      ...list.slice(0, foundIdx),
      ...list.slice(foundIdx + 1),
    ];
    setRecentlyClosedTabIds([...recentlyClosedRef.current]);
    selectSession(targetId);
    return true;
  }, [sessions, openTabIds, archivedIds, selectSession]);

  // Close all tabs except the specified one
  const closeOtherTabs = useCallback(
    (keepId: string) => {
      setOpenTabIds((prev) => {
        const { nextTabs, closedIds } = closeOtherTabsState(prev, keepId);
        closedIds.forEach((id) => recordClosedTab(id));
        if (activeSessionId !== keepId) {
          selectSession(keepId);
        }
        return nextTabs;
      });
    },
    [activeSessionId, recordClosedTab, selectSession],
  );

  // Close all tabs to the right of the specified one
  const closeTabsToRight = useCallback(
    (targetId: string) => {
      setOpenTabIds((prev) => {
        const { nextTabs, closedIds } = closeTabsToRightState(prev, targetId);
        closedIds.forEach((id) => recordClosedTab(id));
        if (activeSessionId && closedIds.includes(activeSessionId)) {
          selectSession(targetId);
        }
        return nextTabs;
      });
    },
    [activeSessionId, recordClosedTab, selectSession],
  );

  // Start draft session (does NOT call backend api.createSession)
  const startDraftSession = useCallback(() => {
    setActiveSessionId(DRAFT_SESSION_ID);
    setOpenTabIds((prev) =>
      prev.includes(DRAFT_SESSION_ID) ? prev : [...prev, DRAFT_SESSION_ID],
    );
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("session");
      window.history.replaceState({}, "", url.toString());
    } catch {}
  }, []);

  const reorderTabs = useCallback((newTabIds: string[]) => {
    setOpenTabIds(newTabIds);
  }, []);

  // Create new session
  const createNewSession = useCallback(
    async (params?: {
      title?: string;
      agent?: string;
      directory?: string;
      model?: { id: string; providerID: string; variant?: string };
    }) => {
      try {
        const newSession = await api.createSession(params);
        setSessions((prev) => [newSession, ...prev]);
        // Swap draft tab in-place if open, or select new session
        setOpenTabIds((prev) => {
          if (prev.includes(DRAFT_SESSION_ID)) {
            return prev.map((id) =>
              id === DRAFT_SESSION_ID ? newSession.id : id,
            );
          }
          return prev.includes(newSession.id) ? prev : [...prev, newSession.id];
        });
        setActiveSessionId(newSession.id);
        try {
          const url = new URL(window.location.href);
          url.searchParams.set("session", newSession.id);
          window.history.replaceState({}, "", url.toString());
        } catch {}
        return newSession;
      } catch (err) {
        console.error("Failed to create session:", err);
        throw err;
      }
    },
    [],
  );

  // Delete session
  const deleteSession = useCallback(
    async (sessionId: string) => {
      if (sessionId === DRAFT_SESSION_ID) {
        closeTab(sessionId);
        return;
      }
      try {
        await api.deleteSession(sessionId);
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        try {
          const stored = getStoredTabTitles();
          delete stored[sessionId];
          saveStoredTabTitles(stored);
        } catch {}
        closeTab(sessionId);
      } catch (err) {
        console.error("Failed to delete session:", err);
        throw err;
      }
    },
    [closeTab],
  );

  // Filter and group sessions with directory-based matching
  const filteredSessions = useMemo(() => {
    const selectedProject = findSelectedProject(projects, selectedProjectId);

    return sessions.filter((s) => {
      // Never show draft session in history list
      if (s.id === DRAFT_SESSION_ID) return false;

      // Exclude archived sessions from active history list
      if (archivedIds.includes(s.id)) return false;

      // Exclude internal child/subagent and Swarm worker sessions spawned by daemon
      if (s.parentID || isSwarmWorkerSession(s)) return false;

      // Filter out abandoned empty sessions created by previous instant new-session clicks
      const isAbandonedEmpty =
        Boolean(s.title?.startsWith("New session - ")) &&
        (!s.tokens || (s.tokens.input === 0 && s.tokens.output === 0)) &&
        (!s.summary || s.summary.files === 0);
      if (isAbandonedEmpty) return false;

      let matchProject = true;
      if (selectedProject) {
        if (
          selectedProject.id === "global" ||
          selectedProject.worktree === "/"
        ) {
          matchProject = true;
        } else {
          const dirMatch = Boolean(
            s.directory &&
            selectedProject.worktree &&
            isSameOrSubdirectory(selectedProject.worktree, s.directory),
          );
          const idMatch =
            s.projectID === selectedProject.id ||
            Boolean(
              selectedProject.associatedIds &&
              selectedProject.associatedIds.includes(s.projectID),
            );
          matchProject = dirMatch || idMatch;
        }
      }

      const matchQuery = searchQuery
        ? (s.title || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.id.toLowerCase().includes(searchQuery.toLowerCase())
        : true;

      return matchProject && matchQuery;
    });
  }, [sessions, projects, selectedProjectId, searchQuery]);

  // Group sessions by date category (Today, Yesterday, Older)
  const groupedSessions = useMemo((): SessionGroup[] => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const groups: Record<string, Session[]> = {
      Today: [],
      Yesterday: [],
      Older: [],
    };

    filteredSessions.forEach((session) => {
      const time = session.time?.updated || session.time?.created || 0;
      const date = new Date(time);

      if (date >= today) {
        groups.Today.push(session);
      } else if (date >= yesterday) {
        groups.Yesterday.push(session);
      } else {
        groups.Older.push(session);
      }
    });

    const result: SessionGroup[] = [];
    if (groups.Today.length > 0)
      result.push({ label: "Today", sessions: groups.Today });
    if (groups.Yesterday.length > 0)
      result.push({ label: "Yesterday", sessions: groups.Yesterday });
    if (groups.Older.length > 0)
      result.push({ label: "Older", sessions: groups.Older });

    return result;
  }, [filteredSessions]);

  const activeSession = useMemo(() => {
    if (activeSessionId === DRAFT_SESSION_ID) {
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
        tokens: {
          input: 0,
          output: 0,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
        cost: 0,
        time: { created: Date.now(), updated: Date.now() },
      } as Session;
    }
    const found = sessions.find((s) => s.id === activeSessionId);
    if (found) return found;
    if (activeSessionId)
      return pendingSessionPlaceholder(
        activeSessionId,
        selectedProjectId || "global",
      );
    return null;
  }, [sessions, activeSessionId, selectedProjectId, projects]);

  const updateSession = useCallback(
    async (sessionId: string, patch: Partial<Session>) => {
      if (sessionId === DRAFT_SESSION_ID) return;
      const sanitizedPatch = { ...patch };
      if (patch.title !== undefined) {
        sanitizedPatch.title = sanitizeSessionTitle(patch.title);
      }
      // 1. Optimistic update in local state and persistent title cache
      try {
        const stored = getStoredTabTitles();
        const current = sessionsRef.current.find((s) => s.id === sessionId);
        stored[sessionId] = {
          title: sanitizedPatch.title || current?.title || "",
          directory: sanitizedPatch.directory || current?.directory,
          projectID: sanitizedPatch.projectID || current?.projectID,
          model: sanitizedPatch.model || current?.model,
          agent:
            sanitizedPatch.agent && sanitizedPatch.agent !== "Default Agent"
              ? sanitizedPatch.agent
              : current?.agent,
          time: current?.time,
        };
        saveStoredTabTitles(stored);
      } catch {}

      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, ...sanitizedPatch } : s)),
      );

      // 2. Persist to backend if title or model is being updated
      if (patch.title !== undefined || patch.model !== undefined) {
        try {
          const current = sessionsRef.current.find((s) => s.id === sessionId);
          await api.updateSession(sessionId, {
            title: sanitizedPatch.title,
            directory: current?.directory,
            model: sanitizedPatch.model
              ? {
                  id: sanitizedPatch.model.id,
                  providerID: sanitizedPatch.model.providerID,
                }
              : undefined,
          });
        } catch (err) {
          console.error("Failed to update session on server:", err);
        }
      }
    },
    [],
  );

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

  // Cross-window and PWA navigation synchronization
  useEffect(() => {
    // 1. PWA Launch Queue (when launched or focused via PWA Link Handling)
    if (typeof window !== "undefined" && "launchQueue" in window) {
      try {
        (window as any).launchQueue.setConsumer((launchParams: any) => {
          if (launchParams?.targetURL) {
            try {
              const u = new URL(launchParams.targetURL);
              const sid = u.searchParams.get("session");
              if (sid) {
                selectSession(sid);
              }
            } catch {}
          }
        });
      } catch {}
    }

    // 2. BroadcastChannel cross-window communication
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel("opencode_session_nav");
      bc.onmessage = (event) => {
        if (event.data?.type === "NAVIGATE" && event.data?.sessionId) {
          selectSession(String(event.data.sessionId));
        }
      };
    } catch {}

    // 3. Replay a boot-script intent that arrived before this listener existed.
    // Once per mount: selectSession changes must not yank the user back to a stale intent.
    // index.html is the only /api/active-session poller. This hook is the only selectSession writer.
    if (!navIntentReplayedRef.current) {
      navIntentReplayedRef.current = true;
      const intent = (
        window as Window & { __ocNavIntent?: { sessionId?: string } }
      ).__ocNavIntent;
      if (intent?.sessionId) selectSession(String(intent.sessionId));
    }

    // 4. If current window is opened in a normal browser tab with ?session=...
    // automatically notify running PWA and trigger backend window activation
    try {
      const isStandalone = window.matchMedia(
        "(display-mode: standalone)",
      ).matches;
      const params = new URLSearchParams(window.location.search);
      const targetSession = params.get("session");

      const isTopVisible =
        window.self === window.top && document.visibilityState !== "hidden";
      if (
        !isStandalone &&
        targetSession &&
        isTopVisible &&
        params.get("view") !== "web"
      ) {
        bc?.postMessage({ type: "NAVIGATE", sessionId: targetSession });
        fetch(
          `/api/focus-app?session=${encodeURIComponent(targetSession)}`,
        ).catch(() => {});
      }
    } catch {}

    return () => {
      try {
        bc?.close();
      } catch {}
    };
  }, [selectSession]);

  const promoteSessionToMain = useCallback(
    (promoted: Session) => {
      setSessions((prev) => [
        promoted,
        ...prev.filter((s) => s.id !== promoted.id),
      ]);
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
    isArchived: (sessionId: string) =>
      isSessionArchived(sessionId, archivedIds),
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
