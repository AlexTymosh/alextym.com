"""SP-UX2-A: real host/store ports with synthetic identities; no production writes."""

from copy import deepcopy
from dataclasses import replace

import pytest
from google.api_core.exceptions import Aborted
from sameplace.activities import persistence as p
from sameplace.rooms import child_rooms, store
from sameplace.rooms.service import RoomError
from sameplace.rooms.storage_metrics import StorageMetrics
from test_activity_host import World
from test_firestore_metrics import FakeDatabase


def test_aborted_activity_transaction_retries_once(monkeypatch):
    db = FakeDatabase()
    metrics = StorageMetrics()
    monkeypatch.setattr(store, "storage_metrics", metrics)
    monkeypatch.setattr(store, "sleep", lambda _: None)
    calls = []

    def transactional(callback):
        def run(tx):
            result = callback(tx)
            calls.append(tx)
            if len(calls) == 1:
                raise Aborted("synthetic conflict")
            db.records.update(tx.pending)
            return result

        return run

    def operation(unit):
        unit.set("a", {"value": unit.get("a")["value"] + 1})
        return "ok"

    operation.__qualname__ = "ActivityHost.command.<locals>.execute"
    assert store.FirestoreStore(db, transactional).run(operation) == "ok"
    assert db.records["a"] == {"value": 2}
    assert len(calls) == 2
    assert (
        'sameplace_firestore_transaction_retries_total{module="activity_host"} 1'
        in metrics.payload().decode()
    )


@pytest.mark.parametrize(
    "category,error,expected",
    [
        ("ActivityHost.command", Aborted, 2),
        ("ActivityHost.command", OSError, 1),
        ("RoomService.update", Aborted, 1),
    ],
)
def test_retry_is_bounded_and_never_replays_ambiguous_failure(
    monkeypatch, category, error, expected
):
    db = FakeDatabase()
    monkeypatch.setattr(store, "storage_metrics", StorageMetrics())
    monkeypatch.setattr(store, "sleep", lambda _: None)
    calls = []

    def transactional(callback):
        def run(tx):
            callback(tx)
            calls.append(tx)
            raise error("synthetic failure")

        return run

    def operation(unit):
        unit.set("a", {"value": 99})

    operation.__qualname__ = category + ".<locals>.execute"
    with pytest.raises(error):
        store.FirestoreStore(db, transactional).run(operation)
    assert len(calls) == expected
    assert db.records["a"] == {"value": 1}


def scoped_game():
    w = World()
    aid = w.start()
    record = w.record(aid)
    child_id = "c" * 32
    w.store.run(
        lambda unit: child_rooms.create(
            unit,
            record["room_id"],
            child_id,
            record["module"],
            p.public_id("alice"),
            [p.public_id(uid) for uid in ("alice", "bob", "carol")],
            True,
            activity_id=aid,
        )
    )
    return (
        w,
        aid,
        replace(
            w.proof("alice"),
            connection="alice_new",
            scope_id=child_id,
            scope_activity=aid,
            scope_members=("alice", "bob", "carol"),
            connections=(
                ("alice", ("alice_new",)),
                ("bob", ("bob_one",)),
                ("carol", ("carol_one",)),
            ),
        ),
    )


def restore(w, proof, confirm=lambda: True):
    def operation(unit):
        room = w.host.rooms.authorized_room(unit, "friday", w.actor("alice"))
        return w.host._restore_orphaned_links(unit, room, w.actor("alice"), proof, confirm)

    return w.store.run(operation)


def test_scoped_dead_link_restores_actions_and_fences_old_generation():
    w, aid, proof = scoped_game()
    previous = deepcopy(w.record(aid))
    old_command = w.move_request(aid, "alice")
    state = deepcopy(w.store.records["activity_state_" + aid])
    assert not w.host.view(w.actor("alice"), "friday", aid, proof).actions
    changed, _ = w.host.maintain_activity(
        w.actor("alice"), "friday", proof, spaces=True, confirm_presence=lambda: True
    )
    assert changed
    record = w.record(aid)
    seat = record["seats"][0]
    assert seat["connection"] == "alice_new"
    assert seat["generation"] == previous["seats"][0]["generation"] + 1
    assert record["revision"] == previous["revision"] + 1
    assert record["deadline_ms"] == previous["deadline_ms"]
    assert w.store.records["activity_state_" + aid] == state
    assert w.store.records[p.lock_key("alice")] == p.lock_value(record, seat)
    assert w.host.view(w.actor("alice"), "friday", aid, proof).actions
    assert not restore(w, proof)
    with pytest.raises(RoomError, match="CONTROLLER_STALE"):
        w.host.command(w.actor("alice"), "friday", old_command, proof)
    command = old_command.model_copy(
        update={
            "expected_revision": record["revision"],
            "controller_generation": seat["generation"],
        }
    )
    first = w.host.command(w.actor("alice"), "friday", command, proof)
    assert w.host.command(w.actor("alice"), "friday", command, proof) == first
    assert w.record(aid)["revision"] == record["revision"] + 1


@pytest.mark.parametrize(
    "links,confirmed",
    [
        (("alice_one", "alice_new"), True),
        (("alice_new", "alice_another"), True),
        (("alice_new",), False),
    ],
)
def test_no_takeover_of_live_tab_or_stale_proof(links, confirmed):
    w, aid, proof = scoped_game()
    proof = replace(proof, connections=(("alice", links), *proof.connections[1:]))
    before = deepcopy(w.store.records)
    assert not restore(w, proof, lambda: confirmed)
    assert w.store.records == before
