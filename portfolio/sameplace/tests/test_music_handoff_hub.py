"""Integration on the actual Hub, radio bridge, catalogue and MediaState."""

import pytest

from sameplace.decor.music_radio_bridge import bind
from sameplace.social.models import Move
from test_music_lifecycle_hub import Harness, token


DEFAULT = {
    "revision": 0,
    "source_id": "radio_roks",
    "playback": "stopped",
    "position_ms": 0,
    "started_at_ms": 0,
    "changed_by": None,
}


@pytest.fixture
def h():
    world = Harness()
    world.life.registry = lambda: {
        "radio_roks": {"mode": "live_radio", "available": True},
        "other": {"mode": "live_radio", "available": True},
    }
    return world


def meeting(h):
    return h.hub.meetings["room-one"]


def scope(h, uid):
    return h.life.scope_for("room-one", uid, getattr(h, uid).connection_id)


def bind_current(h, uid, seed=DEFAULT):
    return bind(h.life, scope(h, uid), meeting(h), seed, h.hub.wall())


def move(h, uid, target):
    h.hub.move("room-one", uid, Move(request_id=token(), location=target))


def choose_radio(h, *, paused=False):
    with h.hub.lock:
        player = bind_current(h, "owner")
        current = scope(h, "owner")
        player.command(
            current,
            token(),
            player.state.revision,
            "select",
            {"source": {"kind": "radio", "source_id": "other"}},
        )
        if player.state.desired != "playing":
            player.command(current, token(), player.state.revision, "play", {})
        if paused:
            player.command(current, token(), player.state.revision, "pause", {})
        h.life._notify(current.meeting_id)
        return player


@pytest.mark.parametrize("paused", [False, True])
def test_real_move_keeps_radio_and_uses_independent_controller(h, paused):
    original = choose_radio(h, paused=paused)
    old = h.owner
    move(h, "owner", "table")
    with h.hub.lock:
        target = bind_current(h, "owner")
        assert target is not original
        assert target.state.radio == original.state.radio == "other"
        assert target.state.desired == original.state.desired == ("paused" if paused else "playing")
        assert not h.life.authorize(old, False)
        assert target.state.epoch != original.state.epoch
    move(h, "guest", "table")
    with h.hub.lock:
        assert bind_current(h, "guest") is target
        target.command(scope(h, "guest"), token(), target.state.revision, "stop", {})
        assert original.state.desired == ("paused" if paused else "playing")
    move(h, "owner", "lounge")
    with h.hub.lock:
        assert bind_current(h, "owner") is original
        assert original.state.radio == "other"


def test_existing_empty_lounge_stop_beats_playing_table(h):
    original = choose_radio(h)
    move(h, "owner", "table")
    with h.hub.lock:
        table = bind_current(h, "owner")
        assert table.state.radio == "other"
        original.command(scope(h, "guest"), token(), original.state.revision, "stop", {})
        h.life._notify(h.guest.meeting_id)
    move(h, "guest", "table")
    move(h, "owner", "lounge")
    with h.hub.lock:
        assert bind_current(h, "owner") is original
        assert original.state.desired == "stopped"


def test_durable_stop_wins_at_first_table_bind(h):
    choose_radio(h)
    move(h, "owner", "table")
    with h.hub.lock:
        player = bind_current(h, "owner", dict(DEFAULT, revision=1, started_at_ms=1))
        assert player.state.radio == "radio_roks"
        assert player.state.desired == "stopped"


def test_maintenance_only_sync_does_not_create_handoff(h):
    choose_radio(h)
    with h.hub.lock:
        meeting(h).people["owner"].location = "table"
        h.hub.sync_local_chat(meeting(h))
        assert not h.life.radio_handoffs
        assert bind_current(h, "owner").state.radio != "other"


def test_pending_table_seed_removed_when_last_person_leaves(h):
    choose_radio(h)
    move(h, "owner", "table")
    assert (h.owner.meeting_id, "table") in h.life.radio_handoffs
    move(h, "owner", "lounge")
    assert (h.owner.meeting_id, "table") not in h.life.radio_handoffs


def test_disabled_bridge_clears_pending_seed(h):
    choose_radio(h)
    move(h, "owner", "table")
    assert h.life.radio_handoffs
    h.enabled = False
    with h.hub.lock:
        h.life.sync()
    assert not h.life.radio_handoffs


def test_guest_first_reserve_cannot_be_replaced_by_later_owner(h):
    original = choose_radio(h)
    generation = h.publish(h.owner)
    with h.hub.lock:
        original.command(
            h.guest,
            token(),
            original.state.revision,
            "select",
            {
                "source": {
                    "kind": "personal",
                    "publisher_id": h.owner.publisher_id,
                    "generation": generation,
                    "playlist_id": None,
                    "track_id": "1" * 32,
                }
            },
        )
        if original.state.desired != "playing":
            original.command(h.guest, token(), original.state.revision, "play", {})
        original.event(
            h.owner, token(), original.state.revision, original.state.epoch, generation, "ready"
        )
        h.life._notify(h.owner.meeting_id)
    move(h, "guest", "table")
    with h.hub.lock:
        target = bind_current(h, "guest")
        assert target.state.radio == "other" and target.state.personal is None
        assert original.state.personal is not None
    move(h, "owner", "table")
    with h.hub.lock:
        assert bind_current(h, "owner") is target
        assert target.state.personal is None and target.state.radio == "other"


def test_guarded_cross_activity_acceptance_carries_radio_only_on_first_entry(monkeypatch):
    # Existing real coordinator/MemoryStore world uses injected transport ports.
    from types import SimpleNamespace

    from sameplace.decor.music_lifecycle import MusicLifecycle
    from sameplace.social.hub import Hub
    from test_launch_cross_activity import answer, company, propose
    from test_room_sdk import CONNECTION

    w, old = company(monkeypatch)
    w.hub.wall = lambda: 10000
    w.hub.wakeups = SimpleNamespace(notify=lambda _meeting: None)
    w.hub.sync_local_chat = lambda meeting, **kwargs: Hub.sync_local_chat(w.hub, meeting, **kwargs)
    w.hub._touch = w.hub.sync_local_chat
    life = MusicLifecycle(
        w.hub,
        SimpleNamespace(enabled=lambda: True, music_layout=lambda: True),
        lambda uid: w.meeting.people[uid].public_id,
        enabled=lambda: True,
        registry=lambda: {
            "radio_roks": {"mode": "live_radio", "available": True},
            "other": {"mode": "live_radio", "available": True},
        },
    )
    w.hub.music_lifecycle = life

    def scoped_bind(uid):
        current = life.scope_for("test", uid, CONNECTION)
        return current, bind(life, current, w.meeting, DEFAULT, w.hub.wall())

    with w.hub.lock:
        current, original = scoped_bind("guest")
        assert current.location_id == old
        original.command(
            current, token(), original.state.revision, "radio_play", {"source_id": "other"}
        )
        life._notify(w.meeting.id)
    propose(w)
    new = w.meeting.activity_space
    assert new.id != old and not life.radio_handoffs
    answer(w, "guest", new)
    with w.hub.lock:
        assert life.radio_handoffs[(w.meeting.id, new.id)].source_id == "other"
        current, target = scoped_bind("guest")
        assert current.location_id == new.id
        assert target.state.radio == "other" and target.state.desired == "playing"
        target.command(current, token(), target.state.revision, "stop", {})
        life._notify(w.meeting.id)
    answer(w, "owner", new, request_id="d" * 32)
    with w.hub.lock:
        assert scoped_bind("owner")[1] is target
        assert target.state.desired == "stopped"
        assert original.state.desired == "playing"
