"""Regression tests for shared preparation consent, not game-specific rules."""

import pytest

from sameplace.activities.lobby import Guest, NextGameLobby
from sameplace.activities.session_models import LobbyConfiguration
from sameplace.contracts.activity_runtime import ModuleRef
from sameplace.rooms.service import RoomError

A, B, C = (value * 32 for value in "abc")
MODULE = ModuleRef(
    module_id="preferans",
    module_version="0.2.0",
    contract_version=1,
    state_schema_version=2,
    rules_schema_version=1,
)


def configuration(**changes):
    return LobbyConfiguration(
        **{
            "module": MODULE,
            "config": {"dealer": 2, "parameters": {"pool_target": 20}},
            "player_count": 2,
            "spectator_mode": "public_board",
            **changes,
        }
    )


def prepared(config=None):
    clock = [100.0]
    lobby = NextGameLobby("meeting", clock=lambda: clock[0])
    lobby.reconcile(tuple(Guest(uid, uid) for uid in (A, B, C)), active_game=False)
    lobby.propose(A, lobby.revision, organizer=True, roster=config or configuration())
    for uid in (A, B):
        lobby.intent(uid, lobby.revision, "play")
    lobby.intent(C, lobby.revision, "company")
    lobby.select(A, lobby.revision, [A, B], organizer=True)
    return lobby, clock


def test_same_configuration_preserves_consent_selection_and_deadline():
    lobby, clock = prepared()
    before = lobby.snapshot(A)
    expires = lobby.expires
    clock[0] += 10
    reordered = configuration(config={"parameters": {"pool_target": 20}, "dealer": 2})
    assert lobby.propose(A, lobby.revision, organizer=True, roster=reordered) == before["revision"]
    assert lobby.snapshot(A) == before
    assert lobby.expires == expires


@pytest.mark.parametrize(
    "change",
    [
        {"config": {"dealer": 2, "parameters": {"pool_target": 30}}},
        {"player_count": 3},
        {"spectator_mode": "public_summary"},
        {"game_master": C},
    ],
)
def test_changed_configuration_requires_fresh_consent(change):
    lobby, _ = prepared()
    revision = lobby.revision
    assert (
        lobby.propose(A, revision, organizer=True, roster=configuration(**change)) == revision + 1
    )
    assert set(lobby.intents.values()) == {"undecided"}
    assert lobby.selected == []
    with pytest.raises(RoomError):
        lobby.promote(
            A, lobby.revision, organizer=True, create=lambda command: pytest.fail("create")
        )


def test_json_scalar_types_are_not_identical():
    lobby, _ = prepared(configuration(config={"flag": True}))
    revision = lobby.revision
    lobby.propose(A, revision, organizer=True, roster=configuration(config={"flag": 1}))
    assert lobby.revision == revision + 1
    assert not lobby.selected


def test_noop_still_checks_authority_revision_and_expiration():
    lobby, clock = prepared()
    with pytest.raises(RoomError):
        lobby.propose(B, lobby.revision, organizer=False, roster=configuration())
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.propose(A, lobby.revision - 1, organizer=True, roster=configuration())
    clock[0] = lobby.expires
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.propose(A, lobby.revision, organizer=True, roster=configuration())
    assert not lobby.selected
    assert lobby.snapshot(A)["proposal_id"] is None


def test_game_master_must_consent_before_promotion_and_exact_retry_is_stable():
    lobby, _ = prepared(configuration(game_master=C))
    with pytest.raises(RoomError, match="PLAYERS_NOT_READY"):
        lobby.promote(
            A, lobby.revision, organizer=True, create=lambda command: pytest.fail("create")
        )
    lobby.intent(C, lobby.revision, "play")
    attempts = []

    def lost_response(command):
        attempts.append(command.model_dump(mode="json"))
        raise RuntimeError("response lost")

    with pytest.raises(RuntimeError, match="response lost"):
        lobby.promote(A, lobby.revision, organizer=True, create=lost_response)
    lobby.propose(A, lobby.revision, organizer=True, roster=configuration(game_master=C))

    def create(command):
        attempts.append(command.model_dump(mode="json"))
        return {"activity_id": "d" * 32}

    assert (
        lobby.promote(A, lobby.revision, organizer=True, create=create)["activity_id"] == "d" * 32
    )
    assert attempts[0] == attempts[1]
    assert lobby.snapshot(A)["proposal_id"] is None
