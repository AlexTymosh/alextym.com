"""BOC01 deterministic domain vectors; no provider or SDK fixtures."""

from copy import deepcopy
from random import Random

import pytest
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.geometry import (
    LAND,
    NEUTRAL,
    UNIT,
    Arena,
    capture_candidates,
    crossings,
    slide,
)
from sameplace.games.battle_of_captains.maps import tropical


def cell(x, y, width=12):
    return y * width + x


def fixture(mode="aggressive", lives=None, percent=None):
    arena = Arena(12, 12, frozenset(), (frozenset({cell(2, 2)}), frozenset({cell(10, 10)})))
    m = game.create(
        arena, game.Rules(mode=mode, lives=lives, early_percent=percent), (None, None), 0
    )
    assert m.arena.bases[0] == arena.bases[0]
    return m


def net(m, seat, coords):
    b = m.boats[seat]
    for (x, y), (xx, yy) in zip(coords, coords[1:]):
        game.resolve_entries(m, [(seat, cell(x, y), cell(xx, yy))])
    b.position = m.arena.center(cell(*coords[-1]))


def loop():
    return [
        (2, 2),
        (3, 2),
        (4, 2),
        (5, 2),
        (5, 3),
        (5, 4),
        (5, 5),
        (4, 5),
        (3, 5),
        (2, 5),
        (2, 4),
        (2, 3),
        (2, 2),
    ]


def test_g01_g02_neutral_loop():
    m = fixture()
    coords = loop()
    net(m, 0, coords[:-1])
    assert m.areas() == [1, 1]
    net(m, 0, coords[-2:])
    assert m.areas() == [16, 1]
    assert m.boats[0].largest == 15
    assert m.map_revision == 1
    assert not m.boats[0].path


@pytest.mark.parametrize("mode,expected", [("aggressive", 0), ("guest", 1)])
def test_g03_g06_foreign_inside(mode, expected):
    m = fixture(mode)
    m.owners[cell(3, 3)] = 1
    net(m, 0, loop()[:-1])
    assert m.owners[cell(3, 3)] == 1
    net(m, 0, loop()[-2:])
    assert m.owners[cell(3, 3)] == expected
    assert m.owners[cell(10, 10)] == 1


def test_g04_g05_guest_suspend_return_or_cancel():
    m = fixture("guest")
    m.owners[cell(4, 2)] = 1
    m.owners[cell(4, 3)] = 1
    net(m, 0, [(2, 2), (3, 2), (4, 2)])
    b = m.boats[0]
    assert b.suspended and b.path == [cell(3, 2)]
    net(m, 0, [(4, 2), (3, 2), (3, 3)])
    assert not b.suspended and b.path == [cell(3, 2), cell(3, 3)]
    net(m, 0, [(3, 3), (4, 3), (5, 3), (5, 4)])
    assert b.anchor is None and not b.path


def test_g07_self_loop_erasure():
    m = fixture()
    net(m, 0, [(2, 2), (3, 2), (4, 2), (4, 3), (3, 3), (3, 2)])
    assert m.boats[0].path == [cell(3, 2)]
    assert m.boats[0].deaths == 0 and m.areas() == [1, 1]


def test_g08_cut():
    m = fixture()
    net(m, 0, [(2, 2), (3, 2), (4, 2)])
    net(m, 1, [(4, 3), (4, 2)])
    assert m.boats[0].status == "respawning"
    assert m.boats[1].kills == 1
    assert m.areas() == [1, 1]


def test_g09_wall_slide_and_boost():
    m = fixture()
    b = m.boats[0]
    b.heading = b.desired = 8
    b.position = (1, UNIT + UNIT // 2)
    game.advance(m, {0: game.Input(8, True)})
    assert b.position[0] >= 0
    assert b.boost_until == 2 * game.HZ
    assert b.cooldown_until == 10 * game.HZ
    assert slide(m.arena, (1, 200), (-40, 20)) == (1, 220)
    assert (
        crossings(m.arena, (250, 250), (260, 260))[0][0]
        == crossings(m.arena, (250, 250), (260, 260))[1][0]
    )


def test_g10_isolated_return_does_not_claim_without_pocket():
    m = fixture()
    m.owners[cell(4, 2)] = 0
    net(m, 0, [(2, 2), (3, 2), (4, 2)])
    assert m.owners[cell(3, 2)] == NEUTRAL
    assert m.boats[0].anchor is None


def test_g11_old_pocket_not_claimed():
    m = fixture()
    for x, y in ((7, 7), (8, 6), (9, 7), (8, 8)):
        m.owners[cell(x, y)] = 0
    net(m, 0, loop())
    assert m.owners[cell(8, 7)] == NEUTRAL
    assert m.owners[cell(3, 3)] == 0


def test_g12_protected_base_inside_and_land():
    a = Arena(12, 12, frozenset({cell(4, 4)}), (frozenset({cell(2, 2)}), frozenset({cell(3, 3)})))
    m = game.create(a, game.Rules(early_percent=None), (None, None), 0)
    net(m, 0, loop())
    assert m.owners[cell(3, 3)] == 1
    assert m.owners[cell(4, 4)] == LAND
    assert m.owners[cell(3, 4)] == 0


def test_g13_simultaneous_cuts_and_closure_priority():
    m = fixture()
    net(m, 0, loop()[:-1])
    game.resolve_entries(m, [(0, cell(2, 3), cell(2, 2)), (1, cell(3, 3), cell(3, 2))])
    assert m.boats[0].deaths == 1 and m.areas()[0] == 1
    m = fixture()
    m.boats[0].path = [cell(3, 2)]
    m.boats[1].path = [cell(4, 2)]
    game.resolve_entries(m, [(0, cell(3, 2), cell(4, 2)), (1, cell(4, 2), cell(3, 2))])
    assert [b.deaths for b in m.boats] == [1, 1]
    assert [b.kills for b in m.boats] == [1, 1]


def test_g14_conflicting_claim_batch(monkeypatch):
    m = fixture()
    m.boats[0].anchor = cell(2, 2)
    m.boats[0].path = [cell(3, 2)]
    m.boats[1].anchor = cell(10, 10)
    m.boats[1].path = [cell(9, 10)]

    # Isolate arbitration from flood fill; genuine loops tested separately.
    def claims(arena, owners, seat, anchor, path, end, mode):
        return {cell(5, 5), cell(6 + seat, 6)}

    monkeypatch.setattr(game, "capture_candidates", claims)
    game.resolve_entries(m, [(0, cell(3, 2), cell(2, 2)), (1, cell(9, 10), cell(10, 10))])
    assert m.owners[cell(5, 5)] == NEUTRAL
    assert m.owners[cell(6, 6)] == 0 and m.owners[cell(7, 6)] == 1


def test_g15_respawn_and_protection():
    m = fixture()
    m.owners[cell(2, 3)] = 0
    game._kill(m, m.boats[0])
    assert m.areas()[0] == 2
    m.tick = 5 * game.HZ - 1
    game.advance(m)
    assert m.boats[0].status == "respawning"
    game.advance(m)
    b = m.boats[0]
    assert b.status == "alive" and b.protection_until == 8 * game.HZ
    game.resolve_entries(m, [(0, cell(2, 2), cell(3, 2))])
    assert not b.path


def test_g16_g17_elimination():
    m = fixture(lives=1)
    m.owners[cell(3, 2)] = 0
    game._kill(m, m.boats[0])
    game._check_finish(m)
    assert m.boats[0].status == "eliminated" and not m.finished
    assert m.areas()[0] == 2
    game._check_finish(m, deadline=True)
    assert m.winners == (1,)
    m = fixture(lives=1)
    for b in m.boats:
        game._kill(m, b)
    game._check_finish(m)
    assert m.finished and not m.winners


def test_g18_threshold_strict():
    m = fixture(percent=50)
    candidates = [i for i in range(m.arena.size) if m.owners[i] == NEUTRAL]
    for i in candidates[:71]:
        m.owners[i] = 0
    game._check_finish(m)
    assert not m.finished
    m.owners[candidates[71]] = 0
    game._check_finish(m)
    assert m.winners == (0,) and m.reason == "threshold"


def test_g19_deadline_and_g20_ties():
    m = fixture()
    m.tick = m.rules.duration * game.HZ - 1
    game.advance(m)
    assert m.finished and m.reason == "time" and m.winners == (0, 1)
    saved = deepcopy(m)
    game.advance(m)
    assert m == saved
    m = fixture()
    m.boats[1].kills = 2
    game._check_finish(m, deadline=True)
    assert m.winners == (1,)


@pytest.mark.parametrize("slots", range(1, 9))
def test_g21_map_roster_seed(slots):
    a = tropical(slots)
    roster = (None,) + ("Easy",) * (slots - 1)
    m = game.create(a, game.Rules(), roster, 17)
    assert m == game.create(a, game.Rules(), roster, 17)
    assert m.areas() == [4] * slots
    assert m.category == ("training" if slots == 1 else "mixed")


@pytest.mark.parametrize("slots", [3, 5, 6, 7])
def test_full_human_roster_on_authoritative_coast(slots):
    arena = tropical(slots)
    match = game.create(arena, game.Rules(), (None,) * slots, 17)
    assert match.category == "human_only"
    if slots in (3, 5, 6):
        w, h = arena.width, arena.height
        assert all(c in arena.land for c in (0, w - 1, w * (h - 1), w * h - 1))
        spans = [sum(y * w + x not in arena.land for x in range(w)) for y in range(h)]
        assert spans[0] < spans[-1] if slots == 5 else spans[0] == spans[-1]
        # The central island interrupts the widest rows of a hexagon.
        assert any(y * w not in arena.land and (y + 1) * w - 1 not in arena.land for y in range(h))
        rim = next(i for i in range(w, 2 * w) if i not in arena.land)
        assert arena.edge(rim)
        distances = [
            ((min(base) % w + 1 - w / 2) ** 2 + (min(base) // w + 1 - h / 2) ** 2) ** 0.5
            for base in arena.bases
        ]
        assert max(distances) - min(distances) <= 1
    for step in range(90):
        game.advance(match, {s: game.Input((s + step // 10) % 16) for s in range(slots)})
    assert match.tick == 90 and sum(match.areas()) <= arena.water_count


def test_fine_steering_crosses_zero_and_preserves_the_selected_course():
    match = game.create(tropical(2), game.Rules(), (None, None), 7)
    boat = match.boats[0]
    boat.heading = boat.desired = 15.75
    game.advance(match, {0: game.Input(0.625)})
    assert 0 < boat.heading < 0.625
    for _ in range(4):
        game.advance(match)
    assert boat.heading == 0.625
    assert game.project(match)["boats"][0]["heading"] == 0.625
    for invalid in (True, -0.5, 16, float("nan"), float("inf"), 0.00001):
        with pytest.raises(ValueError):
            game.Input(invalid)


@pytest.mark.parametrize("mode", ["aggressive", "guest"])
@pytest.mark.parametrize("seed", [1, 47, 123])
def test_g22_seeded_replay(mode, seed):
    m = game.create(
        tropical(8),
        game.Rules(mode=mode, early_percent=None),
        (None, "Easy", "Normal", "Hard", None, None, None, None),
        seed,
    )
    other = deepcopy(m)
    rng = Random(seed)
    for _ in range(160):
        inputs = {s: game.Input(rng.randrange(16), rng.randrange(30) == 0) for s in (0, 4, 5, 6, 7)}
        game.advance(m, inputs)
        game.advance(other, inputs)
        assert m == other
        assert sum(m.areas()) + m.owners.count(NEUTRAL) == m.arena.water_count
        assert all(m.owners[i] == LAND for i in m.arena.land)
        for b in m.boats:
            assert m.arena.cell(*b.position) not in m.arena.land
            assert m.arena.cell(*b.position) is not None
            assert len(b.path) == len(set(b.path))
            assert all(c not in m.arena.protected for c in b.path)
            assert all(c in set(m.arena.neighbors(a)) for a, c in zip(b.path, b.path[1:]))


def test_g23_pause_freezes_everything():
    m = fixture()
    m.paused = True
    copy = deepcopy(m)
    game.advance(m, {0: game.Input(7, True)})
    assert m == copy


def test_g24_blocked_respawn():
    m = fixture()
    b, other = m.boats
    game._kill(m, b)
    other.position = m.arena.center(cell(2, 2))
    m.tick = b.respawn_at
    game._respawn(m, b)
    assert b.status == "respawning"
    other.position = m.arena.center(cell(10, 10))
    game._respawn(m, b)
    assert b.status == "alive"


def test_dnf_releases_water_but_base_remains_protected():
    m = fixture()
    m.owners[cell(3, 2)] = 0
    game.retire(m, 0)
    assert m.boats[0].status == "dnf" and m.areas()[0] == 0
    assert cell(2, 2) in m.arena.protected
    assert not m.finished


def test_invalid_rules_and_inputs():
    with pytest.raises(ValueError):
        game.Rules(lives=True)
    with pytest.raises(ValueError):
        game.Input(16)
    with pytest.raises(ValueError):
        game.advance(fixture(), {9: game.Input(0)})
    with pytest.raises(ValueError):
        game.create(tropical(2), game.Rules(), ("Easy", "Hard"), 1)


def test_invalid_path_no_capture():
    m = fixture()
    assert not capture_candidates(
        m.arena, m.owners, 0, cell(2, 2), [cell(7, 7)], cell(2, 2), "aggressive"
    )


def test_boundary_split_uses_smaller_exterior_region():
    arena = Arena(12, 12, frozenset(), (frozenset({cell(2, 0)}), frozenset({cell(10, 10)})))
    m = game.create(arena, game.Rules(early_percent=None), (None, None), 0)
    # Own strip at left edge; path bridges from top to bottom, splits board.
    m.owners[cell(2, 11)] = 0
    path = [cell(2, y) for y in range(1, 11)]
    claims = capture_candidates(arena, m.owners, 0, cell(2, 0), path, cell(2, 11), "aggressive")
    assert len(claims) == 34
    assert cell(1, 5) in claims and cell(3, 5) not in claims


def test_multiple_new_pockets_from_one_closure():
    m = fixture()
    # Vertical own stripe through loop interior, divides newly enclosed water.
    for y in (3, 4):
        m.owners[cell(4, y)] = 0
    net(
        m,
        0,
        [
            (2, 2),
            (3, 2),
            (4, 2),
            (5, 2),
            (6, 2),
            (6, 3),
            (6, 4),
            (6, 5),
            (5, 5),
            (4, 5),
            (3, 5),
            (2, 5),
            (2, 4),
            (2, 3),
            (2, 2),
        ],
    )
    assert m.owners[cell(3, 3)] == m.owners[cell(5, 3)] == 0


def test_swept_collision_between_endpoints():
    from sameplace.games.battle_of_captains.geometry import swept_near

    assert swept_near((0, 0), (100, 0), (50, 9), (50, 9), 10)
    assert not swept_near((0, 0), (100, 0), (50, 10), (50, 10), 10)


def test_boats_bounce_without_death():
    m = fixture()
    left, right = m.boats
    left.position = (4 * UNIT, 4 * UNIT)
    right.position = (4 * UNIT + 2 * game.RADIUS + 2, 4 * UNIT)
    left.heading = left.desired = 0
    right.heading = right.desired = 8
    game.advance(m)
    assert left.heading == 8 and right.heading == 0
    assert left.status == right.status == "alive"
    assert not game._near(left.position, right.position)


def test_respawn_fallback_to_owned_safe_cell():
    m = fixture()
    b, other = m.boats
    game._kill(m, b)
    m.owners[cell(2, 3)] = 0
    other.position = m.arena.center(cell(2, 2))
    m.tick = b.respawn_at
    game._respawn(m, b)
    assert b.position == m.arena.center(cell(2, 3))
    assert b.status == "alive"


def test_projection_detached_and_json_safe():
    import json

    m = fixture()
    net(m, 0, [(2, 2), (3, 2)])
    view = game.project(m)
    assert json.loads(json.dumps(view)) == view
    assert "seed" not in view
    view["owners"][0] = 1
    view["boats"][0]["path"].clear()
    assert m.owners[0] == NEUTRAL and m.boats[0].path == [cell(3, 2)]
