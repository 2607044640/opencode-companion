# LayoutModes

Chrome: sidebar, session tabs, floating search (`Ctrl+K`), find-in-page (`Ctrl+F`), zen (`F11`), configurable shortcuts, 2-second destructive countdown, collapsible Todo banner.

Live sidebar width is `w-64 sm:w-[260px]` on `Sidebar.tsx` (`<aside>`). There is **no** `w-fit min-w-[120px] max-w-[176px]` class in this tree.

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
| :--- | :--- | :--- |
| `src/App.tsx` | Layout shell, Wave 1 non-blocking first-send, revert dock, global shortcut & pane wiring | Geometry engines, REST normalize |
| `src/hooks/useSessionPresence.ts` | Global unread/busy SSE + polling presence, window focus read-marking, and title badge sync | DOM rendering |
| `src/hooks/useSessionHistoryNav.ts` | 50-step session back/forward navigation stack and `opencode-history-back`/`forward` listeners | DOM rendering |
| `src/hooks/useAppModals.ts` | Top-level modal open/close flags, SessionBoard mutual exclusion, map locate helpers, and toast bus | DOM rendering |
| `src/hooks/useSidePanelActions.ts` | Side-panel, SideQuestion, and Swarm handoff callbacks plus pane-scoped tab shortcuts | DOM rendering |
| `src/hooks/useGlobalShortcuts.ts` | Global keydown dispatch, Zen mode fullscreen sync, IME guard, and shortcut registry subscription | DOM rendering, raw mouse listener plumbing |
| `src/hooks/global-shortcut-helpers.ts` | Quote-selection dispatch, pin/archive i18n toasts, timeline zoom chords, and mouse side-button/Alt+click history navigation listeners | React state |
| `src/hooks/useSideQuestion.ts` | Per-session Side Question shadow-session lifecycle, SSE streaming, and promote-to-conversation flow | LocalStorage serialization, model self-heal rules |
| `src/hooks/side-question-storage.ts` | Side Question localStorage load/save sanitization and retired-model self-heal resolution | React hooks, SSE |
| `src/components/layout/AppModalHost.tsx` | Global floating modal, permission/backend dialog, diff drawer, and toast host with domain-grouped props | Session/stream fetching |
| `src/components/layout/Sidebar.tsx` | Project/session accordion, filtering/sorting memos, diagnostics telemetry | Prompt send, SSE delta |
| `src/components/layout/SidebarCollapsedRail.tsx` | Collapsed 48px sidebar icon rail + compact bottom status popovers | Session tree state |
| `src/components/layout/SidebarTopBar.tsx` | Expanded sidebar top icon bar, runtime mode toggle, compact search trigger | Session list filtering |
| `src/components/layout/SidebarPinnedSection.tsx` | Draggable pinned sessions list + `Ctrl+1..0` shortcut hint badges | Non-pinned project folders |
| `src/components/layout/SidebarSessionRow.tsx` | Reusable session row with running/unread indicators, inline rename, quick actions | Accordion state |
| `src/components/layout/SidebarContextMenu.tsx` | Viewport-safe right-click session menu (pin/unread/archive/rename/map/export/copy/delete) | Session list layout |
| `src/components/layout/useSidebarCollections.ts` | LocalStorage-synced pinned, archived, and view-option collections hook for `Sidebar.tsx` | DOM rendering |
| `src/components/layout/Header.tsx` | Compact tabs, token chip, desktop deep-link, map trigger | `POST /session` |
| `src/utils/tab-navigation.ts` | Close/other/right, next/prev tab, index jump | Persistence |
| `src/components/search/FloatingSearchModal.tsx` | A1 85vw×85vh `<ModalPortal>` shell + search input bar coordinating extracted search siblings | Map mutations |
| `src/components/search/useFloatingSearch.ts` | Ctrl+K query, 3 search modes, IME shield, filter state, keyboard navigation & lossless keystroke redirect | DOM rendering |
| `src/components/search/useSearchMessageIndex.ts` | Background IndexedDB + concurrent daemon message indexer with cancellation/stale-corpus guards | DOM rendering |
| `src/components/search/session-title-search.ts` | Pure title/ID/project/directory/agent relevance scorer + fallback project badge helpers | React state / DOM |
| `src/components/search/SearchToolbarMenus.tsx` | Search mode switcher pill and `...` status/project/swarm filter popovers with outside-click cleanup | Message indexing |
| `src/components/search/SearchResultRows.tsx` | Title/ID/message hit rows, `HighlightedText` snippets, unread blue dot vs `AntigravityRunningIndicator`, pin/archive actions | Search state / keyboard listeners |
| `src/utils/find-in-page.ts` + `FindInPageBar.tsx` | In-timeline query (case/word/regex), scroll to hit | Cross-session search (that is Ctrl+K) |
| `src/utils/shortcuts.ts` | Defaults, localStorage merge, match/double-tap, overlay/editable guards | Feature logic |
| `CountdownConfirmDialog.tsx` | Mandatory countdown lock (default 2s) | Business mutations (caller does the work) |
| `SettingsModal.tsx` | Tabbed settings host, shortcut editor, theme, archived list | Relay HTTP internals (RelayGateway) |
| `TimelineQuickJump.tsx` | Left-side timeline navigation rail, dot anchors, dynamic thumb, hover preview card | REST / SSE logic |
| `quick-jump.ts` | Jump target selection (`findJumpTargetIndex`), geometry calculations, prompt truncation & envelope stripping | DOM rendering |
| `TodoBanner.tsx` | Expand/collapse/dismiss checklist overlay | `GET /todo` |
| `SwarmSidePanelView.tsx` + `RightSidePanel.tsx` | Embedded Right Side Panel shell (resize splitter, active-pane focus, Overview/Chat/Swarm router, `ChatTimeline`/`PromptInput` hosting), global browser-grade tabs (`GLOBAL_RIGHT_PANEL_BUCKET`, `CURRENT_GLOBAL_TABS_VERSION = 2`), `[Swarm]` tab (`Overview \| Board \| Members \| Graph`), `openExternalSessionTab` worker inspection + Main-chat jumps + `Promote to Conversation`, and `PromptInput.tsx` non-occluded `Swarm` + `Subagent` composer pills | Occluded top-right Edge PWA caption-button controls or daemon SQLite access |
| `src/components/chat/SidePanelTabStrip.tsx` | WCO two-row/single-row tab strip, draggable tab reorder, inline rename, `[Swarm]` pill, maximize toggle (`Ctrl+Shift+M`), and `TabContextMenu` | Resize splitter, chat timeline |
| `src/components/chat/SidePanelThreadHeader.tsx` | Active side-thread header bar, "To Main" quote/silent-inject menu, Promote/Delete buttons, and Side-Question/Swarm origin jump bars | Tab strip, message streaming |
| `src/components/chat/SidePanelOverview.tsx` | IME-safe `/btw` new side-question composer (with draft anchor prefill) and searchable `OverviewThreadGroup` thread cards | Active chat timeline, WCO inset |

## Key Invariants

- Global shortcuts no-op when `isEditableTarget` (input/textarea/contenteditable) or `hasActiveOverlay` (`[role=dialog]`, `[data-floating-modal]`, …) unless the shortcut belongs to that overlay. (Why chosen over always-on chords: Ctrl+F inside search must not also spawn find-in-page.)
- **Pane-scoped Tab Shortcuts & Side-Panel Focus (`useGlobalShortcuts.ts`, `RightSidePanel.tsx`, `side-panel-tabs.ts`, `App.tsx`)**: Opening or clicking the right side panel focuses `activePane === 'side'` (moving DOM focus into `[data-right-side-panel="true"]` with top accent highlight), while clicking `<Sidebar />` or any left main pane control restores `activePane === 'main'`. When focused on `'side'`, `Ctrl+W` runs stepped close via `resolveSidePanelCtrlWAction` (closes active tab; lands on `[Swarm]` if present without collapsing panel; hides panel on `[Swarm]`/`Overview`), `Ctrl+Shift+T` reopens closed right tabs LIFO, and `Ctrl+Tab`/`Ctrl+Shift+Tab` stay strictly scoped to the right panel. `Ctrl+Shift+M` (`maximizeSidePanel`) toggles right-panel maximize/restore without colliding with `Ctrl+M` Blueprint Map.
- **Pinned Conversation Quick-Switch (`Ctrl+1..0`, `pinning.ts`, `Sidebar.tsx`, `useGlobalShortcuts.ts`)**: `Ctrl+1..9` and `Ctrl+0` (slot 10) globally switch to or open the 1st–10th visible pinned conversation (`getVisiblePinnedSessions` / `resolveVisiblePinnedIds`), replacing top-tab index jumping (`Ctrl+Tab` / `Ctrl+Shift+Tab` cycle header/side tabs). Holding `Ctrl` while the left sidebar is open reveals matching `Ctrl+1`..`Ctrl+0` pill badges on the pinned list (`formatPinnedShortcutLabel`).
- `Ctrl+K` is session/message search. `Ctrl+F` is find-in-current-timeline. Do not merge them.
- Zen (`F11`, Esc to leave) hides sidebar + header and flips `isZenMode`. Do not treat native browser fullscreen as a substitute without also flipping that flag. (Why chosen over fullscreen-only: layout chrome would remain.)
- **Left-side Dialogue Navigation Rail (`TimelineQuickJump`)**: Antigravity-style conversation navigation rail docked to the left of the chat timeline. Light-colored circular dots represent each user dialogue turn. Viewport thumb scales dynamically with dialogue depth (`computeViewportThumb`). Hovering a dot reveals a dark floating preview card with turn number, timestamp, and human prompt (length <= 200 displayed fully; length > 200 sliced to front 150 + " ... " + tail 50; `stripDispatchEnvelope` strips host dispatch headers). `ResizeObserver` monitors both the container and its content child (`firstElementChild`) to synchronize tick geometry upon folding/collapsing.
- **Center Dialogue Toggle via Mouse Side Button (`center-dialogue-finder.ts`)**:
  - Mouse upper side button (button 4 / forward) dynamically detects the dialogue candidate closest to the vertical center line of the visible container viewport.
  - Automatically dispatches `opencode-toggle-dialogue` to expand or collapse that specific dialogue with a subtle highlight pulse animation, prioritizing collapsible dialogue candidates.
  - Mouse lower side button (button 3 / back) is intercepted to prevent accidental browser history back navigation.
- **Dialogue & Pin Shortcuts (`useGlobalShortcuts.ts`)**:
  - `Ctrl+Shift+P`: Pin / unpin current conversation, replacing default browser print dialog.
  - `Ctrl+Shift+O`: Expand all dialogues in the current conversation.
  - `Ctrl+Shift+C`: Collapse all dialogues in the current conversation.
- **Companion Diagnostics & Log Position (`Sidebar.tsx`)**:
  - Visual status dots (ambient session dot, WSL daemon connection dot, loopback shield) are permanently removed from the user interface to preserve a minimalist Antigravity desktop aesthetic.
  - Diagnostic telemetry is logged to the browser console with prefix `[Companion:Diagnostics]` and attached to `window.__ocCompanionDiagnostics` for AI/agent inspection.
  - Diagnostics schema: `{ timestamp, daemon: { state, attempt }, session: { status, runKnown }, loopback: '127.0.0.1 (hardened isolated loopback)' }`.
- **Unread Blue Dot & In-Progress Running Indicator (`FloatingSearchModal.tsx`, `Sidebar.tsx`, `TabContextMenu.tsx`)**:
  - Blue Dot strictly represents UNREAD sessions (`session-unread.ts`). No fake blue dots on active/opened sessions.
  - Right-click context menu (in sidebar sessions and top header tabs) features `Mark Unread` / `Mark as Read` (`toggleSessionUnread`), allowing manual marking.
  - In `FloatingSearchModal` (Ctrl+K), unread sessions render a clean solid blue dot `●` beside the pinned icon `📌` and timestamp, matching Antigravity layout.
  - Collapsed left sidebar rail renders a subtle pulse blue dot on the search/sessions button when any unread sessions exist.
  - Antigravity-style in-progress running indicator (`AntigravityRunningIndicator`): a 2x2 animated dot matrix that pulses with staggered clockwise chase cycles beside the timestamp when a session is actively generating/busy.

## Numbered Data Flow

1. App reads `opencode_sidebar_open` and `getShortcuts()`.
2. Keydown: `matchesShortcut` / `createDoubleTapTracker.check` → toggle sidebar, new draft, tabs, search, find, map, settings, zen, close/reopen tab.
3. `Ctrl+K` mounts `FloatingSearchModal` (`data-floating-modal`). IME composition is shielded; first printable key redirects into the query box. Hits show `formatProjectPill` (`[APISpace]`) plus `HighlightedText` on title/snippet. Select hit → `selectSession` (+ optional `targetMessageId` for ChatTimeline scroll animation).
4. `Ctrl+F` sets `isFindOpen`; `findMatchesInMessages` scans text (and reasoning) parts; bar cycles hits with scroll-into-view.
5. Tab close uses `calculateCloseTabState`; recently closed stack (max 30, skip draft) powers `Ctrl+Shift+T`. Header tabs stay compact; overflow via context menu (`TabContextMenu.tsx`).
6. Zen: hide `Sidebar` + `Header`; floating exit chip; prompt docks bottom-center. Esc / F11 leaves.
7. Todo: `TodoBanner` starts collapsed; X sets `isDismissed` for the mount; `TodoButton` stays closed unless the user opens it.
8. Settings save writes shortcuts and broadcasts. Reset: `CountdownConfirmDialog` (`countdownSeconds = 2`) → `resetShortcuts()` → remove storage key → event with `DEFAULT_SHORTCUTS`.

## Side-effects API

| Method | Signature | Side-Effects |
| :--- | :--- | :--- |
| `getShortcuts` | `() => ShortcutsMap` | Reads `opencode_companion_shortcuts`; fills missing keys from `DEFAULT_SHORTCUTS` |
| `saveShortcuts` | `(map) => void` | Writes storage; `CustomEvent('shortcuts-updated')` |
| `resetShortcuts` | `() => ShortcutsMap` | Removes key; broadcasts defaults |
| `matchesShortcut` | `(e, ShortcutItem?) => boolean` | Pure; Ctrl ≡ Meta |
| `isEditableTarget` | `(EventTarget \| null) => boolean` | Pure |
| `hasActiveOverlay` | `(Document?) => boolean` | DOM query |
| `createDoubleTapTracker` | `() => { check, reset }` | Closure timestamps (350ms) |
| `findMatchesInMessages` | `(messages, query, FindOptions?) => FindMatch[]` | Pure; invalid regex → `[]` |
| `calculateCloseTabState` | `(tabs, active, target) => { nextTabs, nextActiveId }` | Pure |
| `CountdownConfirmDialog` | `{ isOpen, countdownSeconds=2, onConfirm, onClose, isDestructive? }` | Disables confirm until timer hits 0 |

Default chords (`DEFAULT_SHORTCUTS`): `Ctrl+B` sidebar, `Ctrl+Shift+B` right side panel, `Ctrl+Shift+M` maximize/restore side panel, `Ctrl+Shift+G` swarm board, `Ctrl+N` new, `Ctrl+Tab` / `Ctrl+Shift+Tab` tabs, `Ctrl+W` close, `Ctrl+Shift+T` reopen, `Ctrl+K` search, `Ctrl+F` find, `Ctrl+M` map, `Ctrl+,` settings, `F11` zen, map: `Ctrl+Z/Y`, `F`, `C`, `Ctrl+A`, `Home`, `Alt+R`. Double-tap ↑/↓ (`kind: 'double-press'`) jumps timeline top/bottom; single tap is prev/next dialogue.

## Actionable Recipes

<adding_shortcut_recipe>
1. Add a key to `ShortcutsMap` + `DEFAULT_SHORTCUTS` in `src/utils/shortcuts.ts` (`category: 'general' \| 'map'`).
2. Handle it in `App.tsx` (global) or map hotkeys (`blueprint-hotkeys.ts`). Honor editable/overlay guards.
3. Settings editor picks up the map automatically; group it under All / Global & Chat / Blueprint Map.
4. Destructive actions must use `CountdownConfirmDialog`, not `window.confirm`.
</adding_shortcut_recipe>

<adding_overlay_recipe>
1. Mark the root with `role="dialog"` or `data-floating-modal` so `hasActiveOverlay` is true.
2. Keep A1 search geometry `85vw × 85vh` with IME composition guards if the overlay has a text field.
</adding_overlay_recipe>

## User Protection Zones

<!-- BEGIN USER-SPECIFIED -->
- 2-second countdown lock on shortcut reset and other destructive settings. Do not remove the timer.
- Windows IME shield on floating search: composition must not fire navigation.
- Ctrl+K (session search) and Ctrl+F (find in page) stay distinct.
- Zen is an application layout mode, not "just F11 fullscreen".
<!-- END USER-SPECIFIED -->
