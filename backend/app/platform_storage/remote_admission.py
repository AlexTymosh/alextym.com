"""Authenticated admission protocol with injected transport.

No default HTTP client, provider credentials, deployment or host wiring. A reply is
bound to a single fresh request and may not be cached or retried. This is not
an R2 wire permit. Cloud acceptance and all account budgets remain gates.
"""

import hmac
import json
import os
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock
from time import monotonic_ns, time_ns
from uuid import uuid4

from .domain import Disabled, Invalid
from .quota import VerifiedPeriod
from .quota_admission import AdmissionPolicy
from .quota_store import STOP_COST, TransactionCost

PROTOCOL = "pfs-admission-v1"
MAX_MESSAGE = 1024
MAX_TTL_MS = 5000
MAX_SAFE_INT = 2**53 - 1


def _json(value: list) -> bytes:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def _integer(value, low, high):
    return type(value) is int and low <= value <= high


@dataclass(frozen=True, slots=True)
class AuthorityPolicy:
    """One explicit partition of the total Firestore and authority budgets."""

    admission: AdmissionPolicy
    environment: str
    generation: int
    internal_calls: int = 1000
    emergency_calls: int = 4

    def __post_init__(self):
        a = self.admission
        if (
            not isinstance(a, AdmissionPolicy)
            or self.environment not in ("dev", "prod")
            or not _integer(self.generation, 1, MAX_SAFE_INT)
            or not _integer(a.period.starts_ms, 0, MAX_SAFE_INT)
            or not _integer(a.period.ends_ms, 1, MAX_SAFE_INT)
            or not 0 < a.period.ends_ms - a.period.starts_ms <= 86_400_000
            or a.internal_reads > 1000
            or a.internal_writes > 250
            or not _integer(self.internal_calls, 10, 2000)
            or not _integer(self.emergency_calls, 1, self.call_stop - 1)
        ):
            raise Invalid("Invalid independent authority partition")

    @property
    def call_stop(self) -> int:
        return self.internal_calls * 9 // 10

    @property
    def values(self) -> list:
        a = self.admission
        return [
            "pfs-policy-v1",
            a.authority_id.hex,
            self.environment,
            self.generation,
            a.period.identity,
            a.period.starts_ms,
            a.period.ends_ms,
            a.internal_reads,
            a.internal_writes,
            a.emergency_reads,
            a.emergency_writes,
            a.read_multiplier,
            a.write_multiplier,
            self.internal_calls,
            self.emergency_calls,
        ]

    @property
    def fingerprint(self) -> str:
        return sha256(_json(self.values)).hexdigest()


def sign_message(secret: bytes, values: list) -> bytes:
    if not isinstance(secret, bytes) or len(secret) != 32:
        raise Invalid("Invalid authority signing key")
    body = _json(values)
    result = body + b"\n" + hmac.digest(secret, body, "sha256").hex().encode("ascii")
    if len(result) > MAX_MESSAGE:
        raise Invalid("Authority message exceeds bound")
    return result


def verify_message(secret: bytes, message: bytes) -> list:
    try:
        if not isinstance(secret, bytes) or len(secret) != 32:
            raise ValueError
        if not isinstance(message, bytes) or not 0 < len(message) <= MAX_MESSAGE:
            raise ValueError
        body, signature = message.split(b"\n")
        expected = hmac.digest(secret, body, "sha256").hex().encode("ascii")
        if not hmac.compare_digest(expected, signature):
            raise ValueError
        value = json.loads(body)
        if not isinstance(value, list) or _json(value) != body:
            raise ValueError
        return value
    except Exception:
        raise Disabled("Invalid authority message") from None


def _wall() -> int:
    return time_ns() // 1_000_000


def _mono() -> int:
    return monotonic_ns() // 1_000_000


class RemoteTransactionAdmission:
    """Implements the existing admission port using an injected exchange.

    Exchange must be single-attempt, bounded and non-caching. The prototype
    uses no default network implementation. The separate dev-only HTTPS
    adapter is not mounted in the host. Invalid/missing/late replies deny the caller. A server-side charge is never reclaimed.
    """

    def __init__(
        self,
        policy: AuthorityPolicy,
        secret: bytes,
        exchange: Callable[[bytes], bytes],
        *,
        clock_ms: Callable[[], int] = _wall,
        monotonic_ms: Callable[[], int] = _mono,
    ) -> None:
        if (
            not isinstance(policy, AuthorityPolicy)
            or not isinstance(secret, bytes)
            or len(secret) != 32
            or not all(callable(x) for x in (exchange, clock_ms, monotonic_ms))
        ):
            raise Invalid("Invalid remote admission configuration")
        self._policy = policy
        self._secret = secret
        self._exchange = exchange
        self._clock = clock_ms
        self._monotonic = monotonic_ms
        self._pid = os.getpid()
        self._lock = Lock()
        self._stopped = False

    def _request(self, action: str, cost: TransactionCost) -> None:
        try:
            if os.getpid() != self._pid:
                raise Disabled("Authority client belongs to another process")
            with self._lock:
                if cost.emergency:
                    self._stopped = True
                elif self._stopped:
                    raise Disabled("Local authority stop is latched")
            p = self._policy
            now, started = self._clock(), self._monotonic()
            if (
                not _integer(now, 0, MAX_SAFE_INT - MAX_TTL_MS)
                or not _integer(started, 0, MAX_SAFE_INT - MAX_TTL_MS)
                or not p.admission.period.contains(now)
            ):
                raise Disabled("Authority clock or period unavailable")
            nonce = uuid4().hex
            prefix = [PROTOCOL, p.admission.authority_id.hex, p.fingerprint, nonce]
            values = [*prefix, "request", action, cost.reads, cost.writes, cost.emergency, now]
            message = sign_message(self._secret, values)
            # Exactly one call. No HTTP retry, recovery or previous permit reuse.
            reply = verify_message(self._secret, self._exchange(message))
            end, wall = self._monotonic(), self._clock()
            expected = [*prefix, "response", sha256(message).hexdigest(), "allow"]
            if (
                len(reply) != 9
                or reply[:7] != expected
                or not _integer(reply[7], now, now + MAX_TTL_MS - 1)
                or not _integer(
                    reply[8], reply[7] + 1, min(now + MAX_TTL_MS, p.admission.period.ends_ms)
                )
                or not _integer(end, started, started + MAX_TTL_MS - 1)
                or not _integer(wall, reply[7], reply[8] - 1)
                or not p.admission.period.contains(wall)
            ):
                raise Disabled("Authority denied or reply expired")
            with self._lock:
                if self._stopped and not cost.emergency:
                    raise Disabled("Local authority stop is latched")
        except Exception:
            raise Disabled("Independent remote admission denied") from None

    def consume(self, cost: TransactionCost) -> None:
        if (
            not isinstance(cost, TransactionCost)
            or not _integer(cost.reads, 1, 6)
            or not _integer(cost.writes, 0, 5)
            or type(cost.emergency) is not bool
            or (cost.emergency and cost != STOP_COST)
        ):
            raise Invalid("Invalid independent transaction cost")
        self._request("consume", cost)

    def require_active(self, period: VerifiedPeriod | None = None) -> None:
        if period is not None and period != self._policy.admission.period:
            raise Disabled("Authority period mismatch")
        self._request("active", TransactionCost(0, 0))
