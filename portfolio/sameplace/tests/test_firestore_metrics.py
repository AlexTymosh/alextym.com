"""Provider-boundary instrumentation, including explicit transaction retries."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from sameplace.rooms import store
from sameplace.rooms.storage_metrics import PACIFIC, StorageMetrics, operation_for


class FakeDatabase:
    def __init__(self):
        self.records = {"a": {"value": 1}}
        self.reads = 0
        self.writes = 0

    def collection(self, name):
        assert name == "sameplace_room_core_v1"
        return self

    def document(self, key):
        def get(**_):
            self.reads += 1
            value = self.records.get(key)
            return SimpleNamespace(exists=value is not None, to_dict=lambda: dict(value))

        return SimpleNamespace(key=key, get=get)

    def transaction(self, *, max_attempts):
        assert max_attempts == 3
        pending = {}

        def set_value(ref, value):
            self.writes += 1
            pending[ref.key] = value

        return SimpleNamespace(pending=pending, set=set_value)


def test_counts_provider_attempts_and_only_confirmed_writes(monkeypatch):
    db = FakeDatabase()
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)

    def transactional(callback):
        def run(tx):
            callback(tx)  # simulate a server-aborted attempt
            tx.pending.clear()
            result = callback(tx)
            db.records.update(tx.pending)
            return result

        return run

    def operation(unit):
        assert unit.get("a")["value"] == 1
        assert unit.get("a")["value"] == 1  # not a second SDK read
        assert unit.get("missing") is None
        assert unit.get("missing") is None
        unit.set("a", {"value": 2})
        return "done"

    assert store.FirestoreStore(db, transactional).run(operation) == "done"
    assert db.reads == 4 and db.writes == 2
    payload = metrics.payload().decode()
    assert 'sameplace_firestore_document_reads_total{module="other"} 4' in payload
    assert 'sameplace_firestore_transaction_retries_total{module="other"} 1' in payload
    assert 'sameplace_firestore_document_writes_total{module="other"} 1' in payload
    assert db.records["a"] == {"value": 2}


def test_failed_commit_is_not_reported_as_confirmed(monkeypatch):
    db = FakeDatabase()
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)

    def transactional(callback):
        def run(tx):
            callback(tx)
            raise OSError("simulated uncertain commit")

        return run

    with pytest.raises(OSError):
        store.FirestoreStore(db, transactional).run(lambda u: u.set("a", {"value": 2}))
    payload = metrics.payload().decode()
    assert 'sameplace_firestore_transaction_failures_total{module="other"} 1' in payload
    assert 'sameplace_firestore_document_writes_total{module="other"} 1' not in payload
    assert db.records["a"] == {"value": 1}


@pytest.mark.skipif(PACIFIC is None, reason="Pacific timezone database unavailable")
def test_local_guard_resets_at_pacific_midnight():
    now = [datetime(2026, 12, 21, 7, 59, tzinfo=timezone.utc)]
    metrics = StorageMetrics(lambda: now[0])
    metrics.add("authorization", "document_reads", 45000)
    assert metrics.optional_deferred()
    now[0] = datetime(2026, 12, 21, 8, 0, tzinfo=timezone.utc)
    assert metrics.today() == 0
    assert not metrics.optional_deferred()
    assert (
        'sameplace_firestore_document_reads_total{module="authorization"} 45000'
        in metrics.payload().decode()
    )


def test_no_dynamic_labels_or_private_values():
    metrics = StorageMetrics()
    metrics.add('user-"private"', "document_reads", 1)
    assert b"private" not in metrics.payload()
    assert b'module="other"' in metrics.payload()
    assert (
        operation_for(SimpleNamespace(__qualname__="ActivityHost.live_views.<locals>.read"))
        == "game_projection"
    )
    assert (
        operation_for(
            SimpleNamespace(__qualname__="ActivityHost.maintain_activity.<locals>.execute")
        )
        == "recovery"
    )


def test_host_telemetry_is_wired_through_public_router():
    from app.core.metrics import _metrics_payload
    from app.main import app
    from app.security import sameplace_identity
    from sameplace.router import storage_metrics

    assert app.state.sameplace_metrics_payload.__self__ is storage_metrics
    assert sameplace_identity._storage_recorder.__self__ is storage_metrics
    result = _metrics_payload(SimpleNamespace(app=app))
    assert b"# TYPE sameplace_firestore_document_reads_total counter" in result


def test_host_telemetry_callback_is_optional_and_records_counts(monkeypatch):
    from app.security import sameplace_identity

    monkeypatch.setattr(sameplace_identity, "_storage_recorder", None)
    sameplace_identity._record_storage("authorization", "document_reads")
    metrics = StorageMetrics()
    sameplace_identity.configure_sameplace_storage_metrics(metrics.add)
    sameplace_identity._record_storage("profiles", "document_reads", 3)
    assert b'sameplace_firestore_document_reads_total{module="profiles"} 3' in metrics.payload()
