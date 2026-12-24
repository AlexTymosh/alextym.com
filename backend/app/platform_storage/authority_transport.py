"""Dev-only HTTPS admission client; deliberately not constructed by the host.

This transport carries small signed control messages only, never media or SDK
credentials. It cannot authorize R2 calls. Cloudflare account/namespace acceptance
and verification of actual ingress/RPC costs remain required.
"""

import asyncio
import os
import re
from hashlib import sha256
from threading import Lock
from time import monotonic, time_ns
from uuid import UUID, uuid4

import httpx

from .domain import Disabled, Invalid
from .remote_admission import (
    MAX_MESSAGE,
    MAX_TTL_MS,
    PROTOCOL,
    AuthorityPolicy,
    sign_message,
    verify_message,
)

# An exact dev Worker origin, not a URL supplied by a browser or request.
_HOST = re.compile(
    r"platform-storage-admission-dev\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev"
)
_TIMEOUT = 3.0
_BOOTSTRAP = "pfs-bootstrap-v1"
# PFS07D1 is rehearsal only. Configuration cannot open a live socket.
_LIVE_AUTHORITY_SOCKET_RELEASED = False


def _wall() -> int:
    return time_ns() // 1_000_000


def _nonce(value) -> bool:
    try:
        parsed = UUID(value)
        return parsed.version == 4 and parsed.hex == value
    except (ValueError, TypeError, AttributeError):
        return False


def _integer(value, low, high) -> bool:
    return type(value) is int and low <= value <= high


class DevAuthorityHTTPSExchange:
    """Single-attempt authenticated exchange, with finite local attempt limits.

    No implicit configuration or activation. Instantiate only for a separately
    approved isolated dev authority, in a synchronous worker thread/process.
    A process or namespace replacement is not permission to renew a budget.
    Local attempt limits are additional defenses, not global billing counters.
    """

    def __init__(
        self,
        policy: AuthorityPolicy,
        secret: bytes,
        worker_host: str,
        *,
        enabled: bool = False,
        bootstrap: bool = False,
    ) -> None:
        if (
            type(policy) is not AuthorityPolicy
            or policy.environment != "dev"
            or type(secret) is not bytes
            or len(secret) != 32
            or type(worker_host) is not str
            or _HOST.fullmatch(worker_host) is None
            or type(enabled) is not bool
            or type(bootstrap) is not bool
        ):
            raise Invalid("Invalid dev authority transport configuration")
        self._policy = policy
        self._secret = secret
        self._url = f"https://{worker_host}/v1/{'bootstrap' if bootstrap else 'admit'}"
        self._enabled = enabled
        self._bootstrap = bootstrap
        self._pid = os.getpid()
        self._ordinary_remaining = policy.call_stop - policy.emergency_calls
        self._emergency_remaining = policy.emergency_calls
        self._bootstrap_remaining = 1
        self._stopped = False
        self._lock = Lock()

    def _validate(self, message: bytes, now: int) -> tuple[list, bool]:
        r = verify_message(self._secret, message)
        p = self._policy
        prefix = [
            _BOOTSTRAP if self._bootstrap else PROTOCOL,
            p.admission.authority_id.hex,
            p.fingerprint,
        ]
        if (
            len(r) != (6 if self._bootstrap else 10)
            or r[:3] != prefix
            or not _nonce(r[3])
            or not p.admission.period.contains(now)
            or not _integer(r[-1], p.admission.period.starts_ms, now)
            or now - r[-1] >= MAX_TTL_MS
        ):
            raise Disabled("Invalid dev authority request")
        if self._bootstrap:
            if r[4] != "initialize":
                raise Disabled("Invalid bootstrap request")
            return r, False
        _, action, reads, writes, emergency = r[4:9]
        if r[4] != "request" or type(emergency) is not bool:
            raise Disabled("Invalid dev authority request")
        if action == "active":
            allowed = _integer(reads, 0, 0) and _integer(writes, 0, 0) and not emergency
        else:
            allowed = (
                action == "consume"
                and _integer(reads, 1, 6)
                and _integer(writes, 0, 5)
                and (not emergency or (reads, writes) == (1, 1))
            )
        if not allowed:
            raise Disabled("Invalid dev authority operation")
        return r, emergency

    def _charge(self, emergency: bool) -> None:
        # Never refund, including a connection failure or ambiguous response.
        if self._bootstrap:
            if self._bootstrap_remaining == 0:
                raise Disabled("Bootstrap attempt already spent")
            self._bootstrap_remaining -= 1
        elif emergency:
            self._stopped = True
            if self._emergency_remaining == 0:
                raise Disabled("Local emergency attempts exhausted")
            self._emergency_remaining -= 1
        else:
            if self._stopped:
                raise Disabled("Local authority stop latched")
            if self._ordinary_remaining == 0:
                raise Disabled("Local authority attempts exhausted")
            self._ordinary_remaining -= 1

    async def _post(self, message: bytes) -> bytes:
        if not _LIVE_AUTHORITY_SOCKET_RELEASED:
            raise Disabled("Live authority transport not released")
        # Explicit transport blocks proxy/CA environment overrides, redirects,
        # HTTP/2 multiplexing and application retries. TLS verification stays on.
        # Cancellation is checked over the whole async exchange, not only each
        # read. OS resolver/transport shutdown may delay return after cancellation;
        # the synchronous caller still refuses any late response.
        async with asyncio.timeout(_TIMEOUT):
            transport = httpx.AsyncHTTPTransport(
                verify=True,
                trust_env=False,
                retries=0,
                http1=True,
                http2=False,
                limits=httpx.Limits(max_connections=1, max_keepalive_connections=0),
            )
            async with httpx.AsyncClient(
                transport=transport,
                trust_env=False,
                follow_redirects=False,
                timeout=httpx.Timeout(_TIMEOUT),
            ) as client:
                async with client.stream(
                    "POST",
                    self._url,
                    content=message,
                    headers={
                        "Content-Type": "text/plain",
                        "Accept": "text/plain",
                        "Accept-Encoding": "identity",
                        "Cache-Control": "no-store",
                    },
                ) as response:
                    if (
                        response.status_code != 200
                        or response.headers.get_list("content-type")
                        != ["text/plain; charset=utf-8"]
                        or response.headers.get_list("cache-control") != ["no-store"]
                        or response.headers.get_list("content-encoding") not in ([], ["identity"])
                    ):
                        raise Disabled("Dev authority response denied")
                    lengths = response.headers.get_list("content-length")
                    if lengths and (
                        len(lengths) != 1
                        or re.fullmatch(r"[1-9][0-9]{0,3}", lengths[0]) is None
                        or int(lengths[0]) > MAX_MESSAGE
                    ):
                        raise Disabled("Dev authority response length denied")
                    if lengths and response.headers.get_list("transfer-encoding"):
                        raise Disabled("Ambiguous dev authority response framing")
                    body = bytearray()
                    async for chunk in response.aiter_raw(chunk_size=MAX_MESSAGE + 1):
                        if len(chunk) + len(body) > MAX_MESSAGE:
                            raise Disabled("Dev authority response too large")
                        body.extend(chunk)
                    if not body or (lengths and int(lengths[0]) != len(body)):
                        raise Disabled("Dev authority response incomplete")
                    return bytes(body)

    def _exchange(self, message: bytes) -> bytes:
        if not _LIVE_AUTHORITY_SOCKET_RELEASED or not self._enabled or os.getpid() != self._pid:
            raise Disabled("Dev authority transport disabled")
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise Disabled("Use a synchronous authority worker")
        if not self._lock.acquire(blocking=False):
            raise Disabled("Concurrent local authority call denied")
        try:
            now = _wall()
            r, emergency = self._validate(message, now)
            started = monotonic()
            self._charge(emergency)
            reply = asyncio.run(self._post(message))
            wall = _wall()
            value = verify_message(self._secret, reply)
            prefix = [
                *r[:4],
                "initialized" if self._bootstrap else "response",
                sha256(message).hexdigest(),
            ]
            if not self._bootstrap:
                prefix.append("allow")
            if (
                value[:-2] != prefix
                or not _integer(value[-2], r[-1], r[-1] + MAX_TTL_MS - 1)
                or not _integer(
                    value[-1],
                    value[-2] + 1,
                    min(r[-1] + MAX_TTL_MS, self._policy.admission.period.ends_ms),
                )
                or not _integer(wall, value[-2], value[-1] - 1)
                or not 0 <= monotonic() - started < _TIMEOUT
            ):
                raise Disabled("Stale or mismatched dev authority response")
            return reply
        except Exception:
            # Do not expose endpoint, signed message, raw response, or HTTP logs.
            raise Disabled("Dev authority exchange denied or outcome unknown") from None
        finally:
            self._lock.release()

    def __call__(self, message: bytes) -> bytes:
        if self._bootstrap:
            raise Disabled("Bootstrap client cannot admit transactions")
        return self._exchange(message)

    def initialize(self) -> None:
        """One operator bootstrap attempt; no retry, reset or repair.

        A lost reply is ambiguous and must be inspected separately. Never
        construct another bootstrap client as recovery for the same object.
        """
        if not self._bootstrap:
            raise Disabled("Admission client cannot initialize")
        values = [
            _BOOTSTRAP,
            self._policy.admission.authority_id.hex,
            self._policy.fingerprint,
            uuid4().hex,
            "initialize",
            _wall(),
        ]
        self._exchange(sign_message(self._secret, values))
