"""Bounded metadata contracts for the future transactional persistence layer.

These internal records are never authorization decisions or client projections.
No Firestore access, automatic migration or duplicate durable store is wired.
"""

from dataclasses import dataclass
from enum import StrEnum
from re import fullmatch
from typing import Protocol
from uuid import UUID

from .domain import FileAsset, FileVariant, Invalid, State

MAX_VARIANTS = 8
MAX_REFERENCES = 32
MAX_REVISION = 2**63 - 1


def _uuid4(value: UUID) -> None:
    if not isinstance(value, UUID) or value.version != 4:
        raise Invalid("Invalid record identity")


def _slug(value: str) -> None:
    if not isinstance(value, str) or not fullmatch(r"[a-z][a-z0-9_-]{0,63}", value):
        raise Invalid("Invalid record label")


def _identity(value: str) -> None:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 128
        or any(ord(c) < 32 or c == "/" for c in value)
    ):
        raise Invalid("Invalid record scope")


def _counter(value: int) -> None:
    if type(value) is not int or not 0 <= value <= MAX_REVISION:
        raise Invalid("Invalid record counter")


@dataclass(frozen=True, slots=True)
class FileReference:
    asset_id: UUID
    project_id: str
    resource_type: str
    resource_id: str
    slot: str
    revision: int
    created_at_ms: int

    def __post_init__(self) -> None:
        _uuid4(self.asset_id)
        for value in (self.project_id, self.resource_type, self.slot):
            _slug(value)
        _identity(self.resource_id)
        _counter(self.revision)
        _counter(self.created_at_ms)

    @property
    def identity(self) -> tuple[str, str, str, str]:
        return self.project_id, self.resource_type, self.resource_id, self.slot


@dataclass(frozen=True, slots=True)
class AssetRecord:
    asset: FileAsset
    created_at_ms: int
    updated_at_ms: int
    policy_version: int = 1
    expires_at_ms: int | None = None
    variants: tuple[FileVariant, ...] = ()
    references: tuple[FileReference, ...] = ()

    def __post_init__(self) -> None:
        if not isinstance(self.asset, FileAsset):
            raise Invalid("Invalid asset record")
        for value in (self.created_at_ms, self.updated_at_ms, self.policy_version):
            _counter(value)
        if self.updated_at_ms < self.created_at_ms or not self.policy_version:
            raise Invalid("Invalid record timestamps or policy")
        if self.expires_at_ms is not None:
            _counter(self.expires_at_ms)
            if self.expires_at_ms <= self.created_at_ms:
                raise Invalid("Invalid expiry")
        if not isinstance(self.variants, tuple) or len(self.variants) > MAX_VARIANTS:
            raise Invalid("Invalid variant collection")
        names: set[str] = set()
        for variant in self.variants:
            if (
                not isinstance(variant, FileVariant)
                or variant.key.asset_id != self.asset.asset_id
                or variant.key.purpose != self.asset.purpose
                or variant.key.variant in names
            ):
                raise Invalid("Invalid or duplicate asset variant")
            names.add(variant.key.variant)
        if not isinstance(self.references, tuple) or len(self.references) > MAX_REFERENCES:
            raise Invalid("Invalid reference collection")
        identities: set[tuple[str, str, str, str]] = set()
        for reference in self.references:
            if (
                not isinstance(reference, FileReference)
                or reference.asset_id != self.asset.asset_id
                or reference.project_id != self.asset.project_id
                or reference.identity in identities
            ):
                raise Invalid("Invalid or duplicate asset reference")
            identities.add(reference.identity)
        if self.asset.state in (State.STORED, State.READY) and not self.variants:
            raise Invalid("Stored asset requires verified variants")
        if self.asset.state == State.READY and not self.references:
            raise Invalid("Ready asset requires a domain reference")
        if self.asset.state == State.DELETED and (self.variants or self.references):
            raise Invalid("Deleted asset cannot retain live locators or references")


class OperationState(StrEnum):
    RESERVED = "reserved"
    PROCESSING = "processing"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    UNCERTAIN = "uncertain"


@dataclass(frozen=True, slots=True)
class OperationRecord:
    operation_id: UUID
    asset_id: UUID
    reservation_id: UUID
    actor_id: str
    project_id: str
    request_key_hash: str
    request_fingerprint: str
    state: OperationState
    fence: int
    created_at_ms: int
    updated_at_ms: int

    def __post_init__(self) -> None:
        for value in (self.operation_id, self.asset_id, self.reservation_id):
            _uuid4(value)
        _identity(self.actor_id)
        _slug(self.project_id)
        for digest in (self.request_key_hash, self.request_fingerprint):
            if not isinstance(digest, str) or not fullmatch(r"[0-9a-f]{64}", digest):
                raise Invalid("Invalid request digest")
        if not isinstance(self.state, OperationState):
            raise Invalid("Invalid operation state")
        for value in (self.fence, self.created_at_ms, self.updated_at_ms):
            _counter(value)
        if self.updated_at_ms < self.created_at_ms:
            raise Invalid("Invalid operation timestamp")


class AssetRecordRepository(Protocol):
    """Future Firestore transaction contract; CAS covers the full record."""

    def create_record(self, record: AssetRecord) -> None: ...

    def get_record(self, asset_id: UUID) -> AssetRecord: ...

    def compare_and_set_record(self, expected_revision: int, record: AssetRecord) -> None: ...


class OperationRepository(Protocol):
    """Future durable idempotency/fencing contract, not an authorization layer."""

    def get_operation(self, operation_id: UUID) -> OperationRecord: ...

    def reserve_operation(self, operation: OperationRecord) -> OperationRecord: ...

    def compare_and_set_operation(
        self, expected_fence: int, operation: OperationRecord
    ) -> None: ...
