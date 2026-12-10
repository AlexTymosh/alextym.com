"""Test production signaling with bounded synthetic membership, no network or providers."""

from threading import RLock
from types import SimpleNamespace
from uuid import uuid4

import pytest

from sameplace.media import scope
from sameplace.media.signaling import MediaState, configured_music_layout
from sameplace.media.track_layout import join_layout, permits_signal


def join_frame(layout=None):
    frame = {"type": "media.join", "scope_protocol": 2}
    if layout is not None:
        frame["track_layout_version"] = layout
    return frame


def description(kinds=("audio", "video", "audio"), *, mids=None, port=9):
    if mids is None:
        mids = range(len(kinds))
    return "v=0\r\n" + "".join(
        f"m={kind} {port} UDP/TLS/RTP/SAVPF 111\r\na=mid:{mid}\r\na=sendrecv\r\n"
        for kind, mid in zip(kinds, mids)
    )


class SyntheticHub:
    def __init__(self):
        self.lock = RLock()
        self.media_observer = None
        self.wakeups = SimpleNamespace(notify=lambda _: None)
        self.meeting = SimpleNamespace(id=uuid4().hex, sequence=1, people={})
        self.meetings = {"room": self.meeting}
        self.locations = {}
        for uid in ("a", "b", "c"):
            self.add(uid)

    def add(self, uid):
        connection = uuid4().hex
        person = self.meeting.people.setdefault(
            uid, SimpleNamespace(public_id=uid * 32, connections={})
        )
        person.connections[connection] = 1
        self.locations[uid] = "lounge"
        return connection

    def clock(self):
        return 100.0

    def alive(self, slug, uid, connection):
        person = self.meeting.people.get(uid)
        return slug == "room" and person is not None and connection in person.connections


@pytest.fixture
def setup(monkeypatch):
    hub = SyntheticHub()
    monkeypatch.setattr(
        scope,
        "same_scope",
        lambda meeting, left, right: hub.locations[left] == hub.locations[right],
    )
    flag = {"enabled": False}
    media = MediaState(
        hub,
        enabled=lambda: True,
        ice_servers=lambda: [],
        capacity=lambda: 3,
        music_layout=lambda: flag["enabled"],
    )
    conn = {uid: next(iter(person.connections)) for uid, person in hub.meeting.people.items()}
    return hub, media, conn, flag


def command(media, conn, uid, frame):
    return media.command("room", uid, conn[uid], frame)


def state(media, conn, uid):
    return media.state("room", uid, conn[uid])[0]


def peer(media, conn, uid, other):
    return next(p for p in state(media, conn, uid)["peers"] if p["id"] == other * 32)


def offer(target, pair, sdp):
    return {
        "type": "media.signal",
        "target": target * 32,
        "pair": pair,
        "signal": {"kind": "offer", "sdp": sdp},
    }


def test_feature_defaults_off(monkeypatch):
    monkeypatch.delenv("SAMEPLACE_MUSIC_LAYOUT_ENABLED", raising=False)
    assert not configured_music_layout()
    monkeypatch.setenv("SAMEPLACE_MUSIC_LAYOUT_ENABLED", "TRUE")
    assert not configured_music_layout()
    monkeypatch.setenv("SAMEPLACE_MUSIC_LAYOUT_ENABLED", "true")
    assert configured_music_layout()


@pytest.mark.parametrize("value", [None, True, False, "2", 2.0, 0, 3, -1, []])
def test_unknown_explicit_layout_rejected(value):
    frame = {**join_frame(), "track_layout_version": value}
    assert join_layout(frame, True) is None


@pytest.mark.parametrize("value", [None, True, "2", 2.0, 1, 3])
def test_scope_protocol_still_required(value):
    assert join_layout({**join_frame(2), "scope_protocol": value}, True) is None


def test_legacy_and_disabled_joins(setup):
    _, media, conn, _ = setup
    assert "track_layout_max" not in state(media, conn, "a")
    assert command(media, conn, "a", join_frame(2)) == "MEDIA_INVALID"
    assert command(media, conn, "a", join_frame()) is None
    assert command(media, conn, "b", join_frame()) is None
    a = peer(media, conn, "a", "b")
    assert "track_layout_version" not in a
    assert a["pair"] == peer(media, conn, "b", "a")["pair"]
    assert command(media, conn, "a", offer("b", a["pair"], description())) == "MEDIA_INVALID"
    assert command(media, conn, "a", offer("b", a["pair"], description(("audio", "video")))) is None
    assert len(media.state("room", "b", conn["b"])[1]) == 1


def test_mixed_and_matching_endpoints(setup):
    _, media, conn, flag = setup
    flag["enabled"] = True
    assert state(media, conn, "a")["track_layout_max"] == 2
    assert command(media, conn, "a", join_frame(2)) is None
    assert command(media, conn, "b", join_frame()) is None
    assert command(media, conn, "c", join_frame(2)) is None
    assert peer(media, conn, "a", "b")["track_layout_version"] == 1
    assert "track_layout_version" not in peer(media, conn, "b", "a")
    ac = peer(media, conn, "a", "c")
    assert ac["track_layout_version"] == peer(media, conn, "c", "a")["track_layout_version"] == 2
    assert ac["pair"] == peer(media, conn, "c", "a")["pair"]
    assert command(media, conn, "a", offer("c", ac["pair"], description())) is None
    assert len(media.state("room", "c", conn["c"])[1]) == 1
    assert media.state("room", "b", conn["b"])[1] == []


def test_downgrade_rotates_pairs_and_purges_old_signals(setup):
    _, media, conn, flag = setup
    flag["enabled"] = True
    for uid in ("a", "b"):
        assert command(media, conn, uid, join_frame(2)) is None
    pair = peer(media, conn, "a", "b")["pair"]
    assert command(media, conn, "a", offer("b", pair, description())) is None
    flag["enabled"] = False
    new = peer(media, conn, "a", "b")
    assert new["track_layout_version"] == 1
    assert new["pair"] != pair
    assert media.state("room", "b", conn["b"])[1] == []
    assert command(media, conn, "a", offer("b", pair, description())) == "MEDIA_STALE_PEER"
    assert command(media, conn, "a", offer("b", new["pair"], description())) == "MEDIA_INVALID"
    flag["enabled"] = True
    restored = peer(media, conn, "a", "b")
    assert restored["track_layout_version"] == 2
    assert restored["pair"] not in (pair, new["pair"])


def test_tab_scope_and_rejoin_keep_authority(setup):
    hub, media, conn, flag = setup
    flag["enabled"] = True
    assert command(media, conn, "a", join_frame(2)) is None
    assert command(media, conn, "b", join_frame(2)) is None
    first = peer(media, conn, "a", "b")["pair"]
    assert command(media, conn, "a", join_frame()) == "MEDIA_INVALID"
    passive = hub.add("a")
    assert media.command("room", "a", passive, join_frame(2)) == "MEDIA_TAB_LIMIT"
    assert media.state("room", "a", passive)[0]["peers"] == []
    assert command(media, conn, "b", offer("a", first, description())) is None
    hub.locations["a"] = "table"
    media.observe(hub.meeting)
    assert not state(media, conn, "a")["peers"]
    assert media.state("room", "a", conn["a"])[1] == []
    hub.locations["a"] = "lounge"
    media.observe(hub.meeting)
    second = peer(media, conn, "a", "b")["pair"]
    assert second != first
    assert command(media, conn, "a", offer("b", first, description())) == "MEDIA_STALE_PEER"
    media.disconnect("room", "a", conn["a"])
    conn["a"] = passive
    assert command(media, conn, "a", join_frame()) is None
    new = peer(media, conn, "a", "b")
    assert "track_layout_version" not in new
    assert new["pair"] not in (first, second)
    assert peer(media, conn, "b", "a")["track_layout_version"] == 1


@pytest.mark.parametrize(
    "sdp",
    [
        "v=0\r\n",
        description(("audio", "video")),
        description(("audio", "audio", "video")),
        description(("audio", "video", "audio", "audio")),
        description(mids=[0, 1, 1]),
        description(mids=[0, 1, "bad mid"]),
        description(port=0),
        description().replace("a=mid:2\r\n", ""),
        description().replace("a=mid:2\r\n", "a=mid:2\r\na=mid:3\r\n"),
        description().replace("a=sendrecv", "a=inactive"),
    ],
)
def test_music_sdp_requires_exact_roles_and_valid_mids(sdp):
    assert not permits_signal(2, {"kind": "offer", "sdp": sdp})
    assert not permits_signal(2, {"kind": "answer", "sdp": sdp})


def test_music_signal_valid_and_ice_index_bounded():
    assert permits_signal(2, {"kind": "offer", "sdp": description()})
    assert permits_signal(2, {"kind": "answer", "sdp": description()})
    assert permits_signal(2, {"kind": "ice", "sdpMLineIndex": 2})
    assert not permits_signal(1, {"kind": "ice", "sdpMLineIndex": 2})
    assert not permits_signal(2, {"kind": "ice", "sdpMLineIndex": 3})
    assert permits_signal(1, {"kind": "ice", "sdpMLineIndex": None})


def test_invalid_music_description_is_not_relayed(setup):
    _, media, conn, flag = setup
    flag["enabled"] = True
    assert command(media, conn, "a", join_frame(2)) is None
    assert command(media, conn, "b", join_frame(2)) is None
    pair = peer(media, conn, "a", "b")["pair"]
    invalid = offer("b", pair, description(mids=[0, 1, 1]))
    assert command(media, conn, "a", invalid) == "MEDIA_INVALID"
    assert media.state("room", "b", conn["b"])[1] == []
    valid = offer("b", pair, description())
    assert command(media, conn, "a", valid) is None
    assert media.state("room", "b", conn["b"])[1][0]["signal"] == valid["signal"]
