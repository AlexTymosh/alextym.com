# Development plan

> Firestore efficiency stabilization candidate: see [standard and release gates](FIRESTORE_EFFICIENCY_STANDARD.md). Full CI and measured six-person acceptance are required before treating the free-tier budget as verified.

The [session ledger](../SESSION_NOTES.md#5-sequential-pr-roadmap-and-logical-commits) is the detailed authoritative implementation sequence: 13 PRs, 60 planned logical commits (SP05.1–SP05.3 stabilization inserted). Do not duplicate or silently diverge from it. SP01 ships registration, disabled entrypoints, locale and activity metadata contracts, freeze guard, build integration and documentation. SP02 builds private rooms, ownership, membership and room-scoped invitation redemption; it must not weaken global Lab policy. SP03 establishes realtime/social features. SP04 adds interiors/music. SP05 adds independent Room Voice & Video and local audio mixer. SP05.1 delivered retro UX and private invitations. SP05.2 replaces opt-in discovery with live grant-backed discovery, adds Company cards, independent profile/notifications, room access and workshop refinement before SP06. SP05.3 improves invitation recovery and full-viewport meeting controls; real two-user access and media remain acceptance gates. SP06 creates activity lifecycle and SDK. SP07 extracts a separate Preferans engine from the pinned tree.  SP08 bots, SP09 approved Domino module, SP10 release gates.

Each candidate is based on the actual latest main, delivered as a ZIP with exact inputs and tests; local CI and merge confirmation are required before the next PR. If a stage grows beyond a reviewable boundary, record the reason and split only at a working checkpoint. No artificial commits, no unrelated refactoring, no production activation, no paid configuration. Preserve all historical notes; keep detailed English documentation current with each change.

## SP05.4 stabilization before SP06

Owner confirmed bilateral room entry and actual two-device audio/video at SP05.3. Apply the agreed Living Memories design and fix UI geometry without rewriting media or permissions. Verify responsive navigation, room presentation names, media consent switches, avatar and full-frame video. Repeat the hosted two-user regression before SDK work; previous roadmap counts are historical.

## SP05.5 — Modern Nostalgia stabilization

Implement the approved contextual navigation, postcard/envelope presentation, scene-relative exit and member access panel. Persist bounded default appearance and presentation layout in the existing scene document, with personal browser-only overrides. Window and Polaroid layouts reuse the existing media controller, not new game seats. Add local FPS and resolution diagnostics. Re-run hosted two-account acceptance before SP06. Future alternative World Map: explicit visibility separate from room admission; no map or live preview outside a joined room in this candidate. Historical roadmap counts below are not authoritative for stabilization iterations.

## User acceptance checkpoints

SP04 merged: room creation, guest access, presence/chat and decor can be exercised locally. SP05: private two-user room/media UAT at `/portfolio/sameplace/rooms`, then `/r/<slug>`; see [MEDIA_OPERATIONS](MEDIA_OPERATIONS.md). A hosted test is conditional on explicit Owner approval, isolated configuration, verified GBP 0 and deployment flags. SP06: validate pause/resume and media lifetime with a test-only activity, no pretend games. SP07: three-person actual Preferans and observers; SP08 bots; SP09 Domino and repeated game switching. SP10: public activation only after all release gates and approval. No media release capacity claimed without real devices/networks. SP05.1: repeat the hosted two-user acceptance using [UX_ACCEPTANCE](UX_ACCEPTANCE.md); only proceed to SP06 after addressing blockers. SP05.2: first prove discovery of an existing granted account that has never opened SamePlace, then complete the two-device checklist. SP05.3: complete invitation acceptance from Locations or denied-room recovery, then two-device audio/video UAT. Planned commits: 4+5+5+5+4+5+5+4+5+6+4+4+4 = 60. ADR 0006 supersedes old ordering.

## SP05.6 stabilization

Introduce first-class room templates with shared slot geometry, compact chat and transient message stack, drawer expansion, local diagnostics HUD and bounded connection errors. Preserve all existing room and media authorization. See ADR 0012 and UX_ACCEPTANCE.

## SP05.7 — Social experience

One candidate PR with template renderer, private Calendar V1, skills/profile, client background segmentation, owner quota and archive controls. See ADR 0013, CALENDAR_PLAN.md and current session handoff; historical PR counts do not include all stabilization iterations. Provision pinned media resources, run CI, verify actual peer video and calendar privacy. No new paid service. Proceed to SP06 only after hosted acceptance.

## Current SP06 work plan (2026-11-29)

SP05.9 merged at `c2017060d6ef3635e924416a614c1f82b3b27cc8`. Historical PR/commit counts and candidate statuses above are not current. SP06 branch `feat/sameplace-activity-host`, one final PR, A0 documentation first; implementation A1–A6 only after Owner instruction. [Start here](SP06_START_HERE.md), [implementation plan](SP06_IMPLEMENTATION_PLAN.md), [progress](SP06_PROGRESS.md). Latest scope includes end-of-game independent actions, observers/newcomers and next-party lobby, independently selectable 2D/3D Table/Immersive modes via minimal tested contracts, and authorized assistant rules/state seam. Actual games/3D/storage/bots outside SP06. Existing media acceptance remains a gate; no claim of resolution. Update durable docs and checkpoint before ending each session; clean only temporary owned artifacts. SP07–SP10 ordering unchanged.

## SP07 — pinned core extraction

See [SP07 progress](SP07_PROGRESS.md) for current checkpoints and exact extraction provenance. SP06 is merged; its specialized release gates remain open. Keep SP07 in one feature branch and one eventual PR, with internal verified checkpoints.

## Current continuation — SP07.1 (2026-11-30)

SP07 PR #333 is in main at `8479b689f64700fa03b7eed40c157b003d9f28b1`. Insert SP07.1 Activity Catalogue & Invitations before SP08. One PR, five logical commit groups. Candidate replaces temporary preview activation with persistent policy, room configuration, licences and targeted lobby invitations. First private three-player/observer acceptance is the SP07.1 checkpoint. SP08 bots and SP09 Domino remain after that gate; SP10 final release. Historical SP06/SP07 candidate text is retained, not current evidence. See SP07_1_CATALOGUE.md.

## SP07.2 - UX and activity reliability (2026-12-01)

SP07.1 PR #334 is merged. Insert SP07.2 before SP08: deployment parity, explicit disabled reasons, private assistant isolation checks, room chat composer, local foreground masks, location cards, notebook, game catalogue and calendar. One candidate PR; no new cloud services or billing. Private three-player and observer acceptance is required before bots and Domino. See [acceptance](SP07_2_ACCEPTANCE.md).

## SP07.3 - Activity spaces and original table restoration

Owner-approved correction before SP08. Separate invitation/admission from rule configuration, retain the existing Activity Host and persistent session model, replace drawer-contained game with independent workspace, adapt original table components from the frozen commit. One active space per meeting initially. Full locked CI, authorization races, actual camera/audio isolation and complete legacy interface parity are mandatory gates; see SP07_3_ACTIVITY_SPACES.md. SP08/09/10 remain pending.

## SP07.4–SP07.5: architecture correction

- SP07.4: durable child rooms, admission/presence split, re-entry, one scoped live workspace, navigation, central invitations, public presentation-event contract, personal palette foundations and normative documentation. Candidate; see SP07_4_ACCEPTANCE.md.
- SP07.5: full reusable scene and animation runtime; authorized event delivery; full Preferans presentation restoration and simplified game preparation; remaining platform design migration; global cross-root location directory. Accept with real users and visual parity before bots (SP08) or Domino (SP09).
- SP10 remains release acceptance; no public launch, paid provider or billing change is authorized by this plan.

## SP07.5 integration checkpoint

SP07.4 merged in #337. SP07.5 candidate covers realtime projection, simplified start and initial reusable presentation runtime. Full CI, real three-player and spectator acceptance, original interface parity and platform-wide design migration remain release gates. See SP07_5_PRESENTATION.md. Do not advance to SP08 on syntax checks alone.

## SP07.5.1 — Presentation and realtime finalization

Integration candidate after SP07.5 (#338). Finish invitation status, shared setup, avatar actions, room menu, paper-based settlement, safe rematch, original background and existing tear scene; extend wakeups to notification and media changes. Do not proceed to SP08 or SP09 until the full acceptance gate in `SP07_5_1_FINALIZATION.md` passes. Keep one PR and four logical commits.

## Social Hub — additional approved catalogue track

After #359, insert SH01 (scoped shell/themes/library), SH02 (private personal groups/inspector), and SH03 (friends/calendar/static previews) as three reviewable PRs, each with up to three logical commits. See SOCIAL_HUB_TECHNICAL_SPECIFICATION.ru.md v1.1 and SOCIAL_HUB_SH01.md. This does not supersede SP08 bots, SP09 Domino, SP10 release, or the independent Room Engine V2. Preserve the existing Firestore efficiency and reliable-command contracts. Require complete CI and manual catalogue/room regression at each merge.

## SH02 checkpoint

SH01 merged in #360. SH02 candidate implements personal groups and contextual room management. Do not begin SH03 until the full SH02 acceptance gate in SOCIAL_HUB_SH02 passes.

## SH03 candidate

SH01 (#360) and SH02 (#361) are merged. SH03 implements the final Social Hub feature set, pending CI and acceptance. Room Engine V2, virtual players and Domino remain separate planned work. Do not mark Social Hub released until the acceptance gates in SOCIAL_HUB_SH03.md pass.
