"""Opt-in Captains ASGI lifecycle on the actual local Firestore adapter."""

import os
import re
from collections.abc import Mapping
from uuid import uuid4

import pytest
from sameplace.rooms.store import FirestoreStore

from test_captains_multiplayer_acceptance import exercise_full_roster

pytestmark = pytest.mark.skipif(
    os.getenv("SAMEPLACE_FIRESTORE_EMULATOR") != "1",
    reason="Local Firestore emulator opt-in required",
)


class ProviderRecords(Mapping):
    """Read-only assertion access; never a cache or runtime storage path."""

    def __init__(self, collection):
        self.collection = collection

    def __getitem__(self, key):
        snapshot = self.collection.document(key).get(timeout=10)
        if not snapshot.exists:
            raise KeyError(key)
        return snapshot.to_dict()

    def __iter__(self):
        return iter([snapshot.id for snapshot in self.collection.stream(timeout=15)])

    def __len__(self):
        return sum(1 for _ in self)


@pytest.mark.parametrize("human_count,bots", [(6, ["Normal", "Hard"]), (8, [])])
def test_captains_lifecycle_on_firestore(monkeypatch, human_count, bots):
    host = os.getenv("FIRESTORE_EMULATOR_HOST", "")
    matched = re.fullmatch(r"(?:127\.0\.0\.1|localhost):([0-9]{1,5})", host)
    assert matched and 1 <= int(matched[1]) <= 65535, "Local emulator only"
    assert not os.getenv("RENDER") and not os.getenv("VERCEL"), "Local execution only"

    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    project = "demo-captains-" + uuid4().hex[:12]
    db = firestore.Client(project=project, credentials=AnonymousCredentials())
    collection = db.collection("sameplace_room_core_v1")
    store = FirestoreStore(db, firestore.transactional)
    store.records = ProviderRecords(collection)

    def provider(seed):
        def write(unit):
            for key, record in seed.items():
                unit.set(key, record)

        store.run(write)
        return store

    try:
        exercise_full_roster(monkeypatch, human_count, bots, provider=provider)
    finally:
        # The randomly generated demo project belongs only to this test.
        try:
            for snapshot in collection.stream(timeout=15):
                snapshot.reference.delete(timeout=10)
        finally:
            db.close()
