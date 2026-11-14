# Revert journal — implementation awaiting activation

## Ownership and flow

The shared byte store, mount mapping, journal and apply primitives live in `C:/AICore/opencode-jail/revert-core/`. The recorder adapter lives there in `recorder.mjs`; its protected plugin entry still needs Host installation. Default storage is `C:/AIRevertData/store`, outside project Git repositories.

The recorder persists before-images before a tool executes and post-images afterwards. The Host service (`host-revert.mjs`, mounted through `handleHostApi`) computes preview plans from journals, checks plan identity before apply, stores redo backups before mutation, and records per-file outcomes. Browser requests select session/time ranges, never restoration paths or bytes. Writes preserve existing hardlinks; creation rollback uses Safe Delete.

The Companion previews Host plans and passes the confirmed plan identity to apply. Conversation-only uses `revert/stage` with `files:false`; a failed stage never falls back to a disk-mutating native revert. Host redo uses durable ledger ordering and explicit scope.

## Verification and current limits

This is not yet an activated or fully accepted delivery. Windows `npm test`, `npm run build`, recorder installation, service restart and disposable-file UI acceptance remain required. Old snapshots and legacy client modules remain during migration; retired Host rollback endpoints return typed 410 responses. Automatic Git checkpoints retain their existing path validation and are independent of journal restore.

Resume verification: Host-service fixtures now use the platform temp directory, with an explicit fixture-only capability that HTTP/default service construction cannot enable. Network failures and malformed responses are typed; a lost apply response offers recovery without assuming the files stayed unchanged. The modal's file recovery action leaves the conversation boundary intact. The focused Linux TypeScript loader used for additional API checks is disposable under `/tmp/opencode`, not a replacement for the required npm scripts.

Shell parsing captures path candidates but cannot see script-internal writes; every shell call is marked potentially uncovered. Pending calls, protected paths, unsupported files and missing blobs are explicit failures. There is no promise of complete arbitrary-process coverage or zero bugs.

GC currently protects all journal/ledger references and only collects old orphan blobs while the recorder is inactive. The 14-day/4-GiB retention policy is not fully implemented; exceeding it is reported rather than deleting recovery data. Hardlink alias authorization, external-writer races, interrupted-write recovery UX and complete frontend error localization still require hardening.

## Activation

Host must install the default-only recorder entry, run core/hook tests, reload the daemon from outside the served session, run Windows Companion tests/build, restart the Host server and test disposable existing/new files in Desktop, AISpace and ObsidianNote. Verify byte hashes, Safe Delete, conflicts, redo, child-session aggregation and conversation-only independence.
