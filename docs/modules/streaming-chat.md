# StreamingChat

Realtime transcript: SSE `/global/event`, optimistic user bubble, delta concatenation, session error fuse, thinking/`<think>` accordion, worked summary, unified diffs, GFM markdown tables.

There is **no** `UnifiedDiffView.tsx`. Hunk rendering is `src/components/diff/DiffViewer.tsx` fed by `parseUnifiedHunks` + `collapseUnchangedLines` in `tool-diff.ts`. Drawer chrome is `DiffSidebarDrawer.tsx` (`prefs.floatingDiffView` default true → centered overlay; false → right sidebar).

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
| :--- | :--- | :--- |
| `src/services/sse.ts` | Single `EventSource` to `/global/event`, reconnect 2s→10s, typed `on*` helpers | React state, REST prompt POST |
| `src/hooks/useChatStream.ts` | History load, optimistic send, delta/part merge, status, auto-recovery state machine, revert/unrevert | Textarea, map, shortcut registry, part-array assembly |
| `src/hooks/empty-idle-fuse.ts` | `classifyEmptyIdleFuse`, `decideEmptyTurnAutoRetry`, `partHasVisibleContent` (pending empty tool check), fatal error gating | Direct HTTP |
| `src/hooks/go-on-fuse.ts` | `decideGoOn`, silence threshold (`GO_ON_SILENCE_MS = 90s`), mid-turn auto-recovery activity classification | UI rendering |
| `src/components/chat/TimelineQuickJump.tsx` | Left-side dialogue navigation rail (dots, viewport thumb, drag/click scroll, hover preview card) | Backend message mutation |
| `src/utils/text-slice.ts` | Pure UTF-16 surrogate-safe slicing (`safeSliceFront`, `safeSliceTail`) and `stripDispatchEnvelope` | React hooks, DOM |
| `src/components/chat/quick-jump.ts` | `findJumpTargetIndex`, `computeDialogueTicks`, `computeViewportThumb`, `formatUserPromptPreview` (re-exports `safeSliceFront`/`safeSliceTail`/`stripDispatchEnvelope` from `text-slice.ts`) | React hooks |
| `src/utils/timeline-grouping.ts` | Contiguous assistant turn fusion, completed empty assistant turn pruning (SSOT alignment) | Direct DOM rendering, fetch calls |
| `src/utils/prompt-parts.ts` | `buildPromptParts`, `buildOptimisticMessage`, `reconcileHistoryWithOptimistic` | FileReader, HTTP |
| `src/components/chat/ChatTimeline.tsx` | Timeline orchestration, message grouping, error/recovery banners, find-in-page/quick-jump/modal hosting | `sendPrompt` HTTP |
| `src/components/chat/useTimelineNavigation.ts` | Scroll tracking, auto-scroll latch, quick-jump, Ctrl+Wheel zoom, center-dialogue toggle, and resize observers | Message CRUD, revert preview HTTP |
| `src/components/chat/useTimelineRevertFlow.ts` | Revert preview loading, confirm-undo modal flow, draft injection, and file recovery callbacks | Scroll / DOM layout |
| `src/components/chat/TimelineEmptyWorkspace.tsx` | `GeneratingBubble`, transcript `TimelineLoadingState`, and empty/draft workspace picker UI | Session mutation, scroll observers |
| `MessageBubble.tsx` | Assistant turn orchestration, agent/model header, half-line collapsible Markdown response, footer actions, file/lightbox modals (re-exports `getAgentBadge`, `createMarkdownComponents`, link/time helpers) | Prompt target dropdown (next-send, not author) |
| `src/components/chat/MarkdownRenderers.tsx` | `createMarkdownComponents` (themed tables/headings/code blocks with copy/file/session/Swarm links), `getAgentBadge`, `formatTokens` | Message state, session CRUD |
| `src/components/chat/UserMessageBubble.tsx` | User message bubble with half-line collapsing, pasted-snippet/quote/`@conversation` pills, image thumbnails, copy/revert footer, and viewer modals | Assistant turn partitioning, daemon writes |
| `src/components/chat/AssistantEmptyStates.tsx` | Empty-shell assistant status cards (`confirming`/`loading`/`thinking`/`interrupted`) and terminal relay error callout | Auto-recovery retries, SSE |
| `src/components/chat/AssistantFallbackParts.tsx` | Fallback ungrouped assistant tool/reasoning/file/inline-`<think>` part rendering (`groupMessageParts`, `parseThinkingFromText`) when `WorkedSummaryCard` is inactive | Session CRUD, prompt send |
| `src/utils/markdown-theme.ts` | Curated Markdown color presets (`Ice Blue (Soft Sky)` default), hex validation, `--md-*` CSS var mapping | React state, HTTP |
| `src/components/settings/ColorThemeModal.tsx` | Floating Live-Preview Markdown `Color Theme` editor modal (opened via `···` `ShortcutMenu`) | Session CRUD, daemon writes |
| `src/utils/worked-summary.ts` | `classifyTool`, `classifyToolError`, `isGuardrailInterception`, `partitionAssistantTurn`, `<think>` split, duration labels, diff line counts | HTTP |
| `src/utils/tool-classifiers.ts` | Single pure SSOT predicates & parsers (`isQuestionTool`, `isSubagentTool`, `isWebSearchTool`, `parseSubagentResult`, `parseWebSearchData`, `extractModelString`) | React state, HTTP |
| `WorkedSummaryCard.tsx` | Collapsed explore/command/thought groups; per-edit cards; amber issue count `⚠ (N)` only for real errors | Session CRUD |
| `src/utils/tool-diff.ts` | `parseUnifiedHunks`, `buildUnifiedDiff` (skip files >20k lines), `collapseUnchangedLines` | Drawer chrome |
| `src/components/diff/DiffViewer.tsx` | Hunk headers, line numbers, `+N more lines` / `+10` fold UI | Prompt send, session CRUD |
| `src/components/diff/DiffSidebarDrawer.tsx` | Floating overlay vs right drawer, turn-mode file accordion, Esc close | Hunk parse |
| `src/components/diff/DiffDrawerContext.tsx` | `payload` / `turnPayload` open state | SSE concat |
| `ToolCard.tsx` / `ToolBatchCard.tsx` / `ReasoningCard.tsx` | Tool I/O, batched tools, collapsible reasoning | Session CRUD |
| `src/services/api.ts` (`normalizeMessage*`) | Defensive ingress (`extra="allow"`) | UI collapsing |

## Key Invariants

- Normalize once at the API/SSE boundary (`normalizeMessageInfo`, `normalizeMessagePart`). Components must not sprinkle `x?.y || ''` as a substitute. (Why chosen over per-widget defaults: daemon omits `model` / `tokens` / `name` across roles.)
- Error fuse: `session.error` immediately sets status `idle` and `error`. Do not wait for a later `session.status`. (Why chosen over waiting for idle: a hung `busy` spinner traps the abort button.)
- Optimistic user id `usr_<ts>` is swapped for the real id on `message.updated` (`pendingOptimisticIdRef`). (Why chosen over appending a second bubble: without the swap, the user message duplicates.)
- Wire parts and the optimistic bubble share `src/utils/prompt-parts.ts`. `useChatStream.sendPrompt` calls `buildOptimisticMessage` then `buildPromptParts`; `api.sendPrompt` calls `buildPromptParts` again (file URLs deduped). Do not assemble `{ type: 'file' }` inline. (Why chosen over two builders: the first send and `__draft__` promotion dropped images when only one path knew about attachments.)
- `loadSessionData` sets messages via `reconcileHistoryWithOptimistic(history, prev)`. Empty history while a local timeline exists keeps `prev`. A user row in history that lacks file parts inherits file parts from the previous optimistic user message. (Why chosen over replacing state with GET: the daemon often returns text before file parts exist, which wiped the thumbnail.)
- `loading`, `messages`, `todos`, `error`, and `loadedSessionId` are written only while `currentSessionIdRef` is still that id. A late GET for session A must not clear session B's spinner. `__draft__` and a null id set `loading` false. The timeline spinner is `messagesLoading || isPendingSession` while the transcript is empty and there is no error. Token or file counts are not a loading signal. (Why chosen over an unconditional `finally`: a fast tab switch left the new session looking idle, and a fetched empty transcript with leftover tokens spun forever.)
- Data-URL file parts trigger `api.materializeAttachment` → `POST /api/materialize-attachment` (`serve.mjs`) without awaiting it before `prompt_async`. Failure is a console warning. (Why chosen over blocking send: disk mirrors are for native file reads, not the daemon contract.)
- **Empty Assistant Turn Pruning (Official OpenCode SSOT)**: If an assistant message completes with 0 parts and carries no backend error (`!info.error`), `timeline-grouping.ts` drops it from the visual timeline, and `MessageBubble.tsx` returns `null`. This prevents phantom empty bubbles and false "未收到模型响应" warning banners on historical turns.
- Unchanged hunk context is folded (`collapseUnchangedLines`: pad 3, minCollapse 4). The fold control is `+N more lines` (expand remaining) plus `+10` head/tail when `count > 10`. `prefs.floatingDiffView !== false` (default on) renders a centered `min(88vw, 1100px)` × `min(86vh, 900px)` dialog; turning the setting off restores the right `w-[min(48vw,720px)]` drawer. (Why chosen over dumping full context: long ctx blocks bury the actual add/del lines.)
- **Auto-Recovery State Machine (`empty-idle-fuse.ts` & `go-on-fuse.ts`)**:
  - Distinguishes empty turn retry (`mode: 'retry'`) vs mid-turn continuation (`mode: 'go_on'`).
  - Completely empty turns (0 tokens emitted, empty response, system abort, or transient 502/504 Bad Gateway attached to an empty shell) automatically trigger clean replay. Before calling `api.deleteMessage`, `api.abortSession(sessionId)` terminates any lingering backend stream so it cannot re-upsert deleted turn messages into SQLite.
  - Interrupted streams with partial text or completed tools trigger automatic `go on`.
  - Max attempt cap: `MAX_AUTO_RECOVERY_ATTEMPTS = 5` per turn; halts with a clear audit error once exhausted to prevent infinite loops.
  - TTFT protection: an assistant shell created `< 15s` ago with no finish/completion/error is shielded from premature empty-turn retry during initial reasoning.
  - `partHasVisibleContent`: empty pending tool shells (`state.status === 'pending'` without input, raw, or output) return `false`, aligning 1:1 with backend `_turn_has_any_output`.
  - Fatal errors (`context_length_exceeded`, `invalid_api_key`, `insufficient_quota`, `repetition_loop`) halt immediately without auto-retry.
  - Cross-workspace status resolution: `api.getSessionStatus(sessionId, directory)` passes the canonical workspace path, preventing non-default workspaces from receiving empty status tables and falsely assuming idle.
- **Timeline Navigation Rail (`TimelineQuickJump.tsx` & `quick-jump.ts`)**:
  - Vertical rail on the left side of the chat timeline displaying light-colored circular dots per dialogue turn and a dynamic viewport thumb.
  - Supports click and pointer-drag scrolling, synchronized with timeline scroll events.
  - Hover preview card shows formatted prompt: <= 200 chars shown in full; > 200 chars truncated with middle omitted, preserving front 150 characters + ` ... ` + tail 50 characters.
  - Host envelope stripping (`stripDispatchEnvelope`): strips `[CALLER=HOST ...]` metadata headers and unwraps `<user_intent>...</user_intent>` tags so the preview card presents pure human prompt text.
  - Dynamic geometry observer: `ResizeObserver` monitors both `container` and `container.firstElementChild` to instantly recalculate tick positions whenever prompt folding or message expansions alter `scrollHeight`.
- **Dialogue Collapsing & Half-Line Cut Algorithm (`half-line-cut.ts`, `MessageBubble.tsx`, `UserMessageBubble.tsx`)**:
  - `useHalfLineClipper` / `calculateHalfLineCutHeight`: Measures visible line geometry using `TreeWalker` and strictly slices the bottom visible line at its horizontal midline (~50% glyph height) for unambiguous visual affordance. Default target lines: line 4 for user prompts (3.5 visible lines), line 5 for AI responses (4.5 visible lines).
  - Default Collapsed Invariant: All collapsible dialogues (both user inputs and model responses) default to collapsed (`autoCollapsePrompt: true`, `autoCollapseResponse: true`). Short messages below the thresholds (`chars <= 150 && lines <= 3`) remain naturally expanded without truncation.
  - Symmetrical Long Strip Buttons: Both human inputs and model responses render a right-side vertical strip button with hover expand/collapse indicator.
  - Pure Text Response Decoupling: Model answers render within the collapsible clipper container whenever `turn.answerParts.length > 0`, independent of whether the turn triggered tool calls (`turn.hasWork`).
- **Dialogue Collapse Cache (`dialogue-collapse-cache.ts`)**:
  - In-memory Map + `sessionStorage` fallback store (`opencode_dialogue_collapse_cache`, max 1000 entries) that temporarily preserves manual user expand/collapse overrides across conversation tab switches (`Ctrl+Tab` / `Ctrl+Shift+Tab`) and component unmount/remount cycles.
  - Un-toggled messages retain their default collapsed state; zero pollution to daemon database.
- **Smart File Resolution & Link Preview (`file-matcher.ts` & `FileViewModal.tsx`)**:
  - Multi-tier fuzzy and canonical file matcher that safely resolves file preview links across POSIX jail paths (`/home/developer/...`), Windows absolute paths (`C:\...`), relative workspace paths, and paths with trailing anchors/line numbers (`#L10-20`, `:15`). Blocks sensitive files (`.env`, `one-api.db`).
- **Pasted Snippet Cards (`pasted-snippets.ts`, `PastedSnippetCard.tsx`, `PastedContentModal.tsx`)**:
  - Identifies long pasted code/text blocks in user inputs and compacts them into Claude Web-style pill badges (`p1`, `p2`) with full-screen inspect modals, keeping prompt streams clean.
- **Markdown Color Theme (`markdown-theme.ts`, `ColorThemeModal.tsx`, `index.css`)**:
  - Live CSS custom properties (`--md-heading`, `--md-bold`, `--md-body`, `--md-highlight`, `--md-code-text`, `--md-code-bg`, `--md-code-border`, `--md-marker`, `--md-link`, `--md-blockquote-border`) on `:root`, defaulting to soft `Ice Blue (Soft Sky)` so headings and inline-code pills (such as `@all`) remain low-glare across main chat, Side Question cards, and Swarm worker panes.
  - Opened from the `···` menu (`ShortcutMenu.tsx`) via `Color Theme`, syncing edits at 0ms latency to both the Live Preview pane and `:root`.

## Numbered Data Flow

1. Session change: if id is `__draft__`, load no messages and subscribe to nothing. Else `GET /session/{id}/message` + `GET /session/{id}/todo`. History is merged with `reconcileHistoryWithOptimistic`, not assigned raw. A draft→real switch that this hook itself started (`transitioningSessionIdRef`) still loads history but does not clear the optimistic row first.
2. Subscribe: `message.part.delta`, `message.part.updated`, `message.updated`, `session.status`, `session.error`, `session.idle`, `todo.updated`. Ignore events whose `sessionID` ≠ active id. One `EventSource` only (`sseManager`).
3. Send: `buildOptimisticMessage` (file parts then trimmed text, `isOptimistic: true`, id `usr_<ts>`), set `busy`, `buildPromptParts`, `api.sendPrompt` → `POST /session/{id}/prompt_async` with `{ parts, agent?, model? }` (204). Image-only (no text) is sent. Each data-URL file part also fires `POST /api/materialize-attachment` (non-blocking).
4. `message.part.delta`: locate `messageID`/`partID`; append `delta` onto `text` or `reasoning`; create placeholder part/message if missing.
5. `message.part.updated`: replace by id, or replace the first optimistic part of the same type.
6. `message.updated`: merge `info` (tokens, finish, agent). If role is user and pending optimistic id is set, rewrite that bubble's id and part `messageID`s in place.
7. `partitionAssistantTurn` splits `<think>...</think>` (unclosed tag allowed) into thought groups; `classifyTool` buckets explore/edit/command/other; edits get `countDiffLines` + `extractEditItem`. Label: `formatWorkedLabel` (`Worked for 32s` / `Working for 4m`).
8. Tool cards flip `state.status` (`pending` → `running` → `completed` | `error`) from full part payloads, not deltas. Diff open: `parseUnifiedHunks` → `DiffViewer` (`collapseUnchangedLines` per hunk). `DiffSidebarDrawer` is a floating dialog when `prefs.floatingDiffView !== false`, else a right sidebar. Turn mode accordion-folds files (`collapsedFiles`); Esc / backdrop click closes.
9. `session.error` or unhandled idle drop → auto-recovery state machine evaluates the turn:
   - If turn output is 0 characters / 0 tools (or empty 502/504): `decideEmptyTurnAutoRetry` triggers `mode: 'retry'` (aborts backend, deletes failed assistant & user messages from SQLite, and re-dispatches).
   - If turn output is partial: `maybeSendGoOn` triggers `mode: 'go_on'` to append continuation.
   - Non-disruptive countdown state (`autoRecoveryState`) is displayed in the timeline footer; attempts exceeding `MAX_AUTO_RECOVERY_ATTEMPTS = 5` lock to terminal error.
   - Repetition loops and fatal credential/quota errors halt immediately.

## Side-effects API

| Method | Signature | Side-Effects |
| :--- | :--- | :--- |
| `sseManager.connect` | `() => void` | Opens `EventSource(http://127.0.0.1:5001/global/event)` |
| `sseManager.on` | `(type, cb) => unsubscribe` | In-memory listener set |
| `sseManager.onPartDelta` | `(cb: (SSEEventMessagePartDelta) => void)` | type `message.part.delta` |
| `useChatStream.sendPrompt` | `(text, { agent?, model?, attachments? }, targetSessionId?) => Promise<void>` | Optimistic row via `buildOptimisticMessage`; `api.sendPrompt`; `busy` |
| `buildPromptParts` | `(input: string \| MessagePartInput[], attachments?) => MessagePartInput[]` | Pure. File parts `{ type, mime, filename, url }` then text. |
| `buildOptimisticMessage` | `({ sessionId, text, attachments?, agent?, model? }) => Message` | Pure. `usr_<ts>` + `isOptimistic` parts |
| `reconcileHistoryWithOptimistic` | `(history, prev) => Message[]` | Pure. Keeps `prev` when history is empty; copies missing file parts onto history user rows |
| `api.materializeAttachment` | `({ filename?, mime?, dataUrl }) => Promise<void>` | `POST /api/materialize-attachment`; swallows errors |
| `api.getSessionStatus` | `(sessionID: string, directory?: string) => Promise<SessionStatusPayload \| null>` | `GET /session/status?directory=...`; returns idle on failure |
| `useChatStream.abort` | `() => Promise<void>` | `POST /abort`; status idle |
| `useChatStream.retry` | `() => Promise<void>` | Aborts backend stream, deletes failed assistant & user messages from SQLite, then replays prompt |
| `useChatStream.revertToMessage` | `(messageId, { mode?: RevertMode, partID? }) => Promise<{ok, error?, session?}>` | Reloads history |
| `api.getMessages` | `(sessionID) => Promise<Message[]>` | `GET /session/{id}/message` |
| `api.sendPrompt` | `(id, string \| MessagePartInput[], { agent?, model?, attachments? })` | `buildPromptParts`; optional `switchSessionAgent`; non-blocking materialize; `POST /prompt_async` |
| `classifyEmptyIdleFuse` | `(input: EmptyIdleFuseInput) => EmptyIdleFuseVerdict` | Pure; categorizes empty response, system abort, or repetition loop |
| `decideEmptyTurnAutoRetry` | `(input: AutoRetryDecisionInput) => AutoRetryDecision` | Pure; validates 0-token turn, attempt cap (< 5), and non-fatal error |
| `formatUserPromptPreview` | `(text?: string \| null) => string` | Pure; <=200 chars full; >200 chars slices front 150 + " ... " + tail 50 |
| `stripDispatchEnvelope` | `(text?: string \| null) => string` | Pure; strips `[CALLER=HOST ...]` and unwraps `<user_intent>` |
| `computeDialogueTicks` | `(container, userElements) => DialogueTick[]` | Pure; derives dialogue dot percentages, snippets, and active states |
| `computeViewportThumb` | `(container, options?) => { topPct, heightPct }` | Pure; maps scroll viewport to dynamic thumb geometry on navigation rail |
| `classifyTool` | `(tool: string) => 'explore' \| 'edit' \| 'command' \| 'other'` | Pure |
| `classifyToolError` | `({ tool, rawPart?, error?, output? }) => ToolErrorClassification` | Pure; separates `[SandboxGuard]`/hook guardrails, non-fatal web/subagent notices (`warning`) from severe errors (`error`) |
| `isGuardrailInterception` | `(text?, secondaryText?) => boolean` | Pure; detects sandbox/hook/policy interception blocks |
| `partitionAssistantTurn` | `(parts, info?, now?) => WorkedTurn` | Pure |
| `formatWorkedLabel` | `(ms, isLive) => string` | Pure |
| `countDiffLines` | `(unified: string) => { additions, deletions }` | Pure |
| `applyMarkdownThemeToDocument` | `(config, doc?, options?) => void` | Sets `--md-*` vars & `data-md-styling` on `documentElement` |
| `normalizeMarkdownThemeConfig` | `(raw?) => MarkdownThemeConfig` | Pure; defaults missing fields to `ice-blue` preset & uppercases hex |
| `parseUnifiedHunks` | `(unified: string) => DiffHunk[]` | Pure; skips `diff --git` / `---` / `+++` preamble |
| `collapseUnchangedLines` | `(lines, { pad=3, minCollapse=4, revealed? }) => DiffViewRow[]` | Pure; `line` vs `collapse` rows |
| `buildUnifiedDiff` | `(filePath, oldStr?, newStr?) => string` | Pure; >20k lines → stub hunk |

`RevertMode`: `both` (files+conversation), `conversation_only` (`files: false` / v2 stage), `code_only` (revert files then `unrevert` to keep messages), `summarize` (`POST /summarize`).

SSE envelope: `{ id, type, properties }` or `{ payload: { type, properties } }`. Delta fields: `sessionID`, `messageID`, `partID`, `field` (`text` \| `reasoning`), `delta`. Reconnect delay starts 2000ms, `* 1.5`, cap 10000ms.

User vs assistant author fields differ: user has `model: { providerID, modelID }`; assistant has top-level `modelID` / `providerID` / `mode`. Normalizer unifies both so historical badges are not the PromptInput target.

## Actionable Recipes

<adding_sse_event_recipe>
1. Add the payload type in `src/types/opencode.ts`.
2. If it needs a helper, add `sseManager.onX` next to the existing typed wrappers.
3. Subscribe inside the `useChatStream` effect and filter `sessionID`.
4. Mutate `messages` / `todos` / `sessionStatus` only. Do not open a second EventSource.
</adding_sse_event_recipe>

<adding_part_type_recipe>
1. Extend `MessagePart` union + `normalizeMessagePart` (keep `...raw`).
2. Render in `MessageBubble` or fold into `partitionAssistantTurn`. GFM stays on the markdown path.
3. Delta handler only concatenates `text` and `reasoning`. New streamed fields need an explicit branch.
</adding_part_type_recipe>

## User Protection Zones

<!-- BEGIN USER-SPECIFIED -->
- Error fuse on `session.error` is mandatory. A `busy` lock after a backend fault is a defect.
- Historical agent/model badges read `info.agent` / `info.mode` / normalized `modelID`. Never substitute the bottom PromptInput selection.
- Optimistic user-message swap (`pendingOptimisticIdRef`) stays. Removing it reintroduces duplicate bubbles.
- File parts on send and on history reload go through `prompt-parts.ts`. Do not POST a text-only body when attachments exist, and do not replace history with a GET that drops in-flight file parts.
- `remark-gfm` tables and `rehype-highlight` fences stay on assistant markdown.
- Diff hunk context folding (`+N more lines` / `+10`) and the floating-vs-drawer pref stay. Do not dump full unchanged context by default.
<!-- END USER-SPECIFIED -->
