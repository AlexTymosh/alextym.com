# SP-UX final candidate — release gates

Base: PR #428, branch `feat/sameplace-domino-realism`, owner-confirmed UX06B push `9a04730d5a2e254847c9ea945772d87ab25236cc`. CI 50086633043 failed on the existing flight visibility assertion; other jobs passed. The candidate changes the fixed sleep to a condition-based wait, preserves the node-identity/visibility assertion, and clears stale flight baselines on authority loss. This is a diagnosis of a timing-sensitive assertion, not proof of the root cause until CI passes.

## Automated gates

- UX06C: `task repo:check`, SamePlace contract/ESLint, typecheck, actual Domino React fixture (desktop, portrait and landscape, prior exact payload checks, target geometry).
- UX07: separate four meeting-local consents (all default off); own and other participant data requires presence opt-in; exact local location membership; profile whitelist (interests only), self-reported skills, available catalogue through existing access policy, existing authorized public game context. Revocation/consent revision and membership token fence request/history. Test all field combinations, no extra profile read without consent, no contact data, no cross-location/Gossip context. Ruff and backend suite plus frontend contract/typecheck.
- UX08: existing public presentation events and adjacent authorized projections; no persisted domain or game rules changes. All-pass detection fails closed on missing events, skipped revisions, draws, terminal states and authorization loss. Original procedural SVG and sound; reduced-motion text, animation-off bypass, runtime cancellation. Test 2-6 seats both directions, exact committed sequences, browser reduced motion and cancellation.
- UX09: full local repository, backend and frontend acceptance gates, followed by one normal push. GitHub `task ci` must succeed for the exact final HEAD. No automatic merge or production deployment in the installer.

## Explicit limitation: approved Tamada greeting

The requested complete greeting in `SP_UX_COPY.ru.md` includes knowing who is absent. Current source only supplies meeting presence and activity-scoped invitations; there is no consented expected guest roster for general meetings. Do not infer absence from room ACLs or from a different location. The candidate uses a truthful interim greeting, explicitly saying the absent-guest list is unavailable. Owner must approve that limited wording before installation (installer flag). Profile information is only the listed questionnaire interests, not the complete profile; game experience is self-reported, not a verified ranking. No automatic voice or proactive moderation. All additional semantics remain owner approval items, not silently implemented.

## After CI and before squash merge

1. Check exact final HEAD, all five CI jobs, no conflict, no unrelated file changes, existing UX00-UX05 gates still green. Verify final PR is a Draft until owner review. Review diff and screenshots at 1366px, mobile portrait, landscape and fullscreen.
2. Verify room scope and privacy: two locations; four consent switches start off; only permitted fields from current location; name, questionnaire and experience each separately; withdrawal removes affected history and blocks stale responses; never share private Gossip, hidden hands, contacts, or inaccessible activity details.
3. Verify game prompts: stock drag and double-click, no layout shift; multi-double order, cancel and replay safety; compare old 2D/2.5D and new realistic appearance; counter and notebook unchanged. Goat only after a true all-pass sequence, no replay after reload, no blocking controls, correct reduced motion and sound preference. Subjective cartoon appearance needs owner review.
4. Squash merge only after owner accepts the interim copy and CI. Use the existing deployment process; do not bypass production checks.

## Production acceptance (not executed by this archive)

- Six authorized users, two independent public locations: music handoff (radio and owner-first personal track, reserve radio, destination explicit Stop), independent chat and AV, no old-location audio after transition.
- Active Domino game with six players: manual and automatic dealing, multi-double selection, counter, score history, board appearance switch, game prompt, actual all-pass animation; check no duplicate commands or stale media on reconnect. Verify keyboard and mobile.
- Tamada privacy with real participants (explicit consent; no personal details in test prompts), available activities and authorized scores; revoke during in-flight request and inspect no later unauthorized response. No voice or image claims.
- Browser console, unexpected network traffic, resource deltas, errors, no leaked scopes. Record actual run evidence and production URL, exact commit/deployment, date and owner decision. If release is unacceptable, revert through a reviewed fix/rollback; never reset or force-push the branch.

Status: candidate prepared; no live or multi-client production checks claimed. Final UX09 acceptance remains pending until actual evidence.
