"""Integration with the actual Hub and MediaState; no database or browser transport.

These tests deliberately exercise real admission, presence, location moves,
lease expiry and invalidation rather than invoking lifecycle callbacks directly.
"""

from uuid import uuid4

import pytest

from sameplace.decor.music_catalogue import CatalogueError
from sameplace.decor.music_lifecycle import MusicLifecycle
from sameplace.media.signaling import MediaState
from sameplace.social.hub import GRACE_SECONDS, LEASE_SECONDS, Hub
from sameplace.social.models import Move
from sameplace.social.service import public_id


def token():
    return uuid4().hex


class Harness:
    def __init__(self):
        self.now = 100.0
        self.hub = Hub(clock=lambda: self.now, wall=lambda: round(self.now * 1000))
        self.media = MediaState(self.hub, lambda: True, lambda: [], lambda: 6, lambda: True)
        self.enabled = True
        self.life = MusicLifecycle(
            self.hub,
            self.media,
            public_id,
            enabled=lambda: self.enabled,
            registry=lambda: {"radio": {"mode": "live_radio", "available": True}},
        )
        self.hub.music_lifecycle = self.life
        self.owner = self.add("owner")
        self.guest = self.add("guest")

    def add(self, uid, *, join=True):
        slug = "room-one"
        access = {
            "room": {"slug": slug, "id": slug, "status": "active", "capacity": 6},
            "limits": {"active_rooms": 4, "active_participants": 20, "capacity_ceiling": 6},
            "profile": {
                "public_id": public_id(uid),
                "nickname": uid,
                "avatar": "initials",
                "privacy": {"show_online": False, "show_last_seen": False},
            },
        }
        origin = "https://example.invalid"
        ticket = self.hub.consume(self.hub.issue(uid, slug, origin, "credential"), origin)
        connection = self.hub.admit(ticket, access, self.hub.version())
        if join:
            assert (
                self.media.command(
                    slug,
                    uid,
                    connection,
                    {"type": "media.join", "scope_protocol": 2, "track_layout_version": 2},
                )
                is None
            )
        with self.hub.lock:
            return self.life.scope_for(slug, uid, connection)

    def publish(self, scope):
        with self.hub.lock:
            consent = self.life.set_consent(scope, True, None)
            self.life.require_consent(scope, consent)
            cat = self.life.catalogue
            generation = cat.begin(scope, None, token(), 1, 0)
            cat.append(
                scope,
                generation,
                0,
                "tracks",
                [{"id": "1" * 32, "title": "Song", "artist": "", "duration_ms": 60000}],
            )
            cat.commit(scope, generation)
            return generation

    def play(self):
        generation = self.publish(self.owner)
        with self.hub.lock:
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
                        "generation": generation,
                        "playlist_id": None,
                        "track_id": "1" * 32,
                    }
                },
            )
            player.command(self.guest, token(), 1, "play", {})
            player.event(self.owner, token(), 2, player.state.epoch, generation, "ready")
        return player, generation

    def disconnect(self, *, transient):
        # The real WebSocket finally invokes these same two ports in order.
        self.media.disconnect("room-one", "owner", self.owner.connection_id, transient=transient)
        self.hub.leave("room-one", "owner", self.owner.connection_id, transient=transient)


@pytest.fixture
def h():
    return Harness()


def test_real_hub_move_rotates_authority(h):
    player, _ = h.play()
    h.hub.move("room-one", "owner", Move(request_id=token(), location="table"))
    assert player.state.personal is None and player.state.radio == "radio"
    h.hub.move("room-one", "owner", Move(request_id=token(), location="lounge"))
    with h.hub.lock:
        current = h.life.scope_for("room-one", "owner", h.owner.connection_id)
        assert current.membership_id != h.owner.membership_id
        assert not h.life.authorize(h.owner, False)
        assert not h.life.authorize(current, True)
        assert h.life.catalogue.publishers(h.guest) == []


def test_real_hub_transient_return_and_stale_disconnect(h):
    player, old = h.play()
    h.disconnect(transient=True)
    assert player.state.readiness == "recovering"
    new = h.add("owner")
    fresh = h.publish(new)
    assert fresh != old
    with h.hub.lock:
        player.restore(new, fresh, player.state.epoch)
    h.disconnect(transient=False)  # Old connection must have no effect.
    with h.hub.lock:
        assert player.state.readiness == "preparing"
        player.event(new, token(), player.state.revision, player.state.epoch, fresh, "ready")
        assert player.state.readiness == "ready"


def test_real_hub_passive_tab_leave_and_active_owner_leave(h):
    player, generation = h.play()
    passive = h.add("owner", join=False)
    h.hub.leave("room-one", "owner", passive.connection_id)
    with h.hub.lock:
        assert h.life.catalogue.is_current(h.owner, generation)
    h.disconnect(transient=False)
    assert player.state.personal is None and player.state.radio == "radio"


def test_real_hub_lease_expiry_recovery_and_deadline(h):
    player, _ = h.play()
    h.now += LEASE_SECONDS - 1
    assert h.hub.ping("room-one", "guest", h.guest.connection_id)
    h.now += 1
    assert h.hub.alive("room-one", "guest", h.guest.connection_id)
    assert player.state.readiness == "recovering"
    deadline = player.state.deadline
    assert deadline == h.now + 30
    h.now = deadline
    assert h.hub.alive("room-one", "guest", h.guest.connection_id)
    assert player.state.personal is None and player.state.radio == "radio"


def test_real_hub_invalidate_absent_publisher_cancels_recovery(h):
    player, _ = h.play()
    h.disconnect(transient=True)
    assert player.state.readiness == "recovering"
    h.hub.invalidate("room-one", "owner")
    assert player.state.personal is None and player.state.radio == "radio"


def test_real_hub_archive_and_expired_meeting_release_state(h):
    player, _ = h.play()
    h.hub.invalidate("room-one")
    assert player.state.personal is None
    h.now += GRACE_SECONDS
    assert not h.hub.alive("room-one", "guest", h.guest.connection_id)
    assert not h.hub.meetings
    assert not h.life.consents and not h.life.controllers
    with h.hub.lock, pytest.raises(CatalogueError):
        h.life.scope_for("room-one", "owner", h.owner.connection_id)


def test_continuity_hint_is_ready_and_membership_scoped(h):
    player, _ = h.play()
    with h.hub.lock:
        owner_hint = h.life.hint("room-one", "owner", h.owner.connection_id)
        guest_hint = h.life.hint("room-one", "guest", h.guest.connection_id)
        assert set(owner_hint) == {"protocol", "catalogue_version"}
        owner = h.life.continuity_hint(
            "room-one", "owner", h.owner.connection_id, owner_hint["catalogue_version"]
        )
        guest = h.life.continuity_hint(
            "room-one", "guest", h.guest.connection_id, guest_hint["catalogue_version"]
        )
        assert owner["epoch"] == guest["epoch"] == player.state.epoch
        assert owner["membership_id"] == h.owner.membership_id
        assert guest["membership_id"] == h.guest.membership_id
        player.command(h.guest, token(), player.state.revision, "stop", {})
        assert (
            h.life.continuity_hint(
                "room-one", "owner", h.owner.connection_id, owner_hint["catalogue_version"]
            )
            is None
        )
