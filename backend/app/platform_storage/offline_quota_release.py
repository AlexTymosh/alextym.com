"""PFS04B2A: offline reference for exact, once-only physical-byte release.

The verifier is a trusted, separately admitted test authority, not a provider
adapter. No implementation or production wiring is supplied. A tombstone,
LIST result, HEAD miss, elapsed lease or a local MemoryStorage cannot alone
establish permanent absence across all writers.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from threading import BoundedSemaphore
from typing import TypeVar
from uuid import UUID

from .domain import Conflict, Disabled, Forbidden, Invalid, NotFound, Purpose
from .metadata import OperationState
from .metadata_journal import JournalEntry, MetadataJournal, encode_asset, encode_operation
from .offline_upload_service import (
    BUCKET,
    PROJECT,
    OfflineIngressBudget,
    build_offline_put_request,
)
from .quota import (
    GLOBAL,
    REQUIRED_WINDOWS,
    BudgetKey,
    Metric,
    RequestScope,
    Reservation,
    ReservationState,
    Window,
    _uuid4,
)
from .quota_store import (
    CONTROL,
    Control,
    Transaction,
    TransactionAdmission,
    TransactionCost,
    Transactions,
    decode_control,
    decode_reservation,
    decode_scope,
    encode_reservation,
    encode_scope,
    reservation_path,
    scope_path,
)

T = TypeVar("T")
RELEASES = "platform_storage_quota_releases"
PREPARE_COST = TransactionCost(6, 0)
RELEASE_COST = TransactionCost(6, 5)
MAX_PROOF_BYTES = 4096


def release_path(asset_id: UUID) -> str:
    _uuid4(asset_id)
    return f"{RELEASES}/{asset_id.hex}"


def _digest(value: object) -> str:
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _read_control(tx: Transaction) -> tuple[Control, int]:
    doc = tx.read(CONTROL)
    if doc is None:
        raise Disabled("Quota control missing")
    control = decode_control(doc.data)
    control.require_active(doc.read_time_ms)
    return control, doc.read_time_ms


@dataclass(frozen=True, slots=True)
class ReleaseCandidate:
    """Internal diagnostic challenge, never a release authorization."""

    asset_id: UUID
    binding_digest: str
    candidate_bytes: int


@dataclass(frozen=True, slots=True)
class ReleaseResult:
    """Applied once or recovered a prior confirmed marker; never an I/O permit."""

    released_bytes: int
    applied: bool


@dataclass(frozen=True, slots=True)
class ReleaseBinding:
    """Trusted verifier input. Never expose historical locators to clients.

    The namespace must identify the exclusive, original store and admission
    partition, not merely an alias or a newly constructed local provider.
    """

    namespace: UUID
    control: Control
    observed_at_ms: int
    historical: JournalEntry
    scope: RequestScope
    reservations: tuple[Reservation, ...]

    @property
    def candidate(self) -> ReleaseCandidate:
        c = self.control
        digest = _digest(
            [
                "offline-storage-release-v1",
                self.namespace.hex,
                c.generation,
                [c.billing.identity, c.billing.starts_ms, c.billing.ends_ms],
                [c.daily.identity, c.daily.starts_ms, c.daily.ends_ms],
                encode_asset(self.historical),
                encode_operation(self.historical),
                [encode_reservation(r) for r in self.reservations],
            ]
        )
        return ReleaseCandidate(
            self.historical.record.asset.asset_id,
            digest,
            sum(r.request.cost.object_bytes for r in self.reservations),
        )


def _prepare(tx: Transaction, namespace: UUID, asset_id: UUID) -> ReleaseBinding:
    control, now = _read_control(tx)
    historical = MetadataJournal.read_deletion_plan_in_transaction(tx, asset_id)
    a, op = historical.record.asset, historical.operation
    variants = historical.record.variants
    if (
        a.project_id != PROJECT
        or a.purpose != Purpose.ACCOUNT
        or a.scope_type != "account"
        or a.scope_id != a.owner_id
        or a.owner_id == "demo-member"
        or op.state != OperationState.SUCCEEDED
        or historical.record.updated_at_ms > now
        or len(variants) != 2
        or {v.key.variant for v in variants} != {"avatar", "portrait"}
        or any((v.provider, v.bucket_alias) != ("memory", BUCKET) for v in variants)
    ):
        raise Disabled("Unsupported or unsettled deletion history")
    scope = RequestScope(PROJECT, a.owner_id, Purpose.ACCOUNT)
    reservations = []
    for variant in variants:
        request = build_offline_put_request(scope, variant)
        doc = tx.read(reservation_path(request.request_id))
        if doc is None:
            raise Disabled("Original PUT reservation missing")
        record = decode_reservation(doc.data, request.request_id)
        if (
            record.request != request
            or record.state != ReservationState.FINISHED
            or (record.generation, record.billing_id, record.daily_id)
            != (control.generation, control.billing.identity, control.daily.identity)
        ):
            raise Disabled("Original PUT reservation is not eligible")
        reservations.append(record)
    return ReleaseBinding(namespace, control, now, historical, scope, tuple(reservations))


def _commit(tx: Transaction, binding: ReleaseBinding, proof_digest: str) -> ReleaseResult:
    # Historical deletion receipts, DELETED pairs and FINISHED reservations
    # are immutable at all existing writers. No reset/rollback or pruning is
    # allowed. This bounded second transaction fences any control change.
    # Production must either establish this store-wide invariant or expand
    # the independently admitted atomic transaction to reread all evidence.
    control, now = _read_control(tx)
    if control != binding.control or now < binding.observed_at_ms:
        raise Disabled("Release control changed")
    candidate = binding.candidate
    path = release_path(candidate.asset_id)
    marker = {
        "schema": 1,
        "namespace": binding.namespace.hex,
        "asset_id": candidate.asset_id.hex,
        "binding": candidate.binding_digest,
        "proof_digest": proof_digest,
        "storage_bytes": candidate.candidate_bytes,
        "generation": control.generation,
        "billing_id": control.billing.identity,
        "daily_id": control.daily.identity,
    }
    existing = tx.read(path)
    if existing is not None:
        if existing.data != marker or any(
            type(existing.data.get(k)) is not int for k in ("schema", "storage_bytes", "generation")
        ):
            raise Conflict("Release marker does not match")
        return ReleaseResult(candidate.candidate_bytes, False)

    charged: dict[BudgetKey, int] = {}
    for record in binding.reservations:
        for key, amount in record.charges:
            charged[key] = charged.get(key, 0) + amount

    updates = []
    for scope in binding.scope.scopes():
        scope_doc = tx.read(scope_path(scope))
        if scope_doc is None:
            raise Disabled("Release scope missing")
        limits, usage = decode_scope(scope_doc.data, scope, control)
        if scope == GLOBAL and set(usage) != {
            BudgetKey(GLOBAL, metric, window)
            for metric, windows in REQUIRED_WINDOWS.items()
            for window in windows
        }:
            raise Disabled("Incomplete global counters")
        for key, amount in charged.items():
            if key.scope == scope and (key not in usage or usage[key] < amount):
                raise Disabled("Original charge not covered by counters")
        storage = BudgetKey(scope, Metric.STORAGE, Window.PHYSICAL)
        if charged.get(storage) != candidate.candidate_bytes:
            raise Disabled("Physical charge mismatch")
        usage[storage] -= candidate.candidate_bytes
        updates.append((scope_path(scope), encode_scope(scope, control, limits, usage)))
    # All reads precede writes; the four scope decrements and the permanent
    # marker either commit together or not at all. No other usage is reduced.
    for scope_doc_path, data in updates:
        tx.write(scope_doc_path, data)
    tx.write(path, marker)
    return ReleaseResult(candidate.candidate_bytes, True)


class OfflineQuotaRelease:
    """Unmounted operator-only reference; no provider-facing proof issuer.

    verify_absence must authenticate evidence bound to the complete binding,
    and prove permanent exact absence AND no future writer in that namespace.
    A True result asserts these strong invariants, not just a HEAD miss.
    It must independently budget every external check. No default verifier.
    Only synthetic test verifiers may be used in this offline stage.
    """

    def __init__(
        self,
        *,
        transactions: Transactions,
        admission: TransactionAdmission,
        ingress: OfflineIngressBudget,
        namespace: UUID,
        verify_operator: Callable[[object], str],
        verify_absence: Callable[[ReleaseBinding, bytes], bool] | None = None,
    ) -> None:
        _uuid4(namespace)
        if (
            type(ingress) is not OfflineIngressBudget
            or not callable(verify_operator)
            or (verify_absence is not None and not callable(verify_absence))
        ):
            raise Invalid("Invalid offline release configuration")
        self._transactions = transactions
        self._admission = admission
        self._ingress = ingress
        self._namespace = namespace
        self._verify_operator = verify_operator
        self._verify_absence = verify_absence
        self._slot = BoundedSemaphore(1)

    def _operator(self, credential: object) -> str:
        try:
            uid = self._verify_operator(credential)
            if not isinstance(uid, str) or uid == "demo-member":
                raise Forbidden("Invalid operator")
            RequestScope(PROJECT, uid, Purpose.ACCOUNT)
            return uid
        except Exception:
            raise Forbidden("Verified storage operator required") from None

    def _authorize(self, credential: object, uid: str) -> None:
        if self._operator(credential) != uid:
            raise Forbidden("Storage operator changed")

    def _run(self, cost: TransactionCost, callback: Callable[[Transaction], T]) -> T:
        try:
            self._admission.consume(cost)
            return self._transactions.run(callback, cost)
        except (Conflict, Disabled, NotFound):
            raise
        except Exception:
            # A lost commit response does not imply rollback. Explicit replay
            # rechecks the original evidence and the immutable marker.
            raise Disabled("Release transaction outcome unavailable") from None

    def _prepare(self, asset_id: UUID) -> ReleaseBinding:
        return self._run(PREPARE_COST, lambda tx: _prepare(tx, self._namespace, asset_id))

    def inspect(self, credential: object, asset_id: UUID) -> ReleaseCandidate:
        _uuid4(asset_id)
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline release busy")
        try:
            self._ingress.consume()
            uid = self._operator(credential)
            candidate = self._prepare(asset_id).candidate
            self._authorize(credential, uid)
            return candidate
        finally:
            self._slot.release()

    def release(self, credential: object, asset_id: UUID, evidence: bytes) -> ReleaseResult:
        _uuid4(asset_id)
        if not self._slot.acquire(blocking=False):
            raise Disabled("Offline release busy")
        try:
            self._ingress.consume()
            uid = self._operator(credential)
            if self._verify_absence is None:
                raise Disabled("No authenticated permanent-absence authority")
            if not isinstance(evidence, bytes) or not 0 < len(evidence) <= MAX_PROOF_BYTES:
                raise Invalid("Invalid bounded release evidence")
            binding = self._prepare(asset_id)
            self._authorize(credential, uid)
            try:
                verified = self._verify_absence(binding, evidence)
            except Exception:
                raise Disabled("Permanent-absence authority unavailable") from None
            if verified is not True:
                raise Disabled("Permanent absence not established")
            self._authorize(credential, uid)
            digest = sha256(evidence).hexdigest()
            return self._run(RELEASE_COST, lambda tx: _commit(tx, binding, digest))
        finally:
            self._slot.release()
