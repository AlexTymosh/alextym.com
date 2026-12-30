"""PFS02A: offline quota policy and atomic reference ledger.

No provider calls. Memory state is not durable and must never enable cloud I/O.
The durable implementation must preserve this contract across processes.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from enum import StrEnum
from re import fullmatch
from threading import Lock
from types import MappingProxyType
from typing import Protocol
from uuid import UUID

from .domain import MAX_OBJECT_BYTES, Conflict, Disabled, Invalid, NotFound, Purpose, StorageError

MAX_COUNTER = 2**63 - 1
MAX_PERMIT_MS = 5_000
MAX_RULES = 20_000


class QuotaExceeded(StorageError):
    """At least one applicable budget cannot admit the entire reservation."""


class Metric(StrEnum):
    STORAGE = "storage_bytes"
    CLASS_A = "class_a"
    CLASS_B = "class_b"
    RENDER_BYTES = "render_bytes"
    VERCEL_BYTES = "vercel_bytes"
    GATEWAY_BYTES = "gateway_bytes"
    FIRESTORE_READS = "firestore_reads"
    FIRESTORE_WRITES = "firestore_writes"
    FIRESTORE_DELETES = "firestore_deletes"
    MAINTENANCE = "maintenance_calls"


class Window(StrEnum):
    PHYSICAL = "physical"
    BILLING = "billing"
    DAILY = "daily"


class ScopeKind(StrEnum):
    GLOBAL = "global"
    PROJECT = "project"
    USER = "user"
    PURPOSE = "purpose"


class Operation(StrEnum):
    PUT = "put"
    GET = "get"
    HEAD = "head"
    LIST = "list"
    DELETE = "delete"


class ReservationState(StrEnum):
    RESERVED = "reserved"
    CLAIMED = "claimed"
    FINISHED = "finished"
    UNCERTAIN = "uncertain"
    ABANDONED = "abandoned"


# Maximum INTERNAL budgets, not the hard stop. Provider ceilings assume the
# entire published free allowance is available; actual policies must be lower
# for other account usage. Daily/downstream ceilings are proposed pilot caps.
# The maintenance and Firestore delete budgets must be explicitly approved.
REQUIRED_WINDOWS = {
    Metric.STORAGE: (Window.PHYSICAL,),
    Metric.CLASS_A: (Window.BILLING, Window.DAILY),
    Metric.CLASS_B: (Window.BILLING, Window.DAILY),
    Metric.RENDER_BYTES: (Window.BILLING, Window.DAILY),
    Metric.VERCEL_BYTES: (Window.BILLING, Window.DAILY),
    Metric.GATEWAY_BYTES: (Window.BILLING, Window.DAILY),
    Metric.FIRESTORE_READS: (Window.DAILY,),
    Metric.FIRESTORE_WRITES: (Window.DAILY,),
    Metric.FIRESTORE_DELETES: (Window.DAILY,),
    Metric.MAINTENANCE: (Window.DAILY,),
}
INTERNAL_CEILINGS = {
    (Metric.STORAGE, Window.PHYSICAL): 7_000_000_000,
    (Metric.CLASS_A, Window.BILLING): 700_000,
    (Metric.CLASS_B, Window.BILLING): 7_000_000,
    # 100 attempted Class A requests/day is deliberately more conservative
    # than 100 uploads, which can each require multiple Class A requests.
    (Metric.CLASS_A, Window.DAILY): 100,
    (Metric.CLASS_B, Window.DAILY): 1_000,
    (Metric.FIRESTORE_READS, Window.DAILY): 2_000,
    (Metric.FIRESTORE_WRITES, Window.DAILY): 500,
    (Metric.FIRESTORE_DELETES, Window.DAILY): 500,
    (Metric.MAINTENANCE, Window.DAILY): 100,
}
for _metric in (Metric.RENDER_BYTES, Metric.VERCEL_BYTES, Metric.GATEWAY_BYTES):
    INTERNAL_CEILINGS[_metric, Window.DAILY] = 500_000_000
    INTERNAL_CEILINGS[_metric, Window.BILLING] = 2_000_000_000


REQUIRED_WINDOWS = MappingProxyType(REQUIRED_WINDOWS)
INTERNAL_CEILINGS = MappingProxyType(INTERNAL_CEILINGS)


def _counter(value: int, *, positive: bool = False) -> None:
    if type(value) is not int or not int(positive) <= value <= MAX_COUNTER:
        raise Invalid("Invalid quota counter")


def _uuid4(value: UUID) -> None:
    if not isinstance(value, UUID) or value.version != 4:
        raise Invalid("Invalid reservation identity")


@dataclass(frozen=True, slots=True)
class Scope:
    kind: ScopeKind
    identity: str

    def __post_init__(self) -> None:
        if not isinstance(self.kind, ScopeKind) or not isinstance(self.identity, str):
            raise Invalid("Invalid quota scope")
        if self.kind == ScopeKind.GLOBAL:
            valid = self.identity == "platform"
        elif self.kind == ScopeKind.PROJECT:
            valid = bool(fullmatch(r"[a-z][a-z0-9_]{0,63}", self.identity))
        elif self.kind == ScopeKind.PURPOSE:
            valid = self.identity in {purpose.value for purpose in Purpose}
        else:
            valid = 1 <= len(self.identity) <= 128 and not any(
                ord(char) < 32 or char == "/" for char in self.identity
            )
        if not valid:
            raise Invalid("Invalid quota scope identity")


GLOBAL = Scope(ScopeKind.GLOBAL, "platform")


@dataclass(frozen=True, slots=True)
class RequestScope:
    """Only server-verified identities may construct this value in the service."""

    project_id: str
    user_id: str
    purpose: Purpose

    def __post_init__(self) -> None:
        if not isinstance(self.purpose, Purpose):
            raise Invalid("Invalid quota purpose")
        self.scopes()

    def scopes(self) -> tuple[Scope, ...]:
        return (
            GLOBAL,
            Scope(ScopeKind.PROJECT, self.project_id),
            Scope(ScopeKind.USER, self.user_id),
            Scope(ScopeKind.PURPOSE, self.purpose.value),
        )


@dataclass(frozen=True, slots=True)
class BudgetKey:
    scope: Scope
    metric: Metric
    window: Window

    def __post_init__(self) -> None:
        if (
            not isinstance(self.scope, Scope)
            or not isinstance(self.metric, Metric)
            or not isinstance(self.window, Window)
            or self.window not in REQUIRED_WINDOWS[self.metric]
        ):
            raise Invalid("Invalid budget key")


@dataclass(frozen=True, slots=True)
class BudgetLimit:
    key: BudgetKey
    internal: int

    def __post_init__(self) -> None:
        _counter(self.internal)
        if not isinstance(self.key, BudgetKey):
            raise Invalid("Invalid budget")
        if self.internal > INTERNAL_CEILINGS[self.key.metric, self.key.window]:
            raise Invalid("Budget exceeds safety ceiling")

    @property
    def hard_stop(self) -> int:
        return self.internal * 9 // 10


@dataclass(frozen=True, slots=True)
class VerifiedPeriod:
    identity: str
    starts_ms: int
    ends_ms: int

    def __post_init__(self) -> None:
        if not isinstance(self.identity, str) or not fullmatch(
            r"[a-zA-Z0-9_-]{1,80}", self.identity
        ):
            raise Invalid("Invalid period identity")
        _counter(self.starts_ms)
        _counter(self.ends_ms, positive=True)
        if self.starts_ms >= self.ends_ms:
            raise Invalid("Invalid period interval")

    def contains(self, now_ms: int) -> bool:
        return self.starts_ms <= now_ms < self.ends_ms


@dataclass(frozen=True, slots=True)
class QuotaPolicy:
    """Immutable, explicitly verified snapshot; no calendar-derived reset."""

    generation: int
    billing: VerifiedPeriod
    daily: VerifiedPeriod
    verified_until_ms: int
    limits: tuple[BudgetLimit, ...]
    enabled: bool = False

    def __post_init__(self) -> None:
        _counter(self.generation, positive=True)
        _counter(self.verified_until_ms, positive=True)
        if not isinstance(self.billing, VerifiedPeriod) or not isinstance(
            self.daily, VerifiedPeriod
        ):
            raise Invalid("Invalid verified period")
        if type(self.enabled) is not bool or not isinstance(self.limits, tuple):
            raise Invalid("Invalid quota policy")
        if not 1 <= len(self.limits) <= MAX_RULES:
            raise Invalid("Invalid number of quota rules")
        keys = set()
        for limit in self.limits:
            if not isinstance(limit, BudgetLimit) or limit.key in keys:
                raise Invalid("Invalid or duplicate budget")
            keys.add(limit.key)
        required = {
            BudgetKey(GLOBAL, metric, window)
            for metric, windows in REQUIRED_WINDOWS.items()
            for window in windows
        }
        if not required <= keys:
            raise Invalid("Missing global budget")


@dataclass(frozen=True, slots=True)
class DownstreamCost:
    """Conservative estimates, not measured provider usage.

    The caller must account for auth, ledger operations, bytes and retries.
    This reference model cannot establish that the estimates are sufficient.
    """

    render_bytes: int
    vercel_bytes: int
    firestore_reads: int
    firestore_writes: int
    firestore_deletes: int = 0

    def __post_init__(self) -> None:
        for value in (
            self.render_bytes,
            self.vercel_bytes,
            self.firestore_reads,
            self.firestore_writes,
            self.firestore_deletes,
        ):
            _counter(value)
        _counter(self.render_bytes + self.vercel_bytes)
        if not self.render_bytes or not self.firestore_reads or not self.firestore_writes:
            raise Invalid("Quota admission overhead must be budgeted")


@dataclass(frozen=True, slots=True)
class RequestCost:
    operation: Operation
    object_bytes: int
    downstream: DownstreamCost
    maintenance: bool = False

    def __post_init__(self) -> None:
        if not isinstance(self.operation, Operation) or not isinstance(
            self.downstream, DownstreamCost
        ):
            raise Invalid("Invalid operation cost")
        _counter(self.object_bytes)
        if type(self.maintenance) is not bool:
            raise Invalid("Invalid maintenance classification")
        if self.operation in (Operation.PUT, Operation.GET):
            if not 0 < self.object_bytes <= MAX_OBJECT_BYTES:
                raise Invalid("Unknown or invalid object size")
            if self.downstream.render_bytes < self.object_bytes:
                raise Invalid("Render transfer underestimated")
            if self.operation == Operation.GET and self.downstream.vercel_bytes < self.object_bytes:
                raise Invalid("Vercel transfer underestimated")
        elif self.object_bytes != 0:
            raise Invalid("Unexpected object size")
        if self.operation in (Operation.DELETE, Operation.LIST) and not self.maintenance:
            raise Invalid("Maintenance budget required")

    def amounts(self) -> dict[Metric, int]:
        return {
            Metric.STORAGE: self.object_bytes if self.operation == Operation.PUT else 0,
            Metric.CLASS_A: int(self.operation in (Operation.PUT, Operation.LIST)),
            Metric.CLASS_B: int(self.operation in (Operation.GET, Operation.HEAD)),
            Metric.RENDER_BYTES: self.downstream.render_bytes,
            Metric.VERCEL_BYTES: self.downstream.vercel_bytes,
            Metric.GATEWAY_BYTES: self.downstream.render_bytes + self.downstream.vercel_bytes,
            Metric.FIRESTORE_READS: self.downstream.firestore_reads,
            Metric.FIRESTORE_WRITES: self.downstream.firestore_writes,
            Metric.FIRESTORE_DELETES: self.downstream.firestore_deletes,
            Metric.MAINTENANCE: int(self.maintenance),
        }


@dataclass(frozen=True, slots=True)
class AdmissionRequest:
    request_id: UUID
    scope: RequestScope
    cost: RequestCost
    fingerprint: str

    def __post_init__(self) -> None:
        _uuid4(self.request_id)
        if not isinstance(self.scope, RequestScope) or not isinstance(self.cost, RequestCost):
            raise Invalid("Invalid reservation request")
        if not isinstance(self.fingerprint, str) or not fullmatch(
            r"[0-9a-f]{64}", self.fingerprint
        ):
            raise Invalid("Invalid request fingerprint")


@dataclass(frozen=True, slots=True)
class Reservation:
    request: AdmissionRequest
    generation: int
    billing_id: str
    daily_id: str
    expires_at_ms: int
    charges: tuple[tuple[BudgetKey, int], ...]
    state: ReservationState = ReservationState.RESERVED


def plan_charges(
    request: AdmissionRequest,
    limits: Mapping[BudgetKey, BudgetLimit],
    usage: Mapping[BudgetKey, int],
) -> tuple[tuple[BudgetKey, int], ...]:
    """Pure all-or-nothing admission calculation for a transaction snapshot.

    Callers MUST commit the complete charge set atomically with idempotency
    and control validation. A missing durable counter is not an implicit zero.
    """
    if not isinstance(request, AdmissionRequest):
        raise Invalid("Invalid admission request")
    charges = []
    for metric, amount in request.cost.amounts().items():
        if not amount:
            continue
        for scope in request.scope.scopes():
            for window in REQUIRED_WINDOWS[metric]:
                key = BudgetKey(scope, metric, window)
                limit = limits.get(key)
                if not isinstance(limit, BudgetLimit) or limit.key != key or key not in usage:
                    raise Disabled("Required quota scope or counter is unavailable")
                used = usage[key]
                _counter(used)
                if used + amount > limit.hard_stop:
                    raise QuotaExceeded("Quota hard stop reached")
                charges.append((key, amount))
    return tuple(charges)


class QuotaLedger(Protocol):
    """Durable port: atomically reserve all applicable budgets, then claim once."""

    def reserve(self, request: AdmissionRequest) -> Reservation: ...

    def claim(self, request_id: UUID) -> Reservation: ...

    def finish(self, request_id: UUID, *, uncertain: bool) -> Reservation: ...

    def abandon(self, request_id: UUID) -> Reservation: ...


class MemoryQuotaLedger:
    """Locked reference model. Never used as a live quota authority.

    No reclaim, reset, eviction or epoch re-enable is implemented here. Even
    abandoned/uncertain/finished records remain charged. Later durable storage
    release must require independently verified lifecycle evidence.
    """

    def __init__(
        self,
        policy: QuotaPolicy,
        clock_ms: Callable[[], int],
        *,
        initial_usage: Mapping[BudgetKey, int] | None = None,
        max_reservations: int = 10_000,
    ) -> None:
        if not isinstance(policy, QuotaPolicy) or not callable(clock_ms):
            raise Invalid("Invalid ledger configuration")
        _counter(max_reservations, positive=True)
        if max_reservations > 100_000:
            raise Invalid("Reference ledger capacity too large")
        self._policy = policy
        self._clock_ms = clock_ms
        self._limits = {limit.key: limit for limit in policy.limits}
        self._used = dict.fromkeys(self._limits, 0)
        for key, used in (initial_usage or {}).items():
            if key not in self._limits:
                raise Invalid("Unknown initial usage budget")
            _counter(used)
            self._used[key] = used
        self._records: dict[UUID, Reservation] = {}
        self._max_reservations = max_reservations
        self._stopped = False
        self._last_time = -1
        self._lock = Lock()

    def _now(self) -> int:
        try:
            now = self._clock_ms()
            _counter(now)
        except Exception:
            self._stopped = True
            raise Disabled("Quota clock unavailable") from None
        if now < self._last_time:
            self._stopped = True
            raise Disabled("Quota clock moved backwards")
        self._last_time = now
        return now

    def _require_active(self) -> int:
        if self._stopped or not self._policy.enabled:
            raise Disabled("Quota admission disabled")
        now = self._now()
        if (
            now >= self._policy.verified_until_ms
            or not self._policy.billing.contains(now)
            or not self._policy.daily.contains(now)
        ):
            self._stopped = True
            raise Disabled("Quota verification or period expired")
        return now

    def stop(self) -> None:
        with self._lock:
            self._stopped = True

    def usage(self) -> dict[BudgetKey, int]:
        with self._lock:
            return dict(self._used)

    def _get(self, request_id: UUID) -> Reservation:
        _uuid4(request_id)
        record = self._records.get(request_id)
        if record is None:
            raise NotFound("Reservation not found")
        return record

    def reserve(self, request: AdmissionRequest) -> Reservation:
        if not isinstance(request, AdmissionRequest):
            raise Invalid("Invalid admission request")
        with self._lock:
            now = self._require_active()
            existing = self._records.get(request.request_id)
            if existing is not None:
                if existing.request != request:
                    raise Conflict("Reservation idempotency conflict")
                return existing
            if len(self._records) >= self._max_reservations:
                raise Disabled("Reference ledger capacity exceeded")
            charges = plan_charges(request, self._limits, self._used)
            record = Reservation(
                request=request,
                generation=self._policy.generation,
                billing_id=self._policy.billing.identity,
                daily_id=self._policy.daily.identity,
                expires_at_ms=min(
                    now + MAX_PERMIT_MS,
                    self._policy.verified_until_ms,
                    self._policy.billing.ends_ms,
                    self._policy.daily.ends_ms,
                ),
                charges=charges,
            )
            for key, amount in charges:
                self._used[key] += amount
            self._records[request.request_id] = record
            return record

    def claim(self, request_id: UUID) -> Reservation:
        with self._lock:
            now = self._require_active()
            record = self._get(request_id)
            if record.state != ReservationState.RESERVED:
                raise Conflict("Reservation already consumed or closed")
            if now >= record.expires_at_ms:
                raise Disabled("Reservation expired")
            record = replace(record, state=ReservationState.CLAIMED)
            self._records[request_id] = record
            return record

    def finish(self, request_id: UUID, *, uncertain: bool) -> Reservation:
        if type(uncertain) is not bool:
            raise Invalid("Invalid outcome")
        with self._lock:
            record = self._get(request_id)
            state = ReservationState.UNCERTAIN if uncertain else ReservationState.FINISHED
            if record.state == state:
                return record
            if record.state != ReservationState.CLAIMED:
                raise Conflict("Invalid reservation outcome")
            record = replace(record, state=state)
            self._records[request_id] = record
            return record

    def abandon(self, request_id: UUID) -> Reservation:
        with self._lock:
            record = self._get(request_id)
            if record.state == ReservationState.ABANDONED:
                return record
            if record.state != ReservationState.RESERVED:
                raise Conflict("Cannot abandon a claimed or closed reservation")
            record = replace(record, state=ReservationState.ABANDONED)
            self._records[request_id] = record
            return record
