# Security and permissions — SP02

SP05.2 policy supersession: the grant-scoped roster replaces the previous explicit opt-in directory for production. It includes active granted accounts that have never visited; no global user enumeration. Raw account email is server-only and exact-match lookup is not proof of ownership. Contact-specific restrictions only narrow global privacy; notes and Google Photos links are private to their owner. Room access and roles continue to require actual owner authorization. See ADR 0008.

SP05.1 directory search requires current SamePlace eligibility (Owner, creator approval, room membership or explicit active project grant) and target opt-in. Host policy reads only specific UIDs and honors explicit Lab denial. Discovery never lists all website users or returns email/UID. Direct room invitations require bilateral friendship and recipient consent at send and accept, use the same membership admission checks and invite revocation/version rules as links, and grant no other project access. See ADR 0007. Existing targeted bootstrap links remain private and recipient-bound.

## Trust boundaries

The original SP01 `/api/sameplace/status` remains protected by the existing project grant. Room Core has a separate composition dependency `require_sameplace_identity`: exact server feature flags first, verified Firebase ID token or Firebase session cookie, provider and admission checks. An explicitly denied/revoked/expired Lab record is never bypassed. A new account with no Lab record must have a verified email and a supported sign-in provider (OAuth also requires a current bound provider subject). Only the configured, verified platform Owner UID receives platform authority; never accept role, UID, email, or owner from a client body. Admitted accounts keep the existing password/OAuth policy; only verified email claims can satisfy email-targeted invitations. Authentication alone does not allow any room access. No Lab record, generic grant, or project Test/Admin permission is minted by SamePlace.

The public route shell is feature-gated, noindex/nofollow, contains no private metadata. The client authenticates with the existing Firebase configuration and in-memory SDK. The project-local BFF creates a scoped HttpOnly, SameSite=Strict session cookie only after recent verified ID token and backend identity proof. It may use the existing host cookie when no local cookie is present. Explicit SamePlace logout writes a signed-out marker that suppresses this fallback; it does not log out the host website. Existing host logout does not clear a separate SamePlace session; users can sign out of SamePlace explicitly. All browser mutations require configured same origin and JSON size <=16 KiB. Backend validates the credential independently; it never trusts frontend authentication or cookies automatically. No arbitrary proxy path, redirects, query parameters or client-supplied authorization forwarding. Direct backend accepts only the explicit signed credential, not ambient browser cookies. No direct browser Firestore access; existing deny-all rules unchanged.

New registration is existing Firebase email/password + explicit verification email or Google sign-in. No automatic invite emails/SMS; only personal copying of the link. Existing accounts can use host sign-in (including other existing host providers) and host cookie fallback. No change to shared login, global locale, Firebase identity/grant rules, or other project routes.

## Permissions (server enforced)

| Action | Required authority |
|---|---|
| View own identity / room catalogue | Verified identity; only current own memberships returned |
| Create room | Owner or explicit creator approval, active count <3, storage/slug/capacity constraints |
| View room | Active membership, active room; archived metadata only for room owner for management |
| Rename/capacity/archive/restore | Room owner; restore additionally approval and capacity/count check |
| Change interior preset | Room owner or designer |
| Invite/revoke invitation | Owner or inviter capability; delegate may revoke own invitation |
| Assign/revoke room roles | Room owner only; cannot modify owner's role or escalate self |
| Block/remove/unblock | Owner or moderator; moderator cannot target owner, self, or privileged member |
| Propose/cancel/accept ownership transfer | Current owner proposes/cancels; specifically approved target active member accepts; both counters updated transactionally |
| Global creator approvals/limits | Verified platform Owner only; no implicit private room access |
| Inspect or stop one Captains match | Verified platform Owner **and** current owner of that active room, with saved activity access and the specific child-room grant. No bypass for organizers, moderators or other games. |

Captains lookup returns only the activity ID and epoch. A stop is serialized with the realtime worker and checks the exact active slot, local match, child scope, process generation and durable start marker. The transaction records `captains.stop` in the existing audit, writes one command receipt, releases the matching locks and interrupts without a score. No meeting eviction, AV teardown, new polling or change to publication or licensing. An exact retry requires current authorization; a new match must be inspected and confirmed separately.

No global owner bypass of room object permissions. Roles DJ and organizer are stored but have no media/game powers until their modules implement and test them. The game master is future activity-scoped, not a room role. Unknown members/slugs and inaccessible rooms return indistinguishable neutral 404. No secret invitation target/digest or other-room metadata in guest projections. Privileged room membership management may see stable UID and roles, never raw email/phone. New invitations are target-bound to UID or a verified email digest, default 7 days, 1–30 days, 256-bit random secret. Backend receives plaintext only in bounded POST JSON. Prefer `/portfolio/sameplace/j#<token>` in generated links: fragments are not transmitted in HTTP request paths and reduce proxy/access-log exposure; the originally specified `/j/<token>` remains a compatibility route, no-referrer, no analytics, and should not be used for real links until provider logs have been reviewed. Fragment change is an implementation safety decision, not a change to the permanent room slug. Invite issued by a removed inviter or one whose capability was revoked is invalidated permanently. Revocation of member blocks old invitations even after unblocking. Archive invalidates pending invitations. Explicit membership revocation denies the next REST request; no websocket exists yet. SP03 must invalidate tickets/leases and clear cached projections on live revocation.

## Limits and operational gates

No polling, scheduled billing, provider change or production activation in SP02. Process-local mutation limiter: 30 per UID and 180 total per minute, bounded map; quota circuit opens for 120s on confirmed ResourceExhausted. Not a global usage meter, not a hard cost guarantee, no durable distributed rate limiter. Failed storage/identity calls fail closed and return neutral 503 (Retry-After where available). Before enabling real traffic, verify isolated Firebase environments, email verification quotas, actual WAF/rate controls and provider path/body logging, scoped session cookie, OAuth binding and separate Lab denial. Capacity and active limits must be enforced in SP03 and reduced to measured free AV capacity in SP07. No public rooms or automatic admission by friendship.


## SP03 social and realtime security

Each durable room-scoped read/write reuses SP02 active membership inside its transaction. The client-supplied public ID is a lookup identifier, never proof of identity; cross-room access is denied with neutral ROOM_NOT_FOUND. Site Owner is not granted arbitrary private room membership. A moderator may hide a chat message with a reason, but cannot impersonate author or reveal other-room chat. User text is rendered by React as text, not HTML; no attachment, external script, URL auto-fetch or RAG input. The original room invite and account admission policies are unchanged.

Friend and room membership are independent. Only accepted bilateral friends with the target's current show_online consent can see meeting-presence status; show_room additionally requires both current members of the active room. show_online=false returns hidden, not offline, and no room/activity/timestamp fields. A friend outside the room learns no name/slug without membership. No global directory. Room participants always see fellow admitted participants regardless of external privacy. Last-seen memory is only retained for a visit admitted under show_online+show_last_seen; a privacy edit clears prior last seen to avoid retroactive disclosure. Restart may lose timestamp. show_activity is stored but no activity exists yet. Catalogue browsing is not global online monitoring; labels distinguish no active meeting from offline. Friend blocks prevent social interaction, not room presence.

`ping` independently validates every recipient's current room membership, sender/receiver blocks and friendship-specific consent. External channels additionally require channel opt-in but return disabled with no provider call/contact lookup/write. Internal notices have safe room slug and user-entered text only; each read checks room and sender membership and block state. In-app inbox outside rooms is explicit read, not a global subscription. Post-commit invalidation sends only opaque revisions, never private contacts or other-room statuses. Server quota and per-user limits bound expensive commands, not a security replacement for authorization.

Realtime uses exact origin and short, one-use tickets via first auth frame; no query token. Fresh credential verification on redemption and every 60 s; room mutation observer fences admission and revokes current local connections, current room access rechecked on HTTP. Single worker required and verified before production; a multi-worker deployment is not supported merely by setting a flag. No client direct Firestore or change to legacy guards. Local sign-out closes the browser connection; account provider revocation is checked independently on next reauth. See REALTIME_AND_MEDIA for explicit race/degradation bounds. Keep SamePlace disabled until release acceptance.

## SP04 permissions

Active membership required even for catalogue and audio state. Room owner or designer may publish a scene and manage their own private template library; room owner or DJ may change shared music, including scoped override and inherit. No automatic global Owner bypass of room membership. A normal member may alter only local volume, mute and display preferences. A valid invitation does not authorize editing. Arbitrary URLs, markup and unregistered assets are rejected. Station URLs are operator configuration, HTTPS only without credentials, query or fragment and with explicit rights flag. Existing membership revocation, exact BFF origin and no-store protections apply. No direct client Firestore or new public APIs.

## SP05 room media authorization

SamePlace verified identity, membership, exact Origin, ticket and lease are prerequisites. Each media endpoint belongs to one live connection; second UID tab cannot publish/listen via another endpoint. Pair signals never cross room or disallowed location; stale pair IDs rejected. Mode: owner/organizer/moderator; mute: owner/moderator (delegated moderator cannot mute room owner). Fresh permission read fenced by Hub epoch. Moderator restores permission only; capture requires local explicit gesture and browser permission. Kick/ban uses existing room core invalidation. Stop tracks/peer connections on disabled/revoke/leave/transport loss; P2P is not strict enforcement against tampered clients. SDP/ICE carry network metadata to authorized peers; no logs, storage, public directory, analytics or media recording. No TURN credentials or paid relay. No automatic deployment or permission expansion. See MEDIA_OPERATIONS.

## SP06 planned activity authorization

[Activity SDK §3](ACTIVITY_SDK.md#3-roles-and-permissions) and [state compatibility](STATE_COMPATIBILITY.md) define separate room/entitlement/organizer/master/seat/controller/observer scopes. No room role or local camera grants raw game state. Reauthorize before mutations, receipt replay and private projections/fanout; preserve direct-client Firestore denial, revoke/fence, strict BFF and host import boundaries. No secret data in events, logs, results or assistant. Next-game consent is self-owned and revision-bound; newcomer never auto-seated. Assistant receives only bounded verified rules and nonsecret authorized summary, consenting names and existing room context; no proactive monitoring or mutations. See [acceptance](SP06_ACCEPTANCE_MATRIX.md) C/R/P/A cases. No security rules or provider activation changed in A0.

## SP06 partial lifecycle continuation (2026-11-29)

Synthetic tests cover fresh membership/entitlement checks, connection proof, stale generation, replay, observer isolation and post-commit revoke. Hub bridge is not wired into live transport; real authorization, cross-process/restart fencing, Emulator and CodeQL remain gates. Do not enable the adapter before those checks.

## SP06 candidate security review points

No global administrator secret override: player/master/spectator projections and module actions derive from verified live actor/controller, membership and entitlement. A nonprivileged master has spectator scope. Replacement requires explicit unanimous controller/incoming consent plus reviewed safe-boundary hook; predecessor secrets must be rotated by the module. Generation fence is single-worker only; inconsistent locks fail closed. Template access is private organizer-owned and checked for module version/grant. `project_result` must be public-safe. Frontend uses authorized view and static loader allowlist, hides stale projections, uses textContent rather than HTML. Emulator, actual authorization races, hosted CodeQL and real room acceptance still required.

## SP07.1 — Catalogue and invitation authorization

Only platform Owner changes publication/licences; only room Owner changes room settings. Existing site grants, current active membership and live meeting proof still apply. A user licence grants access in rooms currently owned by its holder, never in arbitrary rooms where the holder is a guest. Explicit room grants are separate. New activity creation requires both policy and entitlement; saved sessions remain under entitlement and exact-version checks. Licence revocation does not delete records. Only organizer sends an addressed invitation, selects consenting players and promotes; public observer mode never grants a seat or a private hand. Current friend relationship and blocks limit skill disclosure. Invitations are meeting-local, expire, and are cleared on policy or relevant room ACL change. No new public endpoints, payment provider, notification provider or credentials.

All games follow the same [catalogue policy](API_CONTRACT.md#sp071--catalogue-endpoints).
Review existing published policies before deployment: free global games become
available in inheriting rooms, including Oligarch and Battle of Captains.
Free opt-in permits any room owner to select the game. To stop new starts,
disable publication or exclude the game in the room. Revoking an activity
licence only affects paid access. Child-room admission remains independent.

## SH02 private group projection

A group is a private organization preference, never a grant. All writes use authenticated actor scope and transactionally verified revision/active membership. Both add/remove require current authorized room; group deletion is independent of hidden references. Catalogue projection intersects current authorized active IDs, with no private room details exposed. Mutations return a fresh filtered projection. Inspector loads one authorized detail on explicit selection and existing management revalidates actions. No role inference from platform ownership or group membership.

## SH03 social projections

Only accepted friends and explicit authorized Friend.room may reveal room location; require an active catalogue match for a join link. Never infer hidden presence from participant rosters or events. Unknown and stale snapshot errors do not display a live status. Calendar and invitation authorization remain on existing backend endpoints; no local persistence of private projections.
