# ADR 0007 — Retro room shell and private discovery

Status: accepted for SP05.1 candidate; full CI, visual and media acceptance pending.

The Owner tested SP05 on the hosted site: authentication, room creation and realtime presence were visible, but the distinction between Firebase UID and public friend code and the settings-heavy interface blocked the intended workflow. Implement an explicit stabilization PR before SP06; do not start the game SDK until room acceptance.

## Decisions

- SamePlace route has its own host chrome boundary, no website navigation/footer, no global DOM changes, separate retro palette inspired by late 1990s/early 2000s interfaces: teal instrument panel, warm paper, brass/beveled controls, serif room titles and Tahoma/Arial UI. Do not copy a product UI or add a paid asset dependency. Existing original schematic interiors are reused as thumbnails, not photographs of actual rooms.
- Places is the default view. Accessible link cards show only authorized active rooms; permitted friends' presence is a snapshot, refreshed on entry or manually. Do not reveal hidden attendance or list global site users. Workshop and Friends are separate views. An interior panel is directly selectable from workshop cards. Room entry mounts the room-owned meeting controller; tools are drawers, not a second route that disconnects the call.
- Search is explicit opt-in, by casefolded full name/nickname or exact verified email digest. No email or Firebase UID returned in discovery results. A profile alone does not grant directory access. Active SamePlace membership, creator approval or an active explicit project grant is required (platform Owner also qualifies); host verifies current Lab denial state and explicit grant for specific UIDs, never enumerates Firebase users. Room membership remains a separate check. View/Test/Admin grants establish project eligibility here, not room ownership, creator approval or arbitrary room entry.
- Direct friend invites use the existing room aggregate and shared invitation redemption invariants. Recipient is an existing eligible mutually accepted friend, consent is checked at send and accept, and the invitation is accepted/declined in the recipient inbox. Existing personally addressed invitation links remain the explicit onboarding path for initial room access; they are not discoverable in the directory. No automatic global project grant.
- Bounded opt-in index (200 entries, 10 results, at most 20 matching candidates considered per query) and direct inbox (30 outstanding entries, 7 days). Same transaction stores membership/invitation and receipts; no raw email in the directory or plaintext bearer token for internal invites. Email lookup reflects the verified email at the most recent profile save; save again after changing it. No automatic directory scan, background Firestore polling, or paid provider. Existing user index, grants and privacy policies remain authoritative. Existing profiles default to not discoverable.

## Design references and verification

- Nielsen Norman Group, Progressive Disclosure: https://www.nngroup.com/articles/progressive-disclosure/ — keep frequent actions visible; defer settings and administrative tools.
- Scottish Government Design System, Card navigation: https://designsystem.gov.scot/patterns/navigational-pages/card-navigation — linked cards with concise summary and clear navigation.
- W3C WCAG 2.2: https://www.w3.org/TR/WCAG22/ — keyboard focus, reflow, accessible labels and target sizing. Target 44px controls, not a claim of audited compliance.
- Review real rendered pages at desktop and mobile breakpoints before approving. Check visual hierarchy, keyboard navigation, responsive reflow, and media continuity. Repeat research and actual visual acceptance for future major UI changes. Do not conflate static markup checks with visual or real-device acceptance.
