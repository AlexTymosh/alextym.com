"""Configured launch: room admission, consent, technical readiness are separate."""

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


def cfg(**changes):
    return LobbyConfiguration(
        **{
            "module": MODULE,
            "config": {"dealer": 2, "parameters": {"pool_target": 20}},
            "player_count": 2,
            "spectator_mode": "public_board",
            **changes,
        }
    )


def setup():
    clock = [1.0]
    lobby = NextGameLobby("meeting", clock=lambda: clock[0])
    lobby.seed_invitation(A, cfg())
    lobby.reconcile(tuple(Guest(uid, uid) for uid in (A, B, C)), active_game=False)
    return lobby, clock


def test_preinvite_configuration_and_role_consent():
    lobby, _ = setup()
    assert not lobby.selected
    assert lobby.published_config == cfg()
    for uid, role in [(B, "play"), (A, "play"), (C, "watch")]:
        lobby.guard_invitation(lobby.conditions_revision, role, False)
        lobby.accept_invitation(uid, role)
    assert lobby.selected == [A, B]
    assert lobby.intents[C] == "company"
    assert not any(lobby.live_readiness({}).values())


def test_overflow_requires_explicit_organizer_selection():
    lobby, _ = setup()
    for uid in (A, B, C):
        lobby.accept_invitation(uid, "play")
    assert lobby.selected == []
    lobby.select(A, lobby.revision, [A, C], organizer=True)
    assert lobby.selected == [A, C]
    lobby.intent(B, lobby.revision, "company")
    assert lobby.selected == [A, C]


def test_material_change_invalidates_old_invite_and_readiness():
    lobby, _ = setup()
    lobby.accept_invitation(A, "play")
    lobby.acknowledge(A, lobby.revision, "connection-a")
    revision = lobby.conditions_revision
    lobby.propose(A, lobby.revision, organizer=True, roster=cfg(player_count=3))
    assert lobby.conditions_revision == revision + 1
    assert not lobby.technical_ready and not lobby.selected
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.guard_invitation(revision, "play", False)
    with pytest.raises(RoomError, match="INVALID_ACTIVITY_PHASE"):
        lobby.guard_invitation(lobby.conditions_revision, "play", True)
    lobby.guard_invitation(lobby.conditions_revision, "watch", True)


def test_technical_ack_never_grants_play_and_is_revoked_on_departure():
    lobby, _ = setup()
    lobby.acknowledge(A, lobby.revision, "connection-a")
    assert lobby.intents[A] == "undecided"
    assert lobby.live_readiness({A: ("connection-a",)})[A]
    assert not lobby.live_readiness({A: ("connection-a", "second-tab")})[A]
    lobby.reconcile((Guest(B, B), Guest(C, C)), active_game=False)
    assert A not in lobby.technical_ready


def test_cancel_keeps_guests_and_revokes_published_proposal():
    lobby, _ = setup()
    lobby.accept_invitation(A, "play")
    revision = lobby.conditions_revision
    lobby.cancel_preparation()
    assert set(lobby.people) == {A, B, C}
    assert lobby.published_config is None and lobby.proposal is None
    assert not lobby.selected and lobby.conditions_revision > revision
    with pytest.raises(RoomError, match="STALE_VERSION"):
        lobby.guard_invitation(revision, "play", False)


def test_expired_preparation_does_not_turn_invitation_into_consent():
    lobby, clock = setup()
    clock[0] = lobby.expires
    with pytest.raises(RoomError, match="LOBBY_NOT_CONFIGURED"):
        lobby.guard_invitation(lobby.conditions_revision, "play", False)
