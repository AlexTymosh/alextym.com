"""Read-only diagnostic over an explicitly supplied, bounded collection snapshot.

Find candidate references, not deletion eligibility. No runtime presence or raw payload output.
"""

from collections import Counter

from .retirement import RETIRED_INTERIORS, RETIRED_LAYOUTS


def _retired_scene(value):
    return isinstance(value, dict) and (
        any(
            value.get(field) in choices
            for field, choices in (("background", RETIRED_INTERIORS), ("layout", RETIRED_LAYOUTS))
            if isinstance(value.get(field), str)
        )
    )


def _retired_count(value):
    if isinstance(value, dict):
        return int(_retired_scene(value)) + sum(_retired_count(item) for item in value.values())
    if isinstance(value, list):
        return sum(_retired_count(item) for item in value)
    return 0


def _tokens(value):
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _tokens(item)
    elif isinstance(value, list):
        for item in value:
            yield from _tokens(item)
    elif isinstance(value, str):
        yield value


# Longest first: unknown families remain visible as other, never omitted silently.
_FAMILIES = (
    ("activity_state_", "game_state"),
    ("activity_index_", "game_index"),
    ("activity_seat_", "game_seat_lock"),
    ("activity_", "game_record_or_auxiliary"),
    ("child_rooms_", "child_locations"),
    ("scene_library_", "scene_library"),
    ("personal_groups_", "personal_groups"),
    ("calendar_event_", "calendar_event"),
    ("calendar_index_", "calendar_index"),
    ("places_user_", "place_index"),
    ("place_", "shared_place"),
    ("room_", "room"),
    ("slug_", "slug_mapping"),
    ("decor_", "decor"),
    ("social_", "social_profile"),
    ("user_", "membership_index"),
    ("chat_", "chat"),
    ("command_", "command_receipt"),
    ("audit_", "audit"),
)


def _family(key):
    return next((family for prefix, family in _FAMILIES if key.startswith(prefix)), "other")


def inventory(records, *, scan_complete=False):
    """Return counts and opaque room IDs only; never grant permission to delete."""
    rooms = {
        key.removeprefix("room_"): value
        for key, value in records.items()
        if _family(key) == "room" and value.get("id") == key.removeprefix("room_")
    }
    affected = {}
    for rid, room in rooms.items():
        reasons = []
        if room.get("interior") in RETIRED_INTERIORS:
            reasons.append("interior")
        if _retired_count(records.get("decor_" + rid, {})):
            reasons.append("published_scene")
        if reasons:
            affected[rid] = reasons
    library_counts = {
        key: _retired_count(record)
        for key, record in records.items()
        if _family(key) == "scene_library"
    }
    references = {rid: Counter() for rid in affected}
    # Link activity IDs to their parent. Do not deserialize encoded game state.
    targets = {rid: {rid} for rid in affected}
    for key, record in records.items():
        rid = record.get("room_id")
        if isinstance(rid, str) and rid in targets and key.startswith("activity_"):
            aid = record.get("id")
            if isinstance(aid, str) and key == "activity_" + aid:
                targets[rid].add(aid)
    for rid, ids in targets.items():
        children = records.get("child_rooms_" + rid, {}).get("rooms", {})
        if isinstance(children, dict):
            ids.update(children)
            for child in children.values():
                if isinstance(child, dict) and isinstance(child.get("activity_id"), str):
                    ids.add(child["activity_id"])
    for key, record in records.items():
        tokens = set(_tokens(record))
        for rid, ids in targets.items():
            if tokens.intersection(ids) or any(key == rid or key.endswith("_" + i) for i in ids):
                references[rid][_family(key)] += 1
    return {
        "scan_complete": scan_complete,
        "documents_scanned": len(records),
        "rooms_scanned": len(rooms),
        "affected_rooms": [
            {
                "room_id": rid,
                "status": (
                    rooms[rid]["status"]
                    if rooms[rid].get("status") in ("active", "archived")
                    else "unknown"
                ),
                "reasons": reasons,
                "candidate_reference_documents": dict(sorted(references[rid].items())),
                "invitation_records": len(rooms[rid].get("invites", {})),
                "member_records": len(rooms[rid].get("members", {})),
            }
            for rid, reasons in sorted(affected.items())
        ],
        "orphan_retired_decor_documents": sum(
            _retired_count(record) > 0
            for key, record in records.items()
            if _family(key) == "decor" and key.removeprefix("decor_") not in rooms
        ),
        "affected_scene_libraries": sum(count > 0 for count in library_counts.values()),
        "retired_library_scenes": sum(library_counts.values()),
        "documents_by_family": dict(sorted(Counter(map(_family, records)).items())),
        "deletion_authorized": False,
        "live_presence_checked": False,
        "limitations": [
            "Candidate exact-token references only; opaque/encoded or external data not traversed.",
            "A bounded read is not a transactionally consistent maintenance snapshot.",
            "Live meetings, assets, external collections and historical retention need review.",
        ],
    }
