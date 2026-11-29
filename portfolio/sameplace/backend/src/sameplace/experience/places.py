"""Bounded place DAG with typed parent edges and independent ACLs.

Legacy parent pointers are read as containment edges; writes preserve legacy projection.
Edges never imply membership in an ancestor, descendant or room.
"""

import json
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints

from ..rooms.models import Command, Model, Name, Versioned
from ..rooms.service import RoomService, can, hash_value, require, room_key, user
from ..social.company import visible
from ..social.directory_policy import eligible
from ..social.service import DAY, blocked, profile, public

PlaceId = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
MAX_NODES = 100
MAX_INDEX = 40
MAX_MEMBERS = 40
MAX_PARENTS = 8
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
    new_place_name: Name | None = None


class ParentLink(Model):
    parent_id: PlaceId
    kind: Literal["contains", "geography", "community", "interest", "collection"] = "contains"


class PlaceLinks(Command):
    place_id: PlaceId
    parents: list[ParentLink] = Field(max_length=MAX_PARENTS)
    revision: int = Field(ge=0)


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


def links_of(node):
    if "parents" in node:
        return node["parents"]
    return [{"parent_id": node["parent"], "kind": "contains"}] if node.get("parent") else []


def create_node(unit, actor, name, place_id, parent=None):
    if parent:
        authorized(unit, parent, actor.uid)
    registry = unit.get("places_count_v1") or {"count": 0}
    own = index(unit, actor.uid)
    require(registry["count"] < MAX_NODES and len(own["ids"]) < MAX_INDEX, 409, "PLACE_LIMIT")
    require(unit.get(node_key(place_id)) is None, 409, "REQUEST_CONFLICT")
    registry["count"] += 1
    own["ids"].append(place_id)
    unit.set("places_count_v1", registry)
    unit.set(index_key(actor.uid), own)
    unit.set(
        node_key(place_id),
        {
            "id": place_id,
            "name": name,
            "owner": actor.uid,
            "members": [actor.uid],
            "parent": parent,
            "parents": [{"parent_id": parent, "kind": "contains"}] if parent else [],
            "revision": 1,
        },
    )
    return place_id


def attach_place(unit, actor, room, place_id, new_place_name=None):
    require(not (place_id and new_place_name), 422, "INVALID_REQUEST")
    if new_place_name:
        place_id = create_node(unit, actor, new_place_name, uuid4().hex)
    elif place_id is not None:
        authorized(unit, place_id, actor.uid)
    room["place_id"] = place_id


def validate_graph(unit, child_id, parents):
    """All graph edits read ancestor documents in the same transaction as the write.

    Concurrent opposing edges conflict and retry under Firestore's transaction semantics.
    The global node cap also bounds traversal without assuming geography or a fixed depth.
    """
    seen = set()
    pending = [link["parent_id"] for link in parents]
    while pending:
        item = pending.pop()
        require(item != child_id, 409, "PLACE_CYCLE")
        if item in seen:
            continue
        seen.add(item)
        require(len(seen) <= MAX_NODES, 409, "PLACE_LIMIT")
        node = unit.get(node_key(item))
        require(node is not None, 409, "PLACE_NOT_FOUND")
        pending.extend(link["parent_id"] for link in links_of(node))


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
                # Never reveal an ancestor identifier without current access to that ancestor.
                parents = [
                    link
                    for link in links_of(node)
                    if link["parent_id"] in ids
                    and actor.uid
                    in (unit.get(node_key(link["parent_id"])) or {}).get("members", [])
                ]
                parent = parents[0]["parent_id"] if parents else None
                row = {
                    "id": place_id,
                    "name": node["name"],
                    "parent": parent,
                    "parents": parents,
                    "revision": node.get("revision", 0),
                    "owner": node["owner"] == actor.uid or actor.platform_owner,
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
            create_node(unit, actor, command.name, place_id, command.parent)
            return {"id": place_id}, True

        return self.rooms.execute_command(actor, "place.create", "places", command, execute)

    def links(self, actor, command):
        def execute(unit, now, previous):
            node = authorized(unit, command.place_id, actor.uid)
            require(node["owner"] == actor.uid or actor.platform_owner)
            if previous:
                return {"id": node["id"]}, False
            require(node.get("revision", 0) == command.revision, 409, "STALE_VERSION")
            visible_ids = set(index(unit, actor.uid)["ids"])
            # Preserve edges that the editor cannot currently see; do not disclose them.
            hidden = [
                link
                for link in links_of(node)
                if link["parent_id"] not in visible_ids
                or actor.uid not in (unit.get(node_key(link["parent_id"])) or {}).get("members", [])
            ]
            selected = [link.model_dump() for link in command.parents]
            for link in selected:
                authorized(unit, link["parent_id"], actor.uid)
            parents = hidden + selected
            require(len(parents) <= MAX_PARENTS, 409, "PLACE_LIMIT")
            require(
                len({link["parent_id"] for link in parents}) == len(parents), 422, "INVALID_REQUEST"
            )
            validate_graph(unit, node["id"], parents)
            node["parents"] = parents
            node["parent"] = parents[0]["parent_id"] if parents else None
            node["revision"] = node.get("revision", 0) + 1
            unit.set(node_key(node["id"]), node)
            return {"id": node["id"]}, True

        return self.rooms.execute_command(actor, "place.links", command.place_id, command, execute)

    def membership(self, actor, command):
        def execute(unit, now, previous):
            node = authorized(unit, command.place_id, actor.uid)
            require(node["owner"] == actor.uid or actor.platform_owner)
            mapping = unit.get("public_" + command.target)
            require(
                mapping and mapping["uid"] not in {actor.uid, node["owner"]},
                404,
                "PROFILE_NOT_FOUND",
            )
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
            require(can(room, actor.uid, "designer"))
            if previous:
                return {"id": room["id"]}, False
            require(room["version"] == command.version, 409, "STALE_VERSION")
            attach_place(unit, actor, room, command.place_id, command.new_place_name)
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
