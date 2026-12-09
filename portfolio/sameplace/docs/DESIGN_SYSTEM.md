# SamePlace Design System

**Current normative contract:** [Modern Spatial Glass](MODERN_SPATIAL_GLASS.md). The sections below are retained as historical SP07/SH01-SH03 decisions and are superseded for the platform where they conflict with that contract. Legacy room presentation remains unchanged.

## 1. Direction

Modern, calm platform controls around atmospheric interiors. Use readable system sans typography with Inter/Geist if already supplied by the host, no new network font dependency. The default theme is warm; every user can choose Warm, Cool, Dark or Neutral. Theme is a personal preference stored locally in the browser (`sameplace:palette:v1`), not shared room state. Cross-device account sync is not enabled. Invalid or unavailable storage falls back safely to Warm. Theme selection lives in the common header and applies to the scoped SamePlace shell, never the host website or frozen Preferans project.

## 2. Palette tokens

| Token | Warm | Cool | Dark | Neutral |
| --- | --- | --- | --- | --- |
| paper | #f5f2ec | #f1f4f7 | #191f1d | #f7f7f7 |
| surface | #fffdfa | #ffffff | #252e29 | #ffffff |
| ink | #343b35 | #263749 | #e9eee9 | #202020 |
| muted | #696e66 | #596a7c | #b2c0b7 | #666666 |
| accent | #516e5c | #42678b | #8eb69a | #333333 |
| border | #dedbd3 | #dce2e9 | #3c4840 | #dedede |
| primary | #304b3b | #385b7c | #8eb69a | #111111 |

Map these to semantic CSS custom properties on the SamePlace shell (`--paper`, `--surface`, `--ink`, `--muted`, `--sage`, `--border`, `--sp-primary`, `--sp-primary-text`, `--sp-danger`). Consume semantic tokens rather than literal palette colors in shared controls. Scene assets and game table/card-back themes are module-owned and independent of the platform theme. Dark palette does not recolor or invert artwork. A theme must not alter another user's media, layout or game state.

## 3. Components and dimensions

- Body text 14–16 px, secondary 13–14 px, section titles 18–24 px semibold. Avoid unnecessary all-caps, oversized decorative borders and mixed fonts.
- Spacing scale 4/8/12/16/24/32 px. Cards use 12–16 px corners; ordinary controls 8–12 px; segmented filters and primary/secondary invitation actions may be pill-shaped. Fine borders, modest shadows and a clear hierarchy.
- Prefer the existing outline RoomIcon library; keep icon geometry and stroke consistent. Icon-only controls need accessible labels and visible focus. Do not add a dependency just for icons.
- Use real buttons, labels, forms and native dialogs. Keyboard focus is trapped by the native modal, escape declines an invitation only when no mutation is in flight. Clear pending and disabled explanations, no silent disappearance of actions. Do not reveal private data in tooltips or error strings.
- Layout must work on laptop 1366x768, 1280x720 and narrower mobile viewports. Scroll history/secondary content independently; gameplay primary controls cannot be below an oversized scene. Minimum usable touch targets, visible keyboard focus, reduced-motion support and text contrast at least WCAG AA for standard text are acceptance goals, not claims of certified compliance.

## 4. Approved invitation and location list

Invitation: centered native dialog, maximum width 768 px, 16 px rounded border, short card illustration, title Invitation, one sentence naming the inviter and activity, full-width primary Enter game room and outlined Stay in lounge buttons. No rules, roster, explanatory paragraph, postcard stamp or side-panel dependency. Neutral palette follows the approved black/white mock; other palettes preserve identical layout and use their personal semantic colors. Actual browser screenshot comparison remains mandatory.

Locations: rounded surface card, title, pill filter All/Games/Unfinished, rows with 44 px icon container, title, secondary presence/phase label and trailing current marker or chevron. Only granted rooms are listed. Unavailable rooms show a reason; no unsupported room placeholder is presented as live. The existing parent lounge appears in All. Directory currently scopes to the parent meeting.

## 5. Migration strategy

SP07.4: token foundation, palette picker, themed common header/rail, new invitation and Locations components, shared panel colors/radius. The old scene art and remaining legacy page styles are intentionally not mass-rewritten in this PR. SP07.5 migrates Friends, Games, Calendar, Settings, chat and remaining shared controls to the same system, restores original Preferans menu/media controls and validates all palettes. Do not call the first-stage palette work a completed platform redesign. Each new shared component must use tokens, accessible semantics, local scope and the agreed layout conventions.

## Social Hub catalogue appearance (SH01)

The preceding palette contract remains authoritative inside rooms and on non-catalogue entrypoints. On authorized catalogue routes only, `hub.module.css` defines scoped semantic tokens and aliases; `useHubAppearance` uses the independent `sameplace:hub-appearance:v1` preference. Schemes: Social (violet) and VOR Green (colors from Fleet Hub, with an accessibility-adjusted action green). Modes: light, dark, system (default, CSS media query). The dark VOR variant is a new proposed adaptation, not an existing Fleet Hub theme. Legacy room palette choices remain available in the same header picker without overwriting catalogue appearance. Preserve the two header brand links, platform owner action, zoom, fullscreen, account and logout handlers. Never import Fleet Hub runtime or styles. Catalogue icons reuse RoomIcon where available; no external icon dependency. See SOCIAL_HUB_SH01.md.

## SH02 catalogue controls

Extend scoped Social Hub styles with personal group navigation, editor and right-aligned native modal inspector. Mobile uses the full-width inspector. Preserve existing header and room presentation. Existing permission-specific editor/forms remain the source of management behavior; no duplicated management commands.

## SH03 activity rail and covers

Catalogue-only semantic tokens, optional third column, narrow inline reflow and central notification bell. Static template covers are deliberately neutral; actual room rendering and existing native modal inspector remain unchanged.
