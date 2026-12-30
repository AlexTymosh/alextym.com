"""Offline planning for a minimal archived-room migration; never deletes documents."""

import json
import re
from copy import deepcopy

from .retirement import RETIRED_INTERIORS
from .retirement_inventory import inventory

ROOM_ID = re.compile(r"[0-9a-f]{32}\Z")


def prepare(records, expected_ids):
    """Return a redacted plan and private before/after pairs. Fail closed on surprises."""
    blockers = []
    changes = []
    private = {}
    found = set()
    if not expected_ids or not all(ROOM_ID.fullmatch(rid) for rid in expected_ids):
        raise ValueError("Expected opaque room IDs are invalid")
    observed = inventory(records, scan_complete=True)
    if observed["affected_scene_libraries"] or observed["orphan_retired_decor_documents"]:
        blockers.append("Retired scene libraries or orphan decor require separate review")
    for key, room in sorted(records.items()):
        if not key.startswith("room_"):
            continue
        rid = key.removeprefix("room_")
        if not ROOM_ID.fullmatch(rid) or room.get("id") != rid:
            blockers.append("Unexpected room-family document")
            continue
        interior = room.get("interior")
        cover = room.get("catalogue_cover")
        retired_cover = (
            isinstance(cover, dict)
            and isinstance(cover.get("asset"), str)
            and cover["asset"] in RETIRED_INTERIORS
        )
        retired_interior = isinstance(interior, str) and interior in RETIRED_INTERIORS
        if not retired_interior and not retired_cover:
            continue
        found.add(rid)
        if rid not in expected_ids:
            blockers.append(f"Additional room or cached cover: {rid}")
            continue
        if room.get("status") != "archived" or room.get("transfer") is not None:
            blockers.append(f"Not an idle archived record: {rid}")
            continue
        if "decor_" + rid in records:
            blockers.append(f"Published decor requires separate review: {rid}")
            continue
        if not retired_interior:
            blockers.append(f"Only cached cover is retired: {rid}")
            continue
        version = room.get("version")
        capacity = room.get("capacity")
        if (
            room.get("schema_version") != 1
            or type(version) is not int
            or not 1 <= version < 2**53 - 1
            or type(capacity) is not int
            or not 2 <= capacity <= 10
            or (cover is not None and not isinstance(cover, dict))
        ):
            blockers.append(f"Unexpected room schema: {rid}")
            continue
        # The owner chose to preserve records and settings. Change the interior only,
        # with a monotonic version; discard a stale retired cover only if one exists.
        target = "memory_wall_v11" if interior == "memory_wall" else "window_house"
        after = deepcopy(room)
        after.update(interior=target, version=version + 1)
        if retired_cover:
            after.pop("catalogue_cover")
        try:
            if json.loads(json.dumps(room, allow_nan=False)) != room:
                raise ValueError("Non-JSON round trip")
        except (ValueError, TypeError):
            blockers.append(f"Lossless JSON backup unavailable: {rid}")
            continue
        private[key] = {"before": deepcopy(room), "after": after}
        changes.append(
            {
                "room_id": rid,
                "from": interior,
                "to": target,
                "version": version,
                "remove_stale_cover": retired_cover,
            }
        )
    if found != expected_ids:
        blockers.append("Current room/cover selection differs from approved inventory input")
    for row in observed["affected_rooms"]:
        if "published_scene" in row["reasons"]:
            blockers.append(f"Retired published scene requires separate review: {row['room_id']}")
    return {
        "documents_scanned": len(records),
        "rooms_scanned": observed["rooms_scanned"],
        "changes": changes,
        "blockers": blockers,
        "ready_for_review": not blockers and len(changes) == len(expected_ids),
        "firestore_writes": 0,
        "firestore_deletes": 0,
        "live_presence_checked": False,
    }, private
