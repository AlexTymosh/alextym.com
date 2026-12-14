"""Modern variable-size seating; legacy Preferans remains unchanged."""

import pytest
from sameplace.activities.predeal import PredealSeats


@pytest.mark.parametrize("count", range(2, 7))
def test_modern_seating_requires_unanimity_and_preserves_order(count):
    ids = [str(i) for i in range(count)]
    p = PredealSeats()
    p.sync_selected(ids, count)
    p.offer(ids[0], ids[-1], p.revision)
    with pytest.raises(ValueError):
        p.vote("spectator", True, p.revision)
    for uid in ids[1:]:
        p.vote(uid, True, p.revision)
    expected = [ids[-1], *ids[1:-1], ids[0]]
    assert p.order == expected
    p.sync_selected(ids, count)
    assert p.order == expected
    assert p.proposal is None


def test_roster_change_revokes_pending_swap():
    p = PredealSeats()
    p.sync_selected(["a", "b", "c"], 3)
    p.offer("a", "b", p.revision)
    old = p.revision
    p.sync_selected(["a", "b"], 3)
    assert p.order == [] and p.proposal is None
    with pytest.raises(ValueError, match="STALE_VERSION"):
        p.vote("b", True, old)
    p.sync_selected(["a", "a"], 2)
    assert p.order == []


def test_declined_and_expired_swaps_do_not_move_seats():
    now = [0]
    p = PredealSeats(clock=lambda: now[0])
    p.sync_selected(["a", "b", "c", "d"], 4)
    p.offer("a", "b", p.revision)
    p.vote("b", False, p.revision)
    assert p.order == ["a", "b", "c", "d"]
    p.offer("a", "d", p.revision)
    now[0] = 121
    p.sync_selected(["a", "b", "c", "d"], 4)
    assert p.proposal is None and p.order == ["a", "b", "c", "d"]


def test_legacy_three_seats_preserve_dealer():
    p = PredealSeats()
    p.sync({"a", "b", "c"})
    p.offer("a", "c", p.revision)
    p.vote("b", True, p.revision)
    p.vote("c", True, p.revision)
    p.guard_start(["c", "b", "a"], 0)
