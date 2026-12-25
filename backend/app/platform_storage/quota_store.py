"""PFS02B1: transactional quota state, with explicit upstream transaction admission.

All reads precede writes. No external I/O occurs in a transaction callback other
than the transaction itself. No automatic initialization, refund, reset, or
provider dispatch. An unknown commit outcome never creates a usable permit.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from enum import StrEnum
from hashlib import sha256
from typing import Any, Protocol, TypeVar
from uuid import UUID

from .domain import Conflict, Disabled, Invalid, NotFound, Purpose, StorageError
from .quota import (
    MAX_PERMIT_MS,
    REQUIRED_WINDOWS,
    AdmissionRequest,
    BudgetKey,
    BudgetLimit,
    DownstreamCost,
    Operation,
    QuotaExceeded,
    RequestCost,
    RequestScope,
    Reservation,
    ReservationState,
    Scope,
    VerifiedPeriod,
    _counter,
    _uuid4,
    plan_charges,
)

T = TypeVar("T")
SCHEMA = 1
CONTROL = "platform_storage_quota_control/current"
SCOPES = "platform_storage_quota_scopes"
RESERVATIONS = "platform_storage_quota_reservations"


@dataclass(frozen=True, slots=True)
class TransactionCost:
    reads: int
    writes: int
    emergency: bool = False


# Logical document bounds for ONE transaction attempt. The upstream admission
# authority must also budget RPC retry/transport overhead and rejected calls.
RESERVE_COST = TransactionCost(6, 5)
CLAIM_COST = TransactionCost(2, 1)
CLOSE_COST = TransactionCost(1, 1)
STOP_COST = TransactionCost(1, 1, emergency=True)


class StopConfirmation(StrEnum):
    """Acknowledgements for one attempt, never proof of drained in-flight work."""

    AUTHORITY_UNKNOWN = "authority_unknown"
    CONTROL_UNKNOWN = "control_unknown"
    BOTH_ACKNOWLEDGED = "both_acknowledged"


class TransactionAdmission(Protocol):
    def consume(self, cost: TransactionCost) -> None:
        """Consume an independently preallocated allowance; no refunds on failure."""
        ...


@dataclass(frozen=True, slots=True)
class Document:
    data: dict[str, Any]
    read_time_ms: int


class Transaction(Protocol):
    def read(self, path: str) -> Document | None: ...

    def write(self, path: str, data: dict[str, Any]) -> None: ...


class Transactions(Protocol):
    def run(self, callback: Callable[[Transaction], T], cost: TransactionCost) -> T:
        """Return only after confirmed atomic commit; raise on uncertain outcome."""
        ...


@dataclass(frozen=True, slots=True)
class Control:
    generation: int
    billing: VerifiedPeriod
    daily: VerifiedPeriod
    verified_until_ms: int
    enabled: bool

    def __post_init__(self) -> None:
        _counter(self.generation, positive=True)
        _counter(self.verified_until_ms, positive=True)
        if type(self.enabled) is not bool:
            raise Invalid("Invalid quota control")
        if not isinstance(self.billing, VerifiedPeriod) or not isinstance(
            self.daily, VerifiedPeriod
        ):
            raise Invalid("Invalid quota periods")

    def require_active(self, now: int) -> None:
        _counter(now)
        if (
            not self.enabled
            or now >= self.verified_until_ms
            or not self.billing.contains(now)
            or not self.daily.contains(now)
        ):
            raise Disabled("Quota control disabled or expired")


def scope_path(scope: Scope) -> str:
    digest = sha256(f"{scope.kind.value}\0{scope.identity}".encode()).hexdigest()
    return f"{SCOPES}/{digest}"


def reservation_path(request_id: UUID) -> str:
    _uuid4(request_id)
    return f"{RESERVATIONS}/{request_id.hex}"


def encode_control(control: Control) -> dict[str, Any]:
    def period(value: VerifiedPeriod) -> dict[str, Any]:
        return {"id": value.identity, "start": value.starts_ms, "end": value.ends_ms}

    return {
        "schema": SCHEMA,
        "generation": control.generation,
        "billing": period(control.billing),
        "daily": period(control.daily),
        "verified_until_ms": control.verified_until_ms,
        "enabled": control.enabled,
    }


def _schema(data: Mapping[str, Any], keys: set[str]) -> None:
    if not isinstance(data, Mapping) or set(data) != keys | {"schema"}:
        raise Disabled("Invalid quota document schema")
    if type(data["schema"]) is not int or data["schema"] != SCHEMA:
        raise Disabled("Unknown quota document version")


def decode_control(data: Mapping[str, Any]) -> Control:
    _schema(data, {"generation", "billing", "daily", "verified_until_ms", "enabled"})

    def period(value: Mapping[str, Any]) -> VerifiedPeriod:
        if not isinstance(value, Mapping) or set(value) != {"id", "start", "end"}:
            raise Disabled("Invalid quota period schema")
        return VerifiedPeriod(value["id"], value["start"], value["end"])

    return Control(
        data["generation"],
        period(data["billing"]),
        period(data["daily"]),
        data["verified_until_ms"],
        data["enabled"],
    )


def _label(key: BudgetKey) -> str:
    return f"{key.metric.value}:{key.window.value}"


def _epoch(control: Control) -> tuple[int, str, str]:
    return control.generation, control.billing.identity, control.daily.identity


def encode_scope(
    scope: Scope,
    control: Control,
    limits: Mapping[BudgetKey, BudgetLimit],
    usage: Mapping[BudgetKey, int],
) -> dict[str, Any]:
    """Serialize explicitly provisioned counters, never infer absent usage as zero."""
    if set(limits) != set(usage) or not limits:
        raise Invalid("Missing quota counter or limit")
    internal, used = {}, {}
    for key, limit in limits.items():
        if key.scope != scope or limit.key != key:
            raise Invalid("Invalid scope budget")
        _counter(usage[key])
        internal[_label(key)] = limit.internal
        used[_label(key)] = usage[key]
    return {
        "schema": SCHEMA,
        "scope": scope_path(scope).split("/")[-1],
        "generation": control.generation,
        "billing_id": control.billing.identity,
        "daily_id": control.daily.identity,
        "limits": internal,
        "used": used,
    }


def decode_scope(
    data: Mapping[str, Any], scope: Scope, control: Control
) -> tuple[dict[BudgetKey, BudgetLimit], dict[BudgetKey, int]]:
    _schema(data, {"scope", "generation", "billing_id", "daily_id", "limits", "used"})
    if (
        data["scope"] != scope_path(scope).split("/")[-1]
        or type(data["generation"]) is not int
        or (data["generation"], data["billing_id"], data["daily_id"]) != _epoch(control)
    ):
        raise Disabled("Quota scope epoch mismatch")
    raw_limits, raw_used = data["limits"], data["used"]
    if not isinstance(raw_limits, dict) or not isinstance(raw_used, dict):
        raise Disabled("Invalid quota counters")
    keys = {
        _label(key): key
        for metric, windows in REQUIRED_WINDOWS.items()
        for window in windows
        for key in (BudgetKey(scope, metric, window),)
    }
    if not raw_limits or set(raw_limits) != set(raw_used) or not set(raw_limits) <= set(keys):
        raise Disabled("Missing or unknown quota counters")
    limits = {keys[label]: BudgetLimit(keys[label], value) for label, value in raw_limits.items()}
    usage = {keys[label]: value for label, value in raw_used.items()}
    for value in usage.values():
        _counter(value)
    return limits, usage


def encode_reservation(record: Reservation) -> dict[str, Any]:
    r, c = record.request, record.request.cost
    d = c.downstream
    return {
        "schema": SCHEMA,
        "id": r.request_id.hex,
        "project": r.scope.project_id,
        "user": r.scope.user_id,
        "purpose": r.scope.purpose.value,
        "operation": c.operation.value,
        "object_bytes": c.object_bytes,
        "downstream": {
            "render_bytes": d.render_bytes,
            "vercel_bytes": d.vercel_bytes,
            "firestore_reads": d.firestore_reads,
            "firestore_writes": d.firestore_writes,
            "firestore_deletes": d.firestore_deletes,
        },
        "maintenance": c.maintenance,
        "fingerprint": r.fingerprint,
        "generation": record.generation,
        "billing_id": record.billing_id,
        "daily_id": record.daily_id,
        "expires_at_ms": record.expires_at_ms,
        "state": record.state.value,
    }


def decode_reservation(data: Mapping[str, Any], request_id: UUID) -> Reservation:
    _schema(
        data,
        {
            "id",
            "project",
            "user",
            "purpose",
            "operation",
            "object_bytes",
            "downstream",
            "maintenance",
            "fingerprint",
            "generation",
            "billing_id",
            "daily_id",
            "expires_at_ms",
            "state",
        },
    )
    if data["id"] != request_id.hex:
        raise Disabled("Reservation identity mismatch")
    scope = RequestScope(data["project"], data["user"], Purpose(data["purpose"]))
    cost = RequestCost(
        Operation(data["operation"]),
        data["object_bytes"],
        DownstreamCost(**data["downstream"]),
        data["maintenance"],
    )
    request = AdmissionRequest(request_id, scope, cost, data["fingerprint"])
    _counter(data["generation"], positive=True)
    _counter(data["expires_at_ms"], positive=True)
    # Reconstruct the canonical charge set; never accept arbitrary persisted charges.
    charges = tuple(
        (BudgetKey(s, metric, window), amount)
        for metric, amount in cost.amounts().items()
        if amount
        for s in scope.scopes()
        for window in REQUIRED_WINDOWS[metric]
    )
    for name in ("billing_id", "daily_id"):
        VerifiedPeriod(data[name], 0, 1)
    return Reservation(
        request,
        data["generation"],
        data["billing_id"],
        data["daily_id"],
        data["expires_at_ms"],
        charges,
        ReservationState(data["state"]),
    )


class TransactionalQuotaLedger:
    """Durable repository contract over a transactional document store.

    The backend owns transaction serialization and confirmed commits. An
    independent admission authority is mandatory even for denied transactions.
    No cache of policy/counters; separate instances always reread durable state.
    """

    def __init__(self, transactions: Transactions, admission: TransactionAdmission):
        self._transactions = transactions
        self._admission = admission

    def _run(self, cost: TransactionCost, callback: Callable[[Transaction], T]) -> T:
        try:
            self._admission.consume(cost)
            return self._transactions.run(callback, cost)
        except (Conflict, Disabled, NotFound, QuotaExceeded):
            raise
        except StorageError:
            # Malformed stored state is not a normal policy denial.
            raise Disabled("Quota transaction state unavailable") from None
        except Exception:
            # May have committed. Caller must not dispatch from this result or
            # restore any quota; a retry with the same reservation ID is safe.
            raise Disabled("Quota transaction outcome unavailable") from None

    @staticmethod
    def _control(tx: Transaction, *, active: bool = True) -> tuple[Control, int]:
        doc = tx.read(CONTROL)
        if doc is None:
            raise Disabled("Quota control missing")
        control = decode_control(doc.data)
        _counter(doc.read_time_ms)
        if active:
            control.require_active(doc.read_time_ms)
        return control, doc.read_time_ms

    @staticmethod
    def _record(tx: Transaction, request_id: UUID) -> Reservation:
        doc = tx.read(reservation_path(request_id))
        if doc is None:
            raise NotFound("Reservation not found")
        return decode_reservation(doc.data, request_id)

    @staticmethod
    def _require_epoch(record: Reservation, control: Control) -> None:
        if (record.generation, record.billing_id, record.daily_id) != _epoch(control):
            raise Disabled("Reservation epoch expired")

    def reserve(self, request: AdmissionRequest) -> Reservation:
        if not isinstance(request, AdmissionRequest):
            raise Invalid("Invalid reservation request")
        # Even the success path has three transactions. Rejected attempts,
        # transport retries, authorization and other work require additional
        # independently enforced allowances; these are only lower bounds.
        downstream = request.cost.downstream
        if (
            downstream.firestore_reads < RESERVE_COST.reads + CLAIM_COST.reads + CLOSE_COST.reads
            or downstream.firestore_writes
            < RESERVE_COST.writes + CLAIM_COST.writes + CLOSE_COST.writes
        ):
            raise Invalid("Firestore lifecycle cost underestimated")

        def transaction(tx: Transaction) -> Reservation:
            control, now = self._control(tx)
            path = reservation_path(request.request_id)
            doc = tx.read(path)
            if doc is not None:
                old = decode_reservation(doc.data, request.request_id)
                self._require_epoch(old, control)
                if old.request != request:
                    raise Conflict("Reservation idempotency conflict")
                return old
            limits, usage = {}, {}
            for scope in request.scope.scopes():
                scope_doc = tx.read(scope_path(scope))
                if scope_doc is None:
                    raise Disabled("Quota scope missing")
                rules, counters = decode_scope(scope_doc.data, scope, control)
                limits.update(rules)
                usage.update(counters)
            charges = plan_charges(request, limits, usage)
            for key, amount in charges:
                usage[key] += amount
            record = Reservation(
                request,
                control.generation,
                control.billing.identity,
                control.daily.identity,
                min(
                    now + MAX_PERMIT_MS,
                    control.verified_until_ms,
                    control.billing.ends_ms,
                    control.daily.ends_ms,
                ),
                charges,
            )
            for scope in request.scope.scopes():
                scoped = {key: limit for key, limit in limits.items() if key.scope == scope}
                tx.write(
                    scope_path(scope),
                    encode_scope(
                        scope,
                        control,
                        scoped,
                        {key: usage[key] for key in scoped},
                    ),
                )
            tx.write(path, encode_reservation(record))
            return record

        return self._run(RESERVE_COST, transaction)

    def claim(self, request_id: UUID) -> Reservation:
        _uuid4(request_id)

        def transaction(tx: Transaction) -> Reservation:
            control, now = self._control(tx)
            record = self._record(tx, request_id)
            self._require_epoch(record, control)
            if record.state != ReservationState.RESERVED:
                raise Conflict("Reservation already consumed or closed")
            if not 0 < record.expires_at_ms - now <= MAX_PERMIT_MS:
                raise Disabled("Reservation expired or invalid snapshot time")
            result = replace(record, state=ReservationState.CLAIMED)
            tx.write(reservation_path(request_id), encode_reservation(result))
            return result

        return self._run(CLAIM_COST, transaction)

    def _close(
        self, request_id: UUID, source: ReservationState, target: ReservationState
    ) -> Reservation:
        _uuid4(request_id)

        def transaction(tx: Transaction) -> Reservation:
            record = self._record(tx, request_id)
            if record.state == target:
                return record
            if record.state != source:
                raise Conflict("Invalid reservation outcome")
            result = replace(record, state=target)
            tx.write(reservation_path(request_id), encode_reservation(result))
            return result

        return self._run(CLOSE_COST, transaction)

    def finish(self, request_id: UUID, *, uncertain: bool) -> Reservation:
        if type(uncertain) is not bool:
            raise Invalid("Invalid outcome")
        return self._close(
            request_id,
            ReservationState.CLAIMED,
            ReservationState.UNCERTAIN if uncertain else ReservationState.FINISHED,
        )

    def abandon(self, request_id: UUID) -> Reservation:
        return self._close(request_id, ReservationState.RESERVED, ReservationState.ABANDONED)

    def stop_with_confirmation(self) -> StopConfirmation:
        """Consume one emergency admission, then disable durable control.

        An uncertain authority reply must NOT authorize a Firestore attempt.
        A lost commit response is not confirmation; no automatic retry/readback.
        Even both acknowledgements do not prove provider writer quiescence.
        """

        def transaction(tx: Transaction) -> None:
            control, _ = self._control(tx, active=False)
            if control.enabled:
                tx.write(CONTROL, encode_control(replace(control, enabled=False)))

        try:
            self._admission.consume(STOP_COST)
        except Exception:
            return StopConfirmation.AUTHORITY_UNKNOWN
        try:
            self._transactions.run(transaction, STOP_COST)
        except Exception:
            return StopConfirmation.CONTROL_UNKNOWN
        return StopConfirmation.BOTH_ACKNOWLEDGED

    def stop(self) -> None:
        if self.stop_with_confirmation() != StopConfirmation.BOTH_ACKNOWLEDGED:
            raise Disabled("Quota stop confirmation unavailable")
