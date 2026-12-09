"""Realtime organizer continuity, independent of seat replacement."""

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.service import can, require
from .. import persistence as p
from .host_lifecycle import _current, _module
from .hub_access import SECOND

ORGANIZER_GRACE_NS = 30 * SECOND


def continuity(now, missing_since, *, available, confirmed, candidates, paused):
    """Return (missing_since, target, resume). Candidates are trusted, ordered UIDs.

    A transient disconnect gives the current organizer time to reconnect.
    Confirmed scope departure allows immediate handoff, but an orphan pause
    is still given the bounded real-time grace. Never select a bot or grant a role.
    """
    if available and not confirmed:
        return None, None, False
    since = now if missing_since is None else missing_since
    expired = now - since >= ORGANIZER_GRACE_NS
    if candidates and (confirmed or expired):
        return since, candidates[0], False
    return since, None, expired and paused


def transfer_organizer(host, fence, slug, actor, scope_id, previous, target, binding):
    """Commit only an existing admitted, authorized active human controller.

    Caller serializes with the match owner and fences grants before the write.
    Presence is captured by the owner; this transaction rechecks durable roles,
    scope, lock, process and activity. It cannot grant membership or a room role.
    """

    def execute(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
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
        require(record["organizer"] == previous and target != previous, 409, "STALE_VERSION")
        require(can(room, target, "organizer"), 403, "ACCESS_DENIED")
        ref = ModuleRef.model_validate(record["module"])
        host._access(unit, room, target, ref)
        child = child_rooms.find(unit, room["id"], scope_id)
        require(
            child
            and child["activity_id"] == fence.activity_id
            and child_rooms.primary(child) == record["module"]
            and p.public_id(target) in child["grants"],
            403,
            "ACCESS_DENIED",
        )
        require(0 <= binding.seat < len(record["seats"]), 409, "CONTROLLER_STALE")
        seat = record["seats"][binding.seat]
        require(
            seat["uid"] == target
            and seat["seat_id"] not in record.get("retired_seats", [])
            and seat["connection"] == binding.connection
            and seat["generation"] == binding.generation,
            409,
            "CONTROLLER_STALE",
        )
        p.check_lock(unit, record, seat)
        p.transfer_retired_organizer(unit, record)
        record.update(organizer=target, transfer=None)
        record["revision"] += 1
        p.save_activity(unit, record)

    host.store.run(execute)
