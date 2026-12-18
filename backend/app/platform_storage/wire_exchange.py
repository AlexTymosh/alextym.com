"""Bounded single-attempt SDK wire simulation; no R2 socket or live factory.

Only the fixed synthetic connection and an exact mock or loopback TLS transport are accepted.
The existing before-send deny hooks remain mandatory. No response is exposed to
a file service, no reservation is closed, and no physical usage is refunded.
"""

import asyncio
import os
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from threading import Lock
from time import monotonic
from types import SimpleNamespace

import httpx

from .domain import Disabled, Invalid, InventoryPage, ObjectInfo, ObjectKey
from .inventory_wire import InventoryExpectation, parse_inventory
from .loopback_wire import LoopbackWireTransport
from .providers.sdk import R2Connection
from .quota import Operation

MAX_HEADER_BYTES = 8192
MAX_HEADERS = 32
MAX_CHUNKS = 1024
MAX_URL_BYTES = 20_480
MAX_TIMEOUT_SECONDS = 3.0
_EMPTY_DIGEST = sha256(b"").hexdigest()
_SUCCESS = {
    Operation.GET: 200,
    Operation.HEAD: 200,
    Operation.PUT: 200,
    Operation.DELETE: 204,
    Operation.LIST: 200,
}


def request_headers(items) -> dict[str, str]:
    """Reject ambiguous case-folded names and non-ASCII/control characters."""
    headers: dict[str, str] = {}
    for name, value in items:
        if not isinstance(name, str) or not name.isascii() or name.lower() in headers:
            raise Disabled("Invalid or duplicate wire header")
        if isinstance(value, bytes):
            value = value.decode("ascii")
        if (
            not isinstance(value, str)
            or not value.isascii()
            or any(ord(char) < 32 or ord(char) == 127 for char in value)
        ):
            raise Disabled("Invalid wire header value")
        headers[name.lower()] = value
    return headers


def _header_bytes(raw: list[tuple[bytes, bytes]]) -> int:
    names = set()
    total = 2
    if len(raw) > MAX_HEADERS:
        raise Disabled("Too many wire headers")
    for name, value in raw:
        lower = name.lower()
        if (
            not name
            or lower in names
            or any(char <= 32 or char >= 127 for char in name)
            or any(char < 32 or char >= 127 for char in value)
        ):
            raise Disabled("Invalid wire framing")
        names.add(lower)
        total += len(name) + len(value) + 4
    if total > MAX_HEADER_BYTES:
        raise Disabled("Wire headers exceed bound")
    return total


def _content_length(headers: httpx.Headers) -> int | None:
    length = headers.get("content-length")
    transfer = headers.get("transfer-encoding")
    if transfer is not None and (transfer != "chunked" or length is not None):
        raise Disabled("Ambiguous response framing")
    if length is None:
        return None
    if not 1 <= len(length) <= 10 or not length.isascii() or not length.isdigit():
        raise Disabled("Invalid response length")
    return int(length)


@dataclass(frozen=True, slots=True)
class WireObservation:
    """Synthetic response evidence only, not a permit or media result."""

    status: int
    request_bytes: int
    response_bytes: int
    payload_bytes: int
    payload_sha256: str
    inventory: InventoryPage | None = None


@dataclass(frozen=True, repr=False, slots=True)
class _Prepared:
    operation: Operation
    method: str
    url: str
    headers: tuple[tuple[bytes, bytes], ...]
    body: bytes
    request_bytes: int
    max_body: int
    render_budget: int
    expected: ObjectInfo | None
    inventory: InventoryExpectation | None


class OfflineWireExchange:
    """One prepared, bounded mock exchange; called inside an offline fence.

    Even with a successful observation, the SDK's before-send hook still
    raises. This is a protocol integration test seam, not a network transport.
    """

    def __init__(
        self,
        transport: httpx.MockTransport | LoopbackWireTransport,
        *,
        expected: ObjectInfo | None = None,
    ):
        if type(transport) not in (httpx.MockTransport, LoopbackWireTransport) or (
            expected is not None and type(expected) is not ObjectInfo
        ):
            raise Invalid("Only synthetic wire simulation is supported")
        self._transport = transport
        self._expected = expected
        self._pid = os.getpid()
        self._lock = Lock()
        self._prepared: _Prepared | None = None
        self._used = False
        self._observation: WireObservation | None = None

    @property
    def observation(self) -> WireObservation | None:
        return self._observation

    def __copy__(self):
        raise Disabled("Wire exchange cannot be copied")

    def __deepcopy__(self, _memo):
        raise Disabled("Wire exchange cannot be copied")

    def __reduce__(self):
        raise Disabled("Wire exchange cannot be serialized")

    def _prepare(
        self,
        request,
        connection: R2Connection,
        operation: Operation,
        key: ObjectKey | None,
        object_bytes: int,
        list_bound: int,
        render_budget: int,
        validate: Callable[[object], None],
        *,
        inventory: InventoryExpectation | None = None,
    ) -> _Prepared:
        # Synthetic account, credentials and bucket only. No real R2 secret can
        # reach a mock handler through this path, even if a caller misconfigures it.
        if os.getpid() != self._pid or connection != R2Connection(
            "0" * 32, "fixture-private", "default", "x" * 32, "y" * 64
        ):
            raise Disabled("Only fixed synthetic wire connection is supported")
        with self._lock:
            if self._used:
                raise Disabled("Wire simulation already prepared")
            self._used = True
            headers = request_headers(request.headers.items())
            if (
                not headers.get("authorization", "").startswith("AWS4-HMAC-SHA256 ")
                or not headers.get("x-amz-date")
                or not headers.get("x-amz-content-sha256")
                or headers.get("amz-sdk-request", "attempt=1") != "attempt=1"
            ):
                raise Disabled("Signed first-attempt SDK envelope required")
            if operation == Operation.PUT:
                if type(request.body) is bytes:
                    body = request.body
                elif type(request.body) is BytesIO and request.body.tell() == 0:
                    with request.body.getbuffer() as view:
                        if view.nbytes != object_bytes:
                            raise Disabled("Wire body length changed before snapshot")
                        body = bytes(view)
                else:
                    raise Disabled("Unbounded wire request body")
                if len(body) != object_bytes or sha256(body).hexdigest() != headers.get(
                    "x-amz-content-sha256"
                ):
                    raise Disabled("Signed upload body changed")
            else:
                if (
                    request.body not in (None, b"", "")
                    or headers.get("x-amz-content-sha256") != _EMPTY_DIGEST
                ):
                    raise Disabled("Wire body not permitted")
                body = b""
            if operation in (Operation.GET, Operation.HEAD):
                expected = self._expected
                if (
                    expected is None
                    or key is None
                    or expected.write_id != key.attempt_id.hex
                    or expected.sha256 is None
                    or (operation == Operation.GET and expected.size != object_bytes)
                    or (operation == Operation.HEAD and object_bytes != 0)
                ):
                    raise Disabled("Verified synthetic read metadata required")
            elif self._expected is not None:
                raise Disabled("Unexpected read metadata")
            if (operation == Operation.LIST) != (type(inventory) is InventoryExpectation):
                raise Disabled("Exact inventory expectation required")
            method, url = request.method, request.url
            # Revalidate the frozen request, not a mutable SDK object, immediately
            # before precharging. The transport-only framing headers are added after.
            validate(SimpleNamespace(method=method, url=url, headers=headers, body=body))
            headers["accept-encoding"] = "identity"
            headers["connection"] = "close"
            if not isinstance(url, str) or len(url.encode("ascii")) > MAX_URL_BYTES:
                raise Disabled("Wire URL exceeds bound")
            # HTTPX adds Host/Content-Length if absent. Account for the actual
            # normalized request headers, and reject any URL normalization.
            normalized = httpx.Request(method, url, headers=headers, content=body)
            if str(normalized.url) != url:
                raise Disabled("Signed target changed in transport")
            raw_headers = list(normalized.headers.raw)
            request_bytes = len(method) + len(url) + 32 + _header_bytes(raw_headers) + len(body)
            max_body = (
                object_bytes
                if operation == Operation.GET
                else list_bound
                if operation == Operation.LIST
                else 0
            )
            # Reserve the entire application-level envelope before dispatch.
            # This estimate is not TLS/frame/egress billing proof.
            if request_bytes + MAX_HEADER_BYTES + max_body + 32 > render_budget:
                raise Disabled("Reserved transfer budget does not cover bounded exchange")
            prepared = _Prepared(
                operation,
                method,
                url,
                tuple(raw_headers),
                body,
                request_bytes,
                max_body,
                render_budget,
                self._expected,
                inventory,
            )
            self._prepared = prepared
            return prepared

    def _discard(self, prepared: _Prepared) -> None:
        with self._lock:
            if prepared is self._prepared:
                self._prepared = None

    async def _post(self, prepared: _Prepared, timeout: float) -> WireObservation:
        async with asyncio.timeout(timeout):
            async with httpx.AsyncClient(
                transport=self._transport,
                trust_env=False,
                follow_redirects=False,
                timeout=httpx.Timeout(timeout),
            ) as client:
                # Build independently of the SDK's mutable request object.
                request = httpx.Request(
                    prepared.method, prepared.url, headers=prepared.headers, content=prepared.body
                )
                if (
                    tuple(request.headers.raw) != prepared.headers
                    or str(request.url) != prepared.url
                ):
                    raise Disabled("Wire snapshot changed")
                response = await client.send(request, stream=True, follow_redirects=False)
                try:
                    if response.status_code != _SUCCESS[prepared.operation]:
                        # No redirect, retry, error body parsing or inferred absence.
                        raise Disabled("Synthetic provider did not confirm operation")
                    header_bytes = _header_bytes(list(response.headers.raw)) + 32
                    if response.headers.get("content-encoding", "identity") != "identity":
                        raise Disabled("Compressed response not admitted")
                    length = _content_length(response.headers)
                    if prepared.operation in (Operation.GET, Operation.HEAD):
                        expected = prepared.expected
                        assert expected is not None
                        if (
                            length != expected.size
                            or response.headers.get("content-type") != expected.content_type
                            or response.headers.get("x-amz-meta-sha256") != expected.sha256
                            or response.headers.get("x-amz-meta-write-id") != expected.write_id
                            or (
                                expected.etag is not None
                                and response.headers.get("etag") != expected.etag
                            )
                            or response.headers.get("transfer-encoding") is not None
                        ):
                            raise Disabled("Synthetic read metadata mismatch")
                    elif length is not None and length > prepared.max_body:
                        raise Disabled("Response length exceeds reserved bound")
                    if prepared.operation == Operation.LIST and response.headers.get(
                        "content-type", ""
                    ).split(";")[0] not in ("application/xml", "text/xml"):
                        raise Disabled("Unexpected inventory response type")
                    if response.is_stream_consumed:
                        raise Disabled("Prebuffered response not admitted")
                    count = size = 0
                    digest = sha256()
                    list_body = bytearray()
                    inventory_page = None
                    async for chunk in response.aiter_raw():
                        count += 1
                        if count > MAX_CHUNKS or len(chunk) > prepared.max_body - size:
                            raise Disabled("Response stream exceeds bound")
                        size += len(chunk)
                        digest.update(chunk)
                        if prepared.operation == Operation.LIST:
                            list_body.extend(chunk)
                    if prepared.operation == Operation.GET:
                        if (
                            size != prepared.max_body
                            or digest.hexdigest() != prepared.expected.sha256
                        ):
                            raise Disabled("Synthetic response digest mismatch")
                    elif prepared.operation == Operation.LIST:
                        if not size or (length is not None and length != size):
                            raise Disabled("Incomplete inventory envelope")
                        assert prepared.inventory is not None
                        inventory_page = parse_inventory(bytes(list_body), prepared.inventory)
                    elif size:
                        raise Disabled("Unexpected response body")
                    total = header_bytes + size
                    if prepared.request_bytes + total > prepared.render_budget:
                        raise Disabled("Response exceeds reserved transfer allowance")
                    return WireObservation(
                        response.status_code,
                        prepared.request_bytes,
                        total,
                        size,
                        digest.hexdigest(),
                        inventory_page,
                    )
                finally:
                    await response.aclose()

    def _exchange(self, prepared: _Prepared, remaining_ms: Callable[[], int]) -> None:
        if os.getpid() != self._pid:
            raise Disabled("Wire exchange belongs to another process")
        with self._lock:
            if prepared is not self._prepared:
                raise Disabled("Wire snapshot unavailable or already consumed")
            self._prepared = None  # no retry after an ambiguous outcome
            try:
                asyncio.get_running_loop()
            except RuntimeError:
                pass
            else:
                raise Disabled("Synchronous isolated wire worker required")
            try:
                timeout = min(MAX_TIMEOUT_SECONDS, remaining_ms() / 1000)
                if timeout <= 0:
                    raise Disabled("Wire lease expired")
                started = monotonic()
                observation = asyncio.run(self._post(prepared, timeout))
                if remaining_ms() <= 0 or not 0 <= monotonic() - started < timeout:
                    raise Disabled("Late wire response")
                self._observation = observation
            except Exception:
                # No request, signed headers, provider response or credentials.
                raise Disabled("Bounded synthetic wire exchange denied or uncertain") from None
