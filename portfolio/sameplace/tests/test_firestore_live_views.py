"""Real ActivityHost/RoomStore regression tests using the existing SDK fixtures."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from threading import Barrier

import pytest
from sameplace.activities import persistence as p
from sameplace.activities.state_cache import ProjectionStateCache
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import BufferedUnit
from test_sp075_atomic_start import setup


class CountingStore:
    def __init__(self, underlying):
        self.underlying = underlying
        self.records = underlying.records
        self.reads = 0
        self.transactions = 0

    def run(self, operation):
        with self.underlying.lock:
            self.transactions += 1

            def read(key):
                self.reads += 1
                return self.records.get(key)

            unit = BufferedUnit(read)
            result = operation(unit)
            self.records.update(unit.writes)
            return deepcopy(result)


def started():
    w, actor, command, proof = setup()
    aid = w.host.create(actor, "friday", command, proof, start=True)["activity_id"]
    alice = replace(proof, scope_activity=aid)
    bob = replace(alice, connection="bob_one")
    requests = [(actor, "friday", aid, alice), (w.actor("bob"), "friday", aid, bob)]
    count = CountingStore(w.store)
    w.host.store = count
    cache = ProjectionStateCache(w.host.process_id)
    return w, aid, requests, count, cache


def test_batch_matches_individual_views_reduces_reads_and_keeps_hands_private():
    w, _, requests, count, cache = started()
    expected = [w.host.view(*request, live_packet=True) for request in requests]
    baseline = count.reads
    count.reads = 0
    actual = w.host.live_views(requests, cache)
    assert actual == expected
    assert count.reads < baseline
    a, b = [packet["view"]["view"] for packet in actual]
    assert a["private"] != b["private"]
    assert a["private"] not in str(b)
    assert b["private"] not in str(a)
    first_batch = count.reads
    count.reads = 0
    assert w.host.live_views(requests, cache) == expected
    assert count.reads < first_batch  # state document reused, ACL reads remain


def test_denial_is_per_recipient_and_cache_does_not_bypass_revocation():
    w, aid, requests, _, cache = started()
    w.host.live_views(requests, cache)
    wrong_scope = replace(requests[1][3], scope_members=("alice",))
    result = w.host.live_views([requests[0], (w.actor("bob"), "friday", aid, wrong_scope)], cache)
    assert isinstance(result[0], dict)
    assert isinstance(result[1], RoomError)
    w.denied.add("bob")
    denied = w.host.live_views(requests, cache)
    assert all(isinstance(value, RoomError) for value in denied)


def test_committed_move_changes_state_revision_without_changing_private_owner():
    w, aid, requests, _, cache = started()
    previous = w.host.live_views(requests, cache)
    w.move(aid, "alice", proof=requests[0][3])
    current = w.host.live_views(requests, cache)
    assert current[0]["view"]["revision"] > previous[0]["view"]["revision"]
    assert current[0]["view"]["view"]["score"] == 1
    assert current[1]["view"]["view"]["private"] == previous[1]["view"]["view"]["private"]


def test_process_fence_is_read_even_with_warm_state_cache():
    w, _, requests, _, cache = started()
    w.host.enforce_epoch = True
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": w.host.process_id}
    assert isinstance(w.host.live_views(requests, cache)[0], dict)
    w.store.records[p.RUNTIME_GENERATION_KEY] = {"process_id": "replacement"}
    denied = w.host.live_views(requests, cache)
    assert all(
        isinstance(value, RoomError) and value.code == "ACTIVITY_RUNTIME_FENCED" for value in denied
    )


def test_failed_transaction_clears_cache_and_returns_no_packet():
    w, _, requests, count, cache = started()
    assert isinstance(w.host.live_views(requests, cache)[0], dict)

    class FailedAfterRead:
        def run(self, operation):
            count.run(operation)
            raise OSError("simulated failed transaction")

    w.host.store = FailedAfterRead()
    with pytest.raises(OSError):
        w.host.live_views(requests, cache)
    assert cache.size() == (0, 0)


def test_parallel_same_revision_commands_commit_only_once_and_replay_receipt():
    w, aid, requests, _, cache = started()
    first = w.move_request(aid, "alice")
    second = w.move_request(aid, "alice")
    barrier = Barrier(2)

    def move(command):
        barrier.wait(timeout=3)
        try:
            return w.move(aid, "alice", command, proof=requests[0][3])
        except RoomError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(move, (first, second)))
    assert results.count("STALE_VERSION") == 1
    winner = first if isinstance(results[0], dict) else second
    receipt = next(result for result in results if isinstance(result, dict))
    assert w.move(aid, "alice", winner, proof=requests[0][3]) == receipt
    assert w.host.live_views(requests, cache)[0]["view"]["view"]["score"] == 1
