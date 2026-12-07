"""Opt-in local emulator attribution check; no live Firebase project or credentials."""

import os
import re
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sameplace.rooms import store
from sameplace.rooms.storage_metrics import StorageMetrics
from test_game_storage_metrics import count


@pytest.mark.skipif(
    os.environ.get("SAMEPLACE_FIRESTORE_EMULATOR") != "1", reason="Local emulator opt-in required"
)
def test_emulator_game_attribution_does_not_double_count_retries_or_commits(monkeypatch):
    host = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    assert re.fullmatch(r"(?:localhost|127\.0\.0\.1):[0-9]+", host), "Local emulator only"
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    db = firestore.Client(
        project="demo-sameplace-firestore-efficiency", credentials=AnonymousCredentials()
    )
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    adapter = store.FirestoreStore(db, firestore.transactional)
    key = "game_metrics_test_" + uuid4().hex
    ref = db.collection("sameplace_room_core_v1").document(key)
    try:
        adapter.run(lambda unit: unit.set(key, {"count": 0}))

        def increment(_):
            def operation(unit):
                store.attribute_game(unit, "domino", "command")
                record = unit.get(key)
                assert unit.get(key) == record
                record["count"] += 1
                unit.set(key, record)

            adapter.run(operation)

        with ThreadPoolExecutor(max_workers=4) as executor:
            list(executor.map(increment, range(12)))

        def projection(unit):
            store.attribute_game(unit, "domino", "projection")
            return unit.get(key)["count"]

        assert adapter.run(projection) == 12
        assert count(metrics, "document_writes_total") == 12
        assert count(metrics, "transactions_committed_total") == 12
        assert count(metrics, "document_reads_total") >= 12
        assert count(metrics, "document_reads_total") == count(
            metrics, "transaction_attempts_total"
        )
        assert count(metrics, "document_reads_total", scope="projection") == 1
        assert count(metrics, "document_writes_total", scope="projection") == 0
        assert count(metrics, "document_reads_total", "preferans") == 0
        raw = metrics.payload().decode()
        assert 'sameplace_firestore_document_writes_total{module="other"} 13' in raw
    finally:
        ref.delete()
        db.close()
