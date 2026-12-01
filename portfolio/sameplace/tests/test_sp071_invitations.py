import pytest
from sameplace.activities.invitations import InvitationLobby, invitation_people
from sameplace.activities.lobby import Guest
from sameplace.activities.session_models import LobbyConfiguration
from sameplace.contracts.activity_runtime import ModuleRef
from sameplace.rooms.service import RoomError
from sameplace.rooms.store import MemoryStore
from sameplace.social.service import profile, public_id, save

IDS = [str(n) * 32 for n in range(1, 6)]


def lobby_config(spectators="public_board"):
    return LobbyConfiguration(
        module=ModuleRef(
            module_id="preferans",
            module_version="0.2.0",
            contract_version=1,
            state_schema_version=2,
            rules_schema_version=2,
        ),
        config={},
        player_count=3,
        spectator_mode=spectators,
    )


def test_addressed_roles_and_roster():
    lobby = InvitationLobby("a" * 32)
    lobby.reconcile(tuple(Guest(uid, uid) for uid in IDS), active_game=False)
    lobby.invite(IDS[0], lobby.revision, lobby_config(), IDS[:4], True, "activities.preferans.name")
    assert lobby.pending(IDS[4]) is None
    assert lobby.snapshot(IDS[4])["configuration"] is None
    with pytest.raises(RoomError):
        lobby.intent(IDS[4], lobby.revision, "play")
    for uid in IDS[:3]:
        lobby.intent(uid, lobby.revision, "play")
    lobby.intent(IDS[3], lobby.revision, "watch")
    with pytest.raises(RoomError):
        lobby.select(IDS[0], lobby.revision, IDS[1:4], organizer=True)
    lobby.select(IDS[0], lobby.revision, IDS[:3], organizer=True)
    result = lobby.promote(IDS[0], lobby.revision, organizer=True, create=lambda cmd: cmd)
    assert result.participants == IDS[:3]
    assert result.spectator_mode == "public_board"


def test_cancel_stale_and_no_observers():
    lobby = InvitationLobby("a" * 32)
    lobby.reconcile(tuple(Guest(uid, uid) for uid in IDS), active_game=False)
    lobby.invite(
        IDS[0], lobby.revision, lobby_config(None), IDS[:3], False, "catalogue.rules_custom"
    )
    revision = lobby.revision
    with pytest.raises(RoomError):
        lobby.intent(IDS[1], revision, "watch")
    lobby.cancel(IDS[0], revision, True)
    with pytest.raises(RoomError):
        lobby.intent(IDS[1], revision, "play")
    lobby.invite(IDS[0], lobby.revision, lobby_config(), IDS[:3], False, "catalogue.rules_custom")
    assert lobby.snapshot(IDS[1])["my_intent"] == "undecided"


def test_skill_privacy_and_block():
    store = MemoryStore()

    def run(unit):
        owner = profile(unit, "owner")
        friend = profile(unit, "friend")
        stranger = profile(unit, "stranger")
        other = profile(unit, "blocked")
        owner["friends"].update({"friend": "accepted", "blocked": "blocked"})
        friend["friends"]["owner"] = "accepted"
        for person in (friend, stranger, other):
            person["skills"] = {"preferans": "professional"}
        for person in (owner, friend, stranger, other):
            save(unit, person)
        return invitation_people(unit, "owner", ["owner", "friend", "stranger", "blocked"])

    result = store.run(run)
    assert result[public_id("friend")]["skills"] == {"preferans": "professional"}
    assert result[public_id("stranger")]["skills"] == {}
    assert public_id("blocked") not in result
