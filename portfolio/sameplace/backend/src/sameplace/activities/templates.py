"""Private, immutable rule revisions reusable by their creator in authorized rooms."""

from typing import Annotated

from pydantic import Field, JsonValue, StringConstraints, field_validator

from ..contracts.activity import Contract
from ..contracts.activity_runtime import ModuleRef, OpaqueId, RequestId, bounded_json
from ..rooms.service import RoomService, can, require
from . import persistence as p

MAX_TEMPLATES = 12
MAX_REVISIONS = 20


class TemplateDraft(Contract):
    request_id: RequestId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    module: ModuleRef
    player_count: Annotated[int, Field(ge=1, le=10)]
    config: dict[str, JsonValue]

    @field_validator("config")
    @classmethod
    def bounded_config(cls, value):
        return bounded_json(value, max_nodes=512, max_text=8192)


class TemplateRevision(TemplateDraft):
    template_id: OpaqueId
    expected_revision: Annotated[int, Field(ge=1, le=MAX_REVISIONS)]


class TemplateLibrary:
    def __init__(self, store, registry, access_for, *, epoch=lambda unit: None):
        self.store = store
        self.registry = registry
        self.access_for = access_for
        self.rooms = RoomService(store)
        self.epoch = epoch

    def _authorized(self, unit, actor, slug, ref):
        room = self.rooms.authorized_room(unit, slug, actor)
        self.epoch(unit)
        require(can(room, actor.uid, "organizer"))
        access = self.access_for(unit, room, actor.uid, ref)
        require(access.permits(), 404, "ACTIVITY_NOT_FOUND")
        return room, access

    def _draft(self, unit, actor, slug, command):
        room, access = self._authorized(unit, actor, slug, command.module)
        module = self.registry.activate(command.module, access)
        require(
            command.player_count in module.manifest().players.allowed
            and command.player_count <= room["capacity"],
            422,
            "INVALID_ROSTER",
        )
        config = module.validate_config(
            command.config, tuple(f"seat_{i + 1}" for i in range(command.player_count))
        )
        return {
            "name": command.name,
            "module": command.module.model_dump(),
            "player_count": command.player_count,
            "config_json": p.checked_json(config),
        }

    @staticmethod
    def _key(uid, template_id):
        return "activity_template_" + p.digest(uid + "\0" + template_id)

    def list(self, actor, slug):
        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self.epoch(unit)
            require(can(room, actor.uid, "organizer"))
            idx = unit.get("activity_templates_" + p.digest(actor.uid)) or {"ids": []}
            rows = []
            for template_id in idx["ids"][:MAX_TEMPLATES]:
                key = self._key(actor.uid, template_id)
                meta = unit.get(key)
                if not meta:
                    continue
                draft = unit.get(key + "_" + str(meta["revision"]))
                if (
                    draft
                    and draft["player_count"] <= room["capacity"]
                    and self.access_for(
                        unit, room, actor.uid, ModuleRef.model_validate(draft["module"])
                    ).permits()
                ):
                    rows.append(
                        {
                            "template_id": template_id,
                            "revision": meta["revision"],
                            "name": draft["name"],
                            "module": draft["module"],
                            "player_count": draft["player_count"],
                            "config": p.JSON_OBJECT.validate_json(
                                draft["config_json"], strict=True
                            ),
                        }
                    )
            return {"templates": rows}

        return self.store.run(read)

    def create(self, actor, slug, command: TemplateDraft):
        template_id = p.digest(actor.uid + "\0" + command.request_id)[:32]

        def execute(unit):
            self._authorized(unit, actor, slug, command.module)
            key = self._key(actor.uid, template_id)
            previous = unit.get(key)
            if previous:
                require(
                    previous["create_fingerprint"] == p.fingerprint(command),
                    409,
                    "REQUEST_CONFLICT",
                )
                return {"template_id": template_id, "revision": 1}
            draft = self._draft(unit, actor, slug, command)
            index_key = "activity_templates_" + p.digest(actor.uid)
            idx = unit.get(index_key) or {"ids": []}
            require(len(idx["ids"]) < MAX_TEMPLATES, 409, "TEMPLATE_LIMIT")
            idx["ids"].append(template_id)
            unit.set(index_key, idx)
            unit.set(
                key,
                {
                    "schema_version": 1,
                    "revision": 1,
                    "create_fingerprint": p.fingerprint(command),
                    "last_request": command.request_id,
                    "last_fingerprint": p.fingerprint(command),
                },
            )
            unit.set(key + "_1", draft)
            return {"template_id": template_id, "revision": 1}

        return self.store.run(execute)

    def revise(self, actor, slug, command: TemplateRevision):
        def execute(unit):
            self._authorized(unit, actor, slug, command.module)
            key = self._key(actor.uid, command.template_id)
            meta = unit.get(key)
            require(meta, 404, "TEMPLATE_NOT_FOUND")
            previous = unit.get(key + "_" + str(meta["revision"]))
            require(previous, 404, "TEMPLATE_NOT_FOUND")
            self._authorized(unit, actor, slug, ModuleRef.model_validate(previous["module"]))
            require(
                previous["module"]["module_id"] == command.module.module_id, 422, "INVALID_CONFIG"
            )
            if meta["last_request"] == command.request_id:
                require(meta["last_fingerprint"] == p.fingerprint(command), 409, "REQUEST_CONFLICT")
                return {"template_id": command.template_id, "revision": meta["revision"]}
            require(meta["revision"] == command.expected_revision, 409, "STALE_VERSION")
            require(meta["revision"] < MAX_REVISIONS, 409, "TEMPLATE_LIMIT")
            draft = self._draft(unit, actor, slug, command)
            meta.update(
                revision=meta["revision"] + 1,
                last_request=command.request_id,
                last_fingerprint=p.fingerprint(command),
            )
            unit.set(key + "_" + str(meta["revision"]), draft)
            unit.set(key, meta)
            return {"template_id": command.template_id, "revision": meta["revision"]}

        return self.store.run(execute)

    def read(self, actor, slug, template_id, revision):
        require(type(revision) is int and 1 <= revision <= MAX_REVISIONS, 422, "INVALID_REQUEST")

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self.epoch(unit)
            require(can(room, actor.uid, "organizer"))
            key = self._key(actor.uid, template_id)
            draft = unit.get(key + "_" + str(revision))
            require(draft, 404, "TEMPLATE_NOT_FOUND")
            ref = ModuleRef.model_validate(draft["module"])
            self._authorized(unit, actor, slug, ref)
            require(draft["player_count"] <= room["capacity"], 422, "INVALID_ROSTER")
            return {
                "template_id": template_id,
                "revision": revision,
                "name": draft["name"],
                "module": draft["module"],
                "player_count": draft["player_count"],
                "config": p.JSON_OBJECT.validate_json(draft["config_json"], strict=True),
            }

        return self.store.run(read)
