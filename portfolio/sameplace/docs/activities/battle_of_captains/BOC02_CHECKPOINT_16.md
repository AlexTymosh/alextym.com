# BOC02 Checkpoint 16: reviewed catalogue installation

- Keep one static backend ModuleSpec and one matching frontend adapter. The
  test-only registration remains available for isolated SDK tests.
- Default policy is `coming_soon`, `room_opt_in`, free. No catalogue policy,
  live room, provider credentials, or deployment settings are modified.
- A solo invitation uses an explicit empty recipient list. Only a trusted
  realtime manifest allowing one human seat may open a new solo space. The
  normal room/organizer/catalogue ACL and sender confirmation still apply.
  Empty invitations for saved sessions and tabletop modules stay rejected.
- Show frozen rules before explicit readiness; keep board transport separate
  from room metadata. Fix subscription iteration for the host ES5 target.
- Tests cover the default catalogue gate, real production registry and
  HTTP/ASGI flow for one or two humans plus a bot using MemoryStore. They must
  run in full GitHub CI; this is not a browser, AV or provider load acceptance.

## Release boundary

Registration is not publication. Do not enable the module globally or merge
this development branch until the agreed pilot and security gates are met.
The owner may later explicitly publish and opt in a private test room through
existing admin controls. Final PixiJS artwork, real AV avatars, bot balance,
organizer continuity, metrics and load acceptance are still outstanding.

## SDK baseline after PR 378

- Keep both the realtime interruption branch in ActivityHost and the optional
  tabletop `preserve_live_deadline_on_pause` capability. Captains must not
  enter the persisted tabletop deadline/decoder path.
- BOC05 must consume `activities/ui/PlayerAvatarMedia.tsx` for human video
  avatars, including the player strip and moving boat presentation. Use the
  existing authorized workspace media and profile photo; do not create new
  peer connections or separate capture pipelines. Retain the component's
  live-track/camera, photo, and name fallbacks. The renderer owns layout and
  shape; do not paint video or photo data into the physics projection. Bots
  use local artwork, not synthetic media identities. Test camera off, muted
  or ended track, reconnection, photo error and scope revocation.
- `ThinkingClock.ru.tsx` is a display-only decision clock for tabletop
  activities. The Captains match timer remains derived from authoritative
  simulation ticks, including pauses.
- No AV implementation or publication is introduced by this synchronization.

## SDK baseline after PR 379

- Reviewed main: `a493c19c779e4cb7ec68329a977586653af4d66d`.
- PR 379 preserves PlayerAvatarMedia and the reviewed ActivityHost pause
  contract. Its ThinkingClock adds an optional visual progress ring for
  tabletop decisions; it does not replace the authoritative realtime tick
  clock or justify adding any per-frame storage reads.
- Preserve both upstream Domino changes and the existing Captains patches.
