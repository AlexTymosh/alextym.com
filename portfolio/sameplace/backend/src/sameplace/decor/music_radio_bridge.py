"""A single playback authority with a silent projection for radio-only clients.

The existing Hub lock protects both the controller and its legacy channel.
The legacy channel is a compatibility mirror, never a second command target
while shared music is active. No personal metadata is copied into it.
"""

from dataclasses import replace
from uuid import uuid4

from .location_radio import initial_live_seed
from .music_handoff_radio import consume_radio_handoff
from .music_handoff_personal import bind_personal, cancel_personal


def mirror(controller, meeting, now):
    radio = getattr(meeting, "local_radio", None)
    channel = getattr(controller, "legacy_channel", None)
    if (
        channel is None
        or radio is None
        or radio.channels.get(controller.location[1]) is not channel
    ):
        return
    s = controller.state
    if channel["revision"] == s.revision:
        return
    registry = controller.registry()
    audible = s.personal is None and s.radio in registry and registry[s.radio].get("available")
    source_id = s.radio if audible else next(iter(registry), "test_disco")
    channel.update(
        revision=s.revision,
        source_id=source_id,
        playback=s.desired if audible else "stopped",
        position_ms=controller._position(s) if audible else 0,
        started_at_ms=now,
        changed_by=None,
    )


def bind(life, scope, meeting, seed, now):
    controller = life.controller(scope)
    registry = life.registry()
    intent = consume_radio_handoff(life, meeting, scope.location_id, seed, registry, now)
    legacy = meeting.local_radio.current(scope.location_id, initial_live_seed(seed, registry))
    if getattr(controller, "legacy_channel", None) is legacy:
        return controller
    # A newly created transient channel must not inherit earlier playback.
    # Preserve bounded moderator policy, but discard old command receipts.
    identifier = legacy["source_id"]
    source = registry.get(identifier, {})
    available = source.get("available") and source.get("mode") in ("recorded", "live_radio")
    desired = legacy["playback"] if available else "stopped"
    duration = source.get("duration_ms") if available else None
    elapsed = max(0, now - legacy["started_at_ms"]) if desired == "playing" else 0
    position = (legacy["position_ms"] + elapsed) % duration if duration else 0
    state = controller.state
    controller.state = replace(
        state,
        revision=max(state.revision, legacy["revision"]) + 1,
        epoch=uuid4().hex,
        radio=identifier if available else None,
        personal=None,
        cursor=0,
        order=(),
        desired=desired,
        readiness="ready" if desired == "playing" else "idle",
        position_ms=position,
        anchor=life.hub.clock(),
        deadline=None,
        recovery=False,
        shuffle=False,
        repeat="off",
        last_radio=identifier if available and source["mode"] == "live_radio" else None,
        queue_entry=None,
        queue_order=(),
        stopped_by=None,
    )
    # A recreated channel cannot inherit a previous reservation. Only the
    # freshly consumed first-entry seed may establish one.
    cancel_personal(controller, fallback=False)
    controller.legacy_channel = legacy
    if intent is not None:
        bind_personal(controller, intent)
    controller.receipts.clear()
    controller.queue.entries.clear()
    controller.queue.seen.clear()
    for uid, membership in meeting.local_chat.memberships.items():
        if membership[0] == scope.location_id:
            meeting.local_radio.receipts.pop(uid, None)
    # Old radio receipts must not replay across a change of authority.
    # Receipts are bounded, and a new shared revision fences stale requests.
    life._notify(meeting.id)
    return controller
