"""Opt-in local emulator: actual ActivityHost and FirestoreStore, synthetic project only."""

import os
import re
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost, MeetingProof
from sameplace.games.oligarch.domain import economy
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch_activity import codec
from sameplace.rooms import store
from sameplace.rooms.service import RoomError
from sameplace.rooms.storage_metrics import StorageMetrics

from test_oligarch_host_archive import offer, position
from test_oligarch_host_recovery import OligarchWorld
from test_oligarch_host_retirement import child, page

pytestmark = pytest.mark.skipif(
    os.environ.get("SAMEPLACE_FIRESTORE_EMULATOR") != "1",
    reason="Local emulator opt-in required",
)


class ProviderWorld(OligarchWorld):
    """Reuse the existing deterministic position and host commands, not a new engine."""

    def __init__(self, source, database, transactional):
        self.edition = source.edition
        self.module = source.module
        self.registry = source.registry
        self.clock = source.clock
        self.denied = set()
        self.room_ids = {
            slug: source.store.records["slug_" + slug]["id"] for slug in ("friday", "sunday")
        }
        self.store = store.FirestoreStore(database, transactional)

        def seed(unit):
            for key, record in source.store.records.items():
                unit.set(key, record)

        self.store.run(seed)
        self.host = ActivityHost(
            self.store,
            self.registry,
            self.access,
            now=lambda: self.clock,
            process_id=source.host.process_id,
        )

    def proof(
        self, uid, slug="friday", *, people=("alice", "bob", "carol", "dave"), connection=None
    ):
        return MeetingProof(
            self.room_ids[slug],
            "meeting_" + slug,
            self.host.process_id,
            tuple((person, (person + "_one", person + "_two")) for person in people),
            connection or uid + "_one",
        )

    def record(self, aid):
        return self.store.run(lambda unit: unit.get("activity_" + aid))

    def snapshot(self, aid):
        return self.store.run(
            lambda unit: p.read_state(
                unit, p.activity(unit, self.room_ids["friday"], aid), self.module
            )
        )

    def documents(self, aid):
        keys = ("activity_" + aid, "activity_state_" + aid, f"activity_notebook_{aid}_0")
        return self.store.run(lambda unit: tuple(unit.get(key) for key in keys))


@pytest.fixture
def provider(monkeypatch):
    address = os.environ.get("FIRESTORE_EMULATOR_HOST", "")
    matched = re.fullmatch(r"(?:127\.0\.0\.1|localhost):([0-9]{1,5})", address)
    assert matched and 1 <= int(matched[1]) <= 65535, "Local emulator only"
    # No credential discovery, no production project, no external endpoint.
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    db = firestore.Client(
        project="demo-oligarch-" + uuid4().hex[:12], credentials=AnonymousCredentials()
    )
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    archive_reads = []
    original = store.BufferedUnit

    class TracedUnit(original):
        def get(self, key):
            if (
                key.startswith("activity_notebook_")
                and key not in self.cache
                and key not in self.writes
            ):
                archive_reads.append(key)
            return super().get(key)

    monkeypatch.setattr(store, "BufferedUnit", TracedUnit)
    try:
        memory, aid = position()
        world = ProviderWorld(memory, db, firestore.transactional)
        yield world, aid, metrics, archive_reads
    finally:
        # Only this test's randomly generated demo project and known collection.
        try:
            for doc in db.collection("sameplace_room_core_v1").stream(timeout=10):
                doc.reference.delete(timeout=5)
        finally:
            db.close()


def metric(metrics, name, operation="activity_host"):
    prefix = f'sameplace_firestore_{name}_total{{module="{operation}"}} '
    return int(
        next(
            (
                line[len(prefix) :]
                for line in metrics.payload().decode().splitlines()
                if line.startswith(prefix)
            ),
            "0",
        )
    )


def race(world, aid, commands):
    barrier = Barrier(2)

    def send(command):
        barrier.wait(timeout=10)
        try:
            return world.move(aid, "bob", command)
        except RoomError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        return list(pool.map(send, commands))


def assert_single_archive(world, aid, previous_revision):
    record, state_doc, archive = world.documents(aid)
    assert record["revision"] == previous_revision + 1 == state_doc["revision"]
    assert record["notebook_archived"] == 32
    assert archive["offset"] == 0 and archive["size"] == 32
    rows = p.JSON_OBJECT.validate_json(archive["rows_json"], strict=True)["rows"]
    ledger = world.timed(aid).game.economy
    assert ledger.count == 48 and ledger.archived == 32
    assert ledger.journal[-1].kind == "trade"
    assert reconcile(
        world.edition, ledger, [economy.Page(0, tuple(codec.decode_entry(r) for r in rows))]
    )


def test_emulator_concurrent_duplicate_receipt_and_atomic_archive(provider):
    world, aid, metrics, archive_reads = provider
    command = offer(world, aid)
    revision = world.record(aid)["revision"]
    before = metric(metrics, "document_writes")
    first, second = race(world, aid, (command, command))
    assert isinstance(first, dict) and first == second
    assert metric(metrics, "document_writes") - before == 3
    assert_single_archive(world, aid, revision)
    saved = world.documents(aid)
    archive_reads.clear()
    before = metric(metrics, "document_writes")
    assert world.move(aid, "bob", command) == first
    assert metric(metrics, "document_writes") == before
    assert not archive_reads
    assert world.documents(aid) == saved
    print("Duplicate command: three committed writes; replay: zero writes and archive reads")


def test_emulator_distinct_commands_with_same_revision_conflict(provider):
    world, aid, metrics, _ = provider
    command = offer(world, aid)
    revision = world.record(aid)["revision"]
    other = command.model_copy(update={"request_id": uuid4().hex})
    before = metric(metrics, "document_writes")
    results = race(world, aid, (command, other))
    assert sum(isinstance(value, dict) for value in results) == 1
    assert "STALE_VERSION" in results
    assert metric(metrics, "document_writes") - before == 3
    assert_single_archive(world, aid, revision)


def test_emulator_staged_failure_leaves_no_archive_or_receipt(provider, monkeypatch):
    world, aid, metrics, _ = provider
    command = offer(world, aid)
    before = world.documents(aid)
    revision = world.record(aid)["revision"]
    writes = metric(metrics, "document_writes")
    failures = metric(metrics, "transaction_failures")
    original = p.write_state

    def fail(unit, record, module, state):
        assert f"activity_notebook_{aid}_0" in unit.writes
        original(unit, record, module, state)
        raise RuntimeError("injected failure after staging")

    with monkeypatch.context() as patch:
        patch.setattr(p, "write_state", fail)
        with pytest.raises(RuntimeError, match="injected failure"):
            world.move(aid, "bob", command)
    assert world.documents(aid) == before and before[2] is None
    assert metric(metrics, "document_writes") == writes
    assert metric(metrics, "transaction_failures") == failures + 1
    world.move(aid, "bob", command)
    assert_single_archive(world, aid, revision)


def test_emulator_history_reads_and_restart_preserve_ledger(provider):
    world, aid, metrics, archive_reads = provider
    # 33 new transfers: 80 records and two persisted pages, with 16 live entries.
    for index in range(33):
        sender, recipient, acceptor = (
            ("alice", "seat_2", "bob") if index % 2 == 0 else ("bob", "seat_1", "alice")
        )
        command = offer(world, aid, sender, recipient)
        archive_reads.clear()
        world.move(aid, acceptor, command)
        assert len(archive_reads) <= 1
    ledger = world.timed(aid).game.economy
    assert ledger.count == 80 and ledger.archived == 64
    child_id, people = child(world, aid)
    archive_reads.clear()
    writes = metric(metrics, "document_writes", "game_projection")
    world.view(aid, "alice")
    assert not archive_reads
    for offset, expected in ((28, 2), (60, 1), (72, 0)):
        archive_reads.clear()
        view = page(world, aid, "alice", child_id, people, offset).view["notebook_page"]
        assert [row["id"] for row in view["rows"]] == list(range(offset + 1, offset + 9))
        assert len(archive_reads) == expected
    assert metric(metrics, "document_writes", "game_projection") == writes
    pages = []
    for offset in (0, 32):
        doc = world.store.run(lambda unit: unit.get(f"activity_notebook_{aid}_{offset}"))
        rows = p.JSON_OBJECT.validate_json(doc["rows_json"], strict=True)["rows"]
        pages.append(economy.Page(offset, tuple(codec.decode_entry(row) for row in rows)))
    assert reconcile(world.edition, ledger, pages)
    world.clock += 3_600_000
    world.restart()
    assert world.host.reconcile(world.actor("alice"), "friday", world.proof("alice")) == aid
    world.ready(aid)
    world.intent(aid, "alice", "resume")
    assert world.timed(aid).game.economy == ledger
    assert reconcile(world.edition, world.timed(aid).game.economy, pages)
    print("Archive reads: crossing two pages=2, crossing live tail=1, live-only=0")
