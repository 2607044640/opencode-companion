# PromptController

Composer: rich inline editor (`ComposerEditor` with Antigravity-style inline `@[Quote]` chips), Enter send / Shift+Enter newline, `/` and `@` popover, image paste/upload, drag-drop, project dropdown, Todo button, next-send agent/model.

## Scope Boundaries

| Component | Responsible For | MUST NOT Contain |
| :--- | :--- | :--- |
| `src/components/chat/PromptInput.tsx` | Composer wiring, IME shield, `/` & `@` popover, slash-command dispatch, send/abort bar | Timeline history, SSE merge, `MessagePartInput` assembly, modal portals |
| `src/components/chat/ComposerEditor.tsx` | `contentEditable` inline editor, Antigravity-style inline `@[Quote]` chips (`❝`), atomic Backspace/Delete, canonical Copy/Cut, plain-text paste guard, saved caret selection, canonical offset sync | Wire serialization, provider/model fetch |
| `src/components/chat/UserPromptText.tsx` | Sent user-bubble inline clickable `@[Quote]` chips (`❝`), canonical Copy preservation, and `[Here, user inserted pN text]` buttons | Draft persistence, composer DOM sync |
| `src/utils/quote-composer.ts` | Pure inline quote segmenting, Markdown-cleaned chip preview, orphan quote detection, tag pruning, and unified `contentEditable` DOM serialization + offset math | React state, DOM mutation |
| `src/utils/remark-cjk-emphasis.ts` | Parser-level `micromark` CJK emphasis (`*`/`**`/`***`) & strikethrough (`~~`) plugin (`COMPANION_REMARK_PLUGINS`), zero `\u200B`/space injection so copy stays verbatim | React state, DOM mutation |
| `src/components/chat/usePromptAttachments.ts` | Composer attachment state, `processingImageCount`, clipboard paste/copy-restore, file picker, drag-drop, quote listener & chip removal | Wire serialization (`buildPromptParts`) |
| `src/components/chat/usePromptDraftPersistence.ts` | Session-switch draft flush/restore, 5s/1s autosave, unload flush | Model/provider HTTP loading |
| `src/components/chat/usePromptMetadata.ts` | Agent/provider/command/skill loading, SSE/backend-switch reload, effective model reconciliation | Textarea editing, attachment preview |
| `src/components/chat/PromptAttachmentBar.tsx` | Attachment strip (image thumbnails, `PastedSnippetCard`, orphan `QuoteCard` fallback) + Lightbox/Pasted/Quote inspection modals | FileReader, clipboard events |
| `src/components/chat/PromptSelectors.tsx` | Agent & searchable Model dropdowns + body-portaled `ManageModelsModal` | Draft persistence timers |
| `src/utils/prompt-attachments.ts` | Canonical `PromptAttachment` ID/kind normalization (`createImageAttachment`, `normalizePromptAttachments`) and `Message → { text, attachments }` extraction (`extractUserMessageDraft`, shared by `draft.ts` and `copied-user-input.ts`) | React state, DOM events |
| `src/hooks/usePromptQueue.ts` | Session-isolated queue state, level-triggered auto-drain, paragraph-boundary smooth preemption, pause latch | Direct DOM rendering, textarea focus |
| `src/utils/message-queue.ts` | Pure queue state machine (`shouldEnqueueSubmission`, `canAutoDrainQueue`, `isParagraphBoundaryEvent`, persistence) | React state, fetch calls |
| `src/components/chat/QueuedMessagesList.tsx` | Queued items UI, `waiting_boundary` status badge, edit/delete actions, confirmation modal | Wire protocol assembly, direct HTTP |
| `src/utils/prompt-parts.ts` | `buildPromptParts` (wire), `buildOptimisticMessage`, `reconcileHistoryWithOptimistic` | FileReader, send button lock |
| `PromptPopover.tsx` | Command / agent / file list, keyboard highlight | File search HTTP (`api.findFiles` stays in PromptInput) |
| `ProjectDropdown.tsx` | Canonical project pick, new-project / settings modals | Session create HTTP |
| `TodoButton.tsx` + `todo-state.ts` | Hidden-by-default checklist popover from `todos` prop | `GET /todo` (hook owns fetch) |
| `drag-drop.ts` | Image vs `@file` split, mention insertion | Upload HTTP |
| `ManageModelsModal.tsx` | Curated visibility (`model-filter.ts`) | Relay balance fetch (RelayGateway) |

## Key Invariants

- PromptInput is the **next prompt target**, labeled as such. Historical bubbles use StreamingChat attribution. Sync defaults from `activeSession.agent` / `activeSession.model` on session switch only. (Why chosen over binding the dropdown to history: users otherwise think the widget rewrites the past.)
- Defaults: agent `Atlas - Plan Executor`, model `{ providerID: 'obsidian', modelID: 'grok-4.6' }`. `resolveAgentName` maps short aliases (`atlas`, `sisyphus`, `prometheus`) to daemon names before POST.
- Images (`image/*` or image extensions) become `PromptAttachment` thumbnails. Other files insert `@filename` mentions via `formatFileMentions`. (Why chosen over treating every drop as a file part: daemon file parts are multimodal URLs; non-images are path context.)
- Concurrent paste/drop uses `processingImageCount` (not a boolean). `isProcessingImage = processingImageCount > 0`. Each `FileReader` increments on start and decrements on load or error. Send stays disabled until the count is 0. (Why chosen over a boolean lock: overlapping readers cleared the flag when the first file finished and the second data URL was dropped.)
- PromptInput does not build daemon parts. Parent `sendPrompt` and `api.sendPrompt` both call `buildPromptParts`. File parts are `{ type: 'file', mime, filename, url }` with `url` a `data:image/...;base64,...` URL. Image-only send (empty text, attachments present) is valid. (Why chosen over assembling parts in the textarea: the first-send / `__draft__` path used to omit file parts.)
- **Queue Submission Gate (FIFO)**: `shouldEnqueueSubmission(isBusy, queueCount)` enforces that any message submitted while the model is working OR when items are already queued is enqueued into FIFO order instead of directly sent, preventing priority inversion.
- **Level-Triggered Auto-Drain**: `canAutoDrainQueue` auto-pops the head queued prompt as soon as `!isBusy && runKnown && statusType === 'idle' && !isPaused && queue.length > 0`. Avoids fragile edge-triggered counter races.
- **Paragraph-Boundary Fast Send**: Clicking "Send Now" (paper plane) does NOT execute a hard abort mid-step. Instead, it marks the queued prompt as `waiting_boundary` and listens via `isParagraphBoundaryEvent` for tool completion, reasoning end, or step-finish before cleanly triggering the next turn. Maintains 1, 2, 3 dispatch order.
- **Pause Latch**: Any turn ending in error or user Stop latches `isPaused = true`. Auto-drain is paused until user clicks "Send Now" or submits a new message.
- **Side Question Non-Edit & Promotion**:
  - When `prefs.antigravitySidePanelMode` is **off**, unpromoted Side Questions (`/btw`) render in `SideQuestionCard` above `PromptInput` as `[Side Question]` shadow sessions with mutating permissions/tools denied (`SIDE_QUESTION_PERMISSION_RULES`, `SIDE_QUESTION_DISABLED_TOOLS`) and `promoteSideQuestionFlow`.
  - When `prefs.antigravitySidePanelMode` is **on** (`Ctrl+Shift+B` toggles `RightSidePanel`), Side Questions fork natively from parent history (`api.forkSession` + `build` agent, full tools enabled) with `metadata: { sideQuestion: true, parentSessionId, parentTitle, anchorMessageId, anchorMessagePreview }`, inject Antigravity soft-constraint system notice (`buildAntigravitySideQuestionSystemPrompt`) stating results do not auto-write back to Main, scope multi-tabs per parent conversation (`side-panel-tabs.ts`) with Overview reopen and highlight-text `Ask /btw`, support UI handoff back to Main (`formatSideQuestionSendToMainDraft` / `noReply` `formatSideQuestionInjectToMainContext`), and promote in-place via `promoteSideQuestionInPlaceFlow`.
  - Dual-pane UI isolation: `ChatTimeline` (`isActivePane`, container-scoped `[data-message-id]` query), `PromptInput` (`paneScope` filtering `companion:quote-selection`), `SelectionCopyFeedback`, and `MessageBubble` (`side_msg_` prefix) prevent DOM/keyboard collision between Main and Right Side Panel.

## Numbered Data Flow

1. Mount: `GET /agent`, `GET /config/providers`, `GET /command`. Apply session agent/model if real (not draft).
2. Textarea autogrows. `/` at token start opens `popoverMode: 'commands'` from `GET /command`. `@` opens `'context'` (agents + `GET /find/file?query=`). Arrow/enter select; outside pointerdown closes menus.
3. Paste image or `<input type=file>` → `processImageFile` (data URL). Each file bumps `processingImageCount`. Drop: `hasFilePayload` → `categorizeDroppedFiles` → thumbnails and/or `@` mentions at caret.
4. Enter sends (`sendMessage` shortcut); Shift+Enter newline (`newLine`). Busy session: square button → `onAbort`. While `isProcessingImage`, Enter and the send button no-op.
5. `onSend(text, { agent, model, attachments })` → parent. If active id is `__draft__`, parent `createNewSession` then `sendPrompt` with the same attachments (text-only and image-only both count). PromptInput does **not** call `createSession`.
6. `api.sendPrompt` calls `buildPromptParts`, durably `POST /api/session/{id}/agent`, then `POST /session/{id}/prompt_async` with `{ parts, agent?, model? }`. Data-URL file parts also fire non-blocking `POST /api/materialize-attachment` (StreamingChat). Prompt success does not wait on disk writes.
7. Directory context: `ProjectDropdown` selection is passed into `createSession({ directory })` after `canonicalizeDirectory` (SessionManagement).
8. Revert restore: parent `extractDraftFromMessage` → `setDraftInjection` → textarea focus at end. `DraftInjection` applies only when `timestamp` changes (`lastInjectedTimestamp`).

## Side-effects API

| Method | Signature | Side-Effects |
| :--- | :--- | :--- |
| `PromptInput.onSend` | `(text, { agent?, model?, attachments? }) => void` | Parent HTTP; clears local text/attachments after send |
| `PromptInput.onAbort` | `() => void` | Parent `abortSession` |
| `api.getAgents` | `() => Promise<AgentInfo[]>` | `GET /agent` |
| `api.getProviders` | `() => Promise<ProviderInfo[]>` | `GET /config/providers` |
| `api.getCommands` | `() => Promise<CommandItem[]>` | `GET /command` |
| `api.findFiles` | `(query, directory?) => Promise<string[]>` | `GET /find/file?query=` |
| `api.switchSessionAgent` | `(sessionID, agentName) => Promise<void>` | `POST /api/session/{id}/agent` |
| `categorizeDroppedFiles` | `(files) => { imageFiles, otherFiles }` | Pure |
| `formatFileMentions` | `(files, currentText, cursor?) => { newText, newCursorPosition }` | Pure |
| `extractUserMessageDraft` | `(Message?, options?) => ExtractedUserMessageDraft` | Pure SSOT parser for images, `p1..pN` snippets, and `@[Quote]` blocks (backing `extractDraftFromMessage` and `copied-user-input.ts`) |
| `normalizePromptAttachments` | `(PromptAttachment[]?, options?) => PromptAttachment[]` | Pure; guarantees distinct non-empty IDs so React keys and `×` removal never collide |
| `extractDraftFromMessage` | `(Message) => { text, attachments }` | Pure (delegates to `extractUserMessageDraft`) |
| `buildPromptParts` | `(input: string \| MessagePartInput[], attachments?) => MessagePartInput[]` | Pure. Files first, then trimmed text. Empty text + no files still emits one text part. Existing part arrays dedupe file URLs. |
| `getTodoStats` | `(todos) => TodoStats` | Pure; button remains closed |
| `extractSideQuestionAnchor` | `(messages?) => SideQuestionAnchor` | Pure; extracts origin user prompt snippet + branch tail ID |
| `resolveForkCutoffMessageId` | `(parentMessages, branchTailId?, anchorId?) => string \| undefined` | Pure; maps inclusive branch tail to daemon strictly-before `fork` cutoff |
| `isPromotedSideQuestionSeed` | `(msg?) => boolean` | Pure; prevents `maybeSendGoOn` from auto-resending `noReply: true` promoted Q&A seeds |
| `promoteSideQuestionFlow` | `(target, opts, deps) => Promise<Session>` | Forks parent (or falls back only on empty `[]`), unlocks `build` + model, seeds Q&A |
| `useSideQuestion.promoteSideQuestion` | `(itemId?, directory?) => Promise<Session \| null>` | Runs `promoteSideQuestionFlow` and cleans up shadow session |
| `useRightSidePanel` | `(params) => RightSidePanelApi` | Manages Antigravity multi-tab Side Question forks, Overview reopen, rename, delete, and in-place promote |
| `buildAntigravitySideQuestionSystemPrompt` | `(ctx) => string` | Pure; builds Antigravity soft-constraint instruction + isolation notice |
| `promoteSideQuestionInPlaceFlow` | `(target, deps) => Promise<Session>` | Unmarks Side Question metadata & title in place to promote into main lists |
| `RightSidePanel` | `React component` | Multi-tab resizable dock with `Started from "..." Show`, `Promote`, `Send to Main`, and Overview |

`DraftInjection`: `{ text, attachments?, timestamp: number, focus?: boolean }`.

## Actionable Recipes

<adding_slash_command_recipe>
Commands are daemon-defined (`GET /command`). Do not hardcode a command table in PromptInput. If the popover item shape changes, update `PopoverItem` and the select handler that inserts `/{name}`.
</adding_slash_command_recipe>

<adding_attachment_kind_recipe>
1. If it is bytes the model should see, add a `PromptAttachment` (`mime` + data URL). Do not hand-build `MessagePartInput` in PromptInput; extend `buildPromptParts`.
2. If it is a path mention, extend `drag-drop.ts` and keep it in the textarea text.
3. Optimistic timeline parts are `buildOptimisticMessage` (`isOptimistic: true`). History reload goes through `reconcileHistoryWithOptimistic` (StreamingChat).
</adding_attachment_kind_recipe>

## User Protection Zones

<!-- BEGIN USER-SPECIFIED -->
- Todo popover default-hidden. Do not auto-open on `todo.updated`.
- Agent/model widgets are the next-send target, never a rewrite of historical `MessageInfo`.
- First send from `__draft__` must create the daemon session in the parent; PromptInput does not call `createSession` itself. That first send must forward attachments; image-only is a valid prompt.
- Do not replace `processingImageCount` with a boolean. A boolean drops the second in-flight image.
<!-- END USER-SPECIFIED -->
