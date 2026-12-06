"""Deterministic concurrent batches and scoped in-flight reads."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event, Lock
from time import monotonic, sleep

import pytest
from sameplace.activities import singleflight
from sameplace.activities.singleflight import InflightReads, ProjectionBatcher


def wait_until(predicate, timeout=3):
    until = monotonic() + timeout
    while not predicate():
        assert monotonic() < until, "Timed out waiting for concurrent fixture"
        sleep(0.001)


def test_six_recipients_one_batch_distinct_packets(monkeypatch):
    waiting = Event()
    release = Event()
    seen = []
    batcher = ProjectionBatcher()

    def collect(_):
        waiting.set()
        assert release.wait(3)

    monkeypatch.setattr(singleflight, "sleep", collect)

    def load(requests):
        seen.append(tuple(requests))
        return [{"recipient": uid, "private": f"hand-{uid}"} for uid in requests]

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(batcher.submit, ("room", 1), 0, load)]
        assert waiting.wait(3)
        futures.extend(pool.submit(batcher.submit, ("room", 1), i, load) for i in range(1, 6))
        wait_until(lambda: len(batcher._pending.get(("room", 1), [])) == 6)
        release.set()
        results = [future.result(timeout=3) for future in futures]
    assert len(seen) == 1
    assert results == [{"recipient": i, "private": f"hand-{i}"} for i in range(6)]
    assert not batcher._pending


def test_separate_scope_and_no_completed_response_cache():
    batcher = ProjectionBatcher(window=0)
    calls = []

    def load(values):
        calls.append(values)
        return values

    assert batcher.submit(("a", 1), "one", load) == "one"
    assert batcher.submit(("a", 1), "two", load) == "two"
    assert batcher.submit(("b", 1), "three", load) == "three"
    assert calls == [["one"], ["two"], ["three"]]


def test_failed_batch_does_not_leave_pending_or_poison_new_revision():
    batcher = ProjectionBatcher(window=0)

    def fail(_):
        raise RuntimeError("provider failed")

    with pytest.raises(RuntimeError, match="provider failed"):
        batcher.submit("key", 1, fail)
    assert batcher.submit("key", 2, lambda requests: requests) == 2
    assert not batcher._pending


def test_individual_denial_is_not_delivered_as_data():
    batcher = ProjectionBatcher(window=0)
    with pytest.raises(ValueError, match="denied"):
        batcher.submit("key", 1, lambda _: [ValueError("denied")])


def test_profile_flight_does_not_retain_or_share_mutable_values():
    flight = InflightReads()
    entered, release = Event(), Event()
    calls = []
    lock = Lock()

    def load():
        with lock:
            calls.append(1)
        entered.set()
        assert release.wait(3)
        return {"profile": ["name"]}

    # Observe that the follower has joined before releasing the provider call.
    from sameplace.rooms.storage_metrics import storage_metrics

    before = storage_metrics._values.get(("profiles", "profile_coalesced"), 0)
    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(flight.get, ("uid-a",), load)
        assert entered.wait(3)
        b = pool.submit(flight.get, ("uid-a",), load)
        wait_until(
            lambda: storage_metrics._values.get(("profiles", "profile_coalesced"), 0) > before
        )
        release.set()
        first, second = a.result(timeout=3), b.result(timeout=3)
    first["profile"].append("mutation")
    assert second == {"profile": ["name"]}
    assert len(calls) == 1
    assert flight.get(("uid-a",), lambda: {"profile": ["new"]}) == {"profile": ["new"]}
    assert flight.get(("uid-b",), lambda: {"profile": ["other"]}) == {"profile": ["other"]}
