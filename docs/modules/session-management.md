# SessionManagement

Session list, tabs, canonical project binding, 2-letter project badges, lazy draft, pin DnD, unread ring, revert dock, archive, JSON export. Transcripts persist in the OpenCode daemon. Companion never opens SQLite.

Session rollback UI is daemon `revert` / `unrevert` via `SessionRevertDock`. Host `POST /api/git-revert` was removed; it had no React caller.

Tab chrome shows a 2-letter acronym (`ON`, `OD`, `AS`, `AI`, `NS`) from `getProjectAbbreviation`. Search/map menus show a bordered pill `[APISpace]` from `formatProjectPill`. These live in `src/utils/session-workspace.ts`, not in Header JSX.

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
| :--- | :--- | :--- |
| `src/hooks/useSessions.ts` | Project/session fetch, SSE lifecycle, `setSessions` SSOT mutations, session CRUD | Message parts, SSE delta concat, prompt textarea |
| `src/hooks/session-cache-helpers.ts` | Pure `opencode_tab_titles` cache merge/fallback, initial tab hydration, filter/date-group & draft-tab pure helpers | React hooks, daemon HTTP |
| `src/hooks/useSessionTabActions.ts` | Tab close/other/right, 30-item `Ctrl+Shift+T` reopen stack, DnD reorder, `__draft__` open/promote | Daemon `POST/DELETE /session`, `setSessions` |
| `src/hooks/useSessionWindowSync.ts` | `?session=` URL sync (`writeSessionUrl`), tab storage/`beforeunload`, `storage`/`popstate`, PWA `launchQueue`/`BroadcastChannel`/`__ocNavIntent` | `setSessions`, `/api/active-session` polling |
| `src/services/api.ts` (`normalizeSession`, CRUD) | Ingress defaults, canonical 5-workspace filter, directory canonicalize, revert/unrevert HTTP | UI grouping, localStorage archive keys |
| `src/utils/pinning.ts` | Pin ID set, `reorderPinnedSessionIds` move-to-index | Daemon DELETE |
| `src/utils/session-unread.ts` | Human-pending + unread IDs; blue ring trigger | Automated `/RelayAPIVetting` runs |
| `src/utils/archiving.ts` | localStorage archive IDs + custom events | Daemon `DELETE /session` |
| `src/utils/session-workspace.ts` | `resolveSessionProject`, `getProjectAbbreviation`, `formatProjectPill`, activation plan | Map geometry, SSE deltas |
| `src/utils/session-start-hooks.ts` | `runAndInjectSessionStartHooks` (`POST /api/session-start-hooks` → silent V2 `synthetic` inject on new draft materialization) | UI bubbles, daemon `POST /session` |
| `src/components/layout/Sidebar.tsx` | Project chips, pin DnD, rename, archive, Today/Yesterday/Older, unread pulse | Chat timeline, map mutations |
| `src/components/layout/Header.tsx` | Compact tabs; 2-letter badge (`projectBadge.abbreviation`, draft `+`) | Map mutations, prompt send |
| `src/components/chat/SessionRevertDock.tsx` | Rolled-back **user** turns after `session.revert.messageID` | Disk snapshot restore, prompt send |
| `src/components/chat/CopyExportButton.tsx` | Click copy JSON; long-press 500ms desktop export | Git revert |

## Key Invariants

- Companion never reads `opencode.db`, `one-api.db`, or `C:/APIGatewayData`. Sessions persist in the daemon; UI-only sets (archive, pin, unread) live in localStorage. (Why chosen over reading SQLite: AGENTS credential/lock hygiene; file locks crash the daemon.)
- `Ctrl+N` opens `DRAFT_SESSION_ID` (`__draft__`) and does **not** call `POST /session` until the first send. (Why chosen over eager create: abandoned `New session - *` rows with zero tokens polluted the sidebar.)
- An id that is not in the list yet is `pendingSessionPlaceholder` (`pending: true`, empty title). `isPendingSession` is the only check. Do not match a loading title, and do not insert the stand-in into `sessions`. (Why chosen over a title sentinel: a real session can be named `正在加载会话…`, and a list insert would let rename or archive hit a row the daemon does not have.)
- `index.html` is the only `/api/active-session` poller (200ms, plus `focus` / `visibilitychange` / `pageshow`). It writes `window.__ocNavIntent` and dispatches `switch-session`. It does not touch history. `selectSession` is the only tab and `?session=` writer (`replaceState`). The hook replays `__ocNavIntent` once on mount. (Why chosen over a second 1200ms poll plus `pushState`: two writers raced on the same URL.)
- `canonicalizeDirectory` accepts only the four project roots (jail or Windows) and rewrites them to `/home/developer/projects/<Name>` before `POST /session?directory=`. Any other path throws. Sidebar filters to `CANONICAL_PROJECTS` (`APISpace`, `ObsidianDev`, `ObsidianNote`, `AISpace`). (Why chosen over raw host paths: daemon worktrees are Linux paths inside the jail; aliases otherwise duplicate the same repo.)
- Project identity for chrome is `resolveSessionProject` (id / associatedIds / worktree / canonical fallback). Tabs render `getProjectAbbreviation(name)` (PascalCase / acronym / kebab / snake / leaf folder → two letters: `ObsidianNote`→`ON`, `ObsidianDev`→`OD`, `APISpace`→`AS`, `AISpace`→`AI`). Search rows render `formatProjectPill(name)` → `[APISpace]` with the project's `colorClass` border (blue for APISpace). Do not hard-code `AS`/`AP` in Header. (Why chosen over hand-written icon maps: new worktrees get a badge without a code change.)
- Unpromoted Side Question isolation: `isUnpromotedSideQuestionSession` hides forked/shadow Side Questions (`metadata.sideQuestion === true`, `[Side Question]` prefix, or `knownSideQuestionSessionIds`) across `useSessions` (`refresh`, in-flight fork SSE guard, `session.updated`), `Sidebar`, `FloatingSearchModal`, and `FloatingSessionBoardModal` until `Promote to Conversation` flips `metadata.sideQuestion = false`.
- Swarm worker isolation: `isSwarmWorkerSession` (`metadata.swarmRole === 'worker'`, non-coordinator `metadata.swarmMember`, or `[Swarm:` title prefix) excludes Swarm worker sessions from `Sidebar`, `FloatingSearchModal`, and `FloatingSessionBoardModal` while keeping raw session events available for `RightSidePanel` worker inspection.

## Numbered Data Flow

1. Mount: `useSessions.refresh` → `GET /project` + `GET /session?limit=N` (`session-pages.ts` grows `N` from 500 by 500 until a short page; the daemon ignores `offset`) → `normalizeSession` / `normalizeProject` → `deduplicateAndFilterProjects`.
2. `sanitizeSessionTitle` trims; whitespace-only (`' '`, `\t`, `\u00a0`) becomes `'Untitled Session'`. Sidebar display fallback is localized `'未命名会话'` / `'Untitled session'`.
3. URL `?session=<id>` wins; else first non-abandoned session becomes the active tab.
4. SSE `session.created` / `updated` / `deleted` upsert or drop rows and repair `openTabIds`.
5. `startDraftSession` sets active id to `__draft__`, drops `?session`, skips backend create. First prompt (PromptController) calls `createNewSession`, swaps the draft tab id in place, writes `?session=<newId>`, runs `runAndInjectSessionStartHooks` (`POST /api/session-start-hooks` → host `.agents/hooks.json` `SessionStart` → silent V2 `synthetic` injection with `resume: false` only when non-empty), then `sendPrompt` with the same text **and** attachments. Image-only is a valid first send. Part construction is `buildPromptParts` (StreamingChat / PromptController), not a text-only body.
6. Pin: `togglePinSessionId` writes `opencode_pinned_sessions` and emits `opencode_pinned_sessions_updated`. Sidebar HTML5 DnD uses MIME `application/x-opencode-pinned-id`; drop calls `reorderPinnedSessionIds(fromId, toId)` (move-to-index; no-op if unknown/same; **preserves hidden archived IDs** in the full storage array).
7. Unread: human send → `markHumanInitiated` (`sessionStorage`). On idle/`handleSessionCompletion`, if human-pending, `markSessionUnread` (`localStorage`) and pulse `bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.8)]`. Viewing clears via `markSessionRead`. Automated AI runs do not mark unread.
8. Revert: `POST /session/{id}/revert` (or `/api/session/{id}/revert/stage` when `files: false`) stores `session.revert.messageID`. Dock lists user messages after that boundary. Restore latest → `POST /unrevert`; restore older → revert to that message.
9. Export: `api.getAllMessagesRaw` → click copies clipboard; pointer-down 500ms → `POST /api/export-session` `{ filename, content }` (Desktop via `serve.mjs`; blob download fallback).
10. Archive: write `opencode_archived_sessions` and emit `opencode_archived_sessions_updated`. Row leaves `groupedSessions`, stays in `archivedSessions`. Delete is a separate daemon `DELETE`.
11. Agent: `POST /api/session/{id}/agent` with canonical names from `resolveAgentName` (`Atlas - Plan Executor`, `Prometheus - Plan Builder`, `Sisyphus - ultraworker`).
12. Tab badge: `resolveSessionProject(session, projects)` → `abbreviation` (draft tab is `+`, unknown falls back to `OP`). Map/search list pills use the same resolver then `formatProjectPill`.

## Side-effects API

| Method | Signature | Side-Effects |
| :--- | :--- | :--- |
| `sanitizeSessionTitle` | `(rawTitle: unknown, defaultFallback = 'Untitled Session') => string` | Pure |
| `normalizeSession` | `(raw: any) => Session` | Pure; `...raw` extra="allow" |
| `canonicalizeDirectory` | `(dir?: string) => string \| undefined` | Pure |
| `api.getProjects` | `() => Promise<Project[]>` | `GET /project`; canonical five (+ optional `global`) |
| `api.getSessions` | `(directory?: string) => Promise<Session[]>` | Grows `GET /session?limit=N` until a short page; sort `time.updated` desc |
| `api.createSession` | `(params?: { title?, agent?, directory?, model?, permission? }) => Promise<Session>` | `POST /session?directory=`; may `POST /api/session/{id}/agent` |
| `api.forkSession` | `(sessionID, opts?: { messageID?, directory? }) => Promise<Session>` | `POST /session/{id}/fork?directory=`; clones history `< messageID` |
| `api.seedPromotedMessage` | `(sessionID, input, opts?) => Promise<void>` | `POST /session/{id}/message` with `noReply: true`; clears message cache |
| `api.updateSession` | `(id, { title?, directory?, metadata? }) => Promise<Session>` | `PATCH /session/{id}` (persists Side Question parent/anchor & promote state) |
| `api.deleteSession` | `(id) => Promise<void>` | `DELETE /session/{id}`; hook also `closeTab` |
| `api.switchSessionAgent` | `(sessionID, agentName) => Promise<void>` | `POST /api/session/{id}/agent` |
| `api.switchSessionModel` | `(sessionID, model) => Promise<void>` | `POST /api/session/{id}/model` |
| `api.revertSession` | `(id, messageID, opts?: RevertSessionOptions) => Promise<Session>` | `POST /revert` or v2 `/revert/stage`; sets `session.revert` |
| `api.unrevertSession` | `(id) => Promise<Session>` | `POST /unrevert` |
| `api.getAllMessagesRaw` | `(sessionID) => Promise<string>` | `GET /session/{id}/message` unnormalized JSON string |
| `useSessions.startDraftSession` | `() => void` | Sets `__draft__`; no HTTP |
| `useSessions.createNewSession` | `same as api.createSession` | Inserts row, replaces draft tab, `history.replaceState` |
| `reorderPinnedSessionIds` | `(fromId, toId, storage?) => string[]` | Rewrites `opencode_pinned_sessions` |
| `handleSessionCompletion` | `(sessionId, storage?, sessionStorage?) => boolean` | May mark unread |
| `archiveSessionId` | `(id) => { archivedIds }` | Writes `opencode_archived_sessions` |
| `resolveSessionProject` | `(session, projects) => SessionProjectBadge` | Pure; `{ id, name, colorClass, abbreviation }` |
| `pendingSessionPlaceholder` | `(sessionId, projectID?) => Session` | Pure; `pending: true`; not stored |
| `isPendingSession` | `(session) => boolean` | Pure; `pending === true` only |
| `getProjectAbbreviation` | `(name?: string) => string` | Pure; 2-letter (`ON`/`OD`/`AS`/`AI`/`NS`); empty → `--` |
| `formatProjectPill` | `(name: string) => string` | Pure; `[APISpace]`; already-bracketed passthrough |

`RevertSessionOptions`: `{ partID?: string; files?: boolean }`. `files: false` prefers conversation-only stage.

## Actionable Recipes

<adding_session_field_recipe>
1. Extend `Session` in `src/types/opencode.ts`.
2. Map the field inside `normalizeSession` with a safe default (`extra="allow"` spread remains).
3. If it is UI-only, persist via a dedicated localStorage util — do not invent a daemon PATCH.
4. Add a unit test next to the util; do not assert against live SQLite.
</adding_session_field_recipe>

<adding_canonical_workspace_recipe>
1. Append one `CanonicalProjectMeta` to `CANONICAL_PROJECTS` in `src/services/api.ts` (name, `defaultWorktree`, `defaultColor`, `fallbackId`).
2. Keep `fallbackId` stable; it is the merge key when the daemon returns duplicate worktrees.
3. Verify `matchCanonicalWorkspace` + `deduplicateAndFilterProjects` still collapse Windows and jail paths to one chip.
4. Do **not** add a hand-written 2-letter map. `getProjectAbbreviation` already splits PascalCase, 2-letter acronyms (`AI`+`Space`→`AI`), kebab/snake, and leaf folders. Add a unit in `session-workspace.test.ts` if the name is an odd case.
</adding_canonical_workspace_recipe>

## User Protection Zones

<!-- BEGIN USER-SPECIFIED -->
- Lazy draft: `Ctrl+N` must not create a daemon session until the user sends. Instant `POST /session` is a regression.
- Dual-mode desktop handoff lives on `api.openInDesktop`: try `POST /tui/select-session` first; fallback `opencode://session?id=` only when TUI is down.
- Revert dock restores **user** turns only; do not list assistant/tool rows as restore targets.
- Tab/search project marks come from `session-workspace.ts`. Do not hard-code `AS`/`AP`/`ON` in Header or search JSX. Pills stay `[Name]` with the resolver `colorClass` border.
<!-- END USER-SPECIFIED -->
