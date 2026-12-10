"""Read-only organizer directory over the existing room and activity indexes.

Never loads engine state, history, results, presence or media. No new index,
write, scheduler or lifecycle action. The live Room SDK remains authoritative.
"""

from ..contracts.activity_runtime import ModuleRef
from ..rooms import child_rooms
from ..rooms.service import MAX_INDEX, can, require, room_key, user
from . import persistence as p
from .module_catalog import MODULES
from .space_runtime import _can_enter, _legacy_room

ROOM_PAGE_SIZE = 4
UNFINISHED_PHASES = frozenset({"configuring", "ready", "running", "paused", "final_review"})


def _game(ref):
    spec = MODULES.get(ref.module_id)
    return spec is not None and spec.category == "games" and spec.runtime_installed


def _room_items(unit, host, actor, room):
    idx = p.index(unit, room["id"])
    unfinished = idx["unfinished"]
    children = child_rooms.load(unit, room["id"])["rooms"]
    require(len(unfinished) <= p.MAX_UNFINISHED, 503, "ACTIVITY_STORAGE_LIMIT")
    require(len(children) <= child_rooms.MAX_ROOMS, 503, "ACTIVITY_STORAGE_LIMIT")
    linked = {row["activity_id"]: row for row in children.values() if row["activity_id"]}
    participant = p.public_id(actor.uid)
    items = []
    for aid in dict.fromkeys(unfinished):
        record = p.activity(unit, room["id"], aid)
        if (
            record["organizer"] != actor.uid
            or record["lifecycle"] not in UNFINISHED_PHASES
            or record.get("discarded")
            or record.get("result_available")
        ):
            continue
        ref = ModuleRef.model_validate(record["module"])
        if not _game(ref):
            continue
        row = linked.get(aid) or _legacy_room(room, record)
        if child_rooms.primary(row) != record["module"]:
            continue
        if not _can_enter(unit, host, room, actor, row, record):
            continue
        items.append(
            {
                "space_id": row["id"],
                "activity_id": aid,
                "module_id": ref.module_id,
                "phase": record["lifecycle"],
            }
        )
    for row in children.values():
        if row["activity_id"] is not None or row["owner"] != participant:
            continue
        ref = ModuleRef.model_validate(child_rooms.primary(row))
        if _game(ref) and _can_enter(unit, host, room, actor, row, None):
            items.append(
                {
                    "space_id": row["id"],
                    "activity_id": None,
                    "module_id": ref.module_id,
                    "phase": "configuring",
                }
            )
    return items


def unfinished_page(host, actor, offset=0):
    require(type(offset) is int and 0 <= offset <= MAX_INDEX, 422, "INVALID_REQUEST")

    def read(unit):
        host._epoch(unit)
        ids = user(unit, actor.uid)["rooms"]
        require(len(ids) <= MAX_INDEX, 503, "MEMBERSHIP_LIMIT")
        ids = sorted(set(ids))
        page = ids[offset : offset + ROOM_PAGE_SIZE]
        groups = []
        for rid in page:
            room = unit.get(room_key(rid))
            if (
                not room
                or room["id"] != rid
                or room["status"] != "active"
                or not can(room, actor.uid, "organizer")
            ):
                continue
            items = _room_items(unit, host, actor, room)
            if items:
                groups.append(
                    {"room_id": rid, "slug": room["slug"], "name": room["name"], "games": items}
                )
        end = offset + len(page)
        return {
            "groups": groups,
            "next_offset": end if page and end < len(ids) else None,
        }

    return host.store.run(read)
