"""Game attribution is an optional, fixed-label subset, never a quota counter."""

import pytest
from sameplace.rooms import store
from sameplace.rooms.storage_metrics import StorageMetrics
from test_firestore_metrics import FakeDatabase


def count(metrics, name, game="domino", scope="command"):
    prefix = f'sameplace_game_firestore_{name}{{game="{game}",scope="{scope}"}} '
    return float(
        next(
            line[len(prefix) :]
            for line in metrics.payload().decode().splitlines()
            if line.startswith(prefix)
        )
    )


def test_retry_counts_each_attempt_but_only_committed_writes(monkeypatch):
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    db = FakeDatabase()

    def transactional(callback):
        def run(tx):
            callback(tx)
            tx.pending.clear()
            result = callback(tx)
            db.records.update(tx.pending)
            return result

        return run

    def operation(unit):
        unit.get("a")
        unit.get("a")
        unit.get("missing")
        store.attribute_game(unit, "domino", "command")
        unit.set("a", {"value": 2})
        return "done"

    assert store.FirestoreStore(db, transactional).run(operation) == "done"
    assert count(metrics, "document_reads_total") == 4 == db.reads
    assert count(metrics, "documents_returned_total") == 2
    assert count(metrics, "document_write_attempts_total") == 2
    assert count(metrics, "document_writes_total") == 1
    assert count(metrics, "transaction_retries_total") == 1
    assert count(metrics, "transactions_committed_total") == 1
    assert count(metrics, "transaction_duration_seconds_count") == 1
    assert count(metrics, "document_reads_total", "preferans") == 0
    assert metrics.today() in (4, None)  # subset does not add to the quota proxy
    assert b'sameplace_firestore_document_reads_total{module="other"} 4' in metrics.payload()


def test_failure_and_unclassified_attempt(monkeypatch):
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    db = FakeDatabase()

    def transactional(callback):
        def run(tx):
            callback(tx)
            raise OSError("uncertain")

        return run

    def operation(unit):
        unit.get("a")
        store.attribute_game(unit, "domino", "command")
        unit.set("a", {"value": 2})

    with pytest.raises(OSError):
        store.FirestoreStore(db, transactional).run(operation)
    assert count(metrics, "document_write_attempts_total") == 1
    assert count(metrics, "document_writes_total") == 0
    assert count(metrics, "transaction_failures_total") == 1
    assert count(metrics, "transactions_committed_total") == 0
    assert db.records["a"] == {"value": 1}
    with pytest.raises(OSError):
        store.FirestoreStore(db, transactional).run(lambda unit: unit.get("a"))
    assert count(metrics, "document_reads_total") == 1
    assert count(metrics, "transaction_failures_total") == 1


def test_fixed_label_histogram_and_scope():
    metrics = StorageMetrics()
    key = ("preferans", "projection")
    metrics.games.attempt(key, 3, 2, 0, False)
    metrics.games.finish(key, 0, True, 0.3)
    metrics.games.finish(key, 0, True, 20)
    metrics.games.attempt(('private"id', "command"), 100, 100, 100, True)
    metrics.games.finish(("domino", "private_scope"), 10, True, 1)
    raw = metrics.payload().decode()
    assert "private" not in raw
    assert count(metrics, "document_reads_total", "preferans", "projection") == 3
    assert count(metrics, "document_reads_total", "preferans") == 0
    prefix = (
        "sameplace_game_firestore_transaction_duration_seconds_bucket"
        '{game="preferans",scope="projection",le='
    )
    assert prefix + '"0.25"} 0' in raw
    assert prefix + '"0.5"} 1' in raw
    assert prefix + '"+Inf"} 2' in raw
    assert count(metrics, "transaction_duration_seconds_count", "preferans", "projection") == 2


def test_retry_that_loses_authorization_does_not_attribute_final_outcome(monkeypatch):
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    db = FakeDatabase()
    calls = 0

    def transactional(callback):
        def run(tx):
            callback(tx)
            tx.pending.clear()
            return callback(tx)

        return run

    def operation(unit):
        nonlocal calls
        calls += 1
        unit.get("a")
        if calls == 2:
            raise PermissionError("denied")
        store.attribute_game(unit, "domino", "command")
        unit.set("a", {"value": 2})

    with pytest.raises(PermissionError):
        store.FirestoreStore(db, transactional).run(operation)
    assert count(metrics, "transaction_attempts_total") == 1
    assert count(metrics, "document_reads_total") == 1
    assert count(metrics, "document_writes_total") == 0
    assert count(metrics, "transaction_failures_total") == 0
    assert b'sameplace_firestore_transaction_failures_total{module="other"} 1' in metrics.payload()


def test_memory_store_and_unknown_game_keep_original_behavior():
    memory = store.MemoryStore()

    def operation(unit):
        store.attribute_game(unit, "unregistered", "command")
        assert unit.game_scope is None
        unit.set("a", {"value": 2})
        return unit.get("a")

    assert memory.run(operation) == {"value": 2}
