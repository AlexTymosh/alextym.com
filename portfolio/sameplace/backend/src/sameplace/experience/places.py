"""Bounded durable place tree, explicit per-node ACL, and private short-retention feed.

Parent links are immutable in V1; a newly generated node cannot form a cycle.
Membership in a parent/child never implies membership in any other node or room.
"""

import json
from typing import Annotated
from uuid import uuid4

from pydantic import StringConstraints

from ..rooms.models import Command, Model, Name, Versioned
from ..rooms.service import RoomService, hash_value, require, room_key, user
from ..social.company import visible
from ..social.directory_policy import eligible
from ..social.service import DAY, blocked, profile, public

PlaceId = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
MAX_NODES = 100
MAX_INDEX = 40
MAX_MEMBERS = 40
MAX_DEPTH = 6
MAX_POSTS = 100
MAX_FEED_BYTES = 100_000


class PlaceCreate(Command):
    name: Name
    parent: PlaceId | None = None


class PlaceMember(Command):
    place_id: PlaceId
    target: PlaceId
    enabled: bool


class PlaceRead(Model):
    place_id: PlaceId


class PlacePost(Command):
    place_id: PlaceId
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class PlaceDelete(Command):
    place_id: PlaceId
    post_id: PlaceId


class PlaceAssign(Versioned):
    place_id: PlaceId | None = None


def index_key(uid):
    return "places_user_" + hash_value(uid)


def index(unit, uid):
    return unit.get(index_key(uid)) or {"ids": []}


def node_key(place_id):
    return "place_" + place_id


def authorized(unit, place_id, uid):
    node = unit.get(node_key(place_id))
    require(node and uid in node["members"], 404, "PLACE_NOT_FOUND")
    return node


def attach_place(unit, actor, room, place_id):
    if place_id is not None:
        authorized(unit, place_id, actor.uid)
    room["place_id"] = place_id


class PlaceService:
    def __init__(self, store, access, now=None):
        self.store = store
        self.access = access
        self.rooms = RoomService(store, now)

    def list(self, actor):
        def read(unit):
            ids = index(unit, actor.uid)["ids"]
            rows = []
            for place_id in ids:
                node = unit.get(node_key(place_id))
                if not node or actor.uid not in node["members"]:
                    continue
                # Hide even parent identifiers unless this account can access the parent.
                parent = node["parent"] if node["parent"] in ids else None
                row = {
                    "id": place_id,
                    "name": node["name"],
                    "parent": parent,
                    "owner": node["owner"] == actor.uid,
                }
                if row["owner"]:
                    row["members"] = [
                        public(profile(unit, uid)) for uid in node["members"] if uid != actor.uid
                    ]
                rows.append(row)
            return {"places": rows}

        return self.store.run(read)

    def create(self, actor, command):
        place_id = uuid4().hex

        def execute(unit, now, previous):
            require(
                actor.platform_owner or user(unit, actor.uid)["approved"], 403, "CREATOR_REQUIRED"
            )
            if previous:
                authorized(unit, previous["subject"], actor.uid)
                return {"id": previous["subject"]}, False
            parent = authorized(unit, command.parent, actor.uid) if command.parent else None
            if parent:
                require(parent["owner"] == actor.uid or actor.platform_owner)
            depth = parent["depth"] + 1 if parent else 1
            require(depth <= MAX_DEPTH, 409, "PLACE_LIMIT")
            registry = unit.get("places_count_v1") or {"count": 0}
            own = index(unit, actor.uid)
            require(
                registry["count"] < MAX_NODES and len(own["ids"]) < MAX_INDEX, 409, "PLACE_LIMIT"
            )
            registry["count"] += 1
            own["ids"].append(place_id)
            unit.set("places_count_v1", registry)
            unit.set(index_key(actor.uid), own)
            unit.set(
                node_key(place_id),
                {
                    "id": place_id,
                    "name": command.name,
                    "owner": actor.uid,
                    "members": [actor.uid],
                    "parent": command.parent,
                    "depth": depth,
                },
            )
            return {"id": place_id}, True

        return self.rooms.execute_command(actor, "place.create", "places", command, execute)

    def membership(self, actor, command):
        def execute(unit, now, previous):
            node = authorized(unit, command.place_id, actor.uid)
            require(node["owner"] == actor.uid)
            mapping = unit.get("public_" + command.target)
            require(mapping and mapping["uid"] != actor.uid, 404, "PROFILE_NOT_FOUND")
            uid = mapping["uid"]
            if previous:
                return {"id": node["id"]}, False
            own, other = profile(unit, actor.uid), profile(unit, uid)
            target_index = index(unit, uid)
            if command.enabled:
                require(
                    eligible(unit, uid, self.access)
                    and own["friends"].get(uid) == other["friends"].get(actor.uid) == "accepted"
                    and not blocked(own, other)
                    and visible(other, actor.uid, "allow_friend_invites"),
                    403,
                    "NOTIFICATION_CONSENT",
                )
                if uid in node["members"]:
                    return {"id": node["id"]}, False
                require(
                    len(node["members"]) < MAX_MEMBERS and len(target_index["ids"]) < MAX_INDEX,
                    409,
                    "PLACE_LIMIT",
                )
                node["members"].append(uid)
                target_index["ids"].append(node["id"])
            else:
                node["members"] = [member for member in node["members"] if member != uid]
                target_index["ids"] = [item for item in target_index["ids"] if item != node["id"]]
            unit.set(node_key(node["id"]), node)
            unit.set(index_key(uid), target_index)
            return {"id": node["id"]}, True

        return self.rooms.execute_command(actor, "place.member", command.place_id, command, execute)

    def assign(self, actor, slug, command):
        def execute(unit, now, previous):
            room = self.rooms.authorized_room(unit, slug, actor)
            require(room["owner_uid"] == actor.uid)
            if previous:
                return {"id": room["id"]}, False
            require(room["version"] == command.version, 409, "STALE_VERSION")
            attach_place(unit, actor, room, command.place_id)
            room["version"] += 1
            unit.set(room_key(room["id"]), room)
            return {"id": room["id"]}, True

        return self.rooms.execute_command(actor, "place.assign", slug, command, execute)

    def feed(self, actor, place_id):
        def read(unit):
            authorized(unit, place_id, actor.uid)
            now = self.rooms.now()
            record = unit.get("place_feed_" + place_id) or {"posts": []}
            return {
                "posts": [
                    {k: v for k, v in post.items() if k != "uid"}
                    | {"mine": post["uid"] == actor.uid}
                    for post in record["posts"]
                    if post["expires_at_ms"] > now
                ]
            }

        return self.store.run(read)

    def post(self, actor, command):
        post_id = uuid4().hex

        def execute(unit, now, previous):
            authorized(unit, command.place_id, actor.uid)
            if previous:
                return {"id": previous["subject"]}, False
            key = "place_feed_" + command.place_id
            record = unit.get(key) or {"posts": []}
            rows = [post for post in record["posts"] if post["expires_at_ms"] > now]
            rows.append(
                {
                    "id": post_id,
                    "uid": actor.uid,
                    "sender": public(profile(unit, actor.uid)),
                    "text": command.text,
                    "created_at_ms": now,
                    "expires_at_ms": now + 30 * DAY,
                }
            )
            require(
                len(rows) <= MAX_POSTS
                and len(json.dumps(rows, ensure_ascii=False).encode()) <= MAX_FEED_BYTES,
                409,
                "PLACE_FEED_LIMIT",
            )
            unit.set(key, {"posts": rows})
            return {"id": post_id}, True

        return self.rooms.execute_command(actor, "place.post", command.place_id, command, execute)

    def delete(self, actor, command):
        def execute(unit, now, previous):
            node = authorized(unit, command.place_id, actor.uid)
            if previous:
                return {"id": command.post_id}, False
            key = "place_feed_" + command.place_id
            record = unit.get(key) or {"posts": []}
            row = next((p for p in record["posts"] if p["id"] == command.post_id), None)
            require(
                row and (row["uid"] == actor.uid or node["owner"] == actor.uid),
                404,
                "PLACE_NOT_FOUND",
            )
            unit.set(
                key,
                {
                    "posts": [
                        p
                        for p in record["posts"]
                        if p["id"] != command.post_id and p["expires_at_ms"] > now
                    ]
                },
            )
            return {"id": command.post_id}, True

        return self.rooms.execute_command(actor, "place.delete", command.place_id, command, execute)
