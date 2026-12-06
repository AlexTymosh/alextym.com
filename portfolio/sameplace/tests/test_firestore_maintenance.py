"""Existing real host fixture: one UoW for recovery/status/deadline."""

from sameplace.activities import persistence as p
from test_activity_runtime import build, prepare, proof
from test_firestore_live_views import CountingStore


def test_idle_maintenance_reads_once_then_skips_until_revision_changes():
    w, hub, runtime, host = build()
    count = CountingStore(w.store)
    host.store = count
    runtime.maintain(lambda: host, w.actor("alice"), "friday", hub.connection("alice"))
    assert count.transactions == 1
    assert count.reads > 0
    for _ in range(100):
        runtime.maintain(lambda: host, w.actor("alice"), "friday", hub.connection("alice"))
    assert count.transactions == 1


def test_deadline_is_organizer_owned_and_atomic():
    w, hub, runtime, host = build()
    aid = prepare(w, hub, runtime, host)
    count = CountingStore(w.store)
    host.store = count
    w.clock += 10001
    changed, state = host.maintain_activity(
        w.actor("bob"), "friday", proof(runtime, hub, "bob"), spaces=False
    )
    assert not changed and state[2] == "running"
    changed, state = host.maintain_activity(
        w.actor("alice"), "friday", proof(runtime, hub, "alice"), spaces=False
    )
    assert changed and state is None
    assert count.transactions == 2
    assert w.record(aid)["lifecycle"] == "paused"
    assert w.store.records[p.lock_key("alice")]["activity_id"] is None
