"""Room SDK persistence: bounded durable child identities and admission grants.

No transport, game, renderer or provider imports. Call only inside an authorized
parent-room unit of work. Public participant IDs are references, not credentials.
"""

from .service import require

MAX_ROOMS = 12
MAX_GRANTS = 100


def key(parent_id):
    return "child_rooms_" + parent_id


def load(unit, parent_id):
    data = unit.get(key(parent_id)) or {"schema_version": 1, "rooms": {}}
    require(data["schema_version"] == 1, 409, "ROOM_NOT_FOUND")
    return data


def find(unit, parent_id, child_id):
    return load(unit, parent_id)["rooms"].get(child_id)


def primary(row):
    return row["modules"]["primary"]


def by_session(unit, parent_id, activity_id):
    return next(
        (
            row
            for row in load(unit, parent_id)["rooms"].values()
            if row["activity_id"] == activity_id
        ),
        None,
    )


def create(unit, parent_id, child_id, module, owner, grants, isolate, activity_id=None):
    data = load(unit, parent_id)
    require(child_id not in data["rooms"], 409, "STALE_VERSION")
    require(len(data["rooms"]) < MAX_ROOMS, 409, "ACTIVITY_STORAGE_LIMIT")
    if activity_id is not None:
        require(
            not any(r["activity_id"] == activity_id for r in data["rooms"].values()),
            409,
            "STALE_VERSION",
        )
    admitted = sorted(set(grants))
    require(bool(admitted), 422, "INVALID_ROSTER")
    require(len(admitted) <= MAX_GRANTS, 409, "MEMBERSHIP_LIMIT")
    row = {
        "id": child_id,
        "kind": "activity",
        "modules": {"primary": module},
        "owner": owner,
        "grants": admitted,
        "isolate": isolate,
        "activity_id": activity_id,
    }
    data["rooms"][child_id] = row
    unit.set(key(parent_id), data)
    return row


def grant(unit, parent_id, child_id, participant):
    data = load(unit, parent_id)
    row = data["rooms"].get(child_id)
    require(row is not None, 404, "ROOM_NOT_FOUND")
    if participant not in row["grants"]:
        require(len(row["grants"]) < MAX_GRANTS, 409, "MEMBERSHIP_LIMIT")
        row["grants"].append(participant)
        row["grants"].sort()
        unit.set(key(parent_id), data)
    return row


def bind(unit, parent_id, child_id, activity_id, module, participants):
    """Same transaction as creating the authoritative session and its receipt."""
    data = load(unit, parent_id)
    row = data["rooms"].get(child_id)
    require(row and primary(row) == module, 409, "RETRY_REALTIME")
    require(set(participants) <= set(row["grants"]), 403, "ACCESS_DENIED")
    require(row["activity_id"] in {None, activity_id}, 409, "ACTIVITY_SLOT_OCCUPIED")
    require(
        not any(
            r["id"] != child_id and r["activity_id"] == activity_id for r in data["rooms"].values()
        ),
        409,
        "STALE_VERSION",
    )
    if row["activity_id"] is None:
        row["activity_id"] = activity_id
        unit.set(key(parent_id), data)
    return row


def retire(unit, parent_id, child_id, *, terminal):
    """Close an empty draft or terminal room; never delete an unfinished game."""
    data = load(unit, parent_id)
    row = data["rooms"].get(child_id)
    if row and (row["activity_id"] is None or terminal):
        del data["rooms"][child_id]
        unit.set(key(parent_id), data)
        return True
    return False


def prune(unit, parent_id, allowed):
    """Parent ACL changes revoke child grants in the same transaction."""
    data = load(unit, parent_id)
    changed = False
    for child_id, row in list(data["rooms"].items()):
        grants = [person for person in row["grants"] if person in allowed]
        if grants != row["grants"]:
            row["grants"] = grants
            changed = True
        if not grants and row["activity_id"] is None:
            del data["rooms"][child_id]
            changed = True
    if changed:
        unit.set(key(parent_id), data)


def reset_completed(unit, parent_id, child_id, expected_activity_id, *, terminal):
    """Detach a terminal session, keeping the room and grants; caller proves completion.

    The immutable activity and ranking records are not modified.
    """
    require(terminal, 409, "INVALID_ACTIVITY_PHASE")
    data = load(unit, parent_id)
    row = data["rooms"].get(child_id)
    require(
        row and row["activity_id"] == expected_activity_id and expected_activity_id,
        409,
        "STALE_VERSION",
    )
    row["activity_id"] = None
    unit.set(key(parent_id), data)
    return row
