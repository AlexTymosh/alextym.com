# SP-MUSIC M12 — Classic player and persistent personal queue

Owner-approved classic player reference (2026-12-14). No retro artwork changes.

- Classic player uses scoped CSS, SVG staff marker, native keyboard/pointer range with the existing epoch/revision fence, and fixed-scale spectrum segments. The drawer header remains the existing accessible action group, visually integrated into the player. Search follows the scroll region in DOM order. Status uses the track area. No invented bitrate or codec metadata.
- Repeat all is the default for a new location controller; explicit off/one modes remain authoritative.
- Optional `queueIds` in the existing schema-1 account-bound IndexedDB record persists explicit sharing selections across location changes, visits and reloads. Legacy records without selections are accepted; no implicit publication of private files. Existing full-library consent remains valid. Explicit revocation clears remembered publication selections, not the library. Account-key boundary, file permissions, local metadata-only publication and current location authority remain intact. Existing queue/catalogue limits (200/500) are unchanged. Removing a shared room row is room-local, not a permanent personal-library delete.
- Deleting one library reference is immediate; one revision-fenced undo is available for up to ten seconds, including cassette and personal-queue membership. A subsequent edit or conflicting cross-tab revision invalidates the old undo. Delete all requires confirmation and atomically empties references/cassette entries, not source files. Empty cassette names remain.
- Local account/device only; browser fallback files may require relink after reload. Previously transient queue selections cannot be reconstructed without evidence. Select existing library references once if necessary.

## Gates

Full locked Ruff, pytest, repo language/boundary checks, frontend lint/typecheck, model, Chromium and ASGI/WebRTC acceptance. Verify real room re-entry, account separation, revocation, 10-second undo expiry, clear-all confirmation and visual comparison to owner reference before merge. No hosted deployment or production acceptance claimed.
