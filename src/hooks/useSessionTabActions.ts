import { useCallback, useRef, useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Session } from "../types/opencode";
import {
  calculateCloseTabState,
  closeOtherTabsState,
  closeTabsToRightState,
} from "../utils/tab-navigation";
import { shouldAcceptSessionActivation } from "../utils/session-workspace";
import {
  DRAFT_SESSION_ID,
  replaceDraftOrAppendTab,
} from "./session-cache-helpers";

// Explicit narrow dependencies required by tab lifecycle and draft-tab actions.
export interface UseSessionTabActionsOptions {
  sessions: Session[];
  openTabIds: string[];
  archivedIds: string[];
  openTabIdsRef: RefObject<string[]>;
  activeSessionIdRef: RefObject<string | null>;
  pinnedDeepLinkRef: RefObject<string | null>;
  setOpenTabIds: Dispatch<SetStateAction<string[]>>;
  setActiveSessionId: Dispatch<SetStateAction<string | null>>;
  selectSession: (sessionId: string) => void;
  writeSessionUrl: (sessionId: string | null) => void;
}

// Manages tab close/reopen/reorder operations and local draft tab open/promote transitions.
export function useSessionTabActions({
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
}: UseSessionTabActionsOptions) {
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

  // Close a tab (pure state transitions, side effects outside updater)
  const closeTab = useCallback(
    (sessionId?: string) => {
      const targetId = sessionId ?? activeSessionIdRef.current;
      if (!targetId) return;
      recordClosedTab(targetId);
      const result = calculateCloseTabState(
        openTabIdsRef.current,
        activeSessionIdRef.current,
        targetId,
      );
      openTabIdsRef.current = result.nextTabs;
      setOpenTabIds(result.nextTabs);
      if (activeSessionIdRef.current === targetId) {
        setActiveSessionId(result.nextActiveId);
        if (
          result.nextActiveId &&
          shouldAcceptSessionActivation(
            pinnedDeepLinkRef.current,
            result.nextActiveId,
          )
        ) {
          writeSessionUrl(result.nextActiveId);
        } else if (!pinnedDeepLinkRef.current) {
          writeSessionUrl(null);
        }
      }
    },
    [
      activeSessionIdRef,
      openTabIdsRef,
      pinnedDeepLinkRef,
      recordClosedTab,
      setActiveSessionId,
      setOpenTabIds,
      writeSessionUrl,
    ],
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
      const { nextTabs, closedIds } = closeOtherTabsState(
        openTabIdsRef.current,
        keepId,
      );
      openTabIdsRef.current = nextTabs;
      setOpenTabIds(nextTabs);
      closedIds.forEach((id) => recordClosedTab(id));
      if (activeSessionIdRef.current !== keepId) {
        selectSession(keepId);
      }
    },
    [
      activeSessionIdRef,
      openTabIdsRef,
      recordClosedTab,
      selectSession,
      setOpenTabIds,
    ],
  );

  // Close all tabs to the right of the specified one
  const closeTabsToRight = useCallback(
    (targetId: string) => {
      const { nextTabs, closedIds } = closeTabsToRightState(
        openTabIdsRef.current,
        targetId,
      );
      openTabIdsRef.current = nextTabs;
      setOpenTabIds(nextTabs);
      closedIds.forEach((id) => recordClosedTab(id));
      if (
        activeSessionIdRef.current &&
        closedIds.includes(activeSessionIdRef.current)
      ) {
        selectSession(targetId);
      }
    },
    [
      activeSessionIdRef,
      openTabIdsRef,
      recordClosedTab,
      selectSession,
      setOpenTabIds,
    ],
  );

  // Start draft session (does NOT call backend api.createSession)
  const startDraftSession = useCallback(() => {
    setActiveSessionId(DRAFT_SESSION_ID);
    setOpenTabIds((prev) =>
      prev.includes(DRAFT_SESSION_ID) ? prev : [...prev, DRAFT_SESSION_ID],
    );
    writeSessionUrl(null);
  }, [setActiveSessionId, setOpenTabIds, writeSessionUrl]);

  // Promote an open draft tab in place to a materialized session ID
  const promoteDraftTab = useCallback(
    (newSessionId: string) => {
      setOpenTabIds((prev) => replaceDraftOrAppendTab(prev, newSessionId));
      setActiveSessionId(newSessionId);
      writeSessionUrl(newSessionId);
    },
    [setActiveSessionId, setOpenTabIds, writeSessionUrl],
  );

  const reorderTabs = useCallback(
    (newTabIds: string[]) => {
      setOpenTabIds(newTabIds);
    },
    [setOpenTabIds],
  );

  return {
    recentlyClosedTabIds,
    closeTab,
    reopenClosedTab,
    closeOtherTabs,
    closeTabsToRight,
    startDraftSession,
    promoteDraftTab,
    reorderTabs,
  };
}
