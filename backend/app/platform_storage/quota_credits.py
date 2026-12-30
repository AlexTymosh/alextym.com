"""Bounded, precharged GET/HEAD credit blocks for offline acceptance.

One durable transaction issues a block, never reissues it, and burns its full
cost before returning. A block is process-local and expires within five seconds.
No provider network call is made or authorized by this module; the SDK fence
remains mandatory. Domain authorization and exact wire binding are later gates.
"""

import os
from collections.abc import Callable
from dataclasses import replace
from threading import Lock
from time import monotonic_ns
from typing import Protocol
from uuid import UUID

from .domain import Conflict, Disabled, Invalid, StorageError
from .quota import (
    MAX_PERMIT_MS,
    AdmissionRequest,
    Operation,
    QuotaExceeded,
    VerifiedPeriod,
    plan_charges,
)
from .quota_store import (
    CONTROL,
    RESERVE_COST,
    SCHEMA,
    Transaction,
    TransactionAdmission,
    Transactions,
    decode_control,
    decode_scope,
    encode_scope,
    scope_path,
)

MAX_BLOCK_SIZE = 16
BLOCKS = "platform_storage_quota_blocks"


class BlockAdmission(TransactionAdmission, Protocol):
    def require_active(self, period: VerifiedPeriod | None = None) -> None: ...


def _monotonic_ms() -> int:
    return monotonic_ns() // 1_000_000


def _clock(clock: Callable[[], int]) -> int:
    try:
        now = clock()
        if type(now) is int and now >= 0:
            return now
    except Exception:
        pass
    raise Disabled("Credit clock unavailable")


def _read_request(request: AdmissionRequest) -> None:
    if (
        not isinstance(request, AdmissionRequest)
        or request.cost.operation not in (Operation.GET, Operation.HEAD)
        or request.cost.maintenance
    ):
        raise Invalid("Only ordinary GET/HEAD read credits are supported")


class ReadCreditBlock:
    """Non-recoverable local consumption of an already charged durable block.

    No copying, pickling, or fork inheritance. An ID is consumed once. Every
    consumption validates scope/cost, the local stop and conservative TTL.
    This is not a wire permit or a substitute for resource authorization.
    """

    def __init__(
        self,
        template: AdmissionRequest,
        count: int,
        admission: BlockAdmission,
        clock: Callable[[], int],
        started: int,
        ttl: int,
        period: VerifiedPeriod,
        epoch: tuple[int, str, str],
    ) -> None:
        self._template = template
        self._remaining = count
        self._admission = admission
        self._clock = clock
        self._last = started
        self._deadline = started + ttl
        self._period = period
        self._epoch = epoch
        self._pid = os.getpid()
        self._seen: set[UUID] = set()
        self._lock = Lock()

    def __copy__(self):
        raise Disabled("Credit blocks cannot be copied")

    def __deepcopy__(self, _memo):
        raise Disabled("Credit blocks cannot be copied")

    def __reduce__(self):
        raise Disabled("Credit blocks cannot be serialized")

    @property
    def epoch(self) -> tuple[int, str, str]:
        return self._epoch

    @property
    def remaining(self) -> int:
        if os.getpid() != self._pid:
            raise Disabled("Credit block belongs to another process")
        with self._lock:
            return self._remaining

    def _require_time(self) -> None:
        try:
            now = _clock(self._clock)
            if now < self._last or now >= self._deadline:
                raise Disabled("Credit block expired or clock reversed")
            self._last = now
        except Disabled:
            self._remaining = 0
            raise

    def _wire_remaining_ms(self) -> int:
        """Remaining lease for an in-flight synthetic exchange, never a new grant."""
        if os.getpid() != self._pid:
            raise Disabled("Credit block belongs to another process")
        with self._lock:
            self._require_time()
            return self._deadline - self._last

    def consume(self, request: AdmissionRequest) -> None:
        # Check PID before acquiring a lock that may have been held at fork.
        if os.getpid() != self._pid:
            raise Disabled("Credit block belongs to another process")
        _read_request(request)
        with self._lock:
            self._require_time()
            if request.request_id in self._seen:
                raise Conflict("Credit attempt already consumed")
            if not self._remaining:
                raise QuotaExceeded("Credit block exhausted")
            ceilings = self._template.cost.amounts()
            if (
                request.scope != self._template.scope
                or request.cost.operation != self._template.cost.operation
                or request.cost.object_bytes > self._template.cost.object_bytes
                or any(
                    amount > ceilings[metric] for metric, amount in request.cost.amounts().items()
                )
            ):
                raise Invalid("Read attempt exceeds credit scope or cost")
            # Burn on any uncertain stop/control result. Recheck TTL after the
            # local database lock; slow admission must not extend the lease.
            try:
                self._admission.require_active(self._period)
                self._require_time()
            except Exception:
                self._remaining = 0
                raise Disabled("Credit block control unavailable") from None
            self._seen.add(request.request_id)
            self._remaining -= 1


class ReadCreditIssuer:
    """Allocate an all-scope block via the existing transaction port.

    At most six reads and five writes. Reserve all operation, transfer and
    downstream costs plus block-allocation overhead. The independent admission
    authority separately accounts for every attempted transaction, even denial.
    """

    def __init__(
        self,
        transactions: Transactions,
        admission: BlockAdmission,
        clock_ms: Callable[[], int] = _monotonic_ms,
    ) -> None:
        self._transactions = transactions
        self._admission = admission
        self._clock = clock_ms

    def issue(self, template: AdmissionRequest, count: int) -> ReadCreditBlock:
        _read_request(template)
        if type(count) is not int or not 1 <= count <= MAX_BLOCK_SIZE:
            raise Invalid("Invalid read credit block size")
        started = _clock(self._clock)

        def transaction(tx: Transaction) -> tuple[int, VerifiedPeriod, tuple[int, str, str]]:
            doc = tx.read(CONTROL)
            if doc is None:
                raise Disabled("Quota control missing")
            control = decode_control(doc.data)
            now = doc.read_time_ms
            control.require_active(now)
            path = f"{BLOCKS}/{template.request_id.hex}"
            if tx.read(path) is not None:
                # Including an earlier ambiguous commit: never recreate RAM credits.
                raise Conflict("Credit block ID already issued")
            limits, usage = {}, {}
            for scope in template.scope.scopes():
                scoped = tx.read(scope_path(scope))
                if scoped is None:
                    raise Disabled("Quota scope missing")
                rules, counters = decode_scope(scoped.data, scope, control)
                limits.update(rules)
                usage.update(counters)
            # Charge the allocation transaction once, in addition to the per-call
            # template. Do not reuse the 9/7 individual-attempt lifecycle minimum.
            first = replace(
                template,
                cost=replace(
                    template.cost,
                    downstream=replace(
                        template.cost.downstream,
                        firestore_reads=template.cost.downstream.firestore_reads
                        + RESERVE_COST.reads,
                        firestore_writes=template.cost.downstream.firestore_writes
                        + RESERVE_COST.writes,
                    ),
                ),
            )
            for i in range(count):
                for key, amount in plan_charges(first if i == 0 else template, limits, usage):
                    usage[key] += amount
            expiry = min(
                now + MAX_PERMIT_MS,
                control.verified_until_ms,
                control.billing.ends_ms,
                control.daily.ends_ms,
            )
            for scope in template.scope.scopes():
                rules = {key: limit for key, limit in limits.items() if key.scope == scope}
                tx.write(
                    scope_path(scope),
                    encode_scope(scope, control, rules, {key: usage[key] for key in rules}),
                )
            tx.write(
                path,
                {
                    "schema": SCHEMA,
                    "id": template.request_id.hex,
                    "state": "issued",
                    "generation": control.generation,
                    "billing_id": control.billing.identity,
                    "daily_id": control.daily.identity,
                    "expires_at_ms": expiry,
                    "scope_hashes": [scope_path(s).split("/")[-1] for s in template.scope.scopes()],
                    "operation": template.cost.operation.value,
                    "count": count,
                    "per_call": {m.value: n for m, n in template.cost.amounts().items()},
                    "allocation_reads": RESERVE_COST.reads,
                    "allocation_writes": RESERVE_COST.writes,
                },
            )
            return (
                expiry - now,
                control.daily,
                (control.generation, control.billing.identity, control.daily.identity),
            )

        try:
            self._admission.consume(RESERVE_COST)
            ttl, period, epoch = self._transactions.run(transaction, RESERVE_COST)
            # Start the lease BEFORE transaction admission/transport so a slow
            # response cannot create a fresh five-second window on the client.
            now = _clock(self._clock)
            if (
                type(ttl) is not int
                or not 0 < ttl <= MAX_PERMIT_MS
                or not started <= now < started + ttl
            ):
                raise Disabled("Credit allocation expired before confirmation")
            self._admission.require_active(period)
            block = ReadCreditBlock(
                template, count, self._admission, self._clock, started, ttl, period, epoch
            )
            block._last = now
            block._require_time()
            return block
        except (Conflict, Disabled, QuotaExceeded):
            raise
        except StorageError:
            raise Disabled("Credit allocation state unavailable") from None
        except Exception:
            raise Disabled("Credit allocation outcome unavailable") from None
