"""Preferans adapter parity and privacy, using the pinned legacy as test oracle only."""

from copy import deepcopy
from dataclasses import replace
import random
from uuid import uuid4

import pytest
from preferans import domain as legacy
from preferans.online import codec as legacy_codec, commands as legacy_commands
from sameplace.activities import persistence as p
from sameplace.activities.host import ActivityHost
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.activities.registry import PRODUCTION_REGISTRY, Registration, Registry, module_ref
from sameplace.activities.session_models import CreateSession
from sameplace.contracts.activity_runtime import PresentationDescriptor, bounded_json
from sameplace.games.preferans import codec, domain
from sameplace.games.preferans_activity import PreferansActivity
from sameplace.games.preferans_activity.settlement import finish, options
from sameplace.games.preferans_activity.state import SeededShuffle, pack, unpack
from test_activity_host import World
from test_sp07_ref_scoring import ledger, passouts, played

MODULE = PreferansActivity()
SEATS = ("seat_1", "seat_2", "seat_3")
SEED = "ab" * 32


def ctx(seat=None, seed=SEED):
    return CommandContext(
        Viewer("player", SEATS[seat])
        if seat is not None
        else Viewer("spectator", spectator_mode="social_only"),
        1000,
        seed,
    )


def start(config=None, seed=SEED):
    state = MODULE.create_state(config or {}, SEATS, seed)
    return MODULE.start(state, ctx(seed=seed)).state


def move(state, seat, action, payload=None, seed=SEED):
    return MODULE.apply_command(state, action, payload or {}, ctx(seat, seed))


def card(c):
    return {"suit": c.suit.value, "rank": c.rank.value}


@pytest.mark.parametrize("kind", ["passout", "six_spades", "ten_no_widow"])
@pytest.mark.parametrize("seed", range(8))
def test_round_and_ledger_differential(kind, seed):
    seed_text = f"{seed:064x}"
    dealer = seed % 3
    state = start({"dealer": dealer}, seed_text)
    old = legacy.start_game(legacy.deal(legacy.shuffled_deck(SeededShuffle(seed_text)), dealer))
    assert codec.encode(unpack(state).game) == legacy_codec.encode(old)
    first = old.first_hand

    def apply(seat, action, data):
        nonlocal state, old
        previous = deepcopy(state)
        transition = move(state, seat, action, data)
        old = legacy_commands.apply_command(old, seat, action, data)
        assert state == previous
        state = MODULE.decode(MODULE.encode(transition.state), 1)
        assert codec.encode(unpack(state).game) == legacy_codec.encode(old)
        bounded_json(
            MODULE.project(state, Viewer("player", SEATS[seat])), max_nodes=4096, max_text=32768
        )
        assert all(set(e.payload) == {"round_no"} for e in transition.events)

    if kind != "passout":
        bid = (
            {"kind": "regular", "level": 6, "suit": "S"}
            if kind == "six_spades"
            else {"kind": "ten_no_widow", "level": 10, "suit": None}
        )
        apply(first, "bid", {"bid": bid})
    else:
        apply(first, "pass", {})
    for seat in ((first + 1) % 3, (first + 2) % 3):
        apply(seat, "pass", {})
    if kind != "passout":
        if kind == "six_spades":
            apply(first, "discard", {"cards": [card(c) for c in old.widow]})
        apply(first, "declare", {"bid": bid})
        if kind == "ten_no_widow":
            for seat in ((first + 1) % 3, (first + 2) % 3):
                apply(seat, "defense", {"decision": "vist"})
    rng = random.Random(seed + 100)
    for _ in range(30):
        owner = old.turn
        seat = old.controllers[owner]
        legal = [card(c) for c in legacy.legal_play_cards(old, owner)]
        offered = MODULE.project(state, Viewer("player", SEATS[seat]))["command_choices"]["play"]
        assert offered == [{"owner": owner, "card": c} for c in legal]
        apply(seat, "play", {"owner": owner, "card": rng.choice(legal)})
    final = unpack(state)
    expected = legacy.settle_game(legacy.ScoreState(), old, "round-1")
    assert final.phase == "between"
    assert codec.encode(final.score) == legacy_codec.encode(expected)
    assert final.score.version == 1
    assert MODULE.legal_actions(state, Viewer("player", SEATS[(dealer + 1) % 3])) == ("next_deal",)
    new = move(state, (dealer + 1) % 3, "next_deal", seed="cd" * 32).state
    assert unpack(new).score == final.score
    assert unpack(new).game.dealer == (dealer + 1) % 3
    assert unpack(new).game.passout_level == final.score.passout_level


@pytest.mark.parametrize(
    "config",
    [
        {"dealer": True},
        {"dealer": 3},
        {"parameters": {"pool_target": 3}},
        {"parameters": {"regular_costs": [2, 2, 6, 8, 10]}},
        {"parameters": {"help_vists_per_point": 11}},
        {"policy": {}},
        {"parameters": {"misere_cost": True}},
    ],
)
def test_invalid_config(config):
    with pytest.raises(ActivityError):
        MODULE.validate_config(config, SEATS)


def test_seeds_and_codec_and_no_privileged_roles():
    initial = MODULE.create_state({}, SEATS, SEED)
    assert unpack(initial).game is None
    left = MODULE.start(initial, ctx()).state
    assert left == MODULE.start(initial, ctx()).state
    assert left != MODULE.start(initial, ctx(seed="ef" * 32)).state
    assert MODULE.decode(left, 1) == left
    with pytest.raises(ActivityError):
        MODULE.decode(left, 2)
    for bad in ({**left, "round_no": 3}, {**left, "score_json": "{}"}, {**left, "extra": 1}):
        with pytest.raises(ActivityError):
            MODULE.decode(bad, 1)
    for role in ("spectator", "game_master"):
        viewer = Viewer(role, spectator_mode="public_board")
        assert not MODULE.legal_actions(left, viewer)
        view = MODULE.project(left, viewer)
        assert not {
            "hand",
            "widow",
            "own_discard",
            "open_hands",
            "command_choices",
            "game_json",
            "score_json",
        } & set(view)
        with pytest.raises(ActivityError):
            MODULE.apply_command(left, "pass", {}, CommandContext(viewer, 0, SEED))
    assert MODULE.pause(left, ctx()).state == left
    assert MODULE.resume(left, ctx()).state == left
    assert not PRODUCTION_REGISTRY.has_modules


def test_own_discard_and_no_widow_secret():
    state = start()
    state = move(state, 0, "bid", {"bid": {"kind": "regular", "level": 7, "suit": "H"}}).state
    state = move(state, 1, "pass").state
    state = move(state, 2, "pass").state
    own = MODULE.project(state, Viewer("player", SEATS[0]))
    assert len(own["discard_options"]) == 12
    state = move(state, 0, "discard", {"cards": own["discard_options"][:2]}).state
    assert len(MODULE.project(state, Viewer("player", SEATS[0]))["own_discard"]) == 2
    assert "own_discard" not in MODULE.project(state, Viewer("player", SEATS[1]))
    assert "widow" not in MODULE.project(
        state, Viewer("spectator", spectator_mode="public_summary")
    )
    assert "widow" not in MODULE.project(state, Viewer("spectator", spectator_mode="public_board"))


def test_real_reward_choices_never_auto_select():
    config = MODULE.validate_config({}, SEATS)
    # Existing synthetic scoring fixtures, not a fabricated actual deal history.
    session = replace(
        unpack(start()),
        config=config,
        phase="settlement",
        game=played(7, (7, 1, 2)),
        score=ledger((20, 0, 0), (5, 0, 0)),
    )
    assert options(session)["regular_choice"]
    assert finish(session) == session
    for route in ("pool", "hill_first"):
        new = move(pack(session), 0, "regular_reward", {"route": route}).state
        assert unpack(new).score == domain.settle_game(
            session.score, session.game, "round-1", regular_route=domain.RewardRoute(route)
        )
    with pytest.raises(ActivityError):
        move(pack(session), 1, "regular_reward", {"route": "hill_first"})
    session = replace(session, game=passouts((0, 0, 10)), score=ledger((20, 20, 10), (5, 5, 0)))
    # Both possible helpers are blocked in this fixture, so no choice is invented.
    assert options(session)["passout_pending"] == []
    assert finish(session).score.version == 1
    session = replace(session, score=ledger((20, 0, 0), (5, 0, 0)))
    assert options(session)["passout_pending"] == [0]
    assert finish(session) == session
    with pytest.raises(ActivityError):
        move(pack(session), 1, "passout_reward", {"route": "help"})
    for route in ("hill_first", "help"):
        final = unpack(move(pack(session), 0, "passout_reward", {"route": route}).state)
        expected = domain.settle_game(
            session.score,
            session.game,
            "round-1",
            passout_routes=(
                domain.RewardRoute(route),
                domain.RewardRoute.POOL,
                domain.RewardRoute.POOL,
            ),
        )
        assert final.score == expected


def test_host_three_players_observer_and_final_review():
    w = World()
    w.module = MODULE
    descriptor = PresentationDescriptor(
        presentation_id="preferans_classic",
        mode_id="classic_2d",
        adapter_version="0.1.0",
        host_contract_version=1,
        loader_key="preferans_classic",
        layout_profiles=["three_seat"],
        scene_surfaces=["table"],
    )
    w.registry = Registry(
        (Registration(MODULE, (descriptor,), test_only=True),),
        trusted_loaders=frozenset({"preferans_classic"}),
        test_mode=True,
    )
    w.host = ActivityHost(
        w.store, w.registry, w.access, now=lambda: w.clock, process_id="process_one"
    )
    users = ("alice", "bob", "carol")
    req = CreateSession(
        request_id=uuid4().hex,
        module=module_ref(MODULE.manifest()),
        config={"parameters": {"pool_target": 2}},
        participants=[p.public_id(u) for u in users],
        spectator_mode="public_board",
    )
    aid = w.create(request=req)
    w.ready(aid)
    w.intent(aid, "alice", "start")
    view = w.view(aid, "dave")
    assert (
        view.role == "spectator"
        and len(view.seats) == 3
        and not view.actions
        and "hand" not in view.view
    )
    for _ in range(5):
        if w.record(aid)["lifecycle"] == "final_review":
            break
        s = unpack(w.store.run(lambda u: p.read_state(u, w.record(aid), MODULE)))
        if s.phase == "between":
            seat = (s.game.dealer + 1) % 3
            w.move(
                aid,
                users[seat],
                w.move_request(aid, users[seat]).model_copy(update={"action": "next_deal"}),
            )
            s = unpack(w.store.run(lambda u: p.read_state(u, w.record(aid), MODULE)))
        first = s.game.first_hand
        operations = [
            (first, "bid", {"bid": {"kind": "regular", "level": 7, "suit": "H"}}),
            ((first + 1) % 3, "pass", {}),
            ((first + 2) % 3, "pass", {}),
        ]
        for seat, action, data in operations:
            w.move(
                aid,
                users[seat],
                w.move_request(aid, users[seat]).model_copy(
                    update={"action": action, "payload": data}
                ),
            )
        own = w.view(aid, users[first]).view
        for action, data in (
            ("discard", {"cards": own["discard_options"][:2]}),
            ("declare", {"bid": {"kind": "regular", "level": 7, "suit": "H"}}),
        ):
            w.move(
                aid,
                users[first],
                w.move_request(aid, users[first]).model_copy(
                    update={"action": action, "payload": data}
                ),
            )
        for seat in ((first + 1) % 3, (first + 2) % 3):
            w.move(
                aid,
                users[seat],
                w.move_request(aid, users[seat]).model_copy(
                    update={"action": "defense", "payload": {"decision": "pass"}}
                ),
            )
    assert w.record(aid)["lifecycle"] == "final_review"
    for user in users:
        w.intent(aid, user, "review_confirm")
    assert w.record(aid)["lifecycle"] == "completed"
    result = w.host.result_view(w.actor("alice"), "friday", aid, w.proof("alice"))
    assert result["result"]["score"]["closed"]
    assert all(w.store.records[p.lock_key(u)]["activity_id"] is None for u in users)
    assert not any(k.startswith("activity_rank_") for k in w.store.records)
