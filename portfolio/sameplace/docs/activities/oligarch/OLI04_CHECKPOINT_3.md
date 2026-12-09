# OLI04.3 — restricted pilot candidate

Baseline PR #369: ddc76cce40af333c2f7b1f3080413f346e3b42c9.
Status: code candidate; not deployed, not published, hosted acceptance pending.
OLI04.2C functional acceptance passed; issue #385 tracks the unmet AV rendering
performance target. Issue #380 remains open. Do not treat either as resolved.

## Security design

Existing free `published + room_opt_in` allows any authorized room owner to
select the activity. That is not a restricted pilot. Add a static, reusable
ModuleSpec `requires_room_grant_for_new`, enabled for Oligarch only. The existing
server-owned room grant (`activity_licences`) is reused. No new datastore keys,
provider calls, env flags, paid service, migration, wire schema, or client trust.
Only a platform owner can grant/revoke via existing CatalogueService. For the
restricted module, explicit selection and room grant are required even if the
catalogue is configured global; a user licence cannot bypass the room grant.
Existing membership, organizer, consent, controller and revision checks remain.

Keep licensing **free**; publication remains `coming_soon` by default. A room
grant is a manual authorization, not a charge. When `published`, the existing
catalogue shows `licence_required` for an explicitly selected ungranted room.
The existing UI uses the word licence; do not infer payment. `disabled` or grant
revocation blocks creation/start, while free saved sessions continue to require
membership and exact version resolution. Do not remove the retained decoder.
A prepared but not-started session is also fenced by existing lifecycle start
checks. This does not revoke membership or interrupt a running session; use
normal room moderation for that. A separately configured paid policy still has
its existing saved-access semantics; do not switch the pilot to paid.

## Local gates before any hosted pilot

1. Clean checkout of the single feature branch; scoped Ruff + pytest, Node
   policy tests, full GitHub CI. Check current main and resolve any conflicts.
2. Real production registration / catalogue tests verify default off, denied
   ungranted launch, authorized room grant, non-admin denial, disable/revoke,
   saved decoder, unrelated modules and the exhaustive policy matrix.
3. Existing loopback ASGI harness now explicitly grants its synthetic room and
   checks that publication alone is insufficient. Run two clients then six.
4. Rerun the four actual Firestore emulator tests with demo project and
   SAMEPLACE_FIRESTORE_EMULATOR=1, FIRESTORE_EMULATOR_HOST=127.0.0.1:18080.
   Never target cloud Firestore. Record actual results and skips.
5. Confirm rights of city names and assets, locale review, and real human
   acceptance. Current draft edition is not a public release.

## Hosted pilot runbook (requires separate Owner approval)

Before final merge, a hosted pilot is allowed only in an explicitly approved
isolated stack: preview frontend + separate backend + demo/test Firestore and
separate test identities. A Vercel preview pointing at production APIs or
Firestore is NOT isolated. If unavailable, do not use the production site from
this branch. Do not provision paid services. Keep public production default off.

In the isolated stack, use the existing platform Admin catalogue controls:
1. Create invite-only test room for 2–6 participants; confirm member roster.
2. Keep Oligarch free, room opt-in, initially coming soon. Grant the specific
   room via the existing room licence panel. No user-level grant. Publish only
   in the isolated catalogue, then explicitly enable the game in that room.
3. Check another room with Oligarch selected but no grant cannot launch;
   check a nonmember cannot view, join or issue commands; check a nonadmin
   cannot grant. Do not expose private offers, tokens, or financial pages.
4. Two separate devices/accounts: configure, ready, start, roll, purchase,
   auction, private trade, journal, camera/mic, view mode switch, disconnect,
   explicit resume, rematch. Confirm actual audio and video quality.
5. Six real devices/accounts: repeat; 30-minute express, 1-hour active test,
   then 5-hour session only after shorter gates pass. Capture commit/deployment,
   edition digest, elapsed time, browser/device class, latency p50/p95, UI FPS,
   AV and recovery, provider reads/writes and retries, actual user experience.
   Target p95 action-to-authorized packet <=500 ms, 50–60 UI FPS, <=20k SamePlace
   reads per 5h six-user meeting, <=30k site reads per billing day; monitor live.
   Stop on unauthorized access, acknowledged action loss, sustained disconnect,
   unrecoverable failure, provider budget risk, or serious usability problem.
6. Rollback: set publication disabled first, verify no new starts, keep free
   saved decoder and exact edition, finish or safely pause existing game, then
   revoke pilot room grant. No document deletion and no destructive rollback.

## Acceptance record

Record actual test counts, HEAD, clean/dirty, scope, evidence, failures and
remaining gates. No fake PASS, no claim that local virtual AV proves internet
quality. OLI04.3 code gate is independent of hosted pilot completion. OLI04.4
release review and OLI05 remain in the same PR. Do not merge or publish without
explicit final approval.

## Local acceptance — 2026-12-08

- Two-player fresh-window test: 9/9 passed.
- Six-player test: 10/10 passed.
- Explicit room grant enforced.
- Exact command replay and backend recovery passed.
- No game storage operations during strict idle.
- Rate-limit interference tracked in issue #380.
- Hosted pilot remains pending.
