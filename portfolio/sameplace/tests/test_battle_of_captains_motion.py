"""BOC01 checkpoint 2: real contours, motion chronology and state invariants."""

from copy import deepcopy
from random import Random

import pytest
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.geometry import LAND, NEUTRAL, UNIT, Arena
from sameplace.games.battle_of_captains.maps import tropical


def cell(x, y):
    return y * 12 + x


def arena(*bases):
    return Arena(12, 12, frozenset(), tuple(frozenset({cell(*base)}) for base in bases))


def make(*bases, **rules):
    return game.create(
        arena(*bases), game.Rules(early_percent=None, **rules), (None,) * len(bases), 0
    )


def rectangle(x, y, side):
    """Cardinal perimeter, starting and ending at its top-left cell."""
    return (
        [cell(x, y)]
        + [cell(x + i, y) for i in range(1, side + 1)]
        + [cell(x + side, y + i) for i in range(1, side + 1)]
        + [cell(x + side - i, y + side) for i in range(1, side + 1)]
        + [cell(x, y + side - i) for i in range(1, side + 1)]
    )


def nested_contours():
    match = make((2, 2), (4, 4))
    entries = []
    for seat, route in enumerate((rectangle(2, 2, 6), rectangle(4, 4, 2))):
        for old, new in zip(route[:-2], route[1:-1]):
            game.resolve_entries(match, [(seat, old, new)])
        match.boats[seat].position = match.arena.center(route[-2])
        entries.append((seat, route[-2], route[-1]))
    return match, entries


def test_real_overlapping_claims_same_time_no_order_bias():
    match, entries = nested_contours()
    other = deepcopy(match)
    game.resolve_entries(match, entries)
    game.resolve_entries(other, list(reversed(entries)))
    assert match == other
    assert match.owners[cell(5, 5)] == NEUTRAL  # both claimed this cell
    assert match.owners[cell(4, 4)] == 1  # protected base
    assert match.owners[cell(3, 3)] == 0  # uncontested
    assert match.areas() == [40, 1]
    assert match.map_revision == 1


def test_real_overlapping_claims_different_times_recompute():
    match, entries = nested_contours()
    game.resolve_entries(match, [entries[1]])
    assert match.owners[cell(5, 5)] == 1
    game.resolve_entries(match, [entries[0]])
    assert match.owners[cell(5, 5)] == 0
    assert match.owners[cell(4, 4)] == 1
    assert match.areas() == [48, 1]
    assert match.map_revision == 2


@pytest.mark.parametrize(
    ("distance_to_net", "gap", "victim_status", "kills", "heading"),
    [(4, 148, "respawning", 1, 0), (8, 132, "alive", 0, 8)],
)
def test_cut_vs_later_or_earlier_hull_contact(distance_to_net, gap, victim_status, kills, heading):
    match = make((2, 2), (4, 3))
    attacker, victim = match.boats
    attacker.position = (4 * UNIT - distance_to_net, 4 * UNIT + UNIT // 2)
    victim.position = (attacker.position[0] + gap, attacker.position[1])
    attacker.heading = attacker.desired = 0
    victim.heading = victim.desired = 8
    victim.anchor = cell(4, 3)
    victim.path = [cell(4, 4)]
    game.advance(match)
    assert victim.status == victim_status
    assert attacker.kills == kills
    assert attacker.heading == heading
    assert attacker.status == "alive"
    if victim.status == "alive":
        assert not game._near(attacker.position, victim.position)


def steering_prefix():
    match = make((2, 2))
    match.boats[0].heading = match.boats[0].desired = 0
    for heading, ticks in ((0, 7), (4, 7), (8, 7), (12, 7)):
        for _ in range(ticks):
            game.advance(match, {0: game.Input(heading)})
    assert match.tick == 28
    assert match.areas() == [1]
    assert match.boats[0].path
    return match


def test_steering_closure_on_final_tick_and_frozen_after():
    match = steering_prefix()
    match.tick = match.rules.duration * game.HZ - 1
    game.advance(match, {0: game.Input(12)})
    assert match.finished and match.reason == "time"
    assert match.areas() == [16]
    assert not match.boats[0].path
    assert match.owners[match.arena.cell(*match.boats[0].position)] == 0
    snapshot = deepcopy(match)
    game.advance(match, {0: game.Input(0, True)})
    game.resolve_entries(match, [(0, cell(2, 2), cell(3, 2))])
    game.retire(match, 0)
    assert match == snapshot


def test_deadline_before_actual_steering_closure():
    match = steering_prefix()
    # Rewind the route by one tick without touching a trail directly.
    earlier = make((2, 2))
    earlier.boats[0].heading = earlier.boats[0].desired = 0
    for heading, ticks in ((0, 7), (4, 7), (8, 7), (12, 6)):
        for _ in range(ticks):
            game.advance(earlier, {0: game.Input(heading)})
    earlier.tick = earlier.rules.duration * game.HZ - 1
    game.advance(earlier, {0: game.Input(12)})
    assert earlier.finished and earlier.areas() == [1]
    game.advance(earlier, {0: game.Input(12)})
    assert earlier.areas() == [1]
    assert match.areas() == [1]


@pytest.mark.parametrize(("offset", "expected"), [(96, 9), (97, 1)])
def test_exact_deadline_boundary(offset, expected):
    match = make((5, 5))
    route = [
        cell(x, y) for x, y in ((5, 5), (5, 4), (5, 3), (4, 3), (3, 3), (3, 4), (3, 5), (4, 5))
    ]
    for old, new in zip(route, route[1:]):
        game.resolve_entries(match, [(0, old, new)])
    boat = match.boats[0]
    boat.position = (5 * UNIT - offset, 5 * UNIT + UNIT // 2)
    boat.heading = boat.desired = 0
    match.tick = match.rules.duration * game.HZ - 1
    game.advance(match)
    assert match.finished and match.tick == match.rules.duration * game.HZ
    assert match.areas() == [expected]
    game.advance(match)
    assert match.areas() == [expected]


def test_terminal_capture_does_not_apply_later_crossing_or_motion():
    # Finish on an early event in a single segment. Another boat would enter
    # a new cell later in that same segment; its pose must stay in the old cell.
    match = game.create(arena((2, 2), (10, 10)), game.Rules(early_percent=10), (None, None), 0)
    route = rectangle(2, 2, 3)
    for old, new in zip(route[:-2], route[1:-1]):
        game.resolve_entries(match, [(0, old, new)])
    first, other = match.boats
    first.position = (2 * UNIT + UNIT // 2, 3 * UNIT + 2)
    other.position = (8 * UNIT - 10, 8 * UNIT + UNIT // 2)
    first.heading = first.desired = 12
    other.heading = other.desired = 0
    game.advance(match)
    assert match.finished and match.winners == (0,)
    assert match.arena.cell(*first.position) == cell(2, 2)
    assert match.arena.cell(*other.position) == cell(7, 8)


@pytest.mark.parametrize("mode", ["aggressive", "guest"])
def test_long_seeded_match_conservation_and_net_connectivity(mode):
    match = game.create(
        tropical(8),
        game.Rules(mode=mode, duration=30, early_percent=None, lives=3),
        (None, "Easy", "Normal", "Hard", "Easy", "Normal", "Hard", None),
        37,
    )
    rng = Random(73)
    for step in range(30 * game.HZ):
        if step == 300:
            game.retire(match, 7)
        game.advance(match, {0: game.Input(rng.randrange(16), step % 80 == 0)})
        assert sum(match.areas()) + match.owners.count(NEUTRAL) == match.arena.water_count
        assert all(match.owners[i] == LAND for i in match.arena.land)
        for seat, base in enumerate(match.arena.bases):
            expected = NEUTRAL if match.boats[seat].status == "dnf" else seat
            assert all(match.owners[c] == expected for c in base)
        nets = set()
        for boat in match.boats:
            if boat.status != "alive":
                assert not boat.path
                continue
            position = match.arena.cell(*boat.position)
            assert position is not None and position not in match.arena.land
            assert not nets.intersection(boat.path)
            nets.update(boat.path)
            if not boat.path:
                assert boat.anchor is None and not boat.suspended
                continue
            assert match.owners[boat.anchor] == boat.seat
            assert len(boat.path) == len(set(boat.path))
            chain = [boat.anchor, *boat.path]
            assert all(b in match.arena.neighbors(a) for a, b in zip(chain, chain[1:]))
            assert all(c not in match.arena.protected for c in boat.path)
            if not boat.suspended and not match.finished:
                assert position == boat.path[-1]
        if match.finished:
            break
    assert match.finished
    assert match.tick <= 30 * game.HZ
