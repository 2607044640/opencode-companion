import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { getArchivedSessionIds } from "../utils/archiving";
import {
  saveStoredActiveTab,
  saveStoredOpenTabs,
} from "../utils/tab-persistence";
import { DRAFT_SESSION_ID } from "./session-cache-helpers";

// Explicit narrow dependencies required for URL, storage, and cross-window session sync.
export interface UseSessionWindowSyncOptions {
  openTabIds: string[];
  activeSessionId: string | null;
  openTabIdsRef: RefObject<string[]>;
  pinnedDeepLinkRef: RefObject<string | null>;
  selectSession: (sessionId: string) => void;
  onArchivedIdsChange: (archivedIds: string[]) => void;
}

// Reads the current ?session= query parameter safely from window.location.search.
export function readUrlSessionId(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("session");
  } catch {
    return null;
  }
}

// Updates the browser ?session= query parameter in place without adding history entries.
export function writeSessionUrl(sessionId: string | null): void {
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
}

// Coordinates tab persistence, cross-tab storage/history sync, and PWA/BroadcastChannel navigation.
export function useSessionWindowSync({
  openTabIds,
  activeSessionId,
  openTabIdsRef,
  pinnedDeepLinkRef,
  selectSession,
  onArchivedIdsChange,
}: UseSessionWindowSyncOptions): void {
  const navIntentReplayedRef = useRef(false);

  useEffect(() => {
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
  }, [openTabIds, activeSessionId, openTabIdsRef]);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "opencode_archived_sessions") {
        onArchivedIdsChange(getArchivedSessionIds());
      }
    };
    const handleArchivedUpdate = () =>
      onArchivedIdsChange(getArchivedSessionIds());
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
  }, [onArchivedIdsChange]);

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
  }, [pinnedDeepLinkRef, selectSession]);

  // Cross-window and PWA navigation synchronization
  useEffect(() => {
    let disposed = false;

    // 1. PWA Launch Queue (when launched or focused via PWA Link Handling)
    if (typeof window !== "undefined" && "launchQueue" in window) {
      try {
        (window as any).launchQueue.setConsumer((launchParams: any) => {
          if (disposed) return;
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
        if (disposed) return;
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
      disposed = true;
      try {
        bc?.close();
      } catch {}
    };
  }, [selectSession]);
}
