# Domino: preferred Spain-2023 Amber Glass theme

This is the default presentation for Domino in SamePlace. It does not redefine the ruleset or the theme of Preferans and other activities.

## Design contract

- Spanish kitchen photograph as a dimmed, gently blurred backdrop; table and pieces remain sharp.
- Dark warm amber glass, rounded translucent controls, light cream text, fine brass borders. Red glass quality warnings float above the layout; no layout shift.
- Centre the game menu; use the existing SDK menu and shared game components rather than another navigation system.
- Pine remains the default material. Slate and leather use the existing local natural image assets at approximately half their previous visual grain scale, preserving aspect ratio.
- Gold glow for the seat awaiting action, fixed border dimensions, stable media elements. Player name at lower left, score at upper left, vertical media controls at the right and a round stopwatch button.
- Graph paper with warm paper tone and blue handwritten-style ink; keep the miniature's fixed proportions. Hide the miniature while the full sheet is raised, keeping its rectangle for the lift animation.
- Show contextual actions above the hand. During dealing use a gently lit drop area, not a dashed frame. No empty-hand label or below-hand result panel. A native centred result dialog offers replay, lounge, exit and access to the notebook.
- This is a visual direction, not a pixel-perfect image recreation. No personal portraits or reference screenshot are bundled into the repository.

## Interaction contract

Double click groups server-authorized placements by the matched pip value, not the parent identifier, physical direction or bend. Multiple matching values require explicit selection. Identical matches choose a deterministic available geometry. Missing/invalid port values never permit auto placement. Opening still uses the existing single legal opening action. Group/close-double confirmations remain unchanged.

During a scoped streaming revision gap, the latest already-authorized player packet may be rendered read-only. Do not retain private state across a connection, role, controller generation, room, meeting or activity change; error projections contain no private content. Commands still use the existing fresh revision fence. No polling or additional Firestore writes are needed for visual continuity.

Undo resolution stores a bounded optional outcome in the existing game state, visible only to the requester. Older snapshots remain readable. Downgrading to a decoder predating this optional field requires a compatible rollback, once the field has been written. The host's existing finish/replay commands are reused; no change to scoring, readiness or authorization policy beyond allowing completed Domino finish choices. A replay goes through the existing setup and consent process.

## Acceptance

Verify two, three, four and six players, normal moves during revision gaps, current hand/avatars/streams retaining DOM identity, private content hidden on recovery and denied access, equal-pip versus different-pip double clicks, vote acceptance/rejection, sheet lift, final modal and replay/lobby/exit. Full CI and hosted multiplayer acceptance are mandatory release checks.
