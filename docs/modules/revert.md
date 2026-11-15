# Revert journal — active production architecture

## Ownership and flow

The shared byte store, mount mapping, journal, plan and apply primitives live in `C:/AICore/opencode-jail/revert-core/`. The live daemon plugin (`C:/AICore/opencode-jail/plugins/revert-recorder.js`, default-only export) imports `recorder.mjs` and replaces the legacy `revert-snapshot.js` plugin. Default storage is `C:/AIRevertData/store`, outside project Git repositories.

The recorder persists before-images before a tool executes and post-images afterwards (closing any unclosed pending entries on `session.idle`, `session.error`, `session.deleted`, or `dispose` without interfering with concurrent parallel tool calls). It dynamically resolves WSL `/proc/mounts` 9p `drvfs` mounts so all writable host workspaces and drives (`C:\`, `D:\`, Desktop, AISpace, APISpace, ObsidianNote, etc.) are covered without static allowlists. Shell heuristic path extraction excludes input redirection (`<`, `<<`), device/proc/sys paths, URLs, and non-writable/unmapped read-only references while preserving `shell-uncovered` warnings.

The Host service (`host-revert.mjs`, mounted through `handleHostApi`) computes preview plans from journals, checks plan identity atomically inside a per-store serial queue before apply, stores redo backups before mutation, and records per-file outcomes in `ledger/`. Browser requests select session/time ranges, never restoration paths or bytes. Writes preserve existing hardlinks in place (`O_RDWR`); creation rollback uses `safe_delete_agent.py`.

The Companion (`ChatTimeline.tsx`, `useChatRevert.ts`, `ConfirmUndoModal.tsx`, `App.tsx`, `useChatStream.ts`, `revert-api.ts`) previews Host plans and passes the confirmed `planId` directly to `applyRevertPlan`. Pure conversation or read-only turns with no journal entries gracefully treat the preview as a no-op file plan (`planId: 'noop'`) so conversation rollback and restore never fail. Conflict controls in `ConfirmUndoModal.tsx` appear only when conflicts or unrestorable items exist, alongside localized action/reason labels. Conversation-only uses `revert/stage` with `files:false`; retired legacy rollback endpoints (`/api/git-revert`, `/api/external-file-rollback`) return typed 410 responses.

## Limits and retention

Shell parsing captures path candidates but cannot see script-internal writes; every shell call is marked potentially uncovered (`shell-uncovered`). Protected paths, >32MiB or non-regular explicit write targets, missing blobs, and modified pending calls are reported explicitly rather than guessed. GC protects all journal and ledger references and defers orphan deletion while the recorder heartbeat is active.
