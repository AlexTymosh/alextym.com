# ADR 0016 — Direct entry into a new Preferans party

> Superseded for initial entry/location and AV routing by [Lifecycle Standard v2.0](../SAMEPLACE_ROOM_ACTIVITY_LIFECYCLE_SPECIFICATION.ru.md), implemented incrementally by ROOM01 (#388). A participant enters the child on individual acceptance; the organizer enters separately; loading or game start cannot defer the transition. Preserve the unrelated consent and start authorization principles below as historical context.

Status: approved product direction, implementation candidate (2026-12-06). Full repository CI and private multiplayer acceptance pending.

## Decision

For an addressed invitation to a new Preferans party, keep invitees who accepted in the lounge. The logical child grant and joined roster continue to authorize the existing pre-deal setup and votes. The invitation sender still confirms explicitly. Refusal does not enter the game. A nonmodal preparation panel uses existing invitation statuses, pool, dealer and roster controls. Start remains the organizer's single explicit action with three distinct valid seats and no pending swap vote. No automatic start, no extra readiness click, no rule change.

The server derives the physical location and media scope from the same in-memory ActivitySpace state: preparation remains in lounge; the successful existing atomic start binds activity_id, then moves admitted people to the table and publishes the updated revision. Isolation is deferred until this binding; game members and observers then use the existing game channel policy. The ACL, grants, scoped proof, revision fences and transaction are unchanged. Failed start does not switch channels. No new Firestore operations, polling, WebSocket, paid infrastructure or protocol fields.

The client preloads Preferans on invitation. For initial entry, it retains the lounge until packetFor verifies the room/connection/space fence and a current compatible activity session, authorized projection and classic presentation descriptor arrive. It never uses a visual lounge snapshot for authorization or media routing. After the first transition, the existing public recovery scene and reconnect flow remain in charge. Superseded for SamePlace Preferans by [ADR 0017](0017-preferans-scene-continuity.md): saved entry, rematch and recovery use a consistent scene-continuity policy. Other modules retain their existing behavior. An invitation whose organizer refuses/expires stays in the lounge with explicit status and a leave option; there is no automatic start or automatic replacement. Existing child-room lifecycle/retirement remains unchanged.

## Acceptance

- Three clients in one room, all cameras and microphones on: invite, confirm in every order (including organizer last); participants continue seeing and hearing the lounge while waiting. No empty green table or second confirmation.
- Test 1/2/3 confirmations; only three authorized seats enable start. Verify guest cannot change rules/start and pending seat-swap blocks start. More than three joined: explicitly select three, other authorized participants remain observers when allowed.
- Refuse, leave, expire, organizer declines and cancel: no new game or AV switch. A failed start stays in the lounge. Successful start switches all authorized participants once; observer/uninvited users remain properly separated according to isolation. Check both isolation settings.
- Inject delayed/stale/error activity packet, cold frontend chunk, disconnect/reconnect before and after start; no private hand or stale actions on unauthorized recovery, no permanent loading and no extra camera/mic permission prompt. Saved game resume, rematch and legacy standalone Preferans regression.
- Verify Firefox/Chromium desktop and mobile layout; nonmodal preparation panel does not disable microphone/camera, chat or the lounge interaction. No new Firestore writes/reads beyond existing flow; compare acceptance/stress counters. Run full CI and existing emulator/AV acceptance separately.

## Test evidence

Focused source-level implementation and synthetic tests are included. Full checkout, real three-client browser/media session, emulator and production acceptance were not performed in the packaging environment. Do not mark release acceptance complete until the gates above pass.
