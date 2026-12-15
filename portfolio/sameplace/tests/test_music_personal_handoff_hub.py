"""Actual Hub, catalogue and playback regression, without browser transport."""

import pytest

from sameplace.decor.music_handoff_personal import pending
from test_music_handoff_hub import bind_current, choose_radio, meeting, move, scope
from test_music_handoff_hub import h as h
from test_music_lifecycle_hub import token


def play_personal(h, *, paused=False, queued=False):
    player = choose_radio(h)
    generation = h.publish(h.owner)
    with h.hub.lock:
        if queued:
            player.sync_queue(h.owner)
            row = player.queue.entries[0]
            player.command(h.guest, token(), player.state.revision, "queue_select", {"id": row.id})
        else:
            player.command(
                h.guest,
                token(),
                player.state.revision,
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
        if player.state.desired != "playing":
            player.command(h.guest, token(), player.state.revision, "play", {})
        player.event(
            h.owner, token(), player.state.revision, player.state.epoch, generation, "ready"
        )
        player.command(h.guest, token(), player.state.revision, "seek", {"position_ms": 12345})
        if player.state.readiness == "preparing":
            player.event(
                h.owner, token(), player.state.revision, player.state.epoch, generation, "ready"
            )
        if paused:
            player.command(h.guest, token(), player.state.revision, "pause", {})
        h.life._notify(h.owner.meeting_id)
        return player, generation


@pytest.mark.parametrize("paused", [False, True])
def test_owner_first_requires_new_publication_and_preserves_position(h, paused):
    original, old_generation = play_personal(h, paused=paused)
    old_scope = h.owner
    move(h, "owner", "table")
    with h.hub.lock:
        current = scope(h, "owner")
        target = bind_current(h, "owner")
        assert pending(target) is not None
        assert target.state.personal is None and target.state.desired == "stopped"
        assert not h.life.authorize(old_scope, True)
        assert not h.life.catalogue.is_current(old_scope, old_generation)
        assert not h.life.activate_handoff(meeting(h), target, current)
        assert original.state.personal is None and original.state.radio == "other"
    new_generation = h.publish(current)
    with h.hub.lock:
        assert new_generation != old_generation
        assert h.life.activate_handoff(meeting(h), target, current)
        assert target.state.personal.scope == current
        assert target.state.personal.generation == new_generation
        assert target.state.position_ms == 12345
        assert target.state.desired == ("paused" if paused else "playing")
        assert not h.life.activate_handoff(meeting(h), target, current)


def test_stop_in_target_beats_late_personal_publication(h):
    play_personal(h)
    move(h, "owner", "table")
    with h.hub.lock:
        current = scope(h, "owner")
        target = bind_current(h, "owner")
        assert pending(target) is not None
        target.command(current, token(), target.state.revision, "stop", {})
    h.publish(current)
    with h.hub.lock:
        assert not h.life.activate_handoff(meeting(h), target, current)
        assert target.state.personal is None and target.state.desired == "stopped"
        assert pending(target) is None


def test_explicit_move_from_shared_queue_uses_reserve(h):
    player, _ = play_personal(h, queued=True)
    # Another valid publication/queue row must not be auto-selected when owner leaves.
    guest_generation = h.publish(h.guest)
    with h.hub.lock:
        player.sync_queue(h.guest)
        assert h.life.catalogue.is_current(h.guest, guest_generation)
        assert len(player.queue.entries) >= 2
    move(h, "owner", "table")
    with h.hub.lock:
        assert player.state.personal is None
        assert player.state.radio == "other" and player.state.desired == "playing"


def test_existing_durable_stop_prevents_personal_intent(h):
    play_personal(h)
    move(h, "owner", "table")
    from test_music_handoff_hub import DEFAULT

    with h.hub.lock:
        target = bind_current(h, "owner", dict(DEFAULT, revision=1, started_at_ms=1))
        assert pending(target) is None
        assert target.state.desired == "stopped"


def queued_departure_fixture(h):
    player, generation = play_personal(h, queued=True)
    guest_generation = h.publish(h.guest)
    with h.hub.lock:
        player.sync_queue(h.guest)
        # Explicitly prove a different publisher could be selected next.
        rows = player.queue_view(h.guest)["entries"]
        assert len(rows) == 2
        assert rows[0]["publisher_id"] == h.owner.publisher_id
        assert rows[1]["publisher_id"] == h.guest.publisher_id
        assert player.state.queue_entry == rows[0]["id"]
        assert h.life.catalogue.is_current(h.guest, guest_generation)
    return player, generation, guest_generation


@pytest.mark.parametrize("desired", ["playing", "paused", "stopped"])
@pytest.mark.parametrize("full_exit", [True, False])
def test_explicit_departure_from_queue_uses_reserve_without_losing_other_rows(
    h, desired, full_exit
):
    player, generation, guest_generation = queued_departure_fixture(h)
    with h.hub.lock:
        if desired != "playing":
            player.command(
                h.guest,
                token(),
                player.state.revision,
                "pause" if desired == "paused" else "stop",
                {},
            )
        old_epoch = player.state.epoch
    # Closing a passive tab is not the active publisher's departure.
    passive = h.add("owner", join=False)
    h.hub.leave("room-one", "owner", passive.connection_id)
    assert player.state.epoch == old_epoch
    assert h.life.catalogue.is_current(h.owner, generation)
    if full_exit:
        h.disconnect(transient=False)
    else:
        h.media.disconnect("room-one", "owner", h.owner.connection_id, transient=False)
    with h.hub.lock:
        assert player.state.personal is None
        assert player.state.radio == "other"
        assert player.state.desired == desired
        assert player.state.queue_entry is None
        assert player.state.epoch != old_epoch
        assert not h.life.catalogue.is_current(h.owner, generation)
        assert h.life.catalogue.is_current(h.guest, guest_generation)
        rows = player.queue_view(h.guest)["entries"]
        assert any(row["publisher_id"] == h.guest.publisher_id for row in rows)
        assert not any(row["publisher_id"] == h.owner.publisher_id for row in rows)


def test_final_departure_before_republish_cancels_recovery_to_radio(h):
    player, _, guest_generation = queued_departure_fixture(h)
    h.disconnect(transient=True)
    assert player.state.readiness == "recovering"
    # The returning account has no active media endpoint or fresh consent yet.
    returned = h.add("owner", join=False)
    assert player.state.readiness == "recovering"
    h.hub.leave("room-one", "owner", returned.connection_id, transient=False)
    with h.hub.lock:
        assert player.state.personal is None
        assert player.state.radio == "other" and player.state.desired == "playing"
        assert h.life.catalogue.is_current(h.guest, guest_generation)
