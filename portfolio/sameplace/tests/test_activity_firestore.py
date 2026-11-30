"""Opt-in integration gate: local emulator only, unique synthetic project, no credentials."""

import os
import re
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost, MeetingProof
from sameplace.activities.session_models import SessionIntent
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import FirestoreStore

from test_activity_host import World


@pytest.fixture
def emulator_world():
    address = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    if not re.fullmatch(r"(?:127\.0\.0\.1|localhost):[0-9]{1,5}", address):
        pytest.skip("Local FIRESTORE_EMULATOR_HOST required; never use production")
    firestore = pytest.importorskip("google.cloud.firestore")
    from google.auth.credentials import AnonymousCredentials

    # A random synthetic project keeps every run isolated from all other data.
    db = firestore.Client(
        project="demo-sp06-" + uuid4().hex[:12], credentials=AnonymousCredentials()
    )
    world = World()
    store = FirestoreStore(db, firestore.transactional)

    def seed(unit):
        for key, record in world.store.records.items():
            unit.set(key, record)

    store.run(seed)
    host = ActivityHost(
        store, world.registry, world.access, now=lambda: world.clock, process_id="emulator_process"
    )
    yield world, store, host
    db.close()


def test_emulator_concurrent_create_and_cross_room_seat_lock(emulator_world):
    world, store, host = emulator_world

    def proof(uid, slug):
        return MeetingProof(
            world.store.records["slug_" + slug]["id"],
            "meeting_" + slug,
            host.process_id,
            (("alice", ("alice_one",)), ("bob", ("bob_one",))),
            uid + "_one",
        )

    def create(slug):
        try:
            return host.create(
                world.actor("alice"), slug, world.create_request(), proof("alice", slug)
            )["activity_id"]
        except RoomError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(create, ("friday", "friday")))
    assert results.count("ACTIVITY_SLOT_OCCUPIED") == 1
    first = next(r for r in results if r != "ACTIVITY_SLOT_OCCUPIED")
    second = create("sunday")

    def intent(aid, slug, uid, action):
        record = store.run(lambda unit: unit.get("activity_" + aid))
        command = SessionIntent(
            request_id=uuid4().hex,
            activity_id=aid,
            expected_revision=record["revision"],
            action=action,
        )
        return host.lifecycle(world.actor(uid), slug, command, proof(uid, slug))

    for aid, slug in ((first, "friday"), (second, "sunday")):
        for uid in ("alice", "bob"):
            intent(aid, slug, uid, "ready")
    intent(first, "friday", "alice", "start")
    with pytest.raises(RoomError, match="ACTIVE_SEAT_OCCUPIED"):
        intent(second, "sunday", "alice", "start")
    assert store.run(lambda unit: unit.get(p.lock_key("alice")))["activity_id"] == first
    assert store.run(lambda unit: unit.get("activity_" + second))["lifecycle"] == "ready"
