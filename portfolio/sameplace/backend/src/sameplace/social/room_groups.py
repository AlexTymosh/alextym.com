"""Private, bounded personal room collections; never grant room access."""

from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints, model_validator

from ..rooms.models import Command
from ..rooms.service import hash_value, member, require, room_key, user

MAX_GROUPS = 20
MAX_LINKS = 100
Identifier = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class GroupCommand(Command):
    revision: int = Field(ge=0, le=2**53 - 1)
    action: Literal["create", "rename", "delete", "add", "remove", "move"]
    group_id: Identifier | None = None
    name: Name | None = None
    room_id: Identifier | None = None
    direction: Literal["up", "down"] | None = None

    @model_validator(mode="after")
    def validate_action(self):
        supplied = {
            key
            for key in ("group_id", "name", "room_id", "direction")
            if getattr(self, key) is not None
        }
        expected = {
            "create": {"name"},
            "rename": {"group_id", "name"},
            "delete": {"group_id"},
            "add": {"group_id", "room_id"},
            "remove": {"group_id", "room_id"},
            "move": {"group_id", "direction"},
        }[self.action]
        if supplied != expected or (self.name and any(ord(c) < 32 for c in self.name)):
            raise ValueError("Invalid group command")
        return self


def groups_key(uid):
    return "personal_groups_" + hash_value(uid)


def read_groups(unit, uid):
    return unit.get(groups_key(uid)) or {"schema_version": 1, "revision": 0, "groups": []}


def project_groups(record, active_ids):
    """Return no room reference that is absent from the authorized active snapshot."""
    return {
        "revision": record["revision"],
        "groups": [
            {
                "id": group["id"],
                "name": group["name"],
                "room_ids": [room_id for room_id in group["room_ids"] if room_id in active_ids],
            }
            for group in record["groups"]
        ],
    }


def active_room_ids(unit, uid, candidates):
    index = set(user(unit, uid)["rooms"])
    visible = set()
    for room_id in sorted(set(candidates) & index):
        room = unit.get(room_key(room_id))
        if room and room["status"] == "active" and member(room, uid):
            visible.add(room_id)
    return visible


def mutate_groups(unit, actor, command, previous, created_id):
    record = read_groups(unit, actor.uid)
    groups = record["groups"]
    if not previous:
        require(record["revision"] == command.revision, 409, "STALE_VERSION")
        group = next((g for g in groups if g["id"] == command.group_id), None)
        if command.action != "create":
            require(group is not None, 404, "GROUP_NOT_FOUND")
        if command.action in {"create", "rename"}:
            require(
                all(
                    g["id"] == command.group_id or g["name"].casefold() != command.name.casefold()
                    for g in groups
                ),
                409,
                "GROUP_NAME_CONFLICT",
            )
        if command.action == "create":
            require(len(groups) < MAX_GROUPS, 409, "GROUP_LIMIT")
            groups.append({"id": created_id, "name": command.name, "room_ids": []})
        elif command.action == "rename":
            group["name"] = command.name
        elif command.action == "delete":
            groups.remove(group)
        elif command.action in {"add", "remove"}:
            # Both operations require current access, so probing an unavailable ID
            # cannot disclose whether a hidden reference exists. Delete is always allowed.
            require(
                command.room_id in active_room_ids(unit, actor.uid, [command.room_id]),
                404,
                "ROOM_NOT_FOUND",
            )
            ids = group["room_ids"]
            if command.action == "add" and command.room_id not in ids:
                require(sum(len(g["room_ids"]) for g in groups) < MAX_LINKS, 409, "GROUP_LIMIT")
                ids.append(command.room_id)
            elif command.action == "remove" and command.room_id in ids:
                ids.remove(command.room_id)
        elif command.action == "move":
            old = groups.index(group)
            new = old + (-1 if command.direction == "up" else 1)
            if 0 <= new < len(groups):
                groups[old], groups[new] = groups[new], groups[old]
        # A successful command advances revision even for an already-satisfied
        # action; the shared receipt then makes exact replays safe.
        record["revision"] += 1
        unit.set(groups_key(actor.uid), record)
    ids = {room_id for group in groups for room_id in group["room_ids"]}
    return project_groups(record, active_room_ids(unit, actor.uid, ids)), not previous


def change_groups(service, actor, command):
    created_id = uuid4().hex

    def execute(unit, _now, previous):
        service._scope(unit, actor)
        return mutate_groups(unit, actor, command, previous, created_id)

    # The subject is intentionally constant: no private group name or room ID
    # in the command receipt subject or audit event.
    return service._command(actor, "room_groups", "personal_groups", command, execute)
