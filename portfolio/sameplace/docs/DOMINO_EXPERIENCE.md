# Domino Experience — post-LAUNCH02

Base: `73c45bcd3208ed99820444a4cf71ee9d9b134a0a` (PR #412). Owner confirmed the general launch checklist. Further corrections are intentionally deferred to a separate discussion.

## Presentation

- Keep the existing Spain kitchen and pine table defaults. Use the same approved avatar component for preparation as for games; place public avatar rows outside the configuration overlay. The preview remains public and non-interactive, not a fabricated game state.
- Refresh trusted Domino invitation artwork. Keep the existing three admission actions and revision-bound consent.
- Anchor the compact, content-width game toolbar at the top; allow wrapping, keep menu drawers visible, and leave the game table and private hand geometry independent of the toolbar. No global zoom changes or protected Preferans edits.
- Keep play actions above the hand in a bounded, scrollable region with a stable reserved height. Preserve legal actions, labels and pointer/keyboard contracts.
- Use a fixed paper aspect ratio for the miniature and opened score sheet, with internal scrolling for history; no history fetch is added. Only the last three existing summary rows and exact count are shown on the miniature.

## Reliability and evidence

The previous incident was not reproduced on production and there is no timestamped trace identifying its root cause. The existing dispatcher treats RETRY_REALTIME as potentially committed, but the renderer previously kept actions enabled on the same revision after that error. The new local reconciliation gate disables commands on that or an older revision until a newer authorized projection arrives or the controller is remounted by explicit recovery. Existing exact-receipt and authorization fences remain authoritative. There is no automatic blind replay, interval or new backend request. Abort ownership is checked before updating a completed command's UI. A bounded console warning contains only action type, phase, revision and a safe error code (no participant IDs, hands, stock faces, request IDs or credentials).

The Node contracts cover the revision gate and opaque slots. The existing actual React browser fixture is wired to the production launch-defaults dependency, with new checks for stable paper geometry, top toolbar, delayed receipts, same-revision refresh, RETRY_REALTIME and recovery without duplicate commands. A backend adapter test jumps the logical clock by 30 minutes and executes a manual stock draw without real waiting. This is not proof of hosted idle recovery, and it does not exercise Firestore, TURN, WAN, or actual room authentication. In a recurrence, collect UTC time, screenshot, and the sanitized reconciliation warning, correlate with runtime revision and transition fence logs. Do not share private game data or credentials.

## Acceptance

- Run focused Node contracts, backend Domino adapter/flow tests, TypeScript and architecture guards, raw Cyrillic and legacy freeze checks.
- Separately run the React fixture (no long soak) and review real production layouts at normal desktop and mobile widths. Verify invitations, avatar visibility, menus, paper with few/many rows, stock draw and recovery. Repeat for two through six players where possible.
- Full GitHub CI remains required. No automatic deployment or push from the installer. Keep music and legacy Preferans untouched.
