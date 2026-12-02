"""Pre-deal roster state machine and explicit consent boundaries."""

import pytest
from sameplace.activities.predeal import PredealSeats


def prepared():
    p = PredealSeats(clock=lambda: 10)
    p.sync({"a", "b", "c"})
    return p


def test_unanimous_swap_keeps_dealer_identity_and_fences_start():
    p = prepared()
    p.offer("a", "c", p.revision)
    old = p.revision
    with pytest.raises(ValueError, match="VOTE_PENDING"):
        p.guard_start(["a", "b", "c"], 2)
    p.vote("b", True, old)
    with pytest.raises(ValueError, match="STALE_VERSION"):
        p.vote("c", True, old)
    assert p.order == ["a", "b", "c"]
    p.vote("c", True, p.revision)
    assert p.order == ["c", "b", "a"] and p.dealer == 0
    p.guard_start(["c", "b", "a"], 0)
    with pytest.raises(ValueError, match="STALE_VERSION"):
        p.guard_start(["a", "b", "c"], 2)
    p.select({"a", "b", "c"}, ["a", "b", "c"], p.revision)
    assert p.order == ["c", "b", "a"]


def test_reject_cancel_and_departure_never_change_seats():
    p = prepared()
    p.offer("a", "b", p.revision)
    p.vote("c", False, p.revision)
    assert p.proposal is None and p.order == ["a", "b", "c"]
    p.offer("a", "b", p.revision)
    p.vote("a", False, p.revision)
    assert p.proposal is None
    p.offer("a", "b", p.revision)
    p.sync({"a", "b"})
    assert p.proposal is None and p.order == []
    p.sync({"a", "b", "c"})
    assert p.order == ["a", "b", "c"]


def test_extra_guests_do_not_vote_and_expiry_is_revision_fenced():
    now = [0]
    p = PredealSeats(clock=lambda: now[0])
    joined = {"a", "b", "c", "d"}
    p.sync(joined)
    p.select(joined, ["c", "b", "a"], p.revision)
    p.offer("a", "b", p.revision)
    with pytest.raises(ValueError):
        p.vote("d", True, p.revision)
    with pytest.raises(ValueError, match="VOTE_PENDING"):
        p.select(joined, ["a", "b", "d"], p.revision)
    previous = p.revision
    now[0] = 121
    p.sync(joined)
    assert p.proposal is None
    with pytest.raises(ValueError, match="STALE_VERSION"):
        p.vote("c", True, previous)
    p.guard_start(["a", "b", "c"], 2)


def test_invalid_roster_and_dealer_are_rejected():
    p = prepared()
    with pytest.raises(ValueError, match="INVALID_ROSTER"):
        p.select({"a", "b", "c"}, ["a", "a", "c"], p.revision)
    with pytest.raises(ValueError):
        p.offer("a", "a", p.revision)
    with pytest.raises(ValueError):
        p.configure_dealer(True)
    p.configure_dealer(0)
    assert p.dealer == 0
