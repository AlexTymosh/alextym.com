"""Immutable, bounded internal values; identifiers are not access grants."""

from dataclasses import dataclass
from enum import StrEnum
from re import fullmatch
from uuid import UUID

MAX_OBJECT_BYTES = 4 * 1024 * 1024
MAX_PAGE_SIZE = 100


class StorageError(Exception):
    """Safe internal error category, without provider response or credentials."""


class Invalid(StorageError):
    pass


class NotFound(StorageError):
    pass


class Conflict(StorageError):
    pass


class Forbidden(StorageError):
    pass


class Transient(StorageError):
    pass


class Uncertain(StorageError):
    """An external mutation may have committed. Do not release its reservation."""


class Disabled(StorageError):
    pass


class Purpose(StrEnum):
    ACCOUNT = "account"
    GALLERY = "gallery"
    MEMORIES = "memories"
    ROOM_ASSET = "room-assets"
    DOCUMENT = "document"


class State(StrEnum):
    RESERVED = "reserved"
    PROCESSING = "processing"
    STORED = "stored"
    READY = "ready"
    DELETING = "deleting"
    DELETED = "deleted"
    FAILED = "failed"
    UNCERTAIN = "uncertain"


@dataclass(frozen=True, slots=True)
class ObjectKey:
    purpose: Purpose
    asset_id: UUID
    attempt_id: UUID
    variant: str

    def __post_init__(self):
        if not isinstance(self.purpose, Purpose) or not all(
            isinstance(value, UUID) and value.version == 4
            for value in (self.asset_id, self.attempt_id)
        ):
            raise Invalid("Invalid object identity")
        if not isinstance(self.variant, str) or not fullmatch(
            r"[a-z][a-z0-9_-]{0,31}", self.variant
        ):
            raise Invalid("Invalid variant")

    @property
    def value(self) -> str:
        return f"{self.purpose.value}/{self.asset_id.hex}/{self.attempt_id.hex}/{self.variant}.webp"


@dataclass(frozen=True, slots=True)
class ObjectInfo:
    size: int
    content_type: str
    etag: str | None = None
    sha256: str | None = None
    write_id: str | None = None

    def __post_init__(self):
        if type(self.size) is not int or not 0 < self.size <= MAX_OBJECT_BYTES:
            raise Invalid("Invalid object length")
        if self.content_type != "image/webp":
            raise Invalid("Unsupported object type")
        if self.sha256 is not None and not fullmatch(r"[0-9a-f]{64}", self.sha256):
            raise Invalid("Invalid digest")
        if self.write_id is not None and not fullmatch(r"[0-9a-f]{32}", self.write_id):
            raise Invalid("Invalid write ID")


@dataclass(frozen=True, slots=True)
class InventoryItem:
    key: str
    size: int


@dataclass(frozen=True, slots=True)
class InventoryPage:
    items: tuple[InventoryItem, ...]
    cursor: str | None = None


def validate_page(limit: int, cursor: str | None) -> None:
    if type(limit) is not int or not 1 <= limit <= MAX_PAGE_SIZE:
        raise Invalid("Invalid page size")
    if cursor is not None and (not isinstance(cursor, str) or not 1 <= len(cursor) <= 4096):
        raise Invalid("Invalid cursor")


@dataclass(frozen=True, slots=True)
class FileAsset:
    asset_id: UUID
    project_id: str
    purpose: Purpose
    owner_id: str
    scope_type: str
    scope_id: str
    state: State = State.RESERVED
    revision: int = 0

    def __post_init__(self):
        if not isinstance(self.asset_id, UUID) or self.asset_id.version != 4:
            raise Invalid("Invalid asset ID")
        if not isinstance(self.purpose, Purpose) or not isinstance(self.state, State):
            raise Invalid("Invalid asset state or purpose")
        if not fullmatch(r"[a-z][a-z0-9_]{0,63}", self.project_id):
            raise Invalid("Invalid project")
        if not fullmatch(r"[a-z][a-z0-9_]{0,31}", self.scope_type):
            raise Invalid("Invalid scope type")
        for value in (self.owner_id, self.scope_id):
            if (
                not isinstance(value, str)
                or not 1 <= len(value) <= 128
                or any(ord(c) < 32 or c == "/" for c in value)
            ):
                raise Invalid("Invalid scope identity")
        if type(self.revision) is not int or not 0 <= self.revision < 2**63:
            raise Invalid("Invalid revision")


@dataclass(frozen=True, slots=True)
class FileVariant:
    key: ObjectKey
    provider: str
    bucket_alias: str
    info: ObjectInfo

    def __post_init__(self):
        for value in (self.provider, self.bucket_alias):
            if not fullmatch(r"[a-z][a-z0-9_-]{0,63}", value):
                raise Invalid("Invalid storage locator")
        if self.info.sha256 is None or self.info.write_id != self.key.attempt_id.hex:
            raise Invalid("Variant must have a digest and matching write identity")
