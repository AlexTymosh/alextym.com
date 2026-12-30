"""Server-owned catalogue. Persist policy overrides, not executable registrations."""

from ..rooms.service import RoomService, hash_value, member, require, room_key
from .availability import decide, selected
from .catalogue_models import ActivityCatalogue, CatalogueItem, EntryPolicy, RoomActivities
from .module_catalog import MODULES, SPECS
from .registry import Access

CATALOGUE_KEY = "activity_catalogue_v1"


def _implemented(key):
    spec = MODULES.get(key)
    return spec is not None and spec.implemented


def _stored(unit):
    return unit.get(CATALOGUE_KEY) or {"revision": 0, "entries": {}}


def _effective(stored):
    return {
        "revision": stored["revision"],
        "entries": {
            spec.module_id: EntryPolicy.model_validate(
                stored["entries"].get(
                    spec.module_id,
                    {
                        "availability": spec.default_availability,
                        "licensing": "free",
                        "publication": spec.default_publication,
                    },
                )
            )
            for spec in SPECS
        },
    }


def catalogue(unit):
    return _effective(_stored(unit))


def settings(room):
    return RoomActivities.model_validate(room.get("activities", {}))


def activated(room, module_id, policy):
    return selected(settings(room), module_id, policy)


def owner_licences(unit, room):
    owner = room.get("owner_uid") if room else None
    if not owner:
        return []
    return (unit.get("activity_user_licence_" + hash_value(owner)) or {}).get("modules", [])


def access_for(unit, room, uid, ref):
    spec = MODULES.get(ref.module_id)
    if spec is None or not spec.runtime_installed:
        return Access(False, False, False, False, False)
    policy = catalogue(unit)["entries"][spec.module_id]
    return decide(
        spec,
        policy,
        settings(room),
        active_member=room["status"] == "active" and bool(member(room, uid)),
        room_grant=spec.module_id in room.get("activity_licences", []),
        owner_grant=policy.licensing == "paid" and spec.module_id in owner_licences(unit, room),
    ).access


def project(unit, room=None):
    stored = _stored(unit)
    current = _effective(stored)
    descriptions = stored.get("descriptions", {})
    selection = settings(room) if room is not None else None
    user_licences = (
        owner_licences(unit, room)
        if room and any(v.licensing == "paid" for v in current["entries"].values())
        else []
    )
    rows = []
    for spec in SPECS:
        key = spec.module_id
        policy = current["entries"][key]
        # Caller already authorizes the room. This is a room policy projection, not
        # an organizer/seat/presence grant. Host still checks those at execution.
        decision = decide(
            spec,
            policy,
            selection,
            active_member=room is not None and room["status"] == "active",
            room_grant=room is not None and key in room.get("activity_licences", []),
            owner_grant=key in user_licences,
        )
        rows.append(
            CatalogueItem(
                id=key,
                category=spec.category,
                label=spec.label,
                description_key=spec.description_key,
                description_text=descriptions.get(key),
                **policy.model_dump(),
                implemented=spec.implemented,
                enabled=decision.enabled,
                entitled=decision.entitled,
                can_launch=decision.access.allows_new(),
                reason=decision.reason,
            )
        )
    return ActivityCatalogue(revision=current["revision"], items=rows).model_dump()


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
            stored = _stored(unit)
            if previous:
                return project(unit), False
            require(stored["revision"] == command.revision, 409, "STALE_VERSION")
            require(command.activity in MODULES, 422, "ACTIVITY_NOT_FOUND")
            require(
                _implemented(command.activity) or command.policy.publication != "published",
                422,
                "ACTIVITY_NOT_FOUND",
            )
            # Do not materialize other defaults; retain unrecognized entries for rollback.
            entries = dict(stored["entries"])
            entries[command.activity] = command.policy.model_dump()
            next_record = {**stored, "revision": stored["revision"] + 1, "entries": entries}
            if "description_text" in command.model_fields_set:
                descriptions = dict(stored.get("descriptions", {}))
                if command.description_text is None:
                    descriptions.pop(command.activity, None)
                else:
                    descriptions[command.activity] = command.description_text
                next_record["descriptions"] = descriptions
            unit.set(CATALOGUE_KEY, next_record)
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
