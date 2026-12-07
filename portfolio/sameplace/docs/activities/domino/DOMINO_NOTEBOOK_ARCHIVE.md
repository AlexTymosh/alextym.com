# Domino notebook archive (DOM01, PR #363)

## Purpose

Remove the former 220-entry per-match journal limit without increasing the size of the active state indefinitely or introducing reads of historical records on ordinary gameplay. The original rules and settlement formulas are unchanged. This is a private candidate: no production catalogue activation, provider configuration, Firestore rules, frontend, media, or legacy Preferans changes.

## State and archive layout

- `journal_offset` is the number of already archived rows. The stable ledger ID is `journal_offset + len(journal) + 1`; all rows are append-only. The old 220 bound remains only as a defensive in-memory tail guard, not a limit on total history. Each successful ActivityHost transition can archive a prefix before writing state.
- A full storage page contains 32 rows. Usually the transition at 48 live rows archives 32 and leaves 16, so ordinary steady-state tail has at most 47 rows. Under outer JSON byte pressure a page is archived earlier, retaining at least the latest row and the undo checkpoint. A single page is bounded to 192 KiB of encoded JSON and at most 8,192 nodes; it remains far below the provider's document cap. Existing 256 KiB state cap and journal byte reserve remain defense-in-depth. IDs use the JSON safe-integer range. Total history remains subject to finite provider storage, application/session limits, and quotas, not an artificial 220-entry stop.
- `activity_notebook_<activity_id>_<zero_based_offset>` stores `{schema_version, activity_id, offset, size, rows_json}` in the existing server-only namespace. A deterministic document key and absent-document check prevent overwriting old pages. `activity_notebook_reversal_<activity_id>_<target_entry_id>` is an immutable marker for an archived correction reversal. `notebook_archived` on the activity metadata is the committed prefix length. No query, scan, collection listener, or client access is added.
- Trusted module transition emits optional `notebook_pages`; ActivityHost stages them with the same buffered unit of work as state, metadata, retirement, result and request receipt. Pages must be consecutive, complete, and have exact stable row IDs. An error or retry cannot commit an orphan page, partial score or duplicate acknowledged command. No separate transaction, background worker, database or infrastructure dependency.
- The module remains pure. The optional internal `CommandContext.archived_notebook_entry` is supplied only by the host, never by the client. Only explicit correction reversal can resolve an older entry. The host checks the archive page and archived reversal marker; the engine checks the recent tail for a previous reversal, the target type and exact compensating delta. When a reversal row itself is archived, its marker is staged in the same transaction. Round undo retains its latest checkpoint and appends a compensating entry; archival does not truncate or change scores.
- Earlier private candidate state without `journal_offset` decodes with a zero prefix. No production migration is proposed because Domino is not enabled in the production registry. A saved candidate state already at its previous capacity boundary is not evidence of a supported production migration; this package assumes new test matches or valid prior snapshots that can still perform an allowed transition. Never edit a stored state document at an unchanged revision. Do not delete pages separately from their corresponding retained activity.

## Projection contract for DOM02

`view.notebook` remains the eight most recent authorized rows; `notebook_count` is the total count, `notebook_archived_count` is the prefix size. `journal_limit` is `null` (no match-level 220-row cap); `journal_can_start_round` remains a defensive capacity indicator, not a result condition. The UI must not infer a winner from this flag. Existing exact-revision notebook API accepts `notebook_offset` and `notebook_revision`, returns eight rows with `exact`, `offset`, `total`, `next_offset`, `rows`. Use `next_offset`, not a separate client-computed archive key. Crossing a storage-page boundary is transparent. Refresh on stale revision, not polling. Missing/corrupt pages fail closed; no silently incomplete history. Spectators do not acquire notebook access. Existing player, game-master, child membership, ACL, current projection/revision checks are preserved. No raw state or stock data enters an archive row.

## Operation budget

| Event | Additional document reads | Additional document writes |
| --- | ---: | ---: |
| Ordinary gameplay or projection without compaction | 0 | 0 |
| Archive one page of 32 score rows | 1 (absent check) | 1 |
| Archive a correction-reversal row | 1 (marker absent check) | 1 marker |
| Explicit reversal of an archived adjustment | 2 (page, marker) | 0 immediately; ordinary existing state write |
| Explicit notebook page in live tail | 0 | 0 |
| Explicit notebook page touching archived rows | 1–2 | 0 |

These are additional archive operations at the Store adapter on a healthy single attempt, not billing guarantees or end-to-end read totals. Transaction retries can repeat reads. For 225 automatic round entries with no corrections, six complete storage pages are normally written, leaving 33 active rows. All score operations retain the prior state/metadata/receipt contract. Smaller snapshots reduce serialized bytes, not the per-document billing unit. No read of full history on a turn or WebSocket projection.

## Validation and remaining gates

The isolated pure-domain suite passed 87 cases, including 225 complete sequential deals with actual legal actions and 311 journal rows with maximum-length non-BMP reasons. Added tests cover archived-reference validation, undo at an archive boundary and specific section 18 vectors. Five archive-port tests and an adapter/archive smoke (231 rows, exact projection and old correction reversal) also passed in an isolated harness with extracted Store/JSON behavior. These are not full ActivityHost checks. The exact PR-head anchors were verified through the GitHub connector. The full checkout cannot be cloned from this execution environment (DNS); full ActivityHost, template/consent, archive pagination, regression, Ruff, `task ci`, Firestore Emulator and production acceptance must be checked locally. The earlier HEAD `f8663b404382ebb91ef942d8513c6e04874ecf1a` had green GitHub CI before these changes; it does not validate this package. The independent test-only registration and DOM02/DOM03 gates remain in force. Scope includes archive and additional verification, not a new presentation, bots, or a general migration of historic Preferans notebooks.
