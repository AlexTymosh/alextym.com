"""Thread-safe test repository; not a production persistence implementation."""

from threading import Lock
from uuid import UUID

from .domain import Conflict, FileAsset, Invalid, NotFound, State

_TRANSITIONS = {
    State.RESERVED: {State.PROCESSING, State.FAILED, State.DELETING},
    State.PROCESSING: {State.STORED, State.FAILED, State.UNCERTAIN},
    State.STORED: {State.READY, State.UNCERTAIN, State.DELETING},
    State.READY: {State.DELETING},
    State.DELETING: {State.DELETED, State.UNCERTAIN},
    State.UNCERTAIN: {State.STORED, State.DELETING},
    State.FAILED: {State.DELETING},
    State.DELETED: set(),
}


class MemoryMetadataRepository:
    def __init__(self):
        self._assets: dict[UUID, FileAsset] = {}
        self._lock = Lock()

    def create(self, asset: FileAsset) -> None:
        if asset.revision != 0 or asset.state != State.RESERVED:
            raise Invalid("New asset must be reserved")
        with self._lock:
            if asset.asset_id in self._assets:
                raise Conflict("Asset already exists")
            self._assets[asset.asset_id] = asset

    def get(self, asset_id: UUID) -> FileAsset:
        with self._lock:
            if asset_id not in self._assets:
                raise NotFound("Asset not found")
            return self._assets[asset_id]

    def compare_and_set(self, expected_revision: int, replacement: FileAsset) -> None:
        with self._lock:
            old = self._assets.get(replacement.asset_id)
            if old is None:
                raise NotFound("Asset not found")
            if old.revision != expected_revision:
                raise Conflict("Revision conflict")
            if (
                replacement.revision != old.revision + 1
                or replacement.state not in _TRANSITIONS[old.state]
            ):
                raise Invalid("Invalid transition")
            if (old.project_id, old.purpose, old.owner_id, old.scope_type, old.scope_id) != (
                replacement.project_id,
                replacement.purpose,
                replacement.owner_id,
                replacement.scope_type,
                replacement.scope_id,
            ):
                raise Invalid("Asset scope is immutable")
            self._assets[replacement.asset_id] = replacement
