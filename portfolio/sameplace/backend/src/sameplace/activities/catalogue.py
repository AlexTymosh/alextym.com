"""Server-owned catalogue. No dynamic imports from database data, payments or polling."""

from .catalogue_models import EntryPolicy, RoomActivities
from .domino_pilot import domino_pilot_enabled
from .registry import Access
from ..rooms.service import RoomService, hash_value, member, require, room_key

CATALOGUE_KEY = "activity_catalogue_v1"
ITEMS = {
    "preferans": ("games", "skill.game_preferans", True),
    "domino": ("games", "skill.game_domino", False),
    "chess": ("games", "skill.game_chess", False),
    "quests": ("quests", "catalogue.quests", False),
    "watch_tv": ("watch_tv", "catalogue.watch_tv", False),
}


def _implemented(key):
    return key in ITEMS and (ITEMS[key][2] or (key == "domino" and domino_pilot_enabled()))


def catalogue(unit):
    stored = unit.get(CATALOGUE_KEY) or {"revision": 0, "entries": {}}
    return {
        "revision": stored["revision"],
        "entries": {
            key: EntryPolicy.model_validate(
                stored["entries"].get(
                    key,
                    {
                        "availability": "global" if implemented else "room_opt_in",
                        "licensing": "free",
                        "publication": "published" if implemented else "coming_soon",
                    },
                )
            )
            for key, (_, _, implemented) in ITEMS.items()
        },
    }


def settings(room):
    return RoomActivities.model_validate(room.get("activities", {}))


def activated(room, module_id, policy):
    selection = settings(room)
    if module_id == "domino":
        return module_id in selection.included and module_id not in selection.excluded
    return module_id not in selection.excluded and (
        module_id in selection.included
        or (selection.inherit_global and policy.availability == "global")
    )


def owner_licences(unit, room):
    owner = room.get("owner_uid") if room else None
    if not owner:
        return []
    return (unit.get("activity_user_licence_" + hash_value(owner)) or {}).get("modules", [])


def access_for(unit, room, uid, ref):
    key = ref.module_id
    if not _implemented(key):
        return Access(False, False, False, False, False)
    policy = catalogue(unit)["entries"][key]
    active = room["status"] == "active" and bool(member(room, uid))
    entitled = policy.licensing == "free" or key in room.get("activity_licences", [])
    # Publication controls new creation; saved versions stay readable to currently
    # entitled members. Removing a room activity is a new-session policy only.
    return Access(
        active,
        True,
        entitled,
        policy.licensing == "paid" and key in owner_licences(unit, room),
        policy.publication == "published" and activated(room, key, policy),
    )


def project(unit, room=None):
    current = catalogue(unit)
    rows = []
    user_licences = (
        owner_licences(unit, room)
        if room and any(v.licensing == "paid" for v in current["entries"].values())
        else []
    )
    for key, (category, label, _) in ITEMS.items():
        implemented = _implemented(key)
        policy = current["entries"][key]
        enabled = activated(room, key, policy) if room is not None else None
        entitled = policy.licensing == "free" or bool(
            room and (key in room.get("activity_licences", []) or key in user_licences)
        )
        rows.append(
            {
                "id": key,
                "category": category,
                "label": label,
                **policy.model_dump(),
                "implemented": implemented,
                "enabled": enabled,
                "entitled": entitled,
                "can_launch": bool(
                    implemented and enabled and entitled and policy.publication == "published"
                ),
            }
        )
    return {"revision": current["revision"], "items": rows}


class CatalogueService:
    def __init__(self, store, fence=None):
        self.store = store
        self.rooms = RoomService(store)
        self.fence = fence

    def read(self, actor):
        return self.store.run(project)

    def change(self, actor, command):
        require(actor.platform_owner)

        def execute(unit, now, previous):
            data = catalogue(unit)
            if previous:
                return project(unit), False
            require(data["revision"] == command.revision, 409, "STALE_VERSION")
            require(
                _implemented(command.activity) or command.policy.publication != "published",
                422,
                "ACTIVITY_NOT_FOUND",
            )
            if command.activity == "domino" and command.policy.publication == "published":
                require(command.policy.availability == "room_opt_in", 422, "INVALID_REQUEST")
            data["entries"][command.activity] = command.policy
            unit.set(
                CATALOGUE_KEY,
                {
                    "revision": data["revision"] + 1,
                    "entries": {k: v.model_dump() for k, v in data["entries"].items()},
                },
            )
            return project(unit), True

        return self.rooms.execute_command(actor, "catalogue.change", "catalogue", command, execute)

    def licence(self, actor, command):
        require(actor.platform_owner)

        def execute(unit, now, previous):
            if command.uid is not None:
                key = "activity_user_licence_" + hash_value(command.uid)
                if previous:
                    return {"scope": "user"}, False
                licences = set((unit.get(key) or {}).get("modules", []))
                if command.granted:
                    require(_implemented(command.activity), 422, "ACTIVITY_NOT_FOUND")
                    licences.add(command.activity)
                else:
                    licences.discard(command.activity)
                unit.set(key, {"modules": sorted(licences)})
                return {"scope": "user"}, True
            mapping = unit.get("slug_" + command.slug)
            room = unit.get(room_key(mapping["id"])) if mapping else None
            require(room and room["status"] == "active", 404, "ROOM_NOT_FOUND")
            if previous:
                return {"slug": command.slug}, False
            licences = set(room.get("activity_licences", []))
            if command.granted:
                require(_implemented(command.activity), 422, "ACTIVITY_NOT_FOUND")
                licences.add(command.activity)
            else:
                licences.discard(command.activity)
            room["activity_licences"] = sorted(licences)
            room["version"] += 1
            if self.fence is not None:
                self.fence(unit, room)
            unit.set(room_key(room["id"]), room)
            return {"slug": command.slug}, True

        return self.rooms.execute_command(
            actor, "catalogue.licence", command.slug or hash_value(command.uid), command, execute
        )
