"""Bounded fake; no cloud calls or persistence guarantees."""

from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
from threading import Lock

from ..domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Invalid,
    InventoryItem,
    InventoryPage,
    NotFound,
    ObjectInfo,
    ObjectKey,
    Purpose,
    validate_page,
)


class MemoryStorage:
    def __init__(self, max_bytes: int = 16 * MAX_OBJECT_BYTES):
        self._objects: dict[str, tuple[bytes, ObjectInfo]] = {}
        self._max_bytes = max_bytes
        self._lock = Lock()

    def put_new(self, key: ObjectKey, data: bytes) -> ObjectInfo:
        if not isinstance(data, bytes) or not 0 < len(data) <= MAX_OBJECT_BYTES:
            raise Invalid("Invalid bounded object content")
        info = ObjectInfo(
            len(data), "image/webp", sha256=sha256(data).hexdigest(), write_id=key.attempt_id.hex
        )
        with self._lock:
            if key.value in self._objects:
                raise Conflict("Object already exists")
            if sum(len(value[0]) for value in self._objects.values()) + len(data) > self._max_bytes:
                raise Invalid("Fake capacity exceeded")
            self._objects[key.value] = (data, info)
        return info

    def _get(self, key: ObjectKey) -> tuple[bytes, ObjectInfo]:
        with self._lock:
            if key.value not in self._objects:
                raise NotFound("Object not found")
            return self._objects[key.value]

    def head(self, key: ObjectKey) -> ObjectInfo:
        return self._get(key)[1]

    @contextmanager
    def open_read(self, key: ObjectKey, expected: ObjectInfo):
        data, info = self._get(key)
        if info != expected:
            raise Invalid("Object metadata mismatch")
        with BytesIO(data) as stream:
            yield stream

    def delete(self, key: ObjectKey) -> None:
        with self._lock:
            self._objects.pop(key.value, None)

    def list_page(self, purpose: Purpose, limit: int, cursor: str | None = None) -> InventoryPage:
        validate_page(limit, cursor)
        if not isinstance(purpose, Purpose):
            raise Invalid("Invalid inventory scope")
        prefix = purpose.value + "/"
        if cursor is not None and not cursor.startswith(prefix):
            raise Invalid("Invalid cursor scope")
        with self._lock:
            keys = sorted(
                k for k in self._objects if k.startswith(prefix) and (cursor is None or k > cursor)
            )
            page = keys[:limit]
            items = tuple(InventoryItem(k, len(self._objects[k][0])) for k in page)
        return InventoryPage(items, page[-1] if len(keys) > limit else None)
