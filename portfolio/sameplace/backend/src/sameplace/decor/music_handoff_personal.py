"""Owner-first selection intent, never a publication or media permission.

All callers hold the existing Hub lock. Only opaque track/owner IDs and the
position are retained until a fresh destination catalogue is verified.
"""

from dataclasses import dataclass, replace
from typing import Literal

from .location_radio import preferred_live_radio
from .music_playback import PREPARING_SECONDS, PlaybackError


@dataclass(frozen=True, slots=True, repr=False)
class PersonalHandoff:
    publisher_id: str
    track_id: str
    duration_ms: int | None
    position_ms: int
    desired: Literal["playing", "paused"]
    deadline: float
    membership_id: str | None = None


def capture_personal(controller, now):
    s = controller.state
    track_id, duration = s.personal.entries[s.cursor]
    return PersonalHandoff(
        s.personal.scope.publisher_id,
        track_id,
        duration,
        controller._position(s),
        s.desired,
        now + PREPARING_SECONDS,
    )


def intent_current(intent, life, meeting, location):
    if intent.membership_id is None or life.hub.clock() >= intent.deadline:
        return False
    uid, person = life._person(meeting, intent.publisher_id)
    if person is None or not any(
        expiry > life.hub.clock() for expiry in person.connections.values()
    ):
        return False
    if meeting.local_chat.memberships.get(uid) != (location, intent.membership_id):
        return False
    consent = life.consents.get((meeting.id, intent.publisher_id))
    return not (
        consent is not None
        and consent.scope.location_id == location
        and consent.scope.membership_id == intent.membership_id
        and not consent.allowed
    )


def reserve_source(registry, identifier):
    source = registry.get(identifier, {})
    if source.get("mode") == "live_radio" and source.get("available"):
        return identifier
    return preferred_live_radio(registry)


def bind_personal(controller, intent):
    """The fresh ACL bind reserved an untouched destination; hold it silent."""
    state = controller.state
    radio = reserve_source(controller.registry(), state.last_radio)
    controller.state = replace(
        state, radio=None, last_radio=radio, desired="stopped", readiness="idle"
    )
    controller.pending_personal_handoff = (intent, controller.state.epoch)


def pending(controller):
    return getattr(controller, "pending_personal_handoff", None)


def cancel_personal(controller, *, fallback):
    reservation = pending(controller)
    if reservation is None:
        return False
    controller.pending_personal_handoff = None
    intent, epoch = reservation
    if not fallback or controller.state.epoch != epoch:
        return False
    # Explicitly retain any newer playback choice. The reserve never advances
    # another owner's queue. A paused source must not start sound on failure.
    candidate = replace(controller.state, desired=intent.desired)
    controller._commit(controller._radio_fallback(candidate), fallback_reason="explicit_loss")
    return True


def maintain_personal(life, meeting, controller):
    reservation = pending(controller)
    if reservation is None:
        return False
    intent, epoch = reservation
    if controller.state.epoch != epoch:
        return cancel_personal(controller, fallback=False)
    location = controller.location[1]
    if location not in meeting.local_chat.channels or (
        meeting.local_radio.channels.get(location)
        is not getattr(controller, "legacy_channel", None)
    ):
        return cancel_personal(controller, fallback=False)
    if (
        not intent_current(intent, life, meeting, location)
        or intent.publisher_id in controller.denied
    ):
        return cancel_personal(controller, fallback=True)
    return False


def activate_personal(life, meeting, controller, scope):
    """Only a freshly authorized owner view/commit can consume an intent."""
    if maintain_personal(life, meeting, controller):
        return True
    reservation = pending(controller)
    if reservation is None:
        return False
    intent, _ = reservation
    if (
        scope.location != controller.location
        or scope.publisher_id != intent.publisher_id
        or scope.membership_id != intent.membership_id
        or not life.authorize(scope, True)
    ):
        return False
    published = life.catalogue.queue_tracks(scope)
    if published is None:
        return False
    generation, _ = published
    try:
        collection = controller._resolve(scope, scope.publisher_id, generation, None)
    except PlaybackError:
        return cancel_personal(controller, fallback=True)
    cursor = next(
        (
            i
            for i, entry in enumerate(collection.entries)
            if entry == (intent.track_id, intent.duration_ms)
        ),
        None,
    )
    if collection.scope != scope or cursor is None:
        return cancel_personal(controller, fallback=True)
    state = controller.state
    position = intent.position_ms
    if intent.duration_ms is not None:
        position = min(position, intent.duration_ms)
    candidate = replace(
        state,
        personal=collection,
        radio=None,
        cursor=cursor,
        order=controller._order(collection, cursor, state.shuffle, state.epoch),
        queue_entry=None,
        queue_order=(),
        queue_owner=None,
        queue_next=None,
    )
    controller.pending_personal_handoff = None
    controller._commit(
        controller._restart(candidate, intent.desired, position, deadline=intent.deadline)
    )
    return True
