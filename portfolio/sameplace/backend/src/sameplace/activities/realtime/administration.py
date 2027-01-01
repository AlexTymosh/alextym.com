"""Owner-only intervention in one authorized Captains match."""

from typing import Annotated, Literal

from pydantic import StringConstraints

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.models import Command, Model, Slug
from ...rooms.service import RoomError, require
from .. import persistence as p
from .host_lifecycle import _epoch, interrupt_marked

MatchId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]


class MatchQuery(Model):
    slug: Slug


class MatchTarget(Model):
    activity_id: MatchId
    epoch: MatchId


class StopMatch(Command, MatchTarget):
    slug: Slug


class StopResult(Model):
    stopped: Literal[True]


def _room(host, unit, actor, slug):
    room = host.rooms.authorized_room(unit, slug, actor)
    require(room["owner_uid"] == actor.uid, 404, "ROOM_NOT_FOUND")
    return room


def _authorized_record(host, unit, actor, room, aid):
    record = p.activity(unit, room["id"], aid)
    child = child_rooms.by_session(unit, room["id"], aid)
    require(
        record["module"]["module_id"] == "battle_of_captains"
        and child
        and child_rooms.primary(child) == record["module"]
        and p.public_id(actor.uid) in child["grants"],
        404,
        "ACTIVITY_NOT_FOUND",
    )
    host._access(unit, room, actor.uid, ModuleRef.model_validate(record["module"]))
    return record, child["id"]


def inspect_match(host, actor, query):
    """Return only the identity needed for an explicit, non-retargetable stop."""
    require(actor.platform_owner)

    def read(unit):
        room = _room(host, unit, actor, query.slug)
        _epoch(host, unit)
        aid = p.index(unit, room["id"])["active"]
        require(aid, 404, "ACTIVITY_NOT_FOUND")
        record, _ = _authorized_record(host, unit, actor, room, aid)
        marker = record.get("realtime_marker")
        require(
            record["lifecycle"] == "running"
            and marker
            and marker["process_id"] == host.process_id
            and marker["terminal"] is None,
            404,
            "ACTIVITY_NOT_FOUND",
        )
        return MatchTarget(activity_id=aid, epoch=marker["epoch"])

    return host.store.run(read)


def stop_match(host, owner, actor, command):
    """Called by the same serialized worker as steering, ticks and delivery."""
    require(actor.platform_owner)
    aid = command.activity_id
    match = owner.matches.get(aid) if owner is not None else None

    def execute(unit, now, previous):
        room = _room(host, unit, actor, command.slug)
        _epoch(host, unit)
        index = p.index(unit, room["id"])
        if not previous:
            require(index["active"] == aid, 409, "STALE_VERSION")
        record, scope_id = _authorized_record(host, unit, actor, room, aid)
        if previous:
            # The receipt is bound to actor, slug, activity and epoch. A replay
            # never selects or modifies the room's next active game.
            return {"stopped": True}, False
        require(
            match is not None
            and match.authorization.stamp.scope_id == scope_id
            and match.authorization.stamp.slug == command.slug
            and match.fence.epoch == command.epoch
            and match.fence.room_id == room["id"]
            and match.fence.process_id == host.process_id
            and record.get("realtime_marker") == {**match.fence.marker(), "terminal": None}
            and owner.start_owner.session(match.fence).phase in ("running", "paused"),
            409,
            "STALE_VERSION",
        )
        record["revision"] += 1
        interrupt_marked(host, unit, record, index, now)
        p.save_activity(unit, record)
        return {"stopped": True}, True

    try:
        result = host.rooms.execute_command(actor, "captains.stop", command.slug, command, execute)
    except RoomError:
        # A rejected request must not invalidate steering or force a storage read.
        raise
    except Exception:
        # A provider failure can hide a committed write. Force a fresh check
        # before the scheduler can advance or deliver another frame.
        if match is not None and match.fence.epoch == command.epoch:
            match.stamp = None
        raise
    if match is not None and match.fence.epoch == command.epoch:
        # Normal scheduler finalization verifies the terminal marker and
        # releases the local reservation, without closing the parent socket.
        owner.start_owner.session(match.fence).interrupt()
    return result
