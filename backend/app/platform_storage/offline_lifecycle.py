"""PFS03A1: executable in-memory file lifecycle reference, never a live service.

Uses existing AssetRecord/OperationRecord and the built-in MemoryStorage only.
Prepared payloads in this checkpoint are synthetic fixtures, NOT validated images.
No route, authorization grant, actual quota reservation, or external provider I/O.
The local lock serializes fake operations; production needs a durable CAS saga,
independent per-attempt admission and domain policy, not this process-local lock.
"""

import json
from dataclasses import dataclass, replace
from hashlib import sha256
from re import fullmatch
from threading import RLock
from uuid import UUID, uuid4

from .domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    FileAsset,
    FileVariant,
    Invalid,
    NotFound,
    ObjectInfo,
    ObjectKey,
    Purpose,
    State,
    Uncertain,
)
from .metadata import (
    MAX_REVISION,
    MAX_VARIANTS,
    AssetRecord,
    FileReference,
    OperationRecord,
    OperationState,
)
from .providers.memory import MemoryStorage

MAX_OFFLINE_RECORDS = 256
MAX_PREPARED_BYTES = MAX_OBJECT_BYTES


def _uuid(value: UUID) -> None:
    if not isinstance(value, UUID) or value.version != 4:
        raise Invalid("Invalid lifecycle identity")


def _time(value: int) -> None:
    if type(value) is not int or not 0 <= value <= MAX_REVISION:
        raise Invalid("Invalid lifecycle time")


def _revision(value: int) -> None:
    if type(value) is not int or not 0 <= value <= MAX_REVISION:
        raise Invalid("Invalid lifecycle revision")


@dataclass(frozen=True, slots=True)
class PreparedVariant:
    """Bounded bytes supplied by an offline test, not an image decoder output yet."""

    name: str
    data: bytes

    def __post_init__(self) -> None:
        if (
            not isinstance(self.name, str)
            or not fullmatch(r"[a-z][a-z0-9_-]{0,31}", self.name)
            or not isinstance(self.data, bytes)
            or not 0 < len(self.data) <= MAX_OBJECT_BYTES
        ):
            raise Invalid("Invalid prepared variant")

    @property
    def digest(self) -> str:
        return sha256(self.data).hexdigest()


def _payloads(variants: tuple[PreparedVariant, ...]) -> tuple[PreparedVariant, ...]:
    if (
        not isinstance(variants, tuple)
        or not 1 <= len(variants) <= MAX_VARIANTS
        or any(not isinstance(item, PreparedVariant) for item in variants)
        or len({item.name for item in variants}) != len(variants)
        or sum(len(item.data) for item in variants) > MAX_PREPARED_BYTES
    ):
        raise Invalid("Invalid bounded prepared payloads")
    return tuple(sorted(variants, key=lambda item: item.name))


@dataclass(frozen=True, slots=True)
class LifecycleSnapshot:
    record: AssetRecord
    operation: OperationRecord
    deletion_revision: int | None = None


class OfflineFileLifecycle:
    """One local fake journal and one bounded fake object store.

    Public methods are internal test helpers; actor/project checks are not a
    replacement for real identity and domain authorization. An operation record
    includes a synthetic reservation UUID solely to exercise the existing schema.
    No quota can be released or inferred from this class. Never wire it to FastAPI.
    """

    def __init__(self) -> None:
        self._objects = MemoryStorage()
        self._records: dict[UUID, LifecycleSnapshot] = {}
        self._requests: dict[tuple[str, str, str], UUID] = {}
        self._lock = RLock()

    def begin(
        self,
        *,
        actor_id: str,
        project_id: str,
        purpose: Purpose,
        scope_type: str,
        scope_id: str,
        request_id: UUID,
        variants: tuple[PreparedVariant, ...],
        now_ms: int,
        expires_at_ms: int | None = None,
    ) -> LifecycleSnapshot:
        _uuid(request_id)
        _time(now_ms)
        if expires_at_ms is not None:
            _time(expires_at_ms)
        if not isinstance(purpose, Purpose) or purpose == Purpose.DOCUMENT:
            raise Invalid("Offline image purpose required")
        asset = FileAsset(uuid4(), project_id, purpose, actor_id, scope_type, scope_id)
        items = _payloads(variants)
        key_hash = sha256(request_id.bytes).hexdigest()
        values = (
            "pfs-offline-upload-v1",
            actor_id,
            project_id,
            purpose.value,
            scope_type,
            scope_id,
            expires_at_ms,
            [(item.name, len(item.data), item.digest) for item in items],
        )
        fingerprint = sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()
        identity = (actor_id, project_id, key_hash)
        with self._lock:
            old_id = self._requests.get(identity)
            if old_id is not None:
                old = self._records[old_id]
                if old.operation.request_fingerprint != fingerprint:
                    raise Conflict("Upload idempotency conflict")
                # Never regenerate object keys or reopen a tombstoned operation.
                return old
            if len(self._records) >= MAX_OFFLINE_RECORDS:
                raise Invalid("Offline journal capacity exceeded")
            planned = []
            for item in items:
                key = ObjectKey(purpose, asset.asset_id, uuid4(), item.name)
                info = ObjectInfo(
                    len(item.data), "image/webp", sha256=item.digest, write_id=key.attempt_id.hex
                )
                planned.append(FileVariant(key, "memory", "offline", info))
            record = AssetRecord(
                asset, now_ms, now_ms, expires_at_ms=expires_at_ms, variants=tuple(planned)
            )
            operation = OperationRecord(
                uuid4(),
                asset.asset_id,
                uuid4(),  # Synthetic fixture identity, not a quota permit.
                actor_id,
                project_id,
                key_hash,
                fingerprint,
                OperationState.RESERVED,
                0,
                now_ms,
                now_ms,
            )
            snapshot = LifecycleSnapshot(record, operation)
            self._records[asset.asset_id] = snapshot
            self._requests[identity] = asset.asset_id
            return snapshot

    def _get(self, asset_id: UUID, actor_id: str, project_id: str) -> LifecycleSnapshot:
        _uuid(asset_id)
        snapshot = self._records.get(asset_id)
        if snapshot is None or (
            snapshot.record.asset.owner_id,
            snapshot.record.asset.project_id,
        ) != (actor_id, project_id):
            raise NotFound("Offline asset not found")
        return snapshot

    def inspect(self, asset_id: UUID, actor_id: str, project_id: str) -> LifecycleSnapshot:
        """Internal test diagnostic, not a client projection."""
        with self._lock:
            return self._get(asset_id, actor_id, project_id)

    @staticmethod
    def _check(
        snapshot: LifecycleSnapshot, expected_revision: int, now_ms: int, *, active: bool = True
    ) -> None:
        _revision(expected_revision)
        _time(now_ms)
        record = snapshot.record
        if record.asset.revision != expected_revision:
            raise Conflict("Lifecycle revision conflict")
        if now_ms < record.updated_at_ms:
            raise Invalid("Lifecycle time reversed")
        if active and record.expires_at_ms is not None and now_ms >= record.expires_at_ms:
            raise Conflict("Offline asset expired")

    def _commit(
        self,
        old: LifecycleSnapshot,
        state: State,
        now_ms: int,
        *,
        operation_state: OperationState | None = None,
        references: tuple[FileReference, ...] | None = None,
        variants: tuple[FileVariant, ...] | None = None,
    ) -> LifecycleSnapshot:
        """Single pair replacement under the fake lock; no I/O in this method."""
        asset_id = old.record.asset.asset_id
        if self._records.get(asset_id) != old:
            raise Conflict("Lifecycle compare-and-set conflict")
        asset = replace(old.record.asset, state=state, revision=old.record.asset.revision + 1)
        record = replace(
            old.record,
            asset=asset,
            updated_at_ms=now_ms,
            variants=old.record.variants if variants is None else variants,
            references=old.record.references if references is None else references,
        )
        operation = replace(
            old.operation,
            state=operation_state if operation_state is not None else old.operation.state,
            fence=old.operation.fence + 1,
            updated_at_ms=now_ms,
        )
        deletion_revision = old.deletion_revision
        if state == State.DELETING and deletion_revision is None:
            deletion_revision = old.record.asset.revision
        updated = LifecycleSnapshot(record, operation, deletion_revision)
        self._records[asset_id] = updated
        return updated

    @staticmethod
    def _match_payloads(snapshot: LifecycleSnapshot, items: tuple[PreparedVariant, ...]) -> None:
        expected = tuple(
            (variant.key.variant, variant.info.size, variant.info.sha256)
            for variant in snapshot.record.variants
        )
        actual = tuple((item.name, len(item.data), item.digest) for item in items)
        if actual != expected:
            raise Conflict("Prepared payload differs from reserved content")

    def _mark_uncertain(self, snapshot: LifecycleSnapshot, now_ms: int) -> None:
        # A failed metadata commit can have succeeded; never overwrite its result.
        current = self._records[snapshot.record.asset.asset_id]
        if current == snapshot and current.record.asset.state == State.PROCESSING:
            self._commit(current, State.UNCERTAIN, now_ms, operation_state=OperationState.UNCERTAIN)

    def store(
        self,
        asset_id: UUID,
        actor_id: str,
        project_id: str,
        *,
        operation_id: UUID,
        expected_revision: int,
        variants: tuple[PreparedVariant, ...],
        now_ms: int,
    ) -> LifecycleSnapshot:
        _uuid(operation_id)
        items = _payloads(variants)
        with self._lock:
            old = self._get(asset_id, actor_id, project_id)
            if old.operation.operation_id != operation_id:
                raise Conflict("Upload operation mismatch")
            self._check(old, old.record.asset.revision, now_ms)
            _revision(expected_revision)
            if expected_revision != 0:
                raise Conflict("Upload must use its original reserved revision")
            self._match_payloads(old, items)
            if old.record.asset.state in (State.STORED, State.READY):
                # A successful replay returns current metadata without any PUT.
                return old
            self._check(old, expected_revision, now_ms)
            if old.record.asset.state != State.RESERVED:
                raise Conflict("Upload cannot be replayed from this state")
            processing = self._commit(
                old, State.PROCESSING, now_ms, operation_state=OperationState.PROCESSING
            )
            try:
                for variant, item in zip(processing.record.variants, items, strict=True):
                    actual = self._objects.put_new(variant.key, item.data)
                    if actual != variant.info:
                        raise Uncertain("Stored object metadata differs")
                return self._commit(
                    processing, State.STORED, now_ms, operation_state=OperationState.SUCCEEDED
                )
            except Exception:
                # Preserve the entire predeclared plan, even for a partial PUT.
                # If this commit also fails, PROCESSING remains non-readable.
                try:
                    self._mark_uncertain(processing, now_ms)
                except Exception:
                    pass
                raise Uncertain("Offline upload outcome uncertain") from None

    def _verified_bytes(self, variant: FileVariant) -> bytes:
        if self._objects.head(variant.key) != variant.info:
            raise Uncertain("Object metadata differs from planned variant")
        with self._objects.open_read(variant.key, variant.info) as stream:
            data = stream.read(variant.info.size + 1)
        if len(data) != variant.info.size or sha256(data).hexdigest() != variant.info.sha256:
            raise Uncertain("Object content differs from planned variant")
        return data

    def recover(
        self,
        asset_id: UUID,
        actor_id: str,
        project_id: str,
        *,
        expected_revision: int,
        now_ms: int,
    ) -> LifecycleSnapshot:
        """Explicit local recovery: never fill a missing variant with another PUT.

        The fake lock proves no local writer is active. Production recovery must
        separately prove quiescence/fencing across processes before inspection.
        """
        with self._lock:
            old = self._get(asset_id, actor_id, project_id)
            self._check(old, expected_revision, now_ms, active=False)
            if old.record.asset.state not in (State.PROCESSING, State.UNCERTAIN):
                raise Conflict("Offline recovery requires an interrupted upload")
            try:
                for variant in old.record.variants:
                    self._verified_bytes(variant)
            except Exception:
                self._mark_uncertain(old, now_ms)
                raise Uncertain("Offline recovery could not verify all variants") from None
            return self._commit(old, State.STORED, now_ms, operation_state=OperationState.SUCCEEDED)

    def publish(
        self,
        asset_id: UUID,
        actor_id: str,
        project_id: str,
        *,
        reference: FileReference,
        expected_revision: int,
        now_ms: int,
    ) -> LifecycleSnapshot:
        """Simulate one already authorized domain attachment, not a live ACL."""
        with self._lock:
            old = self._get(asset_id, actor_id, project_id)
            asset = old.record.asset
            _revision(expected_revision)
            if (
                asset.state == State.READY
                and old.record.references == (reference,)
                and expected_revision == asset.revision - 1
            ):
                self._check(old, asset.revision, now_ms)
                return old
            self._check(old, expected_revision, now_ms)
            if asset.state != State.STORED or old.operation.state != OperationState.SUCCEEDED:
                raise Conflict("Only a verified stored asset may be published")
            if (
                not isinstance(reference, FileReference)
                or reference.asset_id != asset_id
                or reference.project_id != project_id
                or reference.resource_type != asset.scope_type
                or reference.resource_id != asset.scope_id
                or not old.record.created_at_ms <= reference.created_at_ms <= now_ms
            ):
                raise Invalid("Reference does not match reserved asset scope")
            return self._commit(old, State.READY, now_ms, references=(reference,))

    def read_for_test(
        self, asset_id: UUID, actor_id: str, project_id: str, *, variant: str, now_ms: int
    ) -> bytes:
        with self._lock:
            old = self._get(asset_id, actor_id, project_id)
            self._check(old, old.record.asset.revision, now_ms)
            if old.record.asset.state != State.READY or not old.record.references:
                raise NotFound("Offline asset not ready")
            for entry in old.record.variants:
                if entry.key.variant == variant:
                    return self._verified_bytes(entry)
            raise NotFound("Offline variant not found")

    def delete(
        self,
        asset_id: UUID,
        actor_id: str,
        project_id: str,
        *,
        expected_revision: int,
        now_ms: int,
    ) -> LifecycleSnapshot:
        """Revoke first, then delete exact known variants, preserving the tombstone.

        No automatic cleanup or quota release. Failed deletes remain DELETING.
        Only a deliberate retry against the original deletion revision or the
        current revision can continue.
        """
        with self._lock:
            old = self._get(asset_id, actor_id, project_id)
            _revision(expected_revision)
            if old.deletion_revision is not None and expected_revision == old.deletion_revision:
                self._check(old, old.record.asset.revision, now_ms, active=False)
            else:
                self._check(old, expected_revision, now_ms, active=False)
            if old.record.asset.state == State.DELETED:
                return old
            if old.record.asset.state == State.PROCESSING:
                raise Conflict("Interrupted upload must be fenced and recovered first")
            if old.record.asset.state != State.DELETING:
                old = self._commit(old, State.DELETING, now_ms, references=())
            try:
                for variant in old.record.variants:
                    try:
                        actual = self._objects.head(variant.key)
                    except NotFound:
                        continue
                    if actual != variant.info:
                        raise Uncertain("Deletion target does not match planned object")
                    self._objects.delete(variant.key)
                    try:
                        self._objects.head(variant.key)
                    except NotFound:
                        continue
                    raise Uncertain("Deletion not confirmed")
                result = (
                    OperationState.SUCCEEDED
                    if old.operation.state == OperationState.SUCCEEDED
                    else OperationState.FAILED
                )
                return self._commit(
                    old, State.DELETED, now_ms, operation_state=result, variants=(), references=()
                )
            except Exception:
                raise Uncertain("Offline deletion outcome uncertain") from None
