"""Local harness fixture contracts; no browser, external service or deployment."""

import pytest
from multiplayer.server import LocalDatabase
from sameplace.rooms.store import FirestoreStore


def store_for(database):
    return FirestoreStore(database, lambda operation: lambda tx: database.commit(tx, operation))


def test_harness_synthetic_checkpoint_survives_process_reconstruction(tmp_path):
    checkpoint = tmp_path / "synthetic-store.json"
    first = LocalDatabase(checkpoint)
    store_for(first).run(lambda unit: unit.set("example", {"value": 1}))
    second = LocalDatabase(checkpoint)
    assert store_for(second).run(lambda unit: unit.get("example")) == {"value": 1}
    assert first.writes == 1
    assert second.writes == 0


def test_harness_failed_transaction_does_not_modify_checkpoint(tmp_path):
    checkpoint = tmp_path / "synthetic-store.json"
    database = LocalDatabase(checkpoint)
    store = store_for(database)
    store.run(lambda unit: unit.set("example", {"value": 1}))
    original = checkpoint.read_bytes()

    def fail(unit):
        unit.set("example", {"value": 2})
        raise RuntimeError("fixture rollback")

    with pytest.raises(RuntimeError, match="fixture rollback"):
        store.run(fail)
    assert checkpoint.read_bytes() == original
    assert store.run(lambda unit: unit.get("example")) == {"value": 1}
