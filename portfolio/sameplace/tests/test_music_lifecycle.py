"""Lifecycle bridge with the real MediaState and a deliberately synthetic Hub port.

Actual Hub integration is exercised separately in test_music_lifecycle_hub.py.
No HTTP, hosted identity, RTP or enabled production configuration is implied.
"""

from dataclasses import replace
from threading import RLock
from types import SimpleNamespace
from uuid import uuid4

import pytest

from sameplace.decor.music_catalogue import CatalogueError
from sameplace.decor.music_lifecycle import MusicLifecycle, transient_socket_loss
from sameplace.media.signaling import MediaState


def token():
    return uuid4().hex


def public_id(uid):
    return {"owner": "a", "guest": "b", "other": "c"}[uid] * 32


class Port:
    def __init__(self):
        self.now = 100.0
        self.lock = RLock()
        self.meetings = {}
        self.notifications = []
        self.wakeups = SimpleNamespace(notify=self.notifications.append)

    def clock(self):
        return self.now

    def wall(self):
        return 1700000000000 + round(self.now * 1000)

    def alive(self, slug, uid, connection):
        meeting = self.meetings.get(slug)
        person = meeting.people.get(uid) if meeting else None
        return bool(person and person.connections.get(connection, 0) > self.now)


class Harness:
    def __init__(self, monkeypatch):
        self.hub = Port()
        self.enabled = True
        self.media_enabled = True
        self.layout = True
        self.media = MediaState(
            self.hub,
            lambda: self.media_enabled,
            lambda: [],
            lambda: 6,
            lambda: self.layout,
        )
        # Only the activity channel adapter is synthetic in this unit test.
        monkeypatch.setattr(
            "sameplace.media.scope.same_scope",
            lambda meeting, a, b: (
                meeting.local_chat.memberships[a][0] == meeting.local_chat.memberships[b][0]
            ),
        )
        self.life = MusicLifecycle(
            self.hub,
            self.media,
            public_id,
            enabled=lambda: self.enabled,
            registry=lambda: {"radio": {"available": True, "mode": "live_radio"}},
        )
        self.hub.music_lifecycle = self.life
        self.meeting = SimpleNamespace(
            id=token(),
            people={},
            sequence=0,
            local_chat=SimpleNamespace(memberships={}, channels={"lounge": {}, "gossip": {}}),
        )
        self.hub.meetings["room"] = self.meeting
        self.owner = self.add("owner")
        self.guest = self.add("guest")

    def add(self, uid, location="lounge", *, layout=2, join=True):
        person = self.meeting.people.get(uid)
        if person is None:
            person = self.meeting.people[uid] = SimpleNamespace(
                public_id=public_id(uid), connections={}
            )
            self.meeting.local_chat.memberships[uid] = (location, token())
        conn = token()
        person.connections[conn] = self.hub.now + 90
        if join:
            assert (
                self.media.command(
                    "room",
                    uid,
                    conn,
                    {"type": "media.join", "scope_protocol": 2, "track_layout_version": layout},
                )
                is None
            )
        return self.life.scope_for("room", uid, conn)

    def publish(self, scope):
        consent = self.life.set_consent(scope, True, None)
        self.life.require_consent(scope, consent)
        cat = self.life.catalogue
        gen = cat.begin(scope, None, token(), 1, 0)
        cat.append(
            scope,
            gen,
            0,
            "tracks",
            [{"id": "1" * 32, "title": "Song", "artist": "", "duration_ms": 60000}],
        )
        cat.commit(scope, gen)
        return consent, gen

    def play(self):
        consent, gen = self.publish(self.owner)
        player = self.life.controller(self.guest)
        player.command(
            self.guest,
            token(),
            0,
            "select",
            {
                "source": {
                    "kind": "personal",
                    "publisher_id": self.owner.publisher_id,
                    "generation": gen,
                    "playlist_id": None,
                    "track_id": "1" * 32,
                }
            },
        )
        player.command(self.guest, token(), 1, "play", {})
        player.event(self.owner, token(), 2, player.state.epoch, gen, "ready")
        return consent, gen, player

    def move(self, scope, location):
        uid = "owner" if scope.publisher_id == public_id("owner") else "guest"
        self.meeting.local_chat.memberships[uid] = (location, token())
        self.life.sync()
        self.media.observe(self.meeting)
        return self.life.scope_for("room", uid, scope.connection_id)


@pytest.fixture
def h(monkeypatch):
    return Harness(monkeypatch)


def test_flags_and_consent_fail_closed(h):
    assert h.life.authorize(h.owner, False)
    assert not h.life.authorize(h.owner, True)
    h.enabled = False
    assert not h.life.authorize(h.owner, False)
    with pytest.raises(CatalogueError):
        h.life.set_consent(h.owner, True, None)


def test_passive_tab_and_legacy_endpoint_cannot_publish(h):
    passive = h.add("owner", join=False)
    legacy = h.add("other", layout=1)
    for scope in (passive, legacy):
        assert h.life.authorize(scope, False)
        with pytest.raises(CatalogueError):
            h.life.set_consent(scope, True, None)


def test_consent_generation_prevents_stale_enable_and_batches(h):
    first, gen = h.publish(h.owner)
    revoked = h.life.set_consent(h.owner, False, first)
    assert revoked != first
    assert h.life.catalogue.publishers(h.guest) == []
    with pytest.raises(CatalogueError):
        h.life.set_consent(h.owner, True, first)
    second = h.life.set_consent(h.owner, True, revoked)
    assert second != first
    with pytest.raises(CatalogueError):
        h.life.require_consent(h.owner, first)
    with pytest.raises(CatalogueError):
        h.life.catalogue.page(h.guest, h.owner.publisher_id, gen, "tracks", 0)
    h.life.require_consent(h.owner, second)


def test_explicit_media_leave_uses_fallback(h):
    _, _, player = h.play()
    before = h.meeting.sequence
    assert h.media.command("room", "owner", h.owner.connection_id, {"type": "media.leave"}) is None
    assert player.state.radio == "radio" and player.state.personal is None
    assert h.life.catalogue.publishers(h.guest) == []
    assert h.meeting.sequence > before


def test_transient_disconnect_revokes_before_recovery(h):
    _, _, player = h.play()
    h.hub.now += 2
    h.media.disconnect("room", "owner", h.owner.connection_id, transient=True)
    assert player.state.readiness == "recovering"
    assert player.state.position_ms == 2000
    assert player.state.deadline == h.hub.now + 30
    assert h.life.catalogue.publishers(h.guest) == []
    assert not h.life.authorize(h.owner, True)
    assert h.media.state("room", "guest", h.guest.connection_id)[0]["peers"] == []
    h.life.sync()
    assert player.state.readiness == "recovering"


def test_return_requires_fresh_scope_and_generation(h):
    _, old_generation, player = h.play()
    old = h.owner
    h.media.disconnect("room", "owner", old.connection_id, transient=True)
    del h.meeting.people["owner"]
    del h.meeting.local_chat.memberships["owner"]
    h.life.sync()
    new = h.add("owner")
    _, generation = h.publish(new)
    assert generation != old_generation
    player.restore(new, generation, player.state.epoch)
    assert player.state.readiness == "preparing"
    h.media.disconnect("room", "owner", old.connection_id, transient=False)
    assert player.state.readiness == "preparing"
    player.event(new, token(), player.state.revision, player.state.epoch, generation, "ready")
    assert player.state.readiness == "ready"


def test_exact_deadline_and_no_automatic_resume(h):
    _, _, player = h.play()
    h.media.disconnect("room", "owner", h.owner.connection_id, transient=True)
    h.hub.now += 30
    before = h.meeting.sequence
    h.life.sync()
    assert player.state.radio == "radio" and player.state.personal is None
    assert h.meeting.sequence > before
    new = h.add("owner")
    h.publish(new)
    assert player.state.radio == "radio"


def test_move_a_b_a_rotates_membership_and_fails_closed(h):
    _, _, player = h.play()
    old = h.owner
    moved = h.move(old, "gossip")
    assert player.state.radio == "radio"
    assert not h.life.authorize(old, False)
    assert h.life.catalogue.publishers(h.guest) == []
    returned = h.move(moved, "lounge")
    assert returned.membership_id != old.membership_id
    assert not h.life.authorize(old, True)
    assert not h.life.authorize(returned, True)


def test_passive_disconnect_cannot_revoke_active_publication(h):
    _, gen, player = h.play()
    passive = h.add("owner", join=False)
    h.media.disconnect("room", "owner", passive.connection_id)
    h.life.connection_lost(h.meeting, "owner", passive.connection_id)
    assert player.state.readiness == "ready"
    assert h.life.catalogue.is_current(h.owner, gen)


def test_explicit_ban_cancels_absent_owner_recovery(h):
    _, _, player = h.play()
    h.media.disconnect("room", "owner", h.owner.connection_id, transient=True)
    del h.meeting.people["owner"]
    del h.meeting.local_chat.memberships["owner"]
    h.life.invalidate(h.meeting, "owner")
    assert player.state.personal is None
    assert player.state.radio == "radio"


def test_expiry_is_classified_before_generic_cleanup(h):
    _, _, player = h.play()
    h.hub.now += 90
    h.life.expire_connections(h.hub.now)
    assert player.state.readiness == "recovering"
    h.life.sync()
    assert player.state.readiness == "recovering"


def test_withdrawal_stops_playback_and_discards_staging(h):
    consent, gen, player = h.play()
    cat = h.life.catalogue
    stage = cat.begin(h.owner, gen, token(), 1, 0)
    h.life.set_consent(h.owner, False, consent)
    assert player.state.personal is None
    assert cat.publishers(h.guest) == []
    with pytest.raises(CatalogueError):
        cat.commit(h.owner, stage)


@pytest.mark.parametrize("flag", ["enabled", "media_enabled", "layout"])
def test_flag_disable_reclaims_everything(h, flag):
    h.play()
    setattr(h, flag, False)
    h.life.sync()
    assert not h.life.controllers and not h.life.consents
    setattr(h, flag, True)
    assert h.life.catalogue.publishers(h.guest) == []


def test_meeting_expiry_reclaims_catalogue_and_controllers(h):
    h.play()
    del h.hub.meetings["room"]
    h.life.sync()
    assert not h.life.controllers and not h.life.consents
    assert not h.life.authorize(h.guest, False)


def test_moderation_is_not_exposed_by_lifecycle(h):
    player = h.life.controller(h.guest)
    assert not player.moderator(h.guest)


def test_stale_scope_cannot_request_controller(h):
    stale = replace(h.owner, membership_id=token())
    with pytest.raises(CatalogueError):
        h.life.controller(stale)


@pytest.mark.parametrize(
    "reason,code,expected",
    [
        ("peer_disconnect", 1006, True),
        ("peer_disconnect", 1000, False),
        ("peer_disconnect", 1001, False),
        ("client_heartbeat_timeout", 4000, True),
        ("client_ws_transport_error", 4000, True),
        ("client_snapshot_timeout", 4000, True),
        ("client_client_reconnect", 4000, True),
        ("client_invalid_server_frame", 4000, False),
        ("REALTIME_REVOKED", 4403, False),
        ("unknown", None, False),
    ],
)
def test_socket_loss_classification(reason, code, expected):
    assert transient_socket_loss(reason, code) is expected


def test_explicit_departure_from_fresh_endpoint_cancels_pending_recovery(h):
    _, _, player = h.play()
    h.media.disconnect("room", "owner", h.owner.connection_id, transient=True)
    assert player.state.readiness == "recovering"
    new = h.add("owner")
    assert not h.life.authorize(new, True)
    h.media.disconnect("room", "owner", new.connection_id)
    assert player.state.personal is None
    assert player.state.radio == "radio"
