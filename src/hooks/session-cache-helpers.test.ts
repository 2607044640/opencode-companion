import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Project, Session } from "../types/opencode";
import {
  ACTIVE_TAB_STORAGE_KEY,
  OPEN_TABS_STORAGE_KEY,
  TAB_TITLES_STORAGE_KEY,
  getStoredTabTitles,
} from "../utils/tab-persistence";
import {
  DRAFT_SESSION_ID,
  appendFallbackCachedTabs,
  buildCachedSessionFallback,
  closeArchivedTabsState,
  filterVisibleSessions,
  groupSessionsByDate,
  isAbandonedEmptySession,
  persistSessionTabMetadata,
  removeStoredSessionTabMetadata,
  replaceDraftOrAppendTab,
  resolveInitialActiveSessionId,
  resolveInitialCachedSessions,
  resolveInitialOpenTabIds,
  resolveRefreshTargetSessionId,
  syncStoredTabTitlesFromSessions,
} from "./session-cache-helpers";

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "ses_1",
    slug: "ses_1",
    projectID: "proj_api",
    directory: "/home/developer/projects/APISpace",
    title: "Session 1",
    agent: "build",
    model: { id: "claude-4", providerID: "anthropic" },
    tokens: {
      input: 100,
      output: 50,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
    cost: 0,
    time: { created: 1000, updated: 2000 },
    ...overrides,
  };
}

describe("session-cache-helpers", () => {
  it("persists and merges tab metadata while preserving cached model and agent", () => {
    const storage = createMemoryStorage();

    persistSessionTabMetadata(
      "ses_1",
      {
        title: "First Title",
        directory: "/home/developer/projects/APISpace",
        projectID: "proj_api",
        model: { id: "gpt-5", providerID: "openai" },
        agent: "Atlas - Plan Executor",
        time: { created: 10, updated: 20 },
      },
      { storage },
    );

    // Partial update with empty model and Default Agent must preserve cached values
    persistSessionTabMetadata(
      "ses_1",
      {
        title: "Renamed Title",
        model: { id: "", providerID: "" },
        agent: "Default Agent",
      },
      { storage },
    );

    const stored = getStoredTabTitles(storage);
    assert.equal(stored.ses_1.title, "Renamed Title");
    assert.equal(stored.ses_1.directory, "/home/developer/projects/APISpace");
    assert.deepEqual(stored.ses_1.model, { id: "gpt-5", providerID: "openai" });
    assert.equal(stored.ses_1.agent, "Atlas - Plan Executor");

    // Draft sessions are never persisted
    persistSessionTabMetadata(DRAFT_SESSION_ID, { title: "Draft" }, { storage });
    assert.equal(getStoredTabTitles(storage)[DRAFT_SESSION_ID], undefined);

    // onlyIfPresentOrTitled skips untitled brand-new entries
    persistSessionTabMetadata(
      "ses_untitled",
      { directory: "/tmp" },
      { onlyIfPresentOrTitled: true, storage },
    );
    assert.equal(getStoredTabTitles(storage).ses_untitled, undefined);

    // Removing metadata drops the entry cleanly
    removeStoredSessionTabMetadata("ses_1", storage);
    assert.equal(getStoredTabTitles(storage).ses_1, undefined);
  });

  it("syncStoredTabTitlesFromSessions preserves cached model/agent and skips no-op writes", () => {
    const storage = createMemoryStorage({
      [TAB_TITLES_STORAGE_KEY]: JSON.stringify({
        ses_1: {
          title: "Old Title",
          directory: "/home/developer/projects/APISpace",
          projectID: "proj_api",
          model: { id: "cached-model", providerID: "prov" },
          agent: "Prometheus - Plan Builder",
        },
      }),
    });

    const first = syncStoredTabTitlesFromSessions(
      [
        makeSession({
          id: "ses_1",
          title: "New Title",
          model: { id: "", providerID: "" },
          agent: "Default Agent",
        }),
      ],
      undefined,
      storage,
    );
    assert.equal(first.changed, true);
    assert.equal(first.updated.ses_1.title, "New Title");
    assert.deepEqual(first.updated.ses_1.model, {
      id: "cached-model",
      providerID: "prov",
    });
    assert.equal(first.updated.ses_1.agent, "Prometheus - Plan Builder");

    // Second sync with identical data reports changed = false
    const second = syncStoredTabTitlesFromSessions(
      [
        makeSession({
          id: "ses_1",
          title: "New Title",
          model: { id: "", providerID: "" },
          agent: "Default Agent",
        }),
      ],
      undefined,
      storage,
    );
    assert.equal(second.changed, false);
  });

  it("resolves initial cached sessions, open tabs, and active session excluding archived and draft", () => {
    const storage = createMemoryStorage({
      [OPEN_TABS_STORAGE_KEY]: JSON.stringify([
        "ses_archived",
        "ses_open",
        DRAFT_SESSION_ID,
      ]),
      [ACTIVE_TAB_STORAGE_KEY]: "ses_archived",
      [TAB_TITLES_STORAGE_KEY]: JSON.stringify({
        ses_open: { title: "Cached Open", projectID: "proj_api" },
      }),
    });

    const cached = resolveInitialCachedSessions({ storage, urlSearch: "" });
    assert.deepEqual(
      cached.map((s) => s.id),
      ["ses_open"],
    );
    assert.equal(cached[0].title, "Cached Open");

    const openTabs = resolveInitialOpenTabIds(["ses_archived"], {
      storage,
      urlSearch: "",
    });
    assert.deepEqual(openTabs, ["ses_open", DRAFT_SESSION_ID]);

    const active = resolveInitialActiveSessionId(["ses_archived"], {
      storage,
      urlSearch: "",
    });
    assert.equal(active, "ses_open");

    // Draft-only active falls back to null
    const draftOnlyStorage = createMemoryStorage({
      [OPEN_TABS_STORAGE_KEY]: JSON.stringify([DRAFT_SESSION_ID]),
      [ACTIVE_TAB_STORAGE_KEY]: DRAFT_SESSION_ID,
    });
    assert.equal(
      resolveInitialActiveSessionId([], {
        storage: draftOnlyStorage,
        urlSearch: "",
      }),
      null,
    );
  });

  it("appends in-memory or cached fallback rows for unresolved open tabs", () => {
    const live = [makeSession({ id: "ses_live" })];
    const existing = [makeSession({ id: "ses_mem", title: "From Memory" })];
    const cache = {
      ses_cache: { title: "From Cache", projectID: "proj_x" },
    };

    const result = appendFallbackCachedTabs(
      live,
      ["ses_live", "ses_mem", "ses_cache", DRAFT_SESSION_ID],
      existing,
      cache,
    );
    assert.deepEqual(
      result.map((s) => s.id),
      ["ses_live", "ses_mem", "ses_cache"],
    );
    assert.equal(result[2].title, "From Cache");
    assert.equal(buildCachedSessionFallback("x", { title: "T" }).agent, "Default Agent");
  });

  it("filters visible sessions and groups them into Today, Yesterday, and Older", () => {
    const projects: Project[] = [
      {
        id: "proj_api",
        worktree: "/home/developer/projects/APISpace",
        name: "APISpace",
      },
    ];
    const now = new Date("2027-01-10T15:00:00Z");
    const todayTs = new Date(now).setHours(9, 0, 0, 0);
    const yesterdayTs = todayTs - 12 * 60 * 60 * 1000;
    const olderTs = todayTs - 72 * 60 * 60 * 1000;

    const sessions: Session[] = [
      makeSession({ id: "ses_today", title: "Alpha", time: { created: todayTs, updated: todayTs } }),
      makeSession({ id: "ses_yest", title: "Beta", time: { created: yesterdayTs, updated: yesterdayTs } }),
      makeSession({ id: "ses_old", title: "Gamma", time: { created: olderTs, updated: olderTs } }),
      makeSession({ id: "ses_arch", title: "Archived" }),
      makeSession({ id: "ses_child", parentID: "ses_today", title: "Subagent" }),
      makeSession({
        id: "ses_empty",
        title: "New session - 2027/01/10",
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
      makeSession({ id: DRAFT_SESSION_ID, title: "新会话" }),
    ];

    assert.equal(isAbandonedEmptySession(sessions[5]), true);
    assert.equal(isAbandonedEmptySession(sessions[0]), false);

    const visible = filterVisibleSessions({
      sessions,
      archivedIds: ["ses_arch"],
      projects,
      selectedProjectId: "proj_api",
      searchQuery: "",
    });
    assert.deepEqual(
      visible.map((s) => s.id),
      ["ses_today", "ses_yest", "ses_old"],
    );

    const grouped = groupSessionsByDate(visible, now);
    assert.deepEqual(
      grouped.map((g) => [g.label, g.sessions.map((s) => s.id)]),
      [
        ["Today", ["ses_today"]],
        ["Yesterday", ["ses_yest"]],
        ["Older", ["ses_old"]],
      ],
    );
  });

  it("handles draft tab replacement and closing newly archived tabs", () => {
    assert.deepEqual(replaceDraftOrAppendTab(["a", DRAFT_SESSION_ID], "b"), [
      "a",
      "b",
    ]);
    assert.deepEqual(replaceDraftOrAppendTab(["a"], "b"), ["a", "b"]);
    assert.deepEqual(replaceDraftOrAppendTab(["a", "b"], "b"), ["a", "b"]);

    const closed = closeArchivedTabsState(["a", "b", "c"], "b", ["b"]);
    assert.equal(closed.changed, true);
    assert.deepEqual(closed.nextTabs, ["a", "c"]);
    assert.equal(closed.nextActiveId, "c");

    const noop = closeArchivedTabsState(["a", "b"], "a", ["z"]);
    assert.equal(noop.changed, false);

    assert.equal(resolveRefreshTargetSessionId("url_1", "act_1"), "url_1");
    assert.equal(resolveRefreshTargetSessionId(null, "act_1"), "act_1");
    assert.equal(resolveRefreshTargetSessionId(null, DRAFT_SESSION_ID), null);
    assert.equal(resolveRefreshTargetSessionId(null, null), null);
  });
});
