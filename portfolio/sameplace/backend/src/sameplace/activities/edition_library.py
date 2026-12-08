"""Private authoring records. No executable registration or live-game lookup."""

from typing import Annotated

from pydantic import Field, StringConstraints, model_validator

from ..contracts.activity import Contract
from ..contracts.activity_runtime import ModuleRef, OpaqueId, RequestId
from ..games.oligarch.editions import authoring, reviewed, zaporizhzhia
from ..rooms.service import RoomError, RoomService, can, hash_value, require
from .catalogue import access_for

MAX_EDITIONS = 6
MAX_REVISIONS = 8
# Worst case escaping of a valid JSON document when transported as a JSON string.
MAX_WIRE_BYTES = 2 * authoring.MAX_PACKAGE_BYTES + 4096
REF = ModuleRef(
    module_id="oligarch",
    module_version="0.1.0",
    contract_version=1,
    state_schema_version=1,
    rules_schema_version=1,
)


class LibraryQuery(Contract):
    pass


class SeedRequest(Contract):
    edition_id: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,47}$")]
    version: Annotated[int, Field(ge=1, le=9007199254740991)] = 1


class ReadRequest(Contract):
    library_id: OpaqueId
    revision: Annotated[int, Field(ge=1, le=MAX_REVISIONS)]


class PackageRequest(Contract):
    package_json: Annotated[
        str, StringConstraints(min_length=1, max_length=authoring.MAX_PACKAGE_BYTES)
    ]


class SaveRequest(PackageRequest):
    request_id: RequestId
    library_id: OpaqueId | None = None
    expected_revision: Annotated[int, Field(ge=1, le=MAX_REVISIONS)] | None = None

    @model_validator(mode="after")
    def pair(self):
        if (self.library_id is None) != (self.expected_revision is None):
            raise ValueError("Invalid revision target")
        return self


def checked_package(raw):
    try:
        _, _, package = authoring.validate_package(authoring.read_json(raw.encode("utf-8")))
        return package
    except (ValueError, TypeError, AttributeError, OverflowError, RecursionError):
        # Domain errors never echo user-authored content, paths or stack traces.
        raise RoomError(422, "INVALID_EDITION_PACKAGE") from None


class EditionLibrary:
    """Bounded personal library. Caller identity is never taken from request data."""

    def __init__(self, store):
        self.store = store
        self.rooms = RoomService(store)

    def _authorize(self, unit, actor, slug):
        room = self.rooms.authorized_room(unit, slug, actor)
        require(can(room, actor.uid, "organizer"))
        require(access_for(unit, room, actor.uid, REF).allows_new(), 404, "ACTIVITY_NOT_FOUND")

    @staticmethod
    def _index(uid):
        return "oligarch_library_v1_" + hash_value(uid)

    @staticmethod
    def _version(uid, library_id, revision):
        return "oligarch_revision_v1_" + hash_value(uid + "\0" + library_id) + "_" + str(revision)

    def list(self, actor, slug):
        def read(unit):
            self._authorize(unit, actor, slug)
            index = unit.get(self._index(actor.uid)) or {"entries": {}, "receipts": {}}
            return {
                "editions": list(index["entries"].values()),
                "max_editions": MAX_EDITIONS,
                "max_revisions": MAX_REVISIONS,
            }

        return self.store.run(read)

    def seed(self, actor, slug, command):
        def read(unit):
            self._authorize(unit, actor, slug)
            ed = zaporizhzhia.edition()
            if (command.edition_id, command.version) == (ed.id, ed.version):
                return {"package": authoring.from_builtin(ed, zaporizhzhia.presentation_manifest())}
            for ed, _, package in reviewed.reviewed_entries():
                if (command.edition_id, command.version) == (ed.id, ed.version):
                    return {"package": package}
            raise RoomError(404, "EDITION_NOT_FOUND")

        return self.store.run(read)

    def validate(self, actor, slug, command):
        def read(unit):
            self._authorize(unit, actor, slug)
            return {"package": checked_package(command.package_json)}

        return self.store.run(read)

    def read(self, actor, slug, command):
        def read(unit):
            self._authorize(unit, actor, slug)
            key = self._version(actor.uid, command.library_id, command.revision)
            version = unit.get(key)
            require(version, 404, "EDITION_NOT_FOUND")
            package = checked_package(version["package_json"])
            require(
                version.get("content_hash") == package["content_hash"],
                409,
                "EDITION_UNAVAILABLE",
            )
            return {
                "library_id": command.library_id,
                "revision": command.revision,
                "package": package,
            }

        return self.store.run(read)

    def save(self, actor, slug, command):
        # Validation is pure; run it only after the room authorization inside the transaction.
        def execute(unit):
            self._authorize(unit, actor, slug)
            package = checked_package(command.package_json)
            key = self._index(actor.uid)
            index = unit.get(key) or {"entries": {}, "receipts": {}}
            # A retry after later edits still returns the original immutable revision.
            fingerprint = authoring.digest(
                [command.library_id, command.expected_revision, package["content_hash"]]
            )
            receipt_key = hash_value(command.request_id)
            previous = index["receipts"].get(receipt_key)
            if previous:
                require(previous["fingerprint"] == fingerprint, 409, "REQUEST_CONFLICT")
                return previous["result"]
            if command.library_id is None:
                require(len(index["entries"]) < MAX_EDITIONS, 409, "EDITION_LIMIT")
                library_id = hash_value(actor.uid + "\0" + command.request_id)[:32]
                revision = 1
                require(library_id not in index["entries"], 409, "REQUEST_CONFLICT")
            else:
                library_id = command.library_id
                current = index["entries"].get(library_id)
                require(current, 404, "EDITION_NOT_FOUND")
                require(current["revision"] == command.expected_revision, 409, "STALE_VERSION")
                require(current["revision"] < MAX_REVISIONS, 409, "EDITION_LIMIT")
                revision = current["revision"] + 1
            version_key = self._version(actor.uid, library_id, revision)
            require(unit.get(version_key) is None, 409, "REQUEST_CONFLICT")
            result = {
                "library_id": library_id,
                "revision": revision,
                "content_hash": package["content_hash"],
            }
            index["entries"][library_id] = {
                **result,
                "title": package["titles"]["ru"],
                "edition_id": package["economy"]["id"],
                "edition_version": package["economy"]["version"],
            }
            index["receipts"][receipt_key] = {"fingerprint": fingerprint, "result": result}
            unit.set(
                version_key,
                {
                    "package_json": authoring.canonical(package),
                    "content_hash": package["content_hash"],
                },
            )
            unit.set(key, index)
            return result

        return self.store.run(execute)
