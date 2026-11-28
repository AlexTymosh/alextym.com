# ADR 0009 — Explicit room access and viewport-owned media controls

Status: accepted for implementation; hosted acceptance pending.

- A project grant is not a room membership. Direct invitations remain recipient-bound and require acceptance. Expose the pending state to the owner and surface the invitation in Locations and on a denied-room route; do not weaken room authorization.
- Keep the existing media controller above the scene, and the voice sinks mounted across tool changes. A one-time entry prompt offers voluntary capture of selected devices; no silent capture or automatic re-enable after disconnect. Browser permission and moderation remain authoritative.
- Use the existing host brand font, compact black toolbar, landscape room rows, viewport-size scene and collapsible icon rail. The self seat is centered; video uses contain sizing so it never crops the camera frame. Letterboxing is intentional for differing camera aspect ratios. Avatar scan-line animation is decorative and respects reduced motion.
- The visible tabs are Locations and Friends, not Places and Company. Preserve stable internal route identifiers, historical friendship state and room data.
- No paid infrastructure, no legacy Preferans modifications, no production configuration changes. Two-account membership and two-way media acceptance remain gates before Activity SDK.
