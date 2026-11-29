# SP05.8 — next scope and safety gates

Baseline: `15ffb7f4eec90ccc4018dc8598bb0a977a729d20`. This document distinguishes UI work from pending backend and visual work. No production write, email or paid API call performed.

## Registration audit

`frontend/components/lab-login.tsx` does not send verification mail on account creation; `frontend/app/portfolio/sameplace/client.tsx` explicitly calls `sendEmailVerification` on registration. Owner provisioning `backend/scripts/provision_lab_identity.py` creates a new account without sending mail or granting project access; do not mark email verified without proof. Existing accounts must not be overwritten.

## Pending server contracts

- Creator approval request: verified identity, fixed configured destination, existing Resend adapter, explicit confirmation, server throttling and duplicate suppression; never accept arbitrary sender/recipient or expose secrets. Reuse RESEND_API_KEY, CONTACT_TARGET_EMAIL, CONTACT_FROM_EMAIL. Approval remains explicit.
- Circle groups: per-owner friend/colleague/acquaintance labels; expand only mutually accepted contacts, honor block and invite privacy. Room creation must not expose noncontacts. Prefer selected explicit grants or targeted invitations with clear consent; not an implicit project-wide grant.
- Hierarchical places: separate durable place nodes from room meetings and internal activity locations. Stable ID, parent ID, bounded depth, cycle prevention, membership and explicit inheritance policy; news/chat scoped to node. Plan World Map on the same model. Summarization only on demand and only for authorized content.
- Assistant: server-side isolated SamePlace request via existing OpenAI client, no biography RAG/handoff, short token budget, per-user/global request quota, no private room transcript sent by default; real requests incur API costs. Explicit greeting from locale. No keys in browser.
- User backgrounds: choose local-only vs shared; shared requires separately bounded object storage, MIME/codec/decode verification, access-controlled read, explicit owner/designer permission and deletion. Compress images, cap video duration/size/resolution; do not write blobs to Firestore documents or use arbitrary third-party URLs. Personal media never uploaded without explicit consent.
- Off-room edit: separate role-authorized editor, current-version commands, owner-only capacity/name; designer only decor. Prevent capacity below actual participants using admission and mutation synchronization, not a stale UI count. Archive existing rooms unchanged.
- Chat: Owner explicitly rejected indefinite retention. Keep 30-day expiry, 400 KB / 500 message cap, moderation and the existing server cleanup contract. The manual UI cleanup button stays removed. A future segmented storage design requires a separate decision; no unbounded document.
- Shared activity book: authoritative ephemeral room state with opener/controller, expiry/release on disconnect, permission validation, single open overlay and spectators read-only. No game engine changes until Activity SDK. Persistent local object controls for chat notebook and music player; keep audio sinks mounted.
- Quality HUD: hysteresis across multiple samples; distinguish UI FPS, video frame rate (15 FPS capture target), and RTT/packet loss; avoid flashing, respect reduced motion; one-click local low-load mode disables local decor/animations and camera effects with explicit confirmation before exposing unfiltered background. Never automatically send original camera stream on effect failure.

## Pending visual assets

Use a scene manifest with background, stable normalized participant slots, frame/foreground masks, empty artwork and optional ambient animation, shared by preview and live view. Commission original or licensed photographic-style assets, preserve existing room IDs. Realistic window house (brick, shadows, entrance, curtains, neutral domestic silhouettes and blind-opening transition), gallery, bar, cars, umbrellas and memory wall. Retro gaming club: Electron 54TK-788-1-inspired CRTs, visible stands, PS2-style consoles/controllers, no Xbox. Respect reduced motion; no costly continuous video decoding by default. Matrix remains stylized. Do not use private images of real people as empty placeholders without permission.

## Continuation candidate (not accepted)

The continuation implements the creator email and short assistant adapters behind separate disabled flags; durable UTC-day reservations (5/30 AI calls, 1/10 creator requests); circle labels and atomic consent-bound invitations during creation; guarded off-room room updates; ephemeral shared activity book; local resource-saving mode with hysteresis; local-only bounded background media and stage object controls. No paid calls, production writes or provider changes were performed. The original calendar and notebook changes remain intact.

The candidate adds immutable-parent PlaceNode V1, explicit contact membership, private 30-day feed and room assignment; World Map, reparenting and richer feed workflows remain future work. Open scope: shared background storage, original/licensed realistic visual assets and full visual acceptance. Local-only backgrounds do not imply a shared room asset. Do not mark SP05.8 complete until these requirements are addressed or explicitly deferred by Owner. See SP05_8_CONTINUATION.md.

## Acceptance

Verify no mail on administrative provisioning with consent; verify ordinary SamePlace registration sends confirmation; use test mailbox. Verify all role boundaries and simultaneous admission vs capacity update; test multi-room hierarchy isolation, chat pagination and quota; real two-account audio/video and camera filters, mobile and desktop geometry. UI calendar three-month view and selected-date creation, notebook pagination and admin navigation require full host CI and visual acceptance.
