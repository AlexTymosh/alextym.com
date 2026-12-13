# M08 — SamePlace Music / Winamp-inspired interface

Implementation base: `fe7c8aee2dc4874b9f5fefd0720b15f8be3113f8` (merged M07 / PR 408).

## Design and boundaries

- Room toolbar: icon-only music control, local mute and volume using existing AudioPreferences. No shared request for local volume.
- Fixed right glass drawer, compact transport and scrolling playlist; no changes to game/table sizing or media ownership. Closing the drawer hides presentation, not playback or library lifetime.
- Winamp layout: elapsed/remaining timer, real frequency spectrum of the personal music track, title, volume, one revision-fenced seek on release, transport/shuffle/repeat/settings. Radio is LIVE; no fake spectrum and no equalizer processing. Hardware skins remain selectable in Appearance.
- The two tab bars share one browsing state. Browsing and searching are local. Selecting a row from All plays the full shared queue; selecting an owner row selects that owner's current queue subset. Empty participant tabs remain present. A different tab is played by explicit Play or track selection. Radio selection starts an approved station atomically.
- Shared queue is location-local and bounded to 200. All eligible controllers can reorder any row; only the owner or a fresh authorized moderator may remove it. One-shot Play Next overrides even repeat-one/shuffle; selecting another owner's track as next changes playback to the All sequence when it advances. Manual previous or a new explicit selection cancels the pending override. No private library auto-exposure beyond existing explicit consent.
- UI data and command/audio authority are separate. Same catalogue revision changes retain confirmed display DOM while writes are blocked pending fresh state. Unknown catalogue changes redact old metadata (same layout and placeholder rows) rather than exposing withdrawn titles; new authoritative projection replaces the placeholders. Actual scope loss clears display. Existing media scope, consent, generation, epoch and revision fences remain authoritative.
- Settings: separate library, sound and appearance tabs; no equalizer. Moderation is in room media settings, behind room permission. Legacy non-queue compatibility UI remains available for older servers.
- Radio station availability is controlled by the durable admin directory (`radio_directory_v1`), not newly required Render variables. The directory is not changed by this package. Browser stream errors show a local diagnostic; retry is explicit. Radio URLs/rights and actual external playback must be checked in the hosted browser. External CORS is not bypassed and radio is not proxied through the backend.

## Acceptance gates

1. Ruff (project-wide), full SamePlace backend pytest, existing CI frontend contract commands, project-local ESLint, host lint/typecheck, raw Cyrillic and architecture checks.
2. Existing IndexedDB, library, drawer, shared player and visual tests. New `music-winamp-model.test.mjs`, `music-winamp-ui.ru.mjs`: synchronized tabs, empty owner, search, transport, context actions, ownership, real spectrum, DnD, retained same-catalogue DOM and scroll, redaction, local volume, settings, mobile geometry.
3. `shared-music-acceptance.mjs --visual-continuity`: existing 9 scenarios; `--shared-queue`: 7 scenarios including solo decoded stereo/monitor, late listener, continuing after departure, cross-owner ordering and permissions, next override, admin directory. Local synthetic accounts/store and loopback real audio/WebRTC, not hosted production, TURN or live external station acceptance.
4. Visual comparison against approved design in desktop/mobile and existing room/game scenes. Check Radio ROKS in a real signed-in browser after admin enable; collect Network/MediaError if unavailable. Test with at least two physical devices. No claim of hosted/long-soak success until evidence exists.

Eight logical commits belong to one coordinated PR. The complete staged tree must pass all checks before committing; intermediate commits are review units, not independently deployable releases. No automatic push or production mutation.
