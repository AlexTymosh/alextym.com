"""Synchronous ports; callers must use bounded execution and quota admission.

No provider credential, URL or provider exception belongs in domain records.
"""

from contextlib import AbstractContextManager
from typing import BinaryIO, Protocol
from uuid import UUID

from .domain import FileAsset, InventoryPage, ObjectInfo, ObjectKey, Purpose


class ObjectStorage(Protocol):
    def put_new(self, key: ObjectKey, data: bytes) -> ObjectInfo: ...

    def head(self, key: ObjectKey) -> ObjectInfo: ...

    def open_read(
        self, key: ObjectKey, expected: ObjectInfo
    ) -> AbstractContextManager[BinaryIO]: ...

    def delete(self, key: ObjectKey) -> None: ...

    def list_page(
        self, purpose: Purpose, limit: int, cursor: str | None = None
    ) -> InventoryPage: ...


class MetadataRepository(Protocol):
    def create(self, asset: FileAsset) -> None: ...

    def get(self, asset_id: UUID) -> FileAsset: ...

    def compare_and_set(self, expected_revision: int, replacement: FileAsset) -> None: ...
