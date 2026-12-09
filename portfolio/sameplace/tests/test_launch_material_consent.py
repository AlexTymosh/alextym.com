"""LAUNCH01: user consent is content-bound; technical readiness is version-bound."""

import pytest

from sameplace.activities.launch_policy import condition_changes
from sameplace.activities.lobby import Guest, NextGameLobby
from sameplace.activities.session_models import LobbyConfiguration
from sameplace.contracts.activity_runtime import ModuleRef
from sameplace.rooms.service import RoomError

A, B, C, D = (v * 32 for v in "abcd")
MODULE = ModuleRef(
    module_id="preferans",
    module_version="0.2.0",
    contract_version=1,
    state_schema_version=2,
    rules_schema_version=2,
)


def cfg(dealer=2, pool=20, **changes):
    return LobbyConfiguration(
        **{
            "module": MODULE,
            "config": {"dealer": dealer, "parameters": {"pool_target": pool}},
            "player_count": 3,
            "spectator_mode": "public_board",
            **changes,
        }
    )


def setup():
    clock = [1.0]
    lobby = NextGameLobby("meeting", clock=lambda: clock[0])
    lobby.seed_invitation(A, cfg())
    lobby.reconcile(tuple(Guest(uid, uid) for uid in (A, B, C, D)), active_game=False)
    for uid in (A, B, C):
        lobby.accept_invitation(uid, "play")
    lobby.accept_invitation(D, "watch")
    return lobby, clock


def edit(lobby, configuration):
    return lobby.propose(A, lobby.revision, organizer=True, roster=configuration)


def test_dealer_only_preserves_play_consent_and_manual_roster():
    lobby, _ = setup()
    lobby.select(A, lobby.revision, [C, B, A], organizer=True)
    old_revision = lobby.conditions_revision
    old_request = lobby.proposal["id"]
    lobby.acknowledge(B, lobby.revision, "b", launch_revision=old_revision)
    edit(lobby, cfg(dealer=0))
    assert lobby.selected == [C, B, A]
    assert lobby.manual_selection
    assert lobby.intents == {A: "play", B: "play", C: "play", D: "company"}
    assert lobby.snapshot(B)["pending_rule_changes"] == []
    assert lobby.conditions_revision == old_revision + 1
    assert lobby.proposal["id"] != old_request
    assert not lobby.technical_ready
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.acknowledge(B, lobby.revision, "b", launch_revision=old_revision)
    lobby.acknowledge(B, lobby.revision, "b", launch_revision=lobby.conditions_revision)
    assert lobby.live_readiness({B: ("b",)})[B]


def test_material_change_shows_only_viewers_unaccepted_delta():
    lobby, _ = setup()
    edit(lobby, cfg(dealer=0, pool=30))
    expected = [
        {
            "path": ["config", "parameters", "pool_target"],
            "before_present": True,
            "after_present": True,
            "before": 20,
            "after": 30,
        }
    ]
    assert lobby.intents == {A: "undecided", B: "undecided", C: "undecided", D: "company"}
    assert lobby.snapshot(A)["pending_rule_changes"] == expected
    assert lobby.snapshot(D)["pending_rule_changes"] == []
    lobby.intent(A, lobby.revision, "play")
    assert lobby.snapshot(A)["pending_rule_changes"] == []
    edit(lobby, cfg(dealer=1, pool=40))
    assert lobby.snapshot(A)["pending_rule_changes"][0]["before"] == 30
    assert lobby.snapshot(B)["pending_rule_changes"][0]["before"] == 20
    assert not lobby.selected
    for uid in (A, B, C):
        lobby.intent(uid, lobby.revision, "play")
    assert lobby.selected == [A, B, C]


def test_material_changes_do_not_auto_confirm_on_revert():
    lobby, _ = setup()
    edit(lobby, cfg(pool=30))
    edit(lobby, cfg(pool=20))
    assert lobby.intents[B] == "undecided"
    assert lobby.snapshot(B)["pending_rule_changes"] == []
    assert B not in lobby.selected


def test_departure_cancellation_and_expiration_forget_old_consent():
    lobby, clock = setup()
    edit(lobby, cfg(pool=30))
    lobby.reconcile(tuple(Guest(uid, uid) for uid in (A, C, D)), active_game=False)
    lobby.reconcile(tuple(Guest(uid, uid) for uid in (A, B, C, D)), active_game=False)
    assert lobby.snapshot(B)["pending_rule_changes"] == []
    assert B not in lobby.accepted_conditions
    assert lobby.snapshot(A)["pending_rule_changes"]
    clock[0] = lobby.expires
    assert lobby.snapshot(A)["pending_rule_changes"] == []
    assert not lobby.accepted_conditions
    lobby.seed_invitation(A, cfg())
    lobby.intent(A, lobby.revision, "play")
    lobby.cancel_preparation()
    assert not lobby.accepted_conditions


def test_unknown_rule_versions_fail_closed_and_json_types_are_distinct():
    unknown = MODULE.model_copy(update={"rules_schema_version": 3})
    assert condition_changes(cfg(module=unknown), cfg(dealer=0, module=unknown))[0]["path"] == [
        "config",
        "dealer",
    ]
    assert condition_changes(cfg(config={"flag": True}), cfg(config={"flag": 1}))[0]["after"] == 1
    assert (
        condition_changes(cfg(config={}), cfg(config={"flag": None}))[0]["before_present"] is False
    )
    assert (
        condition_changes(cfg(config={"flag": None}), cfg(config={}))[0]["after_present"] is False
    )
    assert condition_changes(cfg(), cfg(spectator_mode="public_summary"))[0]["path"] == [
        "spectator_mode"
    ]


def test_noop_keeps_deadline_and_stale_intent_cannot_confirm_new_rules():
    lobby, clock = setup()
    expires, revision = lobby.expires, lobby.revision
    clock[0] += 10
    assert edit(lobby, cfg()) == revision
    assert lobby.expires == expires
    edit(lobby, cfg(pool=22))
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.intent(B, revision, "play")
    assert lobby.intents[B] == "undecided"
