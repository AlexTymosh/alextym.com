"""Internal reconnect handoff on the existing ActivityHost transaction boundary.

The caller must serialize this with pump, input, finish and room policy changes.
No public route, independent socket, account creation or durable game physics.
"""

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.service import RoomError, require
from .. import persistence as p
from .host_lifecycle import _current, _module
from .hub_access import capture, matches_fence
from .runtime import MAX_SEQ, Binding, RuntimeErrorCode


def _pending(session, fence, previous, now):
    if (session.activity_id, session.epoch) != (fence.activity_id, fence.epoch):
        raise RuntimeErrorCode("STALE_FENCE")
    if session.phase not in ("running", "paused"):
        raise RuntimeErrorCode("SESSION_TERMINAL")
    current = session.controllers.get(previous.seat)
    if (
        current is None
        or current.binding != previous
        or current.retired
        or current.disconnected_until is None
        or now >= current.disconnected_until
    ):
        raise RuntimeErrorCode("RECONNECT_UNAVAILABLE")


def rebind_controller(access, fence, session, actor, slug, connection, previous):
    """Reconnect a known human seat; return a freshly authorized LiveGrant.

    ``previous`` is selected by the serialized server owner, not a client seat
    claim. The old lease must be absent and ordinary disconnect grace active.
    Storage rejection rolls back; ambiguous commit or post-commit failure stops
    the RAM session so it cannot keep accepting an inconsistent controller.
    The owner must finalize that interruption through LifecycleCoordinator.
    """
    host = access.host
    hub = access.hub
    _pending(session, fence, previous, access.clock())
    if previous.generation >= MAX_SEQ or previous.connection == connection:
        raise RuntimeErrorCode("INVALID_REBIND")
    replacement = Binding(previous.seat, connection, previous.generation + 1)
    if any(
        c.binding.connection == connection and not c.retired for c in session.controllers.values()
    ):
        raise RuntimeErrorCode("INVALID_REBIND")
    stamp, proof = capture(hub, host.process_id, slug, actor.uid, connection, fence.activity_id)
    require(matches_fence(stamp, host.process_id, fence), 409, "STALE_FENCE")
    require(previous.connection not in proof.live(actor.uid), 409, "CONTROLLER_STALE")

    def execute(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
        host._present(room, actor, proof)
        record, index = _current(host, unit, fence)
        _module(host, record)
        require(
            room["id"] == fence.room_id
            and record.get("realtime_marker") == {**fence.marker(), "terminal": None}
            and record["lifecycle"] == "running"
            and record.get("state_revision") is None
            and index["active"] == fence.activity_id
            and fence.activity_id in index["unfinished"],
            409,
            "STALE_FENCE",
        )
        # Existing sessions retain access after unpublication or room deselection.
        # Membership and licence revocation still fail closed via host._access.
        ref = ModuleRef.model_validate(record["module"])
        host._access(unit, room, actor.uid, ref)
        child = child_rooms.find(unit, room["id"], stamp.scope_id)
        require(
            child
            and child["activity_id"] == fence.activity_id
            and child_rooms.primary(child) == record["module"]
            and p.public_id(actor.uid) in child["grants"],
            403,
            "ACCESS_DENIED",
        )
        require(previous.seat < len(record["seats"]), 409, "CONTROLLER_STALE")
        seat = record["seats"][previous.seat]
        require(
            seat["uid"] == actor.uid
            and seat["seat_id"] not in record.get("retired_seats", [])
            and seat["generation"] == previous.generation
            and seat["connection"] == previous.connection,
            409,
            "CONTROLLER_STALE",
        )
        p.check_lock(unit, record, seat)
        seat.update(connection=connection, generation=replacement.generation)
        record["revision"] += 1
        unit.set(p.lock_key(actor.uid), p.lock_value(record, seat))
        p.save_activity(unit, record)

    # No Hub.lock across provider I/O; no RAM changes in retryable callback.
    try:
        host.store.run(execute)
    except RoomError:
        # A known transactional rejection has not changed the durable controller.
        raise
    except Exception:
        # Provider failure can be commit-ambiguous. Never continue on old RAM.
        session.interrupt()
        raise

    try:
        latest, proof_after = capture(
            hub, host.process_id, slug, actor.uid, connection, fence.activity_id
        )
        require(
            latest == stamp and previous.connection not in proof_after.live(actor.uid),
            409,
            "RETRY_REALTIME",
        )
        grant = access.issue(actor, slug, connection, fence)
        require(grant.stamp == stamp and grant.binding == replacement, 409, "CONTROLLER_STALE")
        now = access.clock()
        _pending(session, fence, previous, now)
        # Expiration is normally processed by the owner pump. If another grace
        # deadline passed during I/O, fail closed before mutating any controllers.
        if any(
            c.disconnected_until is not None and now >= c.disconnected_until
            for c in session.controllers.values()
        ):
            raise RuntimeErrorCode("RECONNECT_UNAVAILABLE")
        access.check(grant, fence)
        session.rebind(fence.epoch, previous, replacement, now)
        return grant
    except Exception:
        session.interrupt()
        raise
