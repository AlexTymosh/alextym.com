"""Transactional storage port. The host injects the existing Firebase Admin client."""

from collections.abc import Callable
from copy import deepcopy
from threading import RLock
from random import uniform
from time import perf_counter, sleep
from typing import Any, Protocol, TypeVar

from .game_storage_metrics import game_attribution
from .storage_metrics import operation_for, storage_metrics

T = TypeVar("T")
Record = dict[str, Any]


class UnitOfWork(Protocol):
    def get(self, key: str) -> Record | None: ...
    def set(self, key: str, value: Record) -> None: ...


class Store(Protocol):
    def run(self, operation: Callable[[UnitOfWork], T]) -> T: ...


class BufferedUnit:
    """All SDK reads occur before any transaction write, including on retry."""

    def __init__(self, read: Callable[[str], Record | None]):
        self.read = read
        self.cache: dict[str, Record | None] = {}
        self.writes: dict[str, Record] = {}
        self.game_scope: tuple[str, str] | None = None

    def attribute_game(self, game: str, scope: str) -> None:
        self.game_scope = game_attribution(game, scope)

    def get(self, key: str) -> Record | None:
        if key in self.writes:
            return deepcopy(self.writes[key])
        if key not in self.cache:
            self.cache[key] = self.read(key)
        return deepcopy(self.cache[key])

    def set(self, key: str, value: Record) -> None:
        self.writes[key] = deepcopy(value)


def attribute_game(unit: UnitOfWork, game: str, scope: str) -> None:
    """Optional diagnostics on our buffered adapter, never an authorization decision."""
    if isinstance(unit, BufferedUnit):
        unit.attribute_game(game, scope)


class FirestoreStore:
    """No Firebase initialization, credentials, or host imports in project code."""

    def __init__(self, database: Any, transactional: Callable):
        self.database = database
        self.transactional = transactional

    def run(self, operation: Callable[[UnitOfWork], T]) -> T:
        collection = self.database.collection("sameplace_room_core_v1")
        category = operation_for(operation)
        attempts = 0
        committed_writes = 0
        final_scope = None
        success = False
        started = perf_counter()

        def execute(transaction):
            nonlocal attempts, committed_writes, final_scope
            attempts += 1
            committed_writes = 0
            final_scope = None
            reads = returned = write_attempts = 0
            storage_metrics.add(category, "transaction_attempts")
            if attempts > 1:
                storage_metrics.add(category, "transaction_retries")

            def read(key):
                nonlocal reads, returned
                reads += 1
                storage_metrics.add(category, "document_reads")
                snap = collection.document(key).get(transaction=transaction, timeout=5.0)
                if snap.exists:
                    returned += 1
                    storage_metrics.add(category, "documents_returned")
                return snap.to_dict() if snap.exists else None

            unit = BufferedUnit(read)
            try:
                result = operation(unit)
                for key, record in unit.writes.items():
                    write_attempts += 1
                    storage_metrics.add(category, "document_write_attempts")
                    transaction.set(collection.document(key), record)
                committed_writes = len(unit.writes)
                return result
            finally:
                final_scope = unit.game_scope
                if final_scope is not None:
                    storage_metrics.games.attempt(
                        final_scope, reads, returned, write_attempts, attempts > 1
                    )

        try:
            try:
                result = self.transactional(execute)(self.database.transaction(max_attempts=3))
            except Exception as error:
                # The SDK already retries commit conflicts. A provider ABORTED
                # can also escape from begin/read or exhausted commit retries.
                # Only retry a proven aborted transaction, never an ambiguous
                # timeout, transport failure or arbitrary application exception.
                if category not in {"activity_host", "game_projection", "recovery"}:
                    raise
                try:
                    from google.api_core.exceptions import Aborted
                except ImportError:
                    raise error from None

                aborted = isinstance(error, Aborted) or (
                    isinstance(error, ValueError)
                    and str(error).startswith("Failed to commit transaction in ")
                    and isinstance(error.__cause__, Aborted)
                )
                if not aborted:
                    raise
                sleep(uniform(0.08, 0.22))
                result = self.transactional(execute)(self.database.transaction(max_attempts=3))
        except Exception:
            storage_metrics.add(category, "transaction_failures")
            raise
        else:
            success = True
            storage_metrics.add(category, "document_writes", committed_writes)
            return result
        finally:
            elapsed = perf_counter() - started
            storage_metrics.duration(category, elapsed)
            if final_scope is not None:
                storage_metrics.games.finish(final_scope, committed_writes, success, elapsed)


class MemoryStore:
    """Serializable test double; never selected by a production route."""

    def __init__(self):
        self.records: dict[str, Record] = {}
        self.lock = RLock()

    def run(self, operation: Callable[[UnitOfWork], T]) -> T:
        with self.lock:
            unit = BufferedUnit(self.records.get)
            result = operation(unit)
            self.records.update(unit.writes)
            return deepcopy(result)
