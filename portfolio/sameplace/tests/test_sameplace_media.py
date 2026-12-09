"""Media invariants on the actual single-worker Hub, without external providers."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest

from sameplace.media.signaling import MediaState, configured_media_capacity, valid_signal
from sameplace.rooms.service import RoomError
from sameplace.social.hub import Hub
from sameplace.social.models import Move


@pytest.fixture
def setup():
    hub = Hub()
    media = MediaState(hub, lambda: True, lambda: [])
    connections = {}

    def add(uid, slug="room-one"):
        profile = {
            "public_id": ("a" if uid == "a" else "b" if uid == "b" else "c") * 32,
            "nickname": uid,
            "avatar": "initials",
            "privacy": {"show_online": False, "show_last_seen": False},
        }
        access = {
            "room": {"slug": slug, "id": slug, "status": "active", "capacity": 4},
            "limits": {"active_rooms": 4, "active_participants": 20, "capacity_ceiling": 4},
            "profile": profile,
        }
        ticket = hub.consume(
            hub.issue(uid, slug, "https://example.invalid", "credential"), "https://example.invalid"
        )
        conn = hub.admit(ticket, access, hub.version())
        connections[uid] = conn
        return conn

    add("a")
    add("b")
    return hub, media, connections, add


def join(media, uid, connection):
    return media.command("room-one", uid, connection, {"type": "media.join", "scope_protocol": 2})


def view(media, uid, connection):
    return media.state("room-one", uid, connection)[0]


def offer(target, pair):
    return {
        "type": "media.signal",
        "target": target,
        "pair": pair,
        "signal": {"kind": "offer", "sdp": "v=0\r\n"},
    }


def test_scope_protocol_and_snapshot_revision_are_required(setup):
    hub, media, conn, _ = setup
    assert media.command("room-one", "a", conn["a"], {"type": "media.join"}) == "MEDIA_INVALID"
    assert join(media, "a", conn["a"]) is None
    assert join(media, "b", conn["b"]) is None
    snap = hub.snapshot("room-one", "a", conn["a"])
    assert snap["media_scope"]["peers"] == ["b" * 32]
    assert snap["media_scope"]["revision"] == snap["sequence"]
    assert view(media, "a", conn["a"])["scope_revision"] == snap["sequence"]
    hub.move("room-one", "b", Move(request_id=uuid4().hex, location="table"))
    assert media.state("room-one", "a", conn["a"], expected_sequence=snap["sequence"]) is None
    assert hub.snapshot("room-one", "a", conn["a"])["media_scope"]["peers"] == []
    assert (
        media.command(
            "room-one", "a", conn["a"], {"type": "media.mode", "mode": "room"}, {"channel": True}
        )
        == "MEDIA_DENIED"
    )


def test_signal_is_private_bounded_and_bound_to_pair(setup):
    _, media, conn, add = setup
    add("c", "room-two")
    assert join(media, "a", conn["a"]) is None
    assert join(media, "b", conn["b"]) is None
    a = view(media, "a", conn["a"])
    b = view(media, "b", conn["b"])
    pair = a["peers"][0]["pair"]
    assert b["peers"][0]["pair"] == pair
    assert a["peers"][0]["offerer"] != b["peers"][0]["offerer"]
    assert media.command("room-one", "a", conn["a"], offer("c" * 32, pair)) == "MEDIA_STALE_PEER"
    assert media.command("room-one", "a", conn["a"], offer("b" * 32, pair)) is None
    assert media.state("room-one", "a", conn["a"])[1] == []
    messages = media.state("room-one", "b", conn["b"])[1]
    assert messages == [
        {
            "type": "media.signal",
            "from": "a" * 32,
            "pair": pair,
            "signal": {"kind": "offer", "sdp": "v=0\r\n"},
        }
    ]
    assert media.state("room-one", "b", conn["b"])[1] == []


def test_second_tab_and_reconnect_rotate_pair(setup):
    hub, media, conn, add = setup
    first = conn["a"]
    join(media, "a", first)
    join(media, "b", conn["b"])
    pair = view(media, "a", first)["peers"][0]["pair"]
    second = add("a")
    assert view(media, "a", second)["occupied"]
    assert join(media, "a", second) == "MEDIA_TAB_LIMIT"
    media.disconnect("room-one", "a", first)
    hub.leave("room-one", "a", first)
    assert join(media, "a", second) is None
    assert view(media, "a", second)["peers"][0]["pair"] != pair
    assert media.command("room-one", "a", second, offer("b" * 32, pair)) == "MEDIA_STALE_PEER"


def _move_proof(hub, uid, connection, target):
    snapshot = hub.snapshot("room-one", uid, connection)
    scope = snapshot["local_chat"]
    request_id = uuid4().hex
    return Move(
        request_id=request_id,
        location=target,
        transition={
            "request_id": request_id,
            "meeting_id": snapshot["meeting_id"],
            "connection_id": connection,
            "location_id": scope["location_id"],
            "membership_id": scope["membership_id"],
        },
    )


def test_concurrent_tabs_have_exactly_one_media_publisher(setup):
    _, media, conn, add = setup
    first = conn["a"]
    second = add("a")
    assert join(media, "b", conn["b"]) is None
    barrier = Barrier(2)

    def attempt(connection):
        barrier.wait(timeout=5)
        return join(media, "a", connection)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, (first, second)))
    assert results.count(None) == 1
    assert results.count("MEDIA_TAB_LIMIT") == 1
    winner, loser = (first, second) if results[0] is None else (second, first)
    assert view(media, "a", winner)["joined"]
    assert view(media, "a", loser)["occupied"]
    assert not view(media, "a", loser)["peers"]
    tracks = {"type": "media.tracks", "microphone": True, "camera": True}
    assert media.command("room-one", "a", loser, tracks) == "MEDIA_JOIN_REQUIRED"
    assert len(view(media, "b", conn["b"])["peers"]) == 1


def test_concurrent_tab_moves_share_membership_and_reject_stale_signals(setup):
    hub, media, conn, add = setup
    first = conn["a"]
    second = add("a")
    assert join(media, "a", first) is None
    assert join(media, "b", conn["b"]) is None
    pair = view(media, "a", first)["peers"][0]["pair"]
    assert media.command("room-one", "b", conn["b"], offer("a" * 32, pair)) is None
    commands = [_move_proof(hub, "a", link, "table") for link in (first, second)]
    assert commands[0].transition.membership_id == commands[1].transition.membership_id
    barrier = Barrier(2)

    def attempt(command):
        barrier.wait(timeout=5)
        try:
            hub.location_command("room-one", "a", "move", command)
        except RoomError as exc:
            return exc.code
        return "ok"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, commands))
    assert sorted(results) == ["RETRY_REALTIME", "ok"]
    for link in (first, second):
        snap = hub.snapshot("room-one", "a", link)
        assert snap["local_chat"]["location_id"] == "table"
        assert snap["media_scope"]["peers"] == []
        assert snap["local_chat"]["membership_id"] != commands[0].transition.membership_id
    assert media.state("room-one", "a", first)[1] == []
    assert view(media, "a", first)["joined"]
    assert view(media, "a", second)["occupied"]
    assert view(media, "b", conn["b"])["peers"] == []

    # The non-publishing tab may navigate the account, but may not publish.
    back = _move_proof(hub, "a", second, "lounge")
    hub.location_command("room-one", "a", "move", back)
    fresh_pair = view(media, "a", first)["peers"][0]["pair"]
    assert fresh_pair != pair
    assert media.command("room-one", "b", conn["b"], offer("a" * 32, pair)) == "MEDIA_STALE_PEER"
    assert (
        media.command("room-one", "a", second, offer("b" * 32, fresh_pair)) == "MEDIA_JOIN_REQUIRED"
    )
    # Old source proof cannot move the account again after A-B-A.
    loser = commands[results.index("RETRY_REALTIME")]
    with pytest.raises(RoomError, match="RETRY_REALTIME"):
        hub.location_command("room-one", "a", "move", loser)
    assert hub.snapshot("room-one", "a", second)["local_chat"]["location_id"] == "lounge"


def test_media_disconnect_wakes_surviving_tabs_without_roster_change(setup, monkeypatch):
    hub, media, conn, add = setup
    first = conn["a"]
    second = add("a")
    assert join(media, "a", first) is None
    assert join(media, "b", conn["b"]) is None
    meeting = hub.meetings["room-one"]
    sequence = meeting.sequence
    notices = []
    monkeypatch.setattr(hub.wakeups, "notify", notices.append)
    media.disconnect("room-one", "a", first)
    assert notices == [meeting.id]
    assert meeting.sequence == sequence
    assert not media.sessions[meeting.id].pairs
    assert not view(media, "a", second)["occupied"]
    hub.leave("room-one", "a", first)
    assert notices == [meeting.id]
    assert hub.in_room("room-one", "a")
    assert join(media, "a", second) is None
    assert view(media, "a", second)["joined"]


@pytest.mark.parametrize("expire", [False, True])
def test_owner_lease_removal_reconciles_before_next_media_read(setup, monkeypatch, expire):
    hub, media, conn, add = setup
    first = conn["a"]
    second = add("a")
    assert join(media, "a", first) is None
    assert join(media, "b", conn["b"]) is None
    meeting = hub.meetings["room-one"]
    sequence = meeting.sequence
    pair = view(media, "a", first)["peers"][0]["pair"]
    assert media.command("room-one", "a", first, offer("b" * 32, pair)) is None
    notices = []
    monkeypatch.setattr(hub.wakeups, "notify", notices.append)
    if expire:
        meeting.people["a"].connections[first] = hub.clock() - 1
        assert hub.alive("room-one", "a", second)
    else:
        hub.leave("room-one", "a", first)
    session = media.sessions[meeting.id]
    assert "a" not in session.endpoints
    assert session.pairs == {}
    assert session.endpoints["b"].inbox == []
    assert notices == [meeting.id]
    assert meeting.sequence == sequence
    assert hub.in_room("room-one", "a")
    assert join(media, "a", second) is None
    assert view(media, "a", second)["peers"][0]["pair"] != pair
    assert media.command("room-one", "a", first, offer("b" * 32, pair)) == "MEDIA_DISABLED"


def test_passive_tab_departure_does_not_reset_active_media(setup, monkeypatch):
    hub, media, conn, add = setup
    first = conn["a"]
    second = add("a")
    assert join(media, "a", first) is None
    assert join(media, "b", conn["b"]) is None
    pair = view(media, "a", first)["peers"][0]["pair"]
    meeting = hub.meetings["room-one"]
    sequence = meeting.sequence
    notices = []
    monkeypatch.setattr(hub.wakeups, "notify", notices.append)
    media.disconnect("room-one", "a", second)
    hub.leave("room-one", "a", second)
    assert notices == []
    assert meeting.sequence == sequence
    assert view(media, "a", first)["joined"]
    assert view(media, "a", first)["peers"][0]["pair"] == pair


def test_channel_move_prunes_old_queue_and_rotates_pair(setup):
    hub, media, conn, _ = setup
    join(media, "a", conn["a"])
    join(media, "b", conn["b"])
    pair = view(media, "a", conn["a"])["peers"][0]["pair"]
    assert (
        media.command("room-one", "b", conn["b"], {"type": "media.mode", "mode": "location"})
        == "MEDIA_DENIED"
    )
    assert (
        media.command(
            "room-one",
            "a",
            conn["a"],
            {"type": "media.mode", "mode": "location"},
            {"channel": True},
        )
        is None
    )
    assert media.command("room-one", "a", conn["a"], offer("b" * 32, pair)) is None
    hub.move("room-one", "b", Move(request_id=uuid4().hex, location="table"))
    assert view(media, "a", conn["a"])["peers"] == []
    assert media.state("room-one", "b", conn["b"])[1] == []
    hub.move("room-one", "b", Move(request_id=uuid4().hex, location="lounge"))
    assert view(media, "a", conn["a"])["peers"][0]["pair"] != pair


def test_moderation_does_not_remote_unmute(setup):
    _, media, conn, _ = setup
    join(media, "a", conn["a"])
    join(media, "b", conn["b"])
    tracks = {"type": "media.tracks", "microphone": True, "camera": True}
    assert media.command("room-one", "b", conn["b"], tracks) is None
    mute = {"type": "media.mute", "target": "b" * 32, "muted": True}
    assert media.command("room-one", "a", conn["a"], mute) == "MEDIA_DENIED"
    permission = {"moderate": True, "owner": True, "owner_uid": "a"}
    assert media.command("room-one", "a", conn["a"], mute, permission) is None
    pending = view(media, "b", conn["b"])
    assert pending["muted"]
    request = pending["mute_request"]
    ack = {"type": "media.mute_ack", "request_id": request}
    assert not view(media, "a", conn["a"])["peers"][0]["microphone"]
    assert "mute_request" not in view(media, "a", conn["a"])
    assert media.command("room-one", "a", conn["a"], ack) is None
    assert view(media, "b", conn["b"])["mute_request"] == request
    assert media.command("room-one", "b", conn["b"], tracks) is None
    assert not view(media, "a", conn["a"])["peers"][0]["microphone"]
    assert media.command("room-one", "b", conn["b"], ack) is None
    assert not view(media, "b", conn["b"])["muted"]
    assert not view(media, "a", conn["a"])["peers"][0]["microphone"]
    assert (
        media.command("room-one", "a", conn["a"], {**mute, "muted": False}, permission)
        == "MEDIA_DENIED"
    )
    assert media.command("room-one", "b", conn["b"], tracks) is None
    assert view(media, "a", conn["a"])["peers"][0]["microphone"]
    # A repeat request has a new ID; stale acknowledgement cannot cancel it.
    assert media.command("room-one", "a", conn["a"], mute, permission) is None
    new_request = view(media, "b", conn["b"])["mute_request"]
    assert new_request != request
    assert media.command("room-one", "b", conn["b"], ack) is None
    assert view(media, "b", conn["b"])["mute_request"] == new_request
    assert view(media, "a", conn["a"])["peers"][0]["camera"]
    media.disconnect("room-one", "b", conn["b"])
    assert join(media, "b", conn["b"]) is None
    assert not view(media, "b", conn["b"])["muted"]
    assert media.command("room-one", "b", conn["b"], tracks) is None
    assert view(media, "a", conn["a"])["peers"][0]["microphone"]


def test_revocation_and_disabled_feature_close_media(setup):
    hub, media, conn, _ = setup
    join(media, "a", conn["a"])
    join(media, "b", conn["b"])
    hub.invalidate("room-one", "b")
    assert view(media, "a", conn["a"])["peers"] == []
    assert media.state("room-one", "b", conn["b"]) == (None, [])
    media.enabled = lambda: False
    assert media.state("room-one", "a", conn["a"]) == (None, [])
    assert not media.sessions


def test_queue_bound_and_invalid_payload(setup):
    _, media, conn, _ = setup
    join(media, "a", conn["a"])
    join(media, "b", conn["b"])
    pair = view(media, "a", conn["a"])["peers"][0]["pair"]
    assert not valid_signal({"kind": "offer", "sdp": "x" * 24001})
    assert not valid_signal(
        {"kind": "ice", "candidate": "x", "sdpMid": None, "sdpMLineIndex": True}
    )
    for _ in range(96):
        assert media.command("room-one", "a", conn["a"], offer("b" * 32, pair)) is None
    assert media.command("room-one", "a", conn["a"], offer("b" * 32, pair)) == "MEDIA_BUSY"
    assert len(media.state("room-one", "b", conn["b"])[1]) == 96


def test_location_move_revokes_pair_even_with_legacy_mode(setup):
    hub, media, conn, _ = setup
    join(media, "a", conn["a"])
    join(media, "b", conn["b"])
    pair = view(media, "a", conn["a"])["peers"][0]["pair"]
    hub.move("room-one", "b", Move(request_id=uuid4().hex, location="table"))
    hub.fence("room-one")
    assert not view(media, "a", conn["a"])["peers"]
    assert media.command("room-one", "a", conn["a"], offer("b" * 32, pair)) == "MEDIA_STALE_PEER"


def test_initial_trial_capacity_is_bounded(monkeypatch, setup):
    monkeypatch.delenv("SAMEPLACE_MEDIA_CAPACITY", raising=False)
    assert configured_media_capacity() == 2
    monkeypatch.setenv("SAMEPLACE_MEDIA_CAPACITY", "999")
    assert configured_media_capacity() == 2
    monkeypatch.setenv("SAMEPLACE_MEDIA_CAPACITY", "bad")
    assert configured_media_capacity() == 2
    monkeypatch.setenv("SAMEPLACE_MEDIA_CAPACITY", "4")
    assert configured_media_capacity() == 4
    _, media, conn, add = setup
    media.capacity = lambda: 2
    add("c")
    assert join(media, "a", conn["a"]) == "MEDIA_CAPACITY"


def test_gossip_invitation_restricts_media_even_in_room_mode(setup):
    from sameplace.social.models import Proposal, ProposalAnswer

    hub, media, conn, add = setup
    media.capacity = lambda: 3
    add("c")
    for uid in ("a", "b", "c"):
        assert join(media, uid, conn[uid]) is None
    old_pair = next(p["pair"] for p in view(media, "a", conn["a"])["peers"] if p["id"] == "c" * 32)
    proposal = hub.location_command(
        "room-one",
        "a",
        "propose",
        Proposal(request_id=uuid4().hex, location="gossip", role="visit", recipients=["b" * 32]),
    )
    assert len(view(media, "a", conn["a"])["peers"]) == 2
    hub.location_command(
        "room-one",
        "b",
        "answer",
        ProposalAnswer(request_id=uuid4().hex, proposal_id=proposal["id"], accept=True),
    )
    assert [p["id"] for p in view(media, "a", conn["a"])["peers"]] == ["c" * 32]
    assert view(media, "b", conn["b"])["peers"] == []
    hub.location_command(
        "room-one",
        "a",
        "answer",
        ProposalAnswer(request_id=uuid4().hex, proposal_id=proposal["id"], accept=True),
    )
    assert [p["id"] for p in view(media, "a", conn["a"])["peers"]] == ["b" * 32]
    assert view(media, "c", conn["c"])["peers"] == []
    assert (
        media.command("room-one", "a", conn["a"], offer("c" * 32, old_pair)) == "MEDIA_STALE_PEER"
    )
    hub.location_command("room-one", "a", "move", Move(request_id=uuid4().hex, location="lounge"))
    assert [p["id"] for p in view(media, "a", conn["a"])["peers"]] == ["c" * 32]


def test_video_format_is_validated_and_private_to_admitted_peers(setup):
    _, media, conn, add = setup
    add("c", "room-two")
    assert join(media, "a", conn["a"]) is None
    assert join(media, "b", conn["b"]) is None
    tracks = {"type": "media.tracks", "microphone": False, "camera": True}
    assert media.command("room-one", "a", conn["a"], {**tracks, "video_format": "chroma"}) is None
    assert view(media, "b", conn["b"])["peers"][0]["video_format"] == "chroma"
    assert (
        media.command("room-one", "a", conn["a"], {**tracks, "video_format": "arbitrary"})
        == "MEDIA_INVALID"
    )
    assert (
        media.command(
            "room-one", "a", conn["a"], {**tracks, "camera": False, "video_format": "chroma"}
        )
        == "MEDIA_INVALID"
    )
    assert media.command("room-one", "a", conn["a"], {**tracks, "video_format": "fallback"}) is None
    assert view(media, "b", conn["b"])["peers"][0]["video_format"] == "fallback"
    assert media.command("room-one", "a", conn["a"], {**tracks, "camera": False}) is None
    assert "video_format" not in view(media, "b", conn["b"])["peers"][0]
