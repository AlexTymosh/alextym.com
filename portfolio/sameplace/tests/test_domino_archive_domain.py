"""Long notebook, immutable IDs, and undo across compaction without provider IO."""

from copy import deepcopy

import pytest
from sameplace.games.domino.domain import game
from sameplace.games.domino.domain.tiles import DOUBLES, TILES

from test_domino_followup_domain import finish, review


def adjust(s, amount=1, reason="Correction", **extra):
    return game.apply(
        s,
        "seat_1",
        "score_adjust",
        {"delta": {"seat_2": amount}, "reason": reason, **extra},
        "seed",
        organizer=True,
    )


def test_long_journal_and_unicode_budget():
    s, actor = review()
    s = finish(s, actor)
    rows = []
    for i in range(310):
        # Use maximum permitted non-BMP text, including outer JSON escaping.
        s = adjust(s, 1 if i % 2 == 0 else -1, "\U0001f600" * 240)
        pages = game.compact_journal(s)
        for page in pages:
            assert page["offset"] == len(rows)
            assert len(page["rows"]) == game.ARCHIVE_PAGE_SIZE
            rows.extend(page["rows"])
        assert len(s["journal"]) < game.ARCHIVE_PAGE_SIZE + game.ARCHIVE_RETAIN
        assert game.journal_room(s, 9, 32768)
        game.validate_state(s)
    all_rows = rows + s["journal"]
    assert [r["id"] for r in all_rows] == list(range(1, 312))
    assert s["scores"]["seat_2"] == 130
    assert game.journal_count(s) == 311
    assert s["journal_offset"] == len(rows) > 220
    assert all_rows[0]["kind"] == "round"
    s = game.apply(s, "seat_1", "confirm_round", {}, "seed", organizer=True)
    assert "next_round" in game.actions(s, "seat_1", True)
    s = game.apply(s, "seat_1", "next_round", {}, "seed", organizer=True)
    assert s["round"] == 2


def test_archived_reference_requires_host_entry_and_exact_inverse():
    s, actor = review()
    s = finish(s, actor)
    s = adjust(s, 10)
    first = deepcopy(s["journal"][-1])
    for _ in range(50):
        s = adjust(s, 1)
        game.compact_journal(s)
    assert s["journal_offset"] >= first["id"]
    payload = {"delta": {"seat_2": -10}, "reason": "Reverse", "reverses": first["id"]}
    before = deepcopy(s)
    for entry in (None, {**first, "id": 3}, {**first, "delta": {"seat_2": 99}}):
        with pytest.raises(ValueError):
            game.apply(
                s, "seat_1", "score_adjust", payload, "seed", organizer=True, archived_entry=entry
            )
        assert s == before
    s = game.apply(
        s, "seat_1", "score_adjust", payload, "seed", organizer=True, archived_entry=first
    )
    assert s["journal"][-1]["reverses"] == first["id"]
    assert s["scores"]["seat_2"] == before["scores"]["seat_2"] - 10
    with pytest.raises(ValueError):
        game.apply(
            s, "seat_1", "score_adjust", payload, "seed", organizer=True, archived_entry=first
        )


def test_undo_round_at_archive_boundary():
    s, actor = review(seats=("seat_1", "seat_2"))
    for _ in range(game.ARCHIVE_PAGE_SIZE + game.ARCHIVE_RETAIN - 1):
        s = adjust(s, 1)
        assert not game.compact_journal(s)
    before = deepcopy(s)
    s = finish(s, actor)
    pages = game.compact_journal(s)
    assert len(pages) == 1
    scored_id = s["journal"][-1]["id"]
    assert s["undo"]["journal_size"] == scored_id - 1
    s = game.apply(s, actor, "undo_request", {}, "seed")
    s = game.apply(s, "seat_2", "vote", {"approve": True}, "seed")
    assert s["scores"] == before["scores"] and s["hands"] == before["hands"]
    assert s["board"] == before["board"] and s["ends"] == before["ends"]
    assert s["journal"][-1]["id"] == scored_id + 1
    assert s["journal"][-1]["reverses"] == scored_id
    assert s["journal_offset"] == game.ARCHIVE_PAGE_SIZE
    assert pages[0]["rows"] == before["journal"][: game.ARCHIVE_PAGE_SIZE]


def test_more_than_220_real_rounds_with_actual_turns():
    s = game.start(game.create({"deal": "auto", "target": 1000000}, ("a", "b")), "start")
    archived = []
    for i in range(20000):
        seed = f"round-long-{i}"
        phase = s["phase"]
        if phase == "between" and s["round"] == 225:
            break
        if phase in ("review", "between", "redeal_required"):
            action = {
                "review": "confirm_round",
                "between": "next_round",
                "redeal_required": "redeal",
            }[phase]
            s = game.apply(s, "a", action, {}, seed, organizer=True)
        elif phase == "opening_draw":
            actor = next(p for p in s["active"] if "opening_draw" in game.actions(s, p))
            s = game.apply(s, actor, "opening_draw", {"slot": next(iter(s["stock"]))}, seed)
        elif phase == "opening":
            s = game.apply(
                s,
                s["turn"],
                "place",
                {"placements": [{"tile": s["opening_tile"], "end": None}], "closed": False},
                seed,
            )
        else:
            actor = s["turn"]
            legal = game.placements(s, actor)
            if legal:
                s = game.apply(s, actor, "place", {"placements": [legal[0]], "closed": False}, seed)
            elif s["stock"]:
                s = game.apply(s, actor, "draw", {"slot": next(iter(s["stock"]))}, seed)
            else:
                s = game.apply(s, actor, "pass", {}, seed)
        for page in game.compact_journal(s):
            archived.extend(page["rows"])
    assert s["phase"] == "between" and s["round"] == 225
    assert game.journal_count(s) == 225
    assert len(archived) == s["journal_offset"]
    rows = archived + s["journal"]
    assert [r["id"] for r in rows] == list(range(1, 226))
    assert all(r["kind"] == "round" for r in rows)
    assert rows[-1]["after"] == s["scores"]
    assert "next_round" in game.actions(s, "a", True)


def test_O01_opening_priority_excludes_market():
    s = game.create({}, ("a", "b"))
    ordinary = [t for t in TILES if t not in DOUBLES]
    hands = {"a": ["4:4", *ordinary[:6]], "b": ["0:0", *ordinary[6:12]]}
    used = {t for hand in hands.values() for t in hand}
    s.update(
        phase="dealing",
        round=1,
        hands=hands,
        stock={str(i): t for i, t in enumerate(t for t in TILES if t not in used)},
    )
    game._finish_deal(s, "seed")
    assert s["opening_tile"] == "4:4" and s["turn"] == "a"
    assert "1:1" in s["stock"].values()


@pytest.mark.parametrize("count", [5, 6])
def test_O03_opening_double_guaranteed(count):
    seats = tuple(f"p{i}" for i in range(count))
    for i in range(30):
        s = game.start(game.create({"deal": "auto"}, seats), f"seed-{i}")
        assert s["phase"] == "opening" and s["opening_tile"] in DOUBLES


@pytest.mark.parametrize("qualifies", [True, False], ids=["R01-five-doubles", "R02-common-pip"])
def test_redeal_entitlement(qualifies):
    seats = ("a", "b")
    s = game.create({}, seats)
    hand = list(DOUBLES[:5]) + ["0:1", "0:2"] if qualifies else [f"0:{i}" for i in range(7)]
    remaining = [t for t in TILES if t not in hand]
    s.update(
        phase="dealing",
        round=1,
        hands={"a": hand, "b": remaining[:7]},
        stock={str(i): t for i, t in enumerate(remaining[7:])},
    )
    game._finish_deal(s, "seed")
    assert ("redeal" in game.actions(s, "a")) is qualifies
    if qualifies:
        new = game.apply(s, "a", "redeal", {}, "seed2")
        assert new["round"] == 1 and new["deal_attempt"] == 1
    else:
        with pytest.raises(ValueError):
            game.apply(s, "a", "redeal", {}, "seed2")


def test_B01_B02_atomic_group_open_or_closed():
    s = game.create({"topology": "central_four"}, ("a", "b"))
    s.update(
        phase="playing",
        round=1,
        hands={"a": ["2:2", "4:4", "6:6"], "b": ["0:5"]},
        turn="a",
        last_player="a",
    )
    # Four open ends of different values from a central 1:1.
    s["board"] = [
        {"tile": "1:1", "parent": None, "closed": False},
        {"tile": "1:2", "parent": "1:1/0", "closed": False},
        {"tile": "1:4", "parent": "1:1/1", "closed": False},
        {"tile": "1:6", "parent": "1:1/2", "closed": False},
    ]
    s["ends"] = {"1:1/3": 1, "1:2/0": 2, "1:4/0": 4, "1:6/0": 6}
    used = {t for hand in s["hands"].values() for t in hand} | {r["tile"] for r in s["board"]}
    s["excluded"] = [t for t in TILES if t not in used]
    game.validate_state(s)
    group = [{"tile": "2:2", "end": "1:2/0"}, {"tile": "6:6", "end": "1:6/0"}]
    for closed in (False, True):
        out = game.apply(s, "a", "place", {"placements": group, "closed": closed}, "seed")
        assert all(row["closed"] == closed for row in out["board"][-2:])
    mixed = [{**group[0], "closed": False}, {**group[1], "closed": True}]
    with pytest.raises(ValueError):
        game.apply(s, "a", "place", {"placements": mixed, "closed": False}, "seed")
