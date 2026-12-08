# Domino: stable table presentation and local effects

## Projection and input fences

The game continues to accept commands only from a fresh authorized projection.
During a scoped streaming revision gap, the renderer may retain the already
admitted public board, stock layout, scores and turn display. Private hands,
notebooks, commands and draft placements remain fenced. Error envelopes still
clear projected content. Room, meeting, connection, membership and controller
fences are unchanged. The transient flight layer is local presentation, not
an optimistic move or a new transport.

## Viewport

Board zoom is independent of workspace zoom. The central opening tile remains
anchored to the viewport centre; at a given viewport and local zoom, tile scale
does not depend on board length. A long branch can leave the viewport at high
zoom: use the local minus or Fit control, rather than browser scrollbars. No
automatic zoom is applied in response to a move. Drag-and-drop continues to
validate the authoritative logical port and submit only on release.

## Rendering and motion

Pip layouts are tile-local, including the six; a rotation changes the entire
bone. Minor deterministic jitter affects art only, not the canonical geometry.
A committed append from the previous known turn can create a transient flight
from the actor avatar. The board nodes remain mounted. Undo, a new deal, gaps
in game revisions, reduced-motion preferences and reconnects do not replay old
moves. Stock shuffle paths move each individual closed tile in an orbit; the
hand uses the existing raster layers. This is a choreography, not a collision
physics simulation. Sounds are generated locally with short filtered noise and
resonant impulses, with bounded source lifetimes and no network audio.

## Company trophy

The preceding completed result in the same parent room and exact human player
roster determines the gold goat. Official loser statuses determine recipients;
team losses and multiple losers are supported. Participant identity is stable
across reseating. Spectator projections do not include the previous company
loser list. The existing activity index stores a bounded cache of 64 companies;
completion writes it as part of the existing result transaction. No extra read
or write is required per ordinary turn. For pre-feature results, starting a
party can inspect the newest 20 activity metadata records and the matching
result. Older records outside that compatibility search are not guaranteed to
be backfilled. No new collection or state-schema migration is required.

The goat trophy is an original generated raster asset, stored locally as WebP.
