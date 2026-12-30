"""PFS02B3B1: offline reserved PUT/DELETE/LIST wire validation.

No successful return from before_send, no provider I/O, no quota refund.
A diagnostic accepted flag is not permission to send or publish an object.
"""

import json
import os
from collections.abc import Callable
from dataclasses import dataclass, replace
from hashlib import sha256
from io import BytesIO
from re import fullmatch
from threading import Lock
from time import monotonic_ns
from typing import Any
from urllib.parse import quote, urlencode

from .domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    Invalid,
    ObjectKey,
    Purpose,
    validate_page,
)
from .inventory_wire import InventoryExpectation
from .providers.sdk import R2Connection
from .quota import MAX_PERMIT_MS, Operation, Reservation, ReservationState, VerifiedPeriod
from .quota_credits import BlockAdmission
from .quota_store import (
    CLAIM_COST,
    CLOSE_COST,
    CONTROL,
    RESERVE_COST,
    Transaction,
    TransactionalQuotaLedger,
    Transactions,
    decode_control,
)
from .wire_exchange import OfflineWireExchange, request_headers
from .wire_fence import WIRE_CONTROL_COST

_METHODS = {
    Operation.PUT: ("PUT", "PutObject"),
    Operation.DELETE: ("DELETE", "DeleteObject"),
    Operation.LIST: ("GET", "ListObjectsV2"),
}
_EMPTY_DIGEST = sha256(b"").hexdigest()
_COMMON_HEADERS = {
    "authorization",
    "user-agent",
    "x-amz-date",
    "x-amz-content-sha256",
    "amz-sdk-invocation-id",
    "amz-sdk-request",
    "host",
    "content-length",
}
_PUT_HEADERS = {
    "content-type",
    "if-none-match",
    "x-amz-storage-class",
    "x-amz-meta-sha256",
    "x-amz-meta-write-id",
    "expect",
}


@dataclass(frozen=True, slots=True)
class ReservedWireTarget:
    """Server-resolved immutable target. No raw client URL or key.

    List is purpose-scoped, single-page only. The byte allowance below is a
    conservative offline model, not proof of a bounded provider response.
    """

    connection: R2Connection
    operation: Operation
    purpose: Purpose
    key: ObjectKey | None = None
    object_bytes: int = 0
    digest: str | None = None
    limit: int = 0
    cursor: str | None = None

    def __post_init__(self) -> None:
        if (
            not isinstance(self.connection, R2Connection)
            or not isinstance(self.operation, Operation)
            or self.operation not in _METHODS
            or not isinstance(self.purpose, Purpose)
            or type(self.object_bytes) is not int
            or type(self.limit) is not int
        ):
            raise Invalid("Invalid reserved wire target")
        if self.operation == Operation.LIST:
            validate_page(self.limit, self.cursor)
            if self.key is not None or self.object_bytes != 0 or self.digest is not None:
                raise Invalid("Invalid inventory target")
            # The SDK's opaque token is encoded once and bound to this page.
            # Reject controls, unpaired surrogates and excessive encoded size.
            if self.cursor is not None:
                try:
                    encoded = quote(self.cursor, safe="")
                except UnicodeError:
                    raise Invalid("Invalid inventory continuation") from None
                if (
                    any(ord(char) < 32 or ord(char) == 127 for char in self.cursor)
                    or len(encoded) > 16_384
                ):
                    raise Invalid("Invalid inventory continuation")
            return
        if (
            not isinstance(self.key, ObjectKey)
            or self.key.purpose != self.purpose
            or self.limit != 0
            or self.cursor is not None
        ):
            raise Invalid("Invalid reserved object target")
        if self.operation == Operation.PUT:
            if (
                not 0 < self.object_bytes <= MAX_OBJECT_BYTES
                or not isinstance(self.digest, str)
                or not fullmatch(r"[0-9a-f]{64}", self.digest)
            ):
                raise Invalid("Invalid reserved upload content")
        elif self.object_bytes != 0 or self.digest is not None:
            raise Invalid("Unexpected delete content")

    @property
    def fingerprint(self) -> str:
        fields = (
            "pfs-reserved-wire-v1",
            self.connection.endpoint,
            self.connection.bucket,
            self.operation.value,
            self.purpose.value,
            self.key.value if self.key is not None else None,
            self.object_bytes,
            self.digest,
            self.limit,
            self.cursor,
        )
        return sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()

    @property
    def url(self) -> str:
        base = f"{self.connection.endpoint}/{self.connection.bucket}"
        if self.key is not None:
            return f"{base}/{self.key.value}"
        query = [
            ("list-type", "2"),
            ("prefix", self.purpose.value + "/"),
            ("max-keys", str(self.limit)),
        ]
        if self.cursor is not None:
            query.append(("continuation-token", self.cursor))
        # Pinned Botocore adds encoding-type=url to ListObjectsV2.
        query.append(("encoding-type", "url"))
        return base + "?" + urlencode(query, quote_via=quote)

    @property
    def event(self) -> str:
        return "before-send.s3." + _METHODS[self.operation][1]

    @property
    def minimum_list_bytes(self) -> int:
        # Offline estimate only; a future transport must bound actual response.
        return 16_384 + self.limit * 1_024 if self.operation == Operation.LIST else 0


def _monotonic_ms() -> int:
    return monotonic_ns() // 1_000_000


def _now(clock: Callable[[], int]) -> int:
    value = clock()
    if type(value) is not int or value < 0:
        raise Disabled("Wire clock unavailable")
    return value


def _body_digest(body: Any, size: int) -> str:
    # Real pinned SDK wraps bytes in BytesIO. Do not call arbitrary read/seek
    # methods, accept a streaming iterator, or allocate from unbounded input.
    if type(body) is bytes and len(body) == size:
        return sha256(body).hexdigest()
    if type(body) is BytesIO and body.tell() == 0:
        with body.getbuffer() as view:
            if view.nbytes == size:
                return sha256(view).hexdigest()
    raise Disabled("Wire body does not match reserved size")


class OfflineReservedWireFence:
    """Claim one pre-reserved operation, then refresh control; ALWAYS deny I/O.

    The caller must already have authorized the domain operation. Claim and
    refresh use the same independent admission and transaction ports. A lost
    reply or claimed reservation stays charged. No finish/refund is inferred
    from offline acceptance. Future live dispatch needs a separate design gate.
    """

    def __init__(
        self,
        target: ReservedWireTarget,
        reservation: Reservation,
        transactions: Transactions,
        admission: BlockAdmission,
        clock_ms: Callable[[], int] = _monotonic_ms,
        *,
        simulation: OfflineWireExchange | None = None,
    ) -> None:
        if (
            not isinstance(target, ReservedWireTarget)
            or not isinstance(reservation, Reservation)
            or (simulation is not None and type(simulation) is not OfflineWireExchange)
        ):
            raise Invalid("Invalid reserved wire admission")
        request = reservation.request
        cost = request.cost
        downstream = cost.downstream
        if (
            reservation.state != ReservationState.RESERVED
            or request.scope.purpose != target.purpose
            or cost.operation != target.operation
            or cost.object_bytes != target.object_bytes
            or request.fingerprint != target.fingerprint
            or downstream.firestore_reads
            < RESERVE_COST.reads + CLAIM_COST.reads + WIRE_CONTROL_COST.reads + CLOSE_COST.reads
            or downstream.firestore_writes
            < RESERVE_COST.writes + CLAIM_COST.writes + CLOSE_COST.writes
            or downstream.render_bytes < target.minimum_list_bytes
        ):
            raise Invalid("Reservation does not cover exact wire operation and overhead")
        self._target = target
        self._simulation = simulation
        self._reservation = reservation
        self._transactions = transactions
        self._admission = admission
        self._ledger = TransactionalQuotaLedger(transactions, admission)
        self._clock = clock_ms
        self._pid = os.getpid()
        self._lock = Lock()
        self._used = False
        self._accepted = False

    @property
    def accepted(self) -> bool:
        """Diagnostic only; no external operation has been performed."""
        return self._accepted

    def __copy__(self):
        raise Disabled("Wire fence cannot be copied")

    def __deepcopy__(self, _memo):
        raise Disabled("Wire fence cannot be copied")

    def __reduce__(self):
        raise Disabled("Wire fence cannot be serialized")

    def _validate(self, request: Any, event_name: str) -> None:
        target = self._target
        if (
            event_name != target.event
            or request.method != _METHODS[target.operation][0]
            or request.url != target.url
        ):
            raise Disabled("SDK request does not match reserved target")
        headers = request_headers(request.headers.items())
        allowed = _COMMON_HEADERS | (_PUT_HEADERS if target.operation == Operation.PUT else set())
        if not headers.keys() <= allowed:
            raise Disabled("Unexpected SDK wire header")
        host = target.connection.endpoint.removeprefix("https://")
        if headers.get("host", host) != host:
            raise Disabled("SDK host mismatch")
        if headers.get("amz-sdk-request", "attempt=1") != "attempt=1":
            raise Disabled("SDK retry not admitted")
        if target.operation == Operation.PUT:
            # Constructor proves the key is present for PUT.
            assert target.key is not None
            expected = {
                "content-length": str(target.object_bytes),
                "content-type": "image/webp",
                "if-none-match": "*",
                "x-amz-storage-class": "STANDARD",
                "x-amz-meta-sha256": target.digest,
                "x-amz-meta-write-id": target.key.attempt_id.hex,
                "x-amz-content-sha256": target.digest,
            }
            if (
                any(headers.get(name) != value for name, value in expected.items())
                or headers.get("expect", "100-continue") != "100-continue"
                or _body_digest(request.body, target.object_bytes) != target.digest
            ):
                raise Disabled("SDK upload content or immutable-write conditions mismatch")
        elif (
            request.body not in (None, b"", "")
            or headers.get("content-length", "0") != "0"
            or headers.get("x-amz-content-sha256", _EMPTY_DIGEST) != _EMPTY_DIGEST
        ):
            raise Disabled("Body not permitted for this SDK operation")

    def _refresh(self, tx: Transaction) -> tuple[int, VerifiedPeriod]:
        doc = tx.read(CONTROL)
        if doc is None:
            raise Disabled("Wire control unavailable")
        control = decode_control(doc.data)
        now = doc.read_time_ms
        control.require_active(now)
        record = self._reservation
        if (control.generation, control.billing.identity, control.daily.identity) != (
            record.generation,
            record.billing_id,
            record.daily_id,
        ):
            raise Disabled("Reserved wire epoch changed")
        ttl = (
            min(
                record.expires_at_ms,
                control.verified_until_ms,
                control.billing.ends_ms,
                control.daily.ends_ms,
            )
            - now
        )
        if not 0 < ttl <= MAX_PERMIT_MS:
            raise Disabled("Reserved wire permission expired")
        return ttl, control.daily

    def before_send(self, request: Any, event_name: str, **_kwargs: Any) -> None:
        if os.getpid() != self._pid:
            raise Disabled("Wire fence belongs to another process")
        with self._lock:
            if self._used:
                raise Conflict("Wire attempt already consumed")
            self._used = True
            prepared = None
            try:
                self._validate(request, event_name)
                if self._simulation is not None:
                    target = self._target
                    prepared = self._simulation._prepare(
                        request,
                        target.connection,
                        target.operation,
                        target.key,
                        target.object_bytes,
                        target.minimum_list_bytes,
                        self._reservation.request.cost.downstream.render_bytes,
                        lambda frozen: self._validate(frozen, event_name),
                        inventory=(
                            InventoryExpectation(
                                target.connection.bucket,
                                target.purpose,
                                target.limit,
                                target.cursor,
                            )
                            if target.operation == Operation.LIST
                            else None
                        ),
                    )
                started = _now(self._clock)
                self._admission.require_active()
                # Confirmed durable claim, even across competing fence instances.
                claimed = self._ledger.claim(self._reservation.request.request_id)
                if claimed != replace(self._reservation, state=ReservationState.CLAIMED):
                    raise Disabled("Claim does not match reserved wire operation")
                self._admission.consume(WIRE_CONTROL_COST)
                ttl, period = self._transactions.run(self._refresh, WIRE_CONTROL_COST)
                self._admission.require_active(period)
                ended = _now(self._clock)
                if (
                    type(ttl) is not int
                    or not 0 < ttl <= MAX_PERMIT_MS
                    or not (started <= ended < started + ttl)
                ):
                    raise Disabled("Reserved wire lease expired during claim or refresh")
                self._accepted = True
                if self._simulation is not None:
                    assert prepared is not None
                    last = ended

                    def remaining_ms() -> int:
                        nonlocal last
                        now = _now(self._clock)
                        if now < last or now >= started + ttl:
                            raise Disabled("Reserved wire lease expired or clock reversed")
                        last = now
                        return started + ttl - now

                    self._simulation._exchange(prepared, remaining_ms)
            except Exception:
                raise Disabled("Offline reserved wire admission denied") from None
            finally:
                if self._simulation is not None and prepared is not None:
                    self._simulation._discard(prepared)
            raise Disabled("Offline reserved wire validated; network dispatch remains disabled")
