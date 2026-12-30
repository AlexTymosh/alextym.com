"""Bounded server-side radio handoff. Call only under Hub.lock.

A pending selection is not a media route or publication grant. A personal
intent carries only bounded opaque identifiers and a playback position. The
normal authorized bind consumes the seed; fresh publication resolves the track.
"""

from dataclasses import dataclass, replace
from typing import Literal

from .location_radio import preferred_live_radio
from .music_handoff import HandoffDecision, HandoffFacts, decide_handoff
from .music_handoff_personal import PersonalHandoff, capture_personal, intent_current


@dataclass(frozen=True, slots=True)
class RadioHandoff:
    source_id: str | None
    desired: Literal["playing", "paused", "stopped"]
    personal: PersonalHandoff | None = None


def _live(registry, identifier):
    source = registry.get(identifier, {})
    return bool(source.get("available") and source.get("mode") == "live_radio")


def capture_radio_handoff(life, meeting, locations, uid):
    """Capture at the authorized mutation boundary, before membership rotation.

    Generic maintenance/snapshot sync never calls this without an explicit
    actor. Ambiguous batch arrivals are not assigned an arbitrary first mover.
    """
    previous = meeting.local_chat.memberships
    old = previous.get(uid)
    destination = locations.get(uid)
    if not old or not destination or old[0] == destination or not life.active():
        return None
    source = old[0]
    if "gossip" in (source, destination):
        return None
    person = meeting.people.get(uid)
    if person is None or not any(
        expiry > life.hub.clock() for expiry in person.connections.values()
    ):
        return None
    if any(membership[0] == destination for membership in previous.values()):
        return None
    if sum(location == destination for location in locations.values()) != 1:
        return None
    target_key = (meeting.id, destination)
    if destination in meeting.local_radio.channels or target_key in life.radio_handoffs:
        return None

    registry = life.registry()
    source_key = (meeting.id, source)
    legacy = meeting.local_radio.channels.get(source)
    controller = life.controllers.get(source_key)
    owner = False
    reserve = None
    if (
        legacy is not None
        and controller is not None
        and getattr(controller, "legacy_channel", None) is legacy
    ):
        state = controller.state
        desired = state.desired
        ready = state.readiness == "ready" or (desired == "paused" and state.readiness == "idle")
        ready = ready and not state.recovery and state.deadline is None
        if state.personal is not None:
            kind = "personal"
            owner = state.personal.scope.publisher_id == person.public_id
            authorized = controller._current(state) and life.authorize(state.personal.scope, True)
            identifier = None
            reserve = state.last_radio
        else:
            identifier = state.radio
            kind = "live_radio" if _live(registry, identifier) else "none"
            authorized = kind == "live_radio"
    else:
        # A legacy public radio is authoritative until the shared controller
        # binds it. A pending stable-child seed can also survive a quick hop
        # before any client requests its page; durable lounge/table seeds must
        # first be resolved by their ordinary authorized read.
        pending = life.radio_handoffs.get(source_key) if source not in {"lounge", "table"} else None
        if legacy is not None:
            identifier, desired = legacy["source_id"], legacy["playback"]
        elif pending is not None and pending.personal is None:
            identifier, desired = pending.source_id, pending.desired
        else:
            return None
        kind = "live_radio" if _live(registry, identifier) else "none"
        authorized = kind == "live_radio"
        ready = desired in {"playing", "paused"}

    decision = decide_handoff(
        HandoffFacts(
            committed_move=True,
            same_meeting=True,
            source_location=source,
            destination_location=destination,
            destination_empty=True,
            destination_configured=False,
            first_entrant_confirmed=True,
            source_kind=kind,
            source_desired=desired,
            source_ready=ready,
            source_authorized=authorized,
            entrant_is_owner=owner,
        )
    )
    if decision is HandoffDecision.INHERIT_RADIO:
        return destination, RadioHandoff(identifier, desired)
    if decision is HandoffDecision.RESERVE_RADIO:
        # A guest cannot carry a personal source (even a paused one). The
        # agreed substitute is the current reserve radio, never its owner's
        # track. A later owner arrival must not override this selection.
        identifier = reserve if _live(registry, reserve) else preferred_live_radio(registry)
        return destination, RadioHandoff(identifier, "playing" if identifier else "stopped")
    if decision is HandoffDecision.PREPARE_PERSONAL:
        identifier = reserve if _live(registry, reserve) else preferred_live_radio(registry)
        intent = capture_personal(controller, life.hub.clock())
        return destination, RadioHandoff(identifier, desired, intent)
    return None


def remember_radio_handoff(life, meeting, uid, candidate):
    """Commit a candidate after the authoritative chat generation rotated."""
    if candidate is None:
        return
    destination, seed = candidate
    membership = meeting.local_chat.memberships.get(uid)
    if (
        membership is not None
        and membership[0] == destination
        and destination in meeting.local_chat.channels
        and destination not in meeting.local_radio.channels
    ):
        if seed.personal is not None:
            seed = replace(seed, personal=replace(seed.personal, membership_id=membership[1]))
        life.radio_handoffs.setdefault((meeting.id, destination), seed)


def prune_radio_handoffs(life, meetings):
    """Exactly the existing bounded channel lifetime, not a new TTL/store."""
    for key in list(life.radio_handoffs):
        meeting = meetings.get(key[0])
        if meeting is None or key[1] not in meeting.local_chat.channels:
            del life.radio_handoffs[key]
            continue
        candidate = life.radio_handoffs[key]
        if candidate.personal is not None and not intent_current(
            candidate.personal, life, meeting, key[1]
        ):
            # Retain the reserve choice within the existing channel lifetime,
            # but discard expired/revoked personal identifiers immediately.
            life.radio_handoffs[key] = replace(candidate, personal=None)


def _explicit_seed(seed):
    # Same durable-default discriminator as initial_live_seed. A saved Stop
    # is not an untouched default, even if its position is zero.
    return (
        seed.get("revision") != 0
        or seed.get("changed_by") is not None
        or seed.get("position_ms") != 0
        or seed.get("started_at_ms") != 0
    )


def consume_radio_handoff(life, meeting, location, seed, registry, now):
    """Resolve the first-entry seed at the normal fresh-ACL controller bind.

    The legacy channel is only initialization input; the controller remains
    the sole command authority. Never overwrite an existing channel. Stable
    activity IDs have no durable decor music override in the existing model;
    lounge/table can have one (or inherit a configured room default).
    """
    candidate = life.radio_handoffs.pop((meeting.id, location), None)
    radio = meeting.local_radio
    if candidate is None or location in radio.channels or location == "gossip":
        return
    if location in {"lounge", "table"} and _explicit_seed(seed):
        return
    intent = candidate.personal
    if intent is not None and not intent_current(intent, life, meeting, location):
        intent = None
    available = _live(registry, candidate.source_id)
    # A station can disappear between move and bind. Do not start a different
    # station or any recorded fixture merely because the old one vanished.
    identifier = candidate.source_id if candidate.source_id in registry else seed["source_id"]
    radio.channels[location] = {
        "revision": 0,
        "source_id": identifier,
        "playback": candidate.desired if available and intent is None else "stopped",
        "position_ms": 0,
        "started_at_ms": now,
        "changed_by": None,
    }
    return intent
