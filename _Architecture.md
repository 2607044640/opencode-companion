# OpenCode Web Companion — Architecture

Windows-host dashboard for the OpenCode daemon at `http://127.0.0.1:5001`. Presentation only (REST + SSE). Execution stays in WSL2 `opencode-jail`. Load exactly one module; do not concatenate this tree into one prompt.

Public usage + run commands: `README.md`. This file is the lean architecture router (plugin-doc Modular Router). Hierarchy is **one level**: this file → `docs/modules/<subsystem>.md`. Nested routers are forbidden.

## Global Invariants

At most three. System-wide. Modules reference these; they do not restate them.

<!-- BEGIN USER-SPECIFIED -->
- **Host Sandbox Isolation**: Companion lives on the host (`opencode-companion/`). NEVER place the frontend inside WSL2 `opencode-jail`.
- **Dual-Mode Desktop Navigation**: `POST /tui/select-session` first; `opencode://session?id=` only when TUI is unresponsive.
- **Zero Credential Exposure**: Talk only to the unauthenticated loopback daemon on `127.0.0.1:5001`. Never store or log raw API tokens in frontend source.
<!-- END USER-SPECIFIED -->

## Progressive Router

| Subsystem | Doc | Owns | Do not put here |
| :--- | :--- | :--- | :--- |
| SessionManagement | `docs/modules/session-management.md` | List/tabs, `__draft__`, pin DnD, unread, archive, revert dock, JSON export, `normalizeSession`, 2-letter project badges | SSE deltas, prompt composer, map geometry |
| DialogueBlueprint | `docs/modules/dialogue-blueprint.md` | React Flow canvas, Dagre LR, laser, lazy connect, pin-break, multi-token search, quick right-click menu, `blueprint-action-helpers`, undo vs SSE | Daemon `/session` writes, prompt send |
| StreamingChat | `docs/modules/streaming-chat.md` | `/global/event`, optimistic swap, `<think>`, worked summary, floating/drawer diffs, hunk folding | Textarea, map persist |
| PromptController | `docs/modules/prompt-controller.md` | Autogrow composer, `/` `@`, paste, image-count lock, next-send agent/model | Timeline merge, historical badges, wire part assembly |
| LayoutModes | `docs/modules/layout-modes.md` | Sidebar/tabs, Ctrl+K / Ctrl+F, F11 zen, shortcuts, 2s countdown | REST normalize, Bézier math |
| RelayGateway | `docs/modules/relay-gateway.md` | Model picker, relay hub, `:3000` billing view, loopback bind | New API channel provisioning |
| FeatureFlags | `docs/modules/plugin-system.md` | `UserPreferences` visibility toggles. **No** `src/plugins/` tree in this repo | Invented plugin registry APIs |

## When to load

| Trigger | Module |
| :--- | :--- |
| Draft, pin DnD, unread ring, revert dock, export, canonical workspaces, 2-letter tab badges (`ON`/`OD`/`AS`/`AI`) | SessionManagement |
| Laser, lazy connect, pin-break, Dagre `Alt+R`, canvas search, quick right-click menu, undo vs SSE | DialogueBlueprint |
| SSE fuse, optimistic `usr_` swap, `prompt-parts.ts` reconcile, `<think>`, floating diffs, hunk `+N more lines` | StreamingChat |
| Enter send, `/` `@`, image paste, multi-image lock, next-send agent | PromptController |
| Sidebar, Ctrl+K vs Ctrl+F, F11 zen, 2s countdown | LayoutModes |
| Relay keys, `:3000` quota, loopback bind | RelayGateway |
| Preference toggles / “add a plugin” | FeatureFlags (honest: no registry) |

## Bind & Source Map

```text
[Edge 127.0.0.1:5173] --REST/SSE--> [daemon 127.0.0.1:5001]
                 \--POST /tui/select-session--> [OpenCode Desktop]
                 \--quota view--> [New API 127.0.0.1:3000]   (RelayGateway only)
```

- `src/services/api.ts` — REST facade + caching (`src/services/daemon-transport.ts` owns V2-first HTTP transport, dynamic `/opencode-proxy` base URL, mode negotiation, and auth headers; `src/services/api-normalizers.ts` owns pure `extra="allow"` payload normalization and error extraction, both re-exported by `api.ts`). Every daemon payload crosses here before React state.
- `daemon-proxy.mjs` / `host-router.mjs` — shared loopback-only reverse proxy (rejects HTML SPA fallback on SSE with 410, 15s keepalive, tears down SSE clients on backend mode switch, SSRF & CORS guards, async TTL-cached `/api/relays/presets`, atomic `/api/map`) consumed identically by both `serve.mjs` and `vite.config.ts`.
- `host-api.mjs` — security path boundary, git checkpoint, and `/api/*` router (`host-routing-config.mjs` owns routing/profile SSOT I/O; `host-file-reader.mjs` owns `/api/file-content` workspace resolution; `host-revert.mjs` owns dual-mode file revert; `host-session-hooks.mjs` owns `/api/session-start-hooks` generic `.agents/hooks.json` `SessionStart` execution).
- `backend-mode.mjs` / `opencode-updater.mjs` — Windows (`:5002`) and WSL (`:5001`) share a SQLite database. Startup reconciliation probes live daemons first (adopting healthy `:5002` instead of killing it) and broadcasts mode changes to tear down stale SSE proxy streams. The WSL updater only runs in Linux mode; its check/install/rollback and backend switching are mutually exclusive, including manual updates.
- `src/services/sse.ts` — single `RealtimeHub` (`fetch` + `ReadableStream` SSE parser with 25s `: heartbeat` / `: proxy-keepalive` liveness watchdog, 410/HTML V2 auto-negotiation, Web Locks + BroadcastChannel leader lease, and reconnect reconciliation events).
- `src/hooks/useSessions.ts` / `useChatStream.ts` — session list vs transcript (`src/hooks/chat-turn-machine.ts` owns pure turn-phase FSM, deferred-idle capture, and 5s fast desync probe policy; `src/hooks/chat-stream-sync.ts` owns reconnect/fast-probe/stall/retry async helpers).
- `src/hooks/usePromptQueue.ts` / `src/utils/message-queue.ts` — session prompt queue state machine, level-triggered auto-drain, paragraph-boundary smooth preemption, pause latch.
- `src/hooks/useGlobalShortcuts.ts` / `useScheduledTasksRunner.ts` — decoupled global shortcuts and background scheduled task runner.
- `src/hooks/useSessionPresence.ts` / `useSessionHistoryNav.ts` / `useAppModals.ts` / `useSidePanelActions.ts` — extracted `App.tsx` hooks for global unread/busy presence, 50-step session history navigation, modal/toast coordination, and SideQuestion/Swarm/RightSidePanel handoffs; `src/components/layout/AppModalHost.tsx` renders all top-level floating modals and dialogs.
- `src/utils/prompt-parts.ts` — `buildPromptParts`, `buildOptimisticMessage`, `reconcileHistoryWithOptimistic`. Single part builder for UI and `prompt_async`.
- `src/utils/prompt-attachments.ts` — `createImageAttachment`, `normalizePromptAttachments`, `extractUserMessageDraft`. Single SSOT for attachment IDs and `Message → { text, attachments }` restoration (shared by `draft.ts` and `copied-user-input.ts`).
- `src/utils/session-workspace.ts` — project resolve, `formatProjectPill` (`[APISpace]`), `getProjectAbbreviation` (`AS`/`ON`/`OD`/`AI`/`NS`), and deduped session list mutations (`dedupeSessionsById`, `upsertSessionFront`, `applySessionUpdate`, `patchSessionInList`).
- `src/components/{chat,layout,map,search,settings,diff}/` — UI stores named in the table above. `map/canvas/session-search.ts`, `HighlightedText.tsx`, `blueprint-action-helpers.ts` belong to DialogueBlueprint. Diff drawer chrome is StreamingChat.
- `serve.mjs` — host static + `/api/map`, `/api/export-session`, `/api/proxy/relay-quota`, `/api/materialize-attachment`. Bind `127.0.0.1`. Materialize writes sanitized basenames under `/home/workdir/attachments` and `APISpace/attachments` (also `image.png`). Non-blocking; not the daemon prompt contract. `focusInstalledApp` debounce is 200ms and prefers `launch_pwa.pyw` (focus an existing OpenCode5173 window, then spawn). `index.html` publishes `/api/active-session` onto `switch-session` only.


Skill (JIT, not this tree): `OpenCodeCompanionDev`. Daemon/jail: `OpenCodeBackendOps`. Channel provision on `:3000`: `GatewayAPIManager`.

Do not inline module recipes, API tables, or 3-layer XML here. Recurring agent failures → patch the owning module, not this file.
