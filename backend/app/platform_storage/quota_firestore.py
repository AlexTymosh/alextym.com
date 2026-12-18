"""Firestore transaction adapter for the isolated local emulator only.

Production construction is deliberately absent. SDK-level transaction retries
are disabled, but lower-level RPC retries and costs have not been accepted for
live use. The governor's upstream allowance is still a separate obligation.
"""

import os
from collections.abc import Callable
from datetime import UTC, datetime
from re import fullmatch
from typing import Any, TypeVar

from .domain import Disabled, Invalid
from .quota_store import Document, Transaction, TransactionCost

T = TypeVar("T")


def _require_emulator(project: str) -> str:
    host = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    match = fullmatch(r"127\.0\.0\.1:([0-9]{1,5})", host)
    if (
        os.environ.get("PFS_RUN_FIRESTORE_EMULATOR") != "1"
        or not match
        or not 1 <= int(match.group(1)) <= 65535
        or not isinstance(project, str)
        or not fullmatch(r"demo-pfs-[0-9a-f]{12}", project)
    ):
        raise Disabled("Explicit isolated loopback Firestore emulator required")
    return host


def _time_ms(value: datetime) -> int:
    if not isinstance(value, datetime) or value.tzinfo is None or value.utcoffset() is None:
        raise Disabled("Missing server snapshot time")
    delta = value - datetime(1970, 1, 1, tzinfo=UTC)
    return delta.days * 86_400_000 + delta.seconds * 1000 + delta.microseconds // 1000


class _DocumentTransaction:
    def __init__(self, client: Any, transaction: Any, cost: TransactionCost):
        self._client = client
        self._transaction = transaction
        self._cost = cost
        self._reads: set[str] = set()
        self._writes: set[str] = set()

    def read(self, path: str) -> Document | None:
        if self._writes or path in self._reads or len(self._reads) >= self._cost.reads:
            raise Disabled("Transaction read bound exceeded")
        self._reads.add(path)
        snap = self._client.document(path).get(
            transaction=self._transaction,
            retry=None,
            timeout=3.0,
        )
        if not snap.exists:
            return None
        return Document(snap.to_dict(), _time_ms(snap.read_time))

    def write(self, path: str, data: dict[str, Any]) -> None:
        if (
            path not in self._reads
            or path in self._writes
            or len(self._writes) >= self._cost.writes
        ):
            raise Disabled("Transaction write bound exceeded")
        self._writes.add(path)
        self._transaction.set(self._client.document(path), data)


class EmulatorTransactions:
    """Only a loopback SDK client created for a dedicated synthetic project."""

    def __init__(self, client: Any, transactional: Callable[..., Any]):
        host = _require_emulator(client.project)
        # The locked SDK stores the emulator host on the constructed client.
        # Refuse SDK versions/configurations for which this cannot be verified.
        if getattr(client, "_emulator_host", None) != host:
            raise Disabled("Firestore client is not bound to the local emulator")
        self._client = client
        self._transactional = transactional
        self._host = host

    def run(self, callback: Callable[[Transaction], T], cost: TransactionCost) -> T:
        if _require_emulator(self._client.project) != self._host:
            raise Disabled("Firestore emulator environment changed")
        if (
            not isinstance(cost, TransactionCost)
            or type(cost.reads) is not int
            or type(cost.writes) is not int
            or not 1 <= cost.reads <= 6
            or not 0 <= cost.writes <= 5
        ):
            raise Invalid("Invalid transaction bound")

        @self._transactional
        def execute(transaction: Any) -> T:
            return callback(_DocumentTransaction(self._client, transaction, cost))

        # No SDK transaction callback replay. A timeout/commit ambiguity is
        # propagated, never interpreted as a usable reservation or a refund.
        return execute(self._client.transaction(max_attempts=1))


def create_emulator_transactions(project: str) -> EmulatorTransactions:
    _require_emulator(project)
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    client = firestore.Client(project=project, credentials=AnonymousCredentials())
    return EmulatorTransactions(client, firestore.transactional)
