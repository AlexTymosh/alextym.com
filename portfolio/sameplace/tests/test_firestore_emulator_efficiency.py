"""Optional integration with the local Firestore emulator, never a real project."""

import os
import re
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sameplace.rooms.store import FirestoreStore


@pytest.mark.skipif(
    os.environ.get("SAMEPLACE_FIRESTORE_EMULATOR") != "1", reason="Local emulator opt-in required"
)
def test_real_emulator_transactions_do_not_lose_concurrent_updates():
    host = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    assert re.fullmatch(r"(?:localhost|127\.0\.0\.1):[0-9]+", host), "Local emulator only"
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    db = firestore.Client(
        project="demo-sameplace-firestore-efficiency", credentials=AnonymousCredentials()
    )
    store = FirestoreStore(db, firestore.transactional)
    key = "efficiency_test_" + uuid4().hex
    ref = db.collection("sameplace_room_core_v1").document(key)
    try:
        store.run(lambda unit: unit.set(key, {"count": 0}))

        def increment(_):
            def operation(unit):
                record = unit.get(key)
                record["count"] += 1
                unit.set(key, record)

            store.run(operation)

        with ThreadPoolExecutor(max_workers=4) as executor:
            list(executor.map(increment, range(12)))
        assert store.run(lambda unit: unit.get(key))["count"] == 12
    finally:
        ref.delete()
        db.close()
