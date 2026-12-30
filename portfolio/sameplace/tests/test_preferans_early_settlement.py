"""Read-only pool valuation and real Preferans partial result/election contract."""

import json
from dataclasses import replace
from itertools import product
from uuid import uuid4

import pytest

from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.session_models import SessionIntent
from sameplace.games.preferans.domain.early_settlement import pool_adjusted_pairs
from sameplace.games.preferans.domain.history import final_result
from sameplace.games.preferans.domain.ledger import ScoreState
from sameplace.games.preferans.domain.settlement import pairwise_results
from sameplace.games.preferans_activity.state import pack
from sameplace.games.preferans_activity.table import PreferansTable, load, save
from sameplace.rooms.service import RoomError
from test_launch_early_rated import PartialModule, setup


ZERO = ((0, 0, 0),) * 3
SEATS = ("seat_a", "seat_b", "seat_c")


def test_pool_example_and_equal_pools():
    assert tuple(map(sum, pool_adjusted_pairs(ZERO, (12, 8, 4)))) == (60, 0, -60)
    assert pool_adjusted_pairs(ZERO, (20, 20, 20)) == ZERO


def test_all_pool_balances_zero_sum_and_antisymmetry():
    base = ((0, 7, -2), (-7, 0, 3), (2, -3, 0))
    for pool in product(range(21), repeat=3):
        pairs = pool_adjusted_pairs(base, pool)
        assert sum(map(sum, pairs)) == 0
        assert all(pairs[i][j] == -pairs[j][i] for i in range(3) for j in range(3))
        assert tuple(map(sum, pairs)) == tuple(
            sum(base[i]) + 5 * (3 * pool[i] - sum(pool)) for i in range(3)
        )


@pytest.mark.parametrize("pool", [(1, 2), (1, 2, -1), (1, True, 3), (1, 2.0, 3)])
def test_invalid_pool(pool):
    with pytest.raises(ValueError):
        pool_adjusted_pairs(ZERO, pool)


def test_invalid_directed_matrix():
    with pytest.raises(ValueError):
        pool_adjusted_pairs(((0, 1, 0), (0, 0, 0), (0, 0, 0)), (1, 2, 3))


def test_existing_hill_and_vists_counted_exactly_once():
    score = replace(
        ScoreState.new(), pool=(12, 8, 4), hill=(0, 3, 6), vists=((0, 7, 0), (0, 0, 0), (0, 0, 0))
    )
    room = {"id": "test", "seats": list(SEATS)}
    early = final_result(room, score, 0, early=True)
    assert early["reason"] == "early_rated"
    assert [p["net_vists"] for p in early["players"]] == [97, -7, -90]
    assert [p["pool"] for p in early["players"]] == [12, 8, 4]
    assert score.pool == (12, 8, 4) and not score.closed
    assert early["deal_count"] == 0
    with pytest.raises(ValueError):
        final_result(room, score, 0)
    with pytest.raises(ValueError):
        final_result(room, score, 0, early=True, sheet_loser=2)
    closed = replace(score, pool=(score.target,) * 3, closed=True)
    normal = final_result(room, closed, 0)
    assert normal["reason"] == "pool_closed"
    assert [p["net_vists"] for p in normal["players"]] == list(map(sum, pairwise_results(closed)))
    with pytest.raises(ValueError):
        final_result(room, closed, 0, early=True)


def prepared():
    module = PreferansTable()
    state = module.create_state({}, SEATS, "a" * 64)
    state = module.start(state, CommandContext(Viewer("player", SEATS[0]), 0, "b" * 64)).state
    _, control, session = load(state)
    score = replace(session.score, pool=(12, 8, 4), hill=(0, 300, 600))
    state = save(pack(replace(session, score=score)), control)
    return module, state


def test_real_module_elections_and_terminal_projection():
    module, state = prepared()
    preview = module.early_rated_result(state)
    assert preview is not None and preview["reason"] == "early_rated"
    assert not preview["punches_confirmed"]
    assert "game_json" not in str(preview)
    before = module.encode(state)
    expected = {str(p["from"]): p["bare"] for p in preview["punch_choices"] if p["to"] == 2}
    assert expected and any(p["to"] == 1 for p in preview["punch_choices"])
    with pytest.raises(ActivityError):
        module.early_rated_accept(preview, SEATS[2], SEATS, {})
    with pytest.raises(ActivityError):
        module.early_rated_accept(preview, SEATS[0], SEATS, expected)
    with pytest.raises(ActivityError):
        module.early_rated_accept(preview, SEATS[2], SEATS, {k: v + 1 for k, v in expected.items()})
    result = preview
    for i, seat in enumerate(SEATS):
        selections = {
            str(p["from"]): p["bare"]
            for p in result["punch_choices"]
            if p["to"] == i and p["replacement"] is None
        }
        result = module.early_rated_accept(result, seat, SEATS, selections)
    assert result["punches_confirmed"]
    assert all(p["bare"] == 0 for p in result["punches"])
    assert sum(p["ordinary"] for p in result["punches"]) == sum(
        10 * p["bare"] + p["ordinary"] for p in preview["punches"]
    )
    assert sum(p["ordinary_received"] for p in result["players"]) == sum(
        p["ordinary"] for p in result["punches"]
    )
    assert [p["net_vists"] for p in result["players"]] == [
        p["net_vists"] for p in preview["players"]
    ]
    assert module.encode(state) == before
    assert set(module.ranking_delta(result, SEATS)) == set(SEATS)
    projection = module.project_early_rated(result, Viewer("player", SEATS[0]))
    assert set(projection) == {
        "session_phase",
        "round_no",
        "score",
        "final_settlement",
        "final_accounting",
    }
    assert projection["final_settlement"] == result
    assert (
        module.project_early_rated(result, Viewer("spectator", spectator_mode="social_only")) == {}
    )


def test_election_acceptance_receipt_and_rejection_are_transactional():
    class ElectionModule(PartialModule):
        def early_rated_accept(self, result, seat_id, seat_ids, selections):
            if selections != {"0": 0}:
                raise ActivityError("INVALID_REQUEST")
            return {**result, "elections": [*result.get("elections", []), seat_ids.index(seat_id)]}

    w, aid, proof, intent = setup(ElectionModule())
    intent("alice", "early_rated_propose")
    before = w.record(aid)
    with pytest.raises(ActivityError, match="INVALID_REQUEST"):
        w.intent(
            aid, "alice", "early_rated_accept", proof=proof("alice"), early_rated_choices={"0": 1}
        )
    assert w.record(aid) == before
    w.intent(aid, "alice", "early_rated_accept", proof=proof("alice"), early_rated_choices={"0": 0})
    command = SessionIntent(
        request_id=uuid4().hex,
        activity_id=aid,
        expected_revision=w.record(aid)["revision"],
        action="early_rated_accept",
        early_rated_choices={"0": 0},
    )
    first = w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob"))
    assert w.host.lifecycle(w.actor("bob"), "friday", command, proof("bob")) == first
    with pytest.raises(RoomError, match="REQUEST_CONFLICT"):
        w.host.lifecycle(
            w.actor("bob"),
            "friday",
            command.model_copy(update={"early_rated_choices": {"0": 1}}),
            proof("bob"),
        )
    assert w.record(aid)["lifecycle"] == "completed"
    saved = json.loads(w.store.records["activity_result_" + aid]["result_json"])
    assert sorted(saved["elections"]) == [0, 1]
