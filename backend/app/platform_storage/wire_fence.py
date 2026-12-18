"""Offline wire-bound read admission. No live transport is enabled by this module."""

import json
import os
from hashlib import sha256
from threading import Lock
from typing import Any

from .domain import MAX_OBJECT_BYTES, Conflict, Disabled, Invalid, ObjectKey
from .providers.sdk import R2Connection
from .quota import AdmissionRequest, Operation
from .quota_credits import BlockAdmission, ReadCreditBlock
from .quota_store import CONTROL, Transaction, TransactionCost, Transactions, decode_control
from .wire_exchange import OfflineWireExchange, request_headers

WIRE_CONTROL_COST = TransactionCost(1, 0)
_READ_METHODS = {Operation.GET: ("GET", "GetObject"), Operation.HEAD: ("HEAD", "HeadObject")}


def read_fingerprint(
    connection: R2Connection, key: ObjectKey, operation: Operation, object_bytes: int
) -> str:
    """Bind the logical read reservation to a precise provider resource and size."""
    if (
        not isinstance(connection, R2Connection)
        or not isinstance(key, ObjectKey)
        or not isinstance(operation, Operation)
        or operation not in _READ_METHODS
        or type(object_bytes) is not int
        or (operation == Operation.GET and not 0 < object_bytes <= MAX_OBJECT_BYTES)
        or (operation == Operation.HEAD and object_bytes != 0)
    ):
        raise Invalid("Invalid wire read target")
    values = (
        "pfs-read-v1",
        connection.endpoint,
        connection.bucket,
        key.value,
        operation.value,
        object_bytes,
    )
    return sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()


class OfflineReadWireFence:
    """Single-use validation at the SDK before-send boundary, ALWAYS deny transport.

    A confirmed credit block is not domain authorization. The service must first
    authorize the actor and resolve the exact immutable object/size from metadata.
    This acceptance contract intentionally exposes no live dispatch callback.
    A fresh control read is independently precharged, even if the attempt fails.
    """

    def __init__(
        self,
        connection: R2Connection,
        key: ObjectKey,
        request: AdmissionRequest,
        block: ReadCreditBlock,
        transactions: Transactions,
        admission: BlockAdmission,
        *,
        simulation: OfflineWireExchange | None = None,
    ) -> None:
        if (
            not isinstance(request, AdmissionRequest)
            or not isinstance(block, ReadCreditBlock)
            or (simulation is not None and type(simulation) is not OfflineWireExchange)
            or block._admission is not admission
            or request.cost.maintenance
            or not isinstance(key, ObjectKey)
            or request.scope.purpose != key.purpose
            or request.fingerprint
            != read_fingerprint(connection, key, request.cost.operation, request.cost.object_bytes)
            # One logical read for the refresh plus at least one for other work.
            # The real upper bound (including rejected auth/RPCs) is a later gate.
            or request.cost.downstream.firestore_reads < 2
        ):
            raise Invalid("Read reservation does not cover wire target and control read")
        self._connection = connection
        self._key = key
        self._simulation = simulation
        self._request = request
        self._block = block
        self._transactions = transactions
        self._admission = admission
        self._method, operation = _READ_METHODS[request.cost.operation]
        self._event = f"before-send.s3.{operation}"
        self._url = f"{connection.endpoint}/{connection.bucket}/{key.value}"
        self._host = connection.endpoint.removeprefix("https://")
        self._pid = os.getpid()
        self._lock = Lock()
        self._used = False
        self._accepted = False

    @property
    def accepted(self) -> bool:
        """Diagnostic only: an offline validation succeeded, not a reusable permit."""
        return self._accepted

    def __copy__(self):
        raise Disabled("Wire fence cannot be copied")

    def __deepcopy__(self, _memo):
        raise Disabled("Wire fence cannot be copied")

    def __reduce__(self):
        raise Disabled("Wire fence cannot be serialized")

    def _validate_request(self, request: Any, event_name: str) -> None:
        if (
            event_name != self._event
            or request.method != self._method
            or request.url != self._url
            or request.body not in (None, b"", "")
        ):
            raise Disabled("SDK request does not match the reserved target")
        # Reject range/conditional/override requests, arbitrary bodies, and
        # alternate authority. The URL is exact and contains no query string.
        headers = request_headers(request.headers.items())
        allowed = {
            "user-agent",
            "x-amz-date",
            "x-amz-content-sha256",
            "authorization",
            "amz-sdk-invocation-id",
            "amz-sdk-request",
            "host",
            "content-length",
        }
        if not headers.keys() <= allowed:
            raise Disabled("Unexpected SDK read header")
        if headers.get("host", self._host) != self._host:
            raise Disabled("SDK host does not match the reserved target")
        if headers.get("content-length", "0") != "0":
            raise Disabled("SDK read cannot carry a request body")
        if headers.get("amz-sdk-request", "attempt=1") != "attempt=1":
            raise Disabled("SDK retry not admitted")
        empty = sha256(b"").hexdigest()
        if headers.get("x-amz-content-sha256", empty) != empty:
            raise Disabled("Unexpected signed read payload")

    def _refresh(self, tx: Transaction) -> None:
        doc = tx.read(CONTROL)
        if doc is None:
            raise Disabled("Wire control unavailable")
        control = decode_control(doc.data)
        control.require_active(doc.read_time_ms)
        epoch = (control.generation, control.billing.identity, control.daily.identity)
        if epoch != self._block.epoch:
            raise Disabled("Wire control epoch changed")

    def before_send(self, request: Any, event_name: str, **_kwargs: Any) -> None:
        """Botocore hook shape. Even a valid request raises before any socket send."""
        if os.getpid() != self._pid:
            raise Disabled("Wire fence belongs to another process")
        with self._lock:
            if self._used:
                raise Conflict("Wire attempt already consumed")
            # Invalid, rejected and ambiguous attempts cannot retry this fence.
            self._used = True
            prepared = None
            try:
                self._validate_request(request, event_name)
                if self._simulation is not None:
                    prepared = self._simulation._prepare(
                        request,
                        self._connection,
                        self._request.cost.operation,
                        self._key,
                        self._request.cost.object_bytes,
                        0,
                        self._request.cost.downstream.render_bytes,
                        lambda frozen: self._validate_request(frozen, event_name),
                    )
                self._admission.consume(WIRE_CONTROL_COST)
                self._transactions.run(self._refresh, WIRE_CONTROL_COST)
                # Checks the independent stop and monotonic expiry after the
                # transaction round trip. Remote stop may still race a future
                # socket send; this is an offline acceptance boundary only.
                self._block.consume(self._request)
                self._accepted = True
                if self._simulation is not None:
                    assert prepared is not None
                    self._simulation._exchange(prepared, self._block._wire_remaining_ms)
            except Exception:
                raise Disabled("Offline wire admission denied") from None
            finally:
                if self._simulation is not None and prepared is not None:
                    self._simulation._discard(prepared)
            raise Disabled("Offline wire validated; network dispatch remains disabled")
