"""Transactional file metadata journal, offline and isolated emulator only.

No provider I/O or authority is granted here. Callers must independently prove
resource access, actual reservation and storage outcomes. A confirmed PROCESSING
claim is never replayed; ambiguous claims require reconciliation, not another PUT.
"""

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from hashlib import sha256
from re import fullmatch
from typing import Any, TypeVar
from uuid import UUID, uuid4

from .domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    FileAsset,
    FileVariant,
    Invalid,
    NotFound,
    ObjectInfo,
    ObjectKey,
    Purpose,
    State,
)
from .metadata import (
    MAX_REVISION,
    MAX_VARIANTS,
    AssetRecord,
    FileReference,
    OperationRecord,
    OperationState,
)
from .quota_store import Transaction, TransactionAdmission, TransactionCost, Transactions

ASSETS = "platform_storage_assets"
OPERATIONS = "platform_storage_operations"
REQUESTS = "platform_storage_requests"
DELETIONS = "platform_storage_deletion_receipts"
SCHEMA = 1
BEGIN_COST = TransactionCost(3, 3)
READ_COST = TransactionCost(2, 0)
UPDATE_COST = TransactionCost(2, 2)
DELETE_COST = TransactionCost(3, 3)
DELETE_RECEIPT_READ_COST = TransactionCost(3, 0)
T = TypeVar("T")


def _uuid(value: UUID) -> UUID:
    if not isinstance(value, UUID) or value.version != 4:
        raise Invalid("Invalid journal identity")
    return value


def _parse_uuid(value: Any) -> UUID:
    if not isinstance(value, str) or not fullmatch(r"[0-9a-f]{32}", value):
        raise Invalid("Invalid persisted identity")
    return _uuid(UUID(hex=value))


def _counter(value: int) -> None:
    if type(value) is not int or not 0 <= value <= MAX_REVISION:
        raise Invalid("Invalid journal counter")


def _digest(value: str) -> None:
    if not isinstance(value, str) or not fullmatch(r"[0-9a-f]{64}", value):
        raise Invalid("Invalid digest")


def _hash(value: Any) -> str:
    return sha256(json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()


def _shape(data: Any, keys: str) -> Mapping[str, Any]:
    if not isinstance(data, dict) or set(data) != set(keys.split()):
        raise Disabled("Invalid metadata document shape")
    return data


def _schema(data: Any, keys: str) -> Mapping[str, Any]:
    result = _shape(data, "schema " + keys)
    if type(result["schema"]) is not int or result["schema"] != SCHEMA:
        raise Disabled("Unknown metadata document version")
    return result


def asset_path(asset_id: UUID) -> str:
    return f"{ASSETS}/{_uuid(asset_id).hex}"


def operation_path(operation_id: UUID) -> str:
    return f"{OPERATIONS}/{_uuid(operation_id).hex}"


def deletion_path(asset_id: UUID) -> str:
    return f"{DELETIONS}/{_uuid(asset_id).hex}"


def request_path(actor: str, project: str, request_hash: str) -> str:
    _digest(request_hash)
    return f"{REQUESTS}/{_hash(('upload-v1', actor, project, request_hash))}"


@dataclass(frozen=True, slots=True)
class ImagePlan:
    """Expected image descriptor, not proof of decoding or quota reservation."""

    name: str
    size: int
    sha256: str
    width: int
    height: int

    def __post_init__(self) -> None:
        if not isinstance(self.name, str) or not fullmatch(r"[a-z][a-z0-9_-]{0,31}", self.name):
            raise Invalid("Invalid planned variant")
        _digest(self.sha256)
        if type(self.size) is not int or not 0 < self.size <= MAX_OBJECT_BYTES:
            raise Invalid("Invalid planned size")
        if (
            type(self.width) is not int
            or type(self.height) is not int
            or not 0 < self.width <= 8192
            or not 0 < self.height <= 8192
            or self.width * self.height > 16_000_000
        ):
            raise Invalid("Invalid planned dimensions")


def _plans(plans: tuple[ImagePlan, ...]) -> tuple[ImagePlan, ...]:
    if (
        not isinstance(plans, tuple)
        or not 1 <= len(plans) <= MAX_VARIANTS
        or any(not isinstance(p, ImagePlan) for p in plans)
        or len({p.name for p in plans}) != len(plans)
        or sum(p.size for p in plans) > MAX_OBJECT_BYTES
    ):
        raise Invalid("Invalid image plan collection")
    return tuple(sorted(plans, key=lambda p: p.name))


def _fingerprint(
    asset: FileAsset,
    reservation_id: UUID,
    provider: str,
    bucket_alias: str,
    expires_at_ms: int | None,
    policy_version: int,
    plans: tuple[ImagePlan, ...],
) -> str:
    return _hash(
        (
            "metadata-upload-v1",
            asset.owner_id,
            asset.project_id,
            asset.purpose.value,
            asset.scope_type,
            asset.scope_id,
            reservation_id.hex,
            provider,
            bucket_alias,
            expires_at_ms,
            policy_version,
            [_encode_plan(p) for p in plans],
        )
    )


def _locator_fingerprint(variants: tuple[FileVariant, ...]) -> str:
    return _hash(
        [
            (v.key.value, v.provider, v.bucket_alias, v.info.size, v.info.sha256, v.info.write_id)
            for v in variants
        ]
    )


@dataclass(frozen=True, slots=True)
class JournalEntry:
    record: AssetRecord
    operation: OperationRecord
    plans: tuple[ImagePlan, ...]
    locator_fingerprint: str
    deletion_revision: int | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.record, AssetRecord) or not isinstance(
            self.operation, OperationRecord
        ):
            raise Invalid("Invalid journal pair")
        a, op = self.record.asset, self.operation
        _digest(self.locator_fingerprint)
        if (
            a.asset_id != op.asset_id
            or a.owner_id != op.actor_id
            or a.project_id != op.project_id
            or a.revision != op.fence
            or self.record.created_at_ms != op.created_at_ms
            or self.record.updated_at_ms != op.updated_at_ms
            or a.purpose == Purpose.DOCUMENT
        ):
            raise Invalid("Metadata pair mismatch")
        states = {
            State.RESERVED: {OperationState.RESERVED},
            State.PROCESSING: {OperationState.PROCESSING},
            State.STORED: {OperationState.SUCCEEDED},
            State.READY: {OperationState.SUCCEEDED},
            State.UNCERTAIN: {OperationState.UNCERTAIN},
            State.FAILED: {OperationState.FAILED},
            State.DELETING: {
                OperationState.SUCCEEDED,
                OperationState.FAILED,
                OperationState.RESERVED,
            },
            State.DELETED: {OperationState.SUCCEEDED, OperationState.FAILED},
        }
        if op.state not in states[a.state] or (a.state == State.RESERVED and a.revision != 0):
            raise Invalid("Metadata pair state mismatch")
        if a.state == State.DELETED:
            if self.plans != ():
                raise Invalid("Tombstone cannot retain image plans")
        else:
            if self.plans != _plans(self.plans):
                raise Invalid("Image plans must be canonical")
            expected = tuple((p.name, p.size, p.sha256) for p in self.plans)
            actual = tuple(
                (v.key.variant, v.info.size, v.info.sha256) for v in self.record.variants
            )
            if expected != actual or len({v.key.attempt_id for v in self.record.variants}) != len(
                actual
            ):
                raise Invalid("Image plan differs from immutable locators")
            if self.locator_fingerprint != _locator_fingerprint(self.record.variants):
                raise Invalid("Persisted locator fingerprint mismatch")
            aliases = {(v.provider, v.bucket_alias) for v in self.record.variants}
            if len(aliases) != 1:
                raise Invalid("Inconsistent storage aliases")
            provider, alias = next(iter(aliases))
            if op.request_fingerprint != _fingerprint(
                a,
                op.reservation_id,
                provider,
                alias,
                self.record.expires_at_ms,
                self.record.policy_version,
                self.plans,
            ):
                raise Invalid("Persisted upload fingerprint mismatch")
            if a.state in (State.RESERVED, State.PROCESSING, State.UNCERTAIN) and any(
                v.info.etag is not None for v in self.record.variants
            ):
                raise Invalid("Unverified plan cannot carry ETag")
        if a.state == State.READY:
            if len(self.record.references) != 1:
                raise Invalid("One domain reference required")
            ref = self.record.references[0]
            if (ref.resource_type, ref.resource_id) != (a.scope_type, a.scope_id):
                raise Invalid("Reference scope mismatch")
            if not self.record.created_at_ms <= ref.created_at_ms <= self.record.updated_at_ms:
                raise Invalid("Invalid reference timestamp")
        elif self.record.references:
            raise Invalid("Non-ready asset cannot retain active reference")
        if a.state in (State.DELETING, State.DELETED):
            _counter(self.deletion_revision)
            if self.deletion_revision >= a.revision:
                raise Invalid("Invalid deletion revision")
        elif self.deletion_revision is not None:
            raise Invalid("Unexpected deletion revision")


def _encode_plan(plan: ImagePlan) -> dict[str, Any]:
    return {
        "name": plan.name,
        "size": plan.size,
        "sha256": plan.sha256,
        "width": plan.width,
        "height": plan.height,
    }


def _encode_variant(variant: FileVariant) -> dict[str, Any]:
    return {
        "attempt_id": variant.key.attempt_id.hex,
        "name": variant.key.variant,
        "provider": variant.provider,
        "bucket_alias": variant.bucket_alias,
        "size": variant.info.size,
        "sha256": variant.info.sha256,
        "write_id": variant.info.write_id,
        "etag": variant.info.etag,
    }


def _encode_reference(ref: FileReference) -> dict[str, Any]:
    return {
        "project_id": ref.project_id,
        "resource_type": ref.resource_type,
        "resource_id": ref.resource_id,
        "slot": ref.slot,
        "revision": ref.revision,
        "created_at_ms": ref.created_at_ms,
    }


def encode_asset(entry: JournalEntry) -> dict[str, Any]:
    r, a = entry.record, entry.record.asset
    return {
        "schema": SCHEMA,
        "id": a.asset_id.hex,
        "operation_id": entry.operation.operation_id.hex,
        "project_id": a.project_id,
        "purpose": a.purpose.value,
        "owner_id": a.owner_id,
        "scope_type": a.scope_type,
        "scope_id": a.scope_id,
        "state": a.state.value,
        "revision": a.revision,
        "created_at_ms": r.created_at_ms,
        "updated_at_ms": r.updated_at_ms,
        "policy_version": r.policy_version,
        "expires_at_ms": r.expires_at_ms,
        "variants": [_encode_variant(v) for v in r.variants],
        "references": [_encode_reference(ref) for ref in r.references],
        "plans": [_encode_plan(p) for p in entry.plans],
        "deletion_revision": entry.deletion_revision,
    }


def encode_operation(entry: JournalEntry) -> dict[str, Any]:
    op = entry.operation
    return {
        "schema": SCHEMA,
        "id": op.operation_id.hex,
        "asset_id": op.asset_id.hex,
        "reservation_id": op.reservation_id.hex,
        "actor_id": op.actor_id,
        "project_id": op.project_id,
        "request_key_hash": op.request_key_hash,
        "request_fingerprint": op.request_fingerprint,
        "state": op.state.value,
        "locator_fingerprint": entry.locator_fingerprint,
        "fence": op.fence,
        "created_at_ms": op.created_at_ms,
        "updated_at_ms": op.updated_at_ms,
    }


def decode_operation(data: dict[str, Any], operation_id: UUID) -> tuple[OperationRecord, str]:
    d = _schema(
        data,
        "id asset_id reservation_id actor_id project_id request_key_hash "
        "request_fingerprint state fence created_at_ms updated_at_ms locator_fingerprint",
    )
    if _parse_uuid(d["id"]) != operation_id:
        raise Disabled("Operation identity mismatch")
    op = OperationRecord(
        operation_id,
        _parse_uuid(d["asset_id"]),
        _parse_uuid(d["reservation_id"]),
        d["actor_id"],
        d["project_id"],
        d["request_key_hash"],
        d["request_fingerprint"],
        OperationState(d["state"]),
        d["fence"],
        d["created_at_ms"],
        d["updated_at_ms"],
    )
    _digest(d["locator_fingerprint"])
    return op, d["locator_fingerprint"]


def decode_asset(
    data: dict[str, Any], asset_id: UUID, op: OperationRecord, locator_fingerprint: str
) -> JournalEntry:
    d = _schema(
        data,
        "id operation_id project_id purpose owner_id scope_type scope_id state revision "
        "created_at_ms updated_at_ms policy_version expires_at_ms variants references plans "
        "deletion_revision",
    )
    if _parse_uuid(d["id"]) != asset_id or _parse_uuid(d["operation_id"]) != op.operation_id:
        raise Disabled("Asset identity mismatch")
    for field, limit in (("variants", MAX_VARIANTS), ("plans", MAX_VARIANTS), ("references", 1)):
        if not isinstance(d[field], list) or len(d[field]) > limit:
            raise Disabled("Invalid bounded metadata collection")
    a = FileAsset(
        asset_id,
        d["project_id"],
        Purpose(d["purpose"]),
        d["owner_id"],
        d["scope_type"],
        d["scope_id"],
        State(d["state"]),
        d["revision"],
    )
    variants = []
    for raw in d["variants"]:
        v = _shape(raw, "attempt_id name provider bucket_alias size sha256 write_id etag")
        if v["etag"] is not None and (not isinstance(v["etag"], str) or len(v["etag"]) > 256):
            raise Disabled("Invalid persisted ETag")
        key = ObjectKey(a.purpose, asset_id, _parse_uuid(v["attempt_id"]), v["name"])
        info = ObjectInfo(v["size"], "image/webp", v["etag"], v["sha256"], v["write_id"])
        variants.append(FileVariant(key, v["provider"], v["bucket_alias"], info))
    references = tuple(
        FileReference(
            asset_id,
            **_shape(raw, "project_id resource_type resource_id slot revision created_at_ms"),
        )
        for raw in d["references"]
    )
    plans = tuple(ImagePlan(**_shape(raw, "name size sha256 width height")) for raw in d["plans"])
    record = AssetRecord(
        a,
        d["created_at_ms"],
        d["updated_at_ms"],
        d["policy_version"],
        d["expires_at_ms"],
        tuple(variants),
        references,
    )
    return JournalEntry(record, op, plans, locator_fingerprint, d["deletion_revision"])


class MetadataJournal:
    """Atomic three-document begin and two-document CAS, via existing ports.

    All methods are internal emulator/test contracts. No production client,
    route, object bytes, quota release or recovery worker. The admission passed
    here must be separately budgeted; the ledger's partition is not additive.
    """

    def __init__(self, transactions: Transactions, admission: TransactionAdmission):
        self._transactions = transactions
        self._admission = admission

    def _run(self, cost: TransactionCost, callback: Callable[[Transaction], T]) -> T:
        try:
            self._admission.consume(cost)
            return self._transactions.run(callback, cost)
        except (Conflict, Disabled, NotFound):
            raise
        except Exception:
            # Includes malformed persisted records and ambiguous commits. Never
            # grant a processing claim from an unknown result.
            raise Disabled("Metadata transaction outcome unavailable") from None

    @staticmethod
    def _read_pair(tx: Transaction, asset_id: UUID) -> JournalEntry:
        doc = tx.read(asset_path(asset_id))
        if doc is None:
            raise NotFound("Metadata asset not found")
        op_id = _parse_uuid(doc.data.get("operation_id"))
        op_doc = tx.read(operation_path(op_id))
        if op_doc is None:
            raise Disabled("Metadata operation missing")
        return decode_asset(doc.data, asset_id, *decode_operation(op_doc.data, op_id))

    @staticmethod
    def _write_pair(tx: Transaction, entry: JournalEntry) -> None:
        tx.write(asset_path(entry.record.asset.asset_id), encode_asset(entry))
        tx.write(operation_path(entry.operation.operation_id), encode_operation(entry))

    def begin(
        self,
        *,
        actor_id: str,
        project_id: str,
        purpose: Purpose,
        scope_type: str,
        scope_id: str,
        request_id: UUID,
        reservation_id: UUID,
        plans: tuple[ImagePlan, ...],
        provider: str,
        bucket_alias: str,
        now_ms: int,
        expires_at_ms: int | None = None,
        policy_version: int = 1,
    ) -> JournalEntry:
        # IDs and timestamps are internal server inputs, not browser assertions.
        _uuid(request_id)
        _uuid(reservation_id)
        _counter(now_ms)
        a = FileAsset(uuid4(), project_id, purpose, actor_id, scope_type, scope_id)
        if purpose == Purpose.DOCUMENT:
            raise Invalid("Image purpose required")
        plans = _plans(plans)
        key_hash = sha256(request_id.bytes).hexdigest()
        fingerprint = _fingerprint(
            a, reservation_id, provider, bucket_alias, expires_at_ms, policy_version, plans
        )
        variants = []
        for p in plans:
            key = ObjectKey(purpose, a.asset_id, uuid4(), p.name)
            variants.append(
                FileVariant(
                    key,
                    provider,
                    bucket_alias,
                    ObjectInfo(p.size, "image/webp", sha256=p.sha256, write_id=key.attempt_id.hex),
                )
            )
        record = AssetRecord(a, now_ms, now_ms, policy_version, expires_at_ms, tuple(variants))
        op = OperationRecord(
            uuid4(),
            a.asset_id,
            reservation_id,
            actor_id,
            project_id,
            key_hash,
            fingerprint,
            OperationState.RESERVED,
            0,
            now_ms,
            now_ms,
        )
        candidate = JournalEntry(record, op, plans, _locator_fingerprint(record.variants))
        path = request_path(actor_id, project_id, key_hash)

        def transaction(tx: Transaction) -> JournalEntry:
            indexed = tx.read(path)
            if indexed is not None:
                d = _schema(indexed.data, "asset_id operation_id fingerprint")
                if d["fingerprint"] != fingerprint:
                    raise Conflict("Upload idempotency conflict")
                old = self._read_pair(tx, _parse_uuid(d["asset_id"]))
                o = old.operation
                if (
                    o.actor_id,
                    o.project_id,
                    o.request_key_hash,
                    o.request_fingerprint,
                    o.operation_id,
                    o.reservation_id,
                ) != (
                    actor_id,
                    project_id,
                    key_hash,
                    fingerprint,
                    _parse_uuid(d["operation_id"]),
                    reservation_id,
                ):
                    raise Disabled("Upload index mismatch")
                return old
            if (
                tx.read(asset_path(a.asset_id)) is not None
                or tx.read(operation_path(op.operation_id)) is not None
            ):
                raise Conflict("Metadata identity collision")
            self._write_pair(tx, candidate)
            tx.write(
                path,
                {
                    "schema": SCHEMA,
                    "asset_id": a.asset_id.hex,
                    "operation_id": op.operation_id.hex,
                    "fingerprint": fingerprint,
                },
            )
            return candidate

        return self._run(BEGIN_COST, transaction)

    def get(self, asset_id: UUID) -> JournalEntry:
        _uuid(asset_id)
        return self._run(READ_COST, lambda tx: self._read_pair(tx, asset_id))

    def get_by_operation(self, operation_id: UUID) -> JournalEntry:
        _uuid(operation_id)

        def transaction(tx: Transaction) -> JournalEntry:
            op_doc = tx.read(operation_path(operation_id))
            if op_doc is None:
                raise NotFound("Metadata operation not found")
            op, locator_fingerprint = decode_operation(op_doc.data, operation_id)
            doc = tx.read(asset_path(op.asset_id))
            if doc is None:
                raise Disabled("Metadata asset missing")
            return decode_asset(doc.data, op.asset_id, op, locator_fingerprint)

        return self._run(READ_COST, transaction)

    @staticmethod
    def _next_entry(
        expected: JournalEntry,
        now_ms: int,
        sources: tuple[State, ...],
        target: State,
        *,
        operation_state: OperationState | None = None,
        active: bool = True,
        reference: FileReference | None = None,
        verified: tuple[FileVariant, ...] | None = None,
        absent_keys: tuple[ObjectKey, ...] | None = None,
    ) -> JournalEntry:
        if not isinstance(expected, JournalEntry):
            raise Invalid("Expected complete metadata pair")
        _counter(now_ms)
        r = expected.record
        a = r.asset
        if a.state not in sources or now_ms < r.updated_at_ms:
            raise Conflict("Invalid metadata transition")
        if active and r.expires_at_ms is not None and now_ms >= r.expires_at_ms:
            raise Conflict("Metadata asset expired")
        variants, plans, refs = r.variants, expected.plans, r.references
        deletion_revision = expected.deletion_revision
        if target == State.STORED:
            # The caller must actually verify each object's bytes and digest.
            # A matching descriptor is a CAS contract, NOT external evidence.
            if not isinstance(verified, tuple) or len(verified) != len(variants):
                raise Invalid("Complete verified variants required")
            for planned, actual in zip(variants, verified, strict=True):
                if (
                    not isinstance(actual, FileVariant)
                    or replace(actual, info=replace(actual.info, etag=None)) != planned
                ):
                    raise Invalid("Verified variant differs from plan")
                if actual.info.etag is not None and (
                    not isinstance(actual.info.etag, str) or len(actual.info.etag) > 256
                ):
                    raise Invalid("Invalid verified ETag")
            variants = verified
        elif target == State.READY:
            if not isinstance(reference, FileReference):
                raise Invalid("Explicit domain reference required")
            refs = (reference,)
        elif target == State.DELETING:
            deletion_revision = a.revision
            refs = ()
        elif target == State.DELETED:
            # Only the service/reconciler may attest physical absence after
            # checking provider responses. No quota release in this module.
            if absent_keys != tuple(v.key for v in variants):
                raise Invalid("Complete exact absence evidence required")
            variants, plans, refs = (), (), ()
        op = expected.operation
        return JournalEntry(
            replace(
                r,
                asset=replace(a, state=target, revision=a.revision + 1),
                updated_at_ms=now_ms,
                variants=variants,
                references=refs,
            ),
            replace(
                op, state=operation_state or op.state, fence=op.fence + 1, updated_at_ms=now_ms
            ),
            plans,
            expected.locator_fingerprint,
            deletion_revision,
        )

    def _change(
        self,
        expected: JournalEntry,
        now_ms: int,
        sources: tuple[State, ...],
        target: State,
        *,
        operation_state: OperationState | None = None,
        active: bool = True,
        reference: FileReference | None = None,
        verified: tuple[FileVariant, ...] | None = None,
        absent_keys: tuple[ObjectKey, ...] | None = None,
    ) -> JournalEntry:
        updated = self._next_entry(
            expected,
            now_ms,
            sources,
            target,
            operation_state=operation_state,
            active=active,
            reference=reference,
            verified=verified,
            absent_keys=absent_keys,
        )
        a = expected.record.asset

        def transaction(tx: Transaction) -> JournalEntry:
            current = self._read_pair(tx, a.asset_id)
            if current != expected:
                raise Conflict("Metadata compare-and-set conflict")
            if target == State.DELETED:
                path = deletion_path(a.asset_id)
                if tx.read(path) is not None:
                    raise Conflict("Deletion receipt already exists")
                # Preserve the immutable pre-delete pair atomically with the
                # tombstone. This is an offline attestation, NOT a refund or
                # proof that an external writer is quiescent.
                tx.write(
                    path,
                    {
                        "schema": SCHEMA,
                        "asset": encode_asset(expected),
                        "operation": encode_operation(expected),
                    },
                )
            self._write_pair(tx, updated)
            return updated

        cost = DELETE_COST if target == State.DELETED else UPDATE_COST
        return self._run(cost, transaction)

    def claim_upload(self, expected: JournalEntry, now_ms: int) -> JournalEntry:
        return self._change(
            expected,
            now_ms,
            (State.RESERVED,),
            State.PROCESSING,
            operation_state=OperationState.PROCESSING,
        )

    def record_verified_store(
        self, expected: JournalEntry, now_ms: int, verified: tuple[FileVariant, ...]
    ) -> JournalEntry:
        return self._change(
            expected,
            now_ms,
            (State.PROCESSING,),
            State.STORED,
            operation_state=OperationState.SUCCEEDED,
            verified=verified,
            active=False,
        )

    def mark_uncertain(self, expected: JournalEntry, now_ms: int) -> JournalEntry:
        return self._change(
            expected,
            now_ms,
            (State.PROCESSING,),
            State.UNCERTAIN,
            operation_state=OperationState.UNCERTAIN,
            active=False,
        )

    def publish(
        self, expected: JournalEntry, now_ms: int, reference: FileReference
    ) -> JournalEntry:
        return self._change(expected, now_ms, (State.STORED,), State.READY, reference=reference)

    def revoke(self, expected: JournalEntry, now_ms: int) -> JournalEntry:
        # PROCESSING and UNCERTAIN may still have a writer. Never delete until
        # the separate reconciliation protocol proves distributed quiescence.
        return self._change(
            expected,
            now_ms,
            (State.RESERVED, State.STORED, State.READY, State.FAILED),
            State.DELETING,
            active=False,
        )

    def get_deletion_plan(self, asset_id: UUID) -> JournalEntry:
        """Read historical locators, bound to the current tombstone.

        Internal diagnostic only. Legacy tombstones have no receipt. Neither
        a receipt nor a successful read grants storage credit or authority to
        dispatch provider operations. No client-facing projection is provided.
        """
        _uuid(asset_id)

        return self._run(
            DELETE_RECEIPT_READ_COST,
            lambda tx: self.read_deletion_plan_in_transaction(tx, asset_id),
        )

    @staticmethod
    def read_deletion_plan_in_transaction(tx: Transaction, asset_id: UUID) -> JournalEntry:
        """Three reads inside an independently admitted caller transaction."""
        _uuid(asset_id)
        current = MetadataJournal._read_pair(tx, asset_id)
        if current.record.asset.state != State.DELETED:
            raise Conflict("Deletion tombstone required")
        receipt = tx.read(deletion_path(asset_id))
        if receipt is None:
            raise NotFound("Deletion receipt not available")
        data = _schema(receipt.data, "asset operation")
        historical = decode_asset(
            data["asset"],
            asset_id,
            *decode_operation(data["operation"], current.operation.operation_id),
        )
        a, op = historical.record.asset, historical.operation
        if a.state != State.DELETING or not historical.record.variants:
            raise Disabled("Invalid deletion receipt state")
        now = current.record.updated_at_ms
        if now < historical.record.updated_at_ms:
            raise Disabled("Invalid deletion receipt time")
        terminal_state = (
            OperationState.SUCCEEDED
            if op.state == OperationState.SUCCEEDED
            else OperationState.FAILED
        )
        expected = JournalEntry(
            replace(
                historical.record,
                asset=replace(a, state=State.DELETED, revision=a.revision + 1),
                updated_at_ms=now,
                variants=(),
                references=(),
            ),
            replace(op, state=terminal_state, fence=op.fence + 1, updated_at_ms=now),
            (),
            historical.locator_fingerprint,
            historical.deletion_revision,
        )
        if expected != current:
            raise Disabled("Deletion receipt does not match tombstone")
        return historical

    def record_verified_delete(
        self, expected: JournalEntry, now_ms: int, absent_keys: tuple[ObjectKey, ...]
    ) -> JournalEntry:
        if not isinstance(expected, JournalEntry):
            raise Invalid("Expected complete metadata pair")
        state = (
            OperationState.SUCCEEDED
            if expected.operation.state == OperationState.SUCCEEDED
            else OperationState.FAILED
        )
        return self._change(
            expected,
            now_ms,
            (State.DELETING,),
            State.DELETED,
            operation_state=state,
            active=False,
            absent_keys=absent_keys,
        )
