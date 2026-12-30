"""Domain tests using the actual bounded catalogue, synthetic trusted scope/clock."""

from dataclasses import replace
from uuid import uuid4

import pytest
from sameplace.decor.music_catalogue import MusicCatalogues, Scope
from sameplace.decor.music_playback import LocationPlayback, PlaybackError


def token():
    return uuid4().hex


def person(meeting, location="lounge"):
    return Scope(meeting, location, token(), token(), token())


def track(i, duration=9000):
    return {"id": f"{i:032x}", "title": f"Song {i}", "artist": "", "duration_ms": duration}


class Harness:
    def __init__(self):
        meeting = token()
        self.owner = person(meeting)
        self.guest = person(meeting)
        self.admin = person(meeting)
        self.outsider = person(meeting, "gossip")
        self.active = {self.owner, self.guest, self.admin, self.outsider}
        self.publishers = {self.owner, self.outsider}
        self.now = 100.0
        self.radios = {
            "test_disco": {"available": True, "mode": "recorded", "duration_ms": 8000},
            "first": {"available": True, "mode": "live_radio", "duration_ms": None},
            "second": {"available": True, "mode": "live_radio", "duration_ms": None},
        }
        self.catalogue = MusicCatalogues(self.allowed, lambda: self.now)
        self.player = LocationPlayback(
            self.owner.location,
            self.catalogue,
            self.allowed,
            lambda scope: scope == self.admin,
            lambda: self.radios,
            lambda: self.now,
            lambda: 1700000000000 + int(self.now * 1000),
        )
        self.playlist_id = token()
        self.generation = self.publish(self.owner)

    def allowed(self, scope, publish):
        return scope in self.active and (not publish or scope in self.publishers)

    def publish(self, owner, *, expected=None, entries=None, duration=9000):
        ids = [track(i, duration) for i in (1, 2, 3)]
        cassette = {
            "id": self.playlist_id,
            "title": "Tape",
            "track_ids": entries
            if entries is not None
            else [ids[0]["id"], ids[1]["id"], ids[0]["id"]],
        }
        gen = self.catalogue.begin(owner, expected, token(), len(ids), 1)
        self.catalogue.append(owner, gen, 0, "tracks", ids)
        self.catalogue.append(owner, gen, 1, "playlists", [cassette])
        return self.catalogue.commit(owner, gen)

    def view(self, scope=None):
        return self.player.view(scope or self.guest)

    def cmd(self, action, payload=None, *, actor=None, request=None, revision=None):
        return self.player.command(
            actor or self.guest,
            request or token(),
            self.view()["revision"] if revision is None else revision,
            action,
            payload or {},
        )

    def personal(self, *, owner=None, gen=None, playlist=True, number=1):
        return {
            "kind": "personal",
            "publisher_id": (owner or self.owner).publisher_id,
            "generation": gen or self.generation,
            "playlist_id": self.playlist_id if playlist else None,
            "track_id": track(number)["id"],
        }

    def select(self, **options):
        self.cmd("select", {"source": self.personal(**options)})

    def radio(self, identifier):
        self.cmd("select", {"source": {"kind": "radio", "source_id": identifier}})

    def event(
        self, action, *, actor=None, revision=None, epoch=None, generation=None, request=None
    ):
        s = self.view()
        return self.player.event(
            actor or self.owner,
            request or token(),
            s["revision"] if revision is None else revision,
            epoch or s["playback_epoch"],
            generation or self.generation,
            action,
        )

    def start(self):
        self.select()
        self.cmd("play")
        self.event("ready")

    def disconnect(self, transient=True):
        self.active.remove(self.owner)
        self.publishers.remove(self.owner)
        assert self.player.loss(self.owner, self.generation, transient=transient)
        self.catalogue.sync()

    def reconnect(self, *, entries=None):
        new = replace(self.owner, connection_id=token(), membership_id=token())
        self.active.add(new)
        self.publishers.add(new)
        gen = self.publish(new, entries=entries)
        return new, gen


def test_shared_queue_cross_owner_advance_and_ownership():
    h = Harness()
    h.player.sync_queue(h.owner)
    h.publishers.add(h.guest)
    generation = h.publish(h.guest)
    h.player.sync_queue(h.guest)
    rows = h.player.queue_view(h.guest)["entries"]
    assert len(rows) == 6
    h.cmd("queue_move", {"id": rows[0]["id"], "before": None})
    assert h.player.queue_view(h.guest)["entries"][-1]["id"] == rows[0]["id"]
    error("ACCESS_DENIED", h.cmd, "queue_remove", {"id": rows[0]["id"]})
    h.cmd("queue_move", {"id": rows[0]["id"], "before": rows[1]["id"]})
    h.cmd("queue_move", {"id": rows[3]["id"], "before": rows[1]["id"]})
    h.cmd("queue_select", {"id": rows[0]["id"]})
    h.event("ready")
    h.event("ended")
    assert h.view()["source"]["publisher_id"] == h.guest.publisher_id
    assert h.view()["source"]["generation"] == generation
    assert h.view()["desired"] == "playing"
    h.event("ready", actor=h.guest, generation=generation)
    h.cmd("queue_remove", {"id": rows[3]["id"]})
    assert h.view()["source"]["publisher_id"] == h.owner.publisher_id


@pytest.fixture
def h():
    return Harness()


def error(code, fn, *args, **kwargs):
    with pytest.raises(PlaybackError) as exc:
        fn(*args, **kwargs)
    assert exc.value.code == code


def test_ready_fence_and_position(h):
    h.select()
    assert h.view()["desired"] == "stopped"
    h.cmd("play")
    assert h.view()["readiness"] == "preparing"
    h.now += 3
    assert h.view()["position_ms"] == 0
    h.event("ready")
    h.now += 2
    assert h.view()["position_ms"] == 2000
    h.cmd("pause")
    h.now += 4
    assert h.view()["position_ms"] == 2000
    assert h.view()["readiness"] == "idle"
    h.cmd("play")
    h.event("ready")
    assert h.view()["position_ms"] == 2000


def test_wrong_publisher_and_old_epoch_cannot_ack(h):
    h.select()
    h.cmd("play")
    old = h.view()["playback_epoch"]
    error("REALTIME_REVOKED", h.event, "ready", actor=h.guest)
    h.publishers.add(h.guest)
    error("MUSIC_EVENT_STALE", h.event, "ready", actor=h.guest)
    h.cmd("seek", {"position_ms": 3000})
    error("MUSIC_EVENT_STALE", h.event, "ready", epoch=old)
    h.event("ready")
    assert h.view()["position_ms"] == 3000


def test_exact_command_replay_and_stale_conflict(h):
    request, revision = token(), h.view()["revision"]
    payload = {"source": h.personal()}
    result = h.cmd("select", payload, request=request, revision=revision)
    assert h.cmd("select", payload, request=request, revision=revision) == result
    assert h.view()["revision"] == result
    error("REQUEST_CONFLICT", h.cmd, "stop", request=request, revision=revision)
    error("MUSIC_CONFLICT", h.cmd, "stop", revision=revision)


def test_end_replay_advances_once_repeated_entries_and_manual_previous(h):
    h.start()
    request = token()
    s = h.view()
    result = h.event("ended", request=request, revision=s["revision"], epoch=s["playback_epoch"])
    assert (
        h.event("ended", request=request, revision=s["revision"], epoch=s["playback_epoch"])
        == result
    )
    assert h.view()["source"]["track_id"] == track(2)["id"]
    h.event("ready")
    h.event("ended")
    assert h.view()["source"]["entry_index"] == 2
    assert h.view()["source"]["track_id"] == track(1)["id"]
    h.cmd("previous")
    assert h.view()["source"]["entry_index"] == 1


def test_repeat_off_one_all(h):
    h.start()
    assert h.view()["repeat"] == "all"
    h.cmd("repeat", {"mode": "one"})
    epoch = h.view()["playback_epoch"]
    h.event("ended")
    assert h.view()["source"]["entry_index"] == 0
    assert h.view()["playback_epoch"] != epoch
    h.cmd("next")  # manual next does not repeat the same song
    assert h.view()["source"]["entry_index"] == 1
    h.cmd("next")
    h.cmd("repeat", {"mode": "all"})
    h.cmd("next")
    assert h.view()["source"]["entry_index"] == 0
    h.cmd("repeat", {"mode": "off"})
    for _ in range(3):
        h.cmd("next")
    assert h.view()["desired"] == "stopped"


def test_shuffle_visits_each_entry_once(h):
    h.start()
    h.cmd("shuffle", {"enabled": True})
    seen = [h.view()["source"]["entry_index"]]
    for _ in range(2):
        h.cmd("next")
        seen.append(h.view()["source"]["entry_index"])
    assert sorted(seen) == [0, 1, 2]
    h.cmd("shuffle", {"enabled": False})
    assert h.player.state.order == (0, 1, 2)


def test_radio_selected_while_playing_and_recorded_seek(h):
    h.radio("test_disco")
    h.cmd("play")
    h.cmd("seek", {"position_ms": 7000})
    h.now += 2
    assert h.view()["position_ms"] == 1000
    h.radio("second")
    assert h.view()["readiness"] == "ready"
    assert h.view()["position_ms"] == 0
    error("INVALID_SEEK", h.cmd, "seek", {"position_ms": 1})
    h.select()
    assert h.view()["readiness"] == "preparing"
    h.event("failed")
    assert h.view()["source"] == {"kind": "radio", "source_id": "second"}
    assert h.view()["desired"] == "playing"


def test_explicit_departure_immediate_fallback_excludes_fixture(h):
    h.start()
    h.disconnect(False)
    assert h.view()["source"]["source_id"] == "first"
    assert h.view()["readiness"] == "ready"
    assert h.view()["deadline_ms"] is None


def test_no_approved_radio_means_stop(h):
    h.start()
    h.radios["first"]["available"] = False
    h.radios["second"]["available"] = False
    h.disconnect(False)
    assert h.view()["source"] == {"kind": "none"}
    assert h.view()["desired"] == "stopped"


@pytest.mark.parametrize("desired", ["paused", "stopped"])
def test_inactive_never_auto_starts_on_loss(h, desired):
    h.start()
    h.cmd("pause" if desired == "paused" else "stop")
    h.disconnect(False)
    assert h.view()["desired"] == desired
    assert h.view()["readiness"] == "idle"


def test_recovery_before_deadline_requires_fresh_catalogue_and_ack(h):
    h.start()
    h.now += 2
    original_epoch = h.view()["playback_epoch"]
    h.disconnect()
    waiting = h.view()
    assert waiting["readiness"] == "recovering"
    assert waiting["position_ms"] == 2000
    assert waiting["playback_epoch"] != original_epoch
    assert waiting["deadline_ms"] == waiting["server_now_ms"] + 30000
    h.now += 5
    assert h.view()["position_ms"] == 2000
    new, gen = h.reconnect()
    h.player.restore(new, gen, waiting["playback_epoch"])
    assert h.view()["readiness"] == "preparing"
    assert h.view()["deadline_ms"] == waiting["deadline_ms"]
    error("REALTIME_REVOKED", h.event, "ready", epoch=original_epoch)
    h.event("ready", actor=new, generation=gen)
    assert h.view()["readiness"] == "ready"
    h.now += 1
    assert h.view()["position_ms"] == 3000
    assert h.view()["deadline_ms"] is None


def test_deadline_once_no_automatic_resume_after_timeout(h):
    h.start()
    h.disconnect()
    state = h.view()
    h.now += 29.999
    assert h.view()["readiness"] == "recovering"
    h.now += 0.001
    assert h.player.maintain()
    after = h.view()
    assert after["source"]["source_id"] == "first"
    assert not h.player.maintain()
    assert h.view()["revision"] == after["revision"]
    new, gen = h.reconnect()
    error("MUSIC_EVENT_STALE", h.player.restore, new, gen, state["playback_epoch"])
    assert h.view()["source"] == after["source"]


def test_repeat_disconnect_during_restore_does_not_extend_deadline(h):
    h.start()
    h.disconnect()
    waiting = h.view()
    h.now += 20
    new, gen = h.reconnect()
    h.player.restore(new, gen, waiting["playback_epoch"])
    h.active.remove(new)
    h.publishers.remove(new)
    assert h.player.loss(new, gen, transient=True)
    assert not h.player.loss(new, gen, transient=True)
    assert h.view()["deadline_ms"] == waiting["deadline_ms"]
    h.now += 10
    assert h.view()["source"]["source_id"] == "first"


def test_stop_cancels_recovery(h):
    h.start()
    h.disconnect()
    epoch = h.view()["playback_epoch"]
    h.cmd("stop")
    new, gen = h.reconnect()
    error("MUSIC_EVENT_STALE", h.player.restore, new, gen, epoch)
    h.now += 60
    assert h.view()["desired"] == "stopped"


def test_restore_rejects_changed_cassette(h):
    h.start()
    h.disconnect()
    new, gen = h.reconnect(entries=[track(2)["id"]])
    error("SOURCE_UNAVAILABLE", h.player.restore, new, gen, h.view()["playback_epoch"])
    assert h.view()["readiness"] == "recovering"


def test_unclassified_revocation_fails_closed(h):
    h.start()
    h.catalogue.revoke(h.owner)
    assert h.view()["source"]["source_id"] == "first"
    assert h.view()["deadline_ms"] is None


def test_new_generation_invalidates_active_selection(h):
    h.start()
    h.publish(h.owner, expected=h.generation)
    assert h.view()["source"]["source_id"] == "first"


def test_preparing_timeout(h):
    h.select()
    h.cmd("play")
    old = h.view()["playback_epoch"]
    h.now += 30
    assert h.view()["source"]["source_id"] == "first"
    error("MUSIC_EVENT_STALE", h.event, "ready", epoch=old)


def test_authorization_and_cross_location_selection(h):
    other_gen = h.publish(h.outsider)
    error("MUSIC_CATALOGUE_UNAVAILABLE", h.select, owner=h.outsider, gen=other_gen)
    error("REALTIME_REVOKED", h.cmd, "stop", actor=h.outsider)
    error("REALTIME_REVOKED", h.view, h.outsider)
    foreign = person(token())
    h.active.add(foreign)
    error("REALTIME_REVOKED", h.cmd, "stop", actor=foreign)


def test_moderator_denial_survives_reconnect_without_denial_of_publish(h):
    h.start()
    revision = h.view()["revision"]
    error("ACCESS_DENIED", h.player.moderate, h.guest, h.owner, True, token(), revision)
    h.player.moderate(h.admin, h.owner, True, token(), revision)
    error("ACCESS_DENIED", h.cmd, "stop", actor=h.owner)
    h.event("ended")  # control restriction is not publication restriction
    h.disconnect()
    new, _ = h.reconnect()
    assert not h.view(new)["can_control"]
    h.player.moderate(h.admin, new, False, token(), h.view()["revision"])
    assert h.view(new)["can_control"]


@pytest.mark.parametrize(
    "action,payload",
    [
        ("play", {"extra": True}),
        ("seek", {"position_ms": True}),
        ("seek", {"position_ms": -1}),
        ("repeat", {"mode": "random"}),
        ("shuffle", {"enabled": 1}),
        ("select", {"source": {"kind": "radio", "source_id": "\ud800"}}),
        ("select", {"source": {"kind": "radio", "source_id": "first", "url": "https://x"}}),
        ("unknown", {}),
    ],
)
def test_invalid_commands_do_not_mutate(h, action, payload):
    before = h.view()
    error("INVALID_MUSIC_COMMAND", h.cmd, action, payload)
    assert h.view() == before


def test_same_public_id_stale_membership_request_rejected(h):
    request, rev = token(), h.view()["revision"]
    h.cmd("stop", actor=h.guest, request=request, revision=rev)
    old = h.guest
    h.active.remove(old)
    new = replace(old, membership_id=token())
    h.active.add(new)
    h.guest = new
    error("REALTIME_REVOKED", h.cmd, "stop", actor=old)
    error("REQUEST_CONFLICT", h.cmd, "stop", actor=new, request=request, revision=rev)


def test_stale_loss_does_not_stop_new_source(h):
    h.start()
    h.radio("second")
    before = h.view()
    assert not h.player.loss(h.owner, h.generation, transient=False)
    assert h.view() == before


def test_receipts_bounded(h):
    for _ in range(300):
        h.cmd("stop")
    assert len(h.player.receipts) == 256


def test_read_projection_contains_no_connection_or_membership(h):
    h.start()
    source = h.view()["source"]
    assert set(source) == {
        "kind",
        "publisher_id",
        "generation",
        "playlist_id",
        "track_id",
        "entry_index",
    }
    assert h.owner.connection_id not in str(h.view())
    assert h.owner.membership_id not in str(h.view())


def test_maintenance_does_not_redecode_catalogue(h, monkeypatch):
    h.start()

    def unexpected(*args):
        raise AssertionError("Maintenance must not resolve a full catalogue")

    monkeypatch.setattr(h.catalogue, "resolve", unexpected)
    h.now += 1
    assert h.view()["position_ms"] == 1000
    assert not h.player.maintain()


def test_recovery_rejects_other_location_and_late_loss(h):
    h.start()
    h.disconnect()
    waiting = h.view()
    outsider = replace(h.owner, location_id="gossip", connection_id=token(), membership_id=token())
    h.active.add(outsider)
    h.publishers.add(outsider)
    other_gen = h.publish(outsider)
    error("REALTIME_REVOKED", h.player.restore, outsider, other_gen, waiting["playback_epoch"])
    h.catalogue.revoke(outsider)
    new, gen = h.reconnect()
    h.player.restore(new, gen, waiting["playback_epoch"])
    h.event("ready", actor=new, generation=gen)
    assert not h.player.loss(h.owner, h.generation, transient=False)
    assert h.view()["readiness"] == "ready"


def test_ready_at_exact_deadline_cannot_revive_music(h):
    h.start()
    h.disconnect()
    waiting = h.view()
    h.now += 29
    new, gen = h.reconnect()
    h.player.restore(new, gen, waiting["playback_epoch"])
    pre = h.view()
    h.now += 1
    error(
        "MUSIC_CONFLICT",
        h.event,
        "ready",
        actor=new,
        generation=gen,
        revision=pre["revision"],
        epoch=pre["playback_epoch"],
    )
    assert h.view()["source"]["source_id"] == "first"


def test_last_radio_unavailable_falls_back_to_next_approved(h):
    h.radio("second")
    h.cmd("play")
    h.select()
    h.event("ready")
    h.radios["second"]["available"] = False
    h.disconnect(False)
    assert h.view()["source"]["source_id"] == "first"


def test_all_tracks_selection_and_invalid_cassette_track(h):
    error("SOURCE_UNAVAILABLE", h.select, number=3)
    h.select(playlist=False, number=3)
    assert h.view()["source"]["entry_index"] == 2
    h.cmd("previous")
    assert h.view()["source"]["track_id"] == track(2)["id"]


def test_denial_limit_never_evicts_existing_restriction(h):
    for _ in range(120):
        target = person(h.owner.meeting_id)
        h.active.add(target)
        h.player.moderate(h.admin, target, True, token(), h.view()["revision"])
        h.active.remove(target)
    extra = person(h.owner.meeting_id)
    h.active.add(extra)
    error(
        "MUSIC_CONTROL_LIMIT",
        h.player.moderate,
        h.admin,
        extra,
        True,
        token(),
        h.view()["revision"],
    )
    assert len(h.player.denied) == 120


def test_preview_matches_actual_shuffled_advancement(h):
    h.start()
    h.cmd("repeat", {"mode": "off"})
    h.cmd("shuffle", {"enabled": True})
    before = h.view()
    preview = h.player.preview(h.guest)
    assert preview["current"]["track"]["id"] == before["source"]["track_id"]
    assert h.view() == before
    assert [row["index"] for row in preview["next"]] == list(h.player.state.order[1:])
    for row in preview["next"]:
        h.cmd("next")
        assert h.view()["source"]["entry_index"] == row["index"]
        assert h.view()["source"]["track_id"] == row["track"]["id"]


def test_preview_repeat_duplicates_and_end(h):
    h.start()
    assert h.view()["repeat"] == "all"
    h.cmd("repeat", {"mode": "off"})
    assert [row["index"] for row in h.player.preview(h.guest)["next"]] == [1, 2]
    h.cmd("repeat", {"mode": "one"})
    preview = h.player.preview(h.guest)
    assert preview["next"] == [preview["current"]]
    h.cmd("repeat", {"mode": "all"})
    assert [row["index"] for row in h.player.preview(h.guest)["next"]] == [1, 2, 0]
    h.cmd("next")
    h.cmd("next")
    h.cmd("repeat", {"mode": "off"})
    assert h.player.preview(h.guest)["next"] == []


def test_preview_authorization_and_recovery(h):
    h.start()
    error("REALTIME_REVOKED", h.player.preview, h.outsider)
    h.disconnect()
    assert h.player.preview(h.guest) is None
    h.now += 31
    h.view()
    assert h.player.preview(h.guest) is None


def test_preview_stale_generation_never_returns_old_metadata(h):
    h.start()
    h.publish(h.owner, expected=h.generation)
    assert h.player.preview(h.guest) is None


def test_preview_cross_page_is_bounded(h):
    ids = [track(i) for i in range(1, 61)]
    generation = h.catalogue.begin(h.owner, h.generation, token(), len(ids), 0)
    h.catalogue.append(h.owner, generation, 0, "tracks", ids[:50])
    h.catalogue.append(h.owner, generation, 1, "tracks", ids[50:])
    h.catalogue.commit(h.owner, generation)
    h.select(gen=generation, playlist=False, number=49)
    result = h.player.preview(h.guest)
    assert [row["track"]["title"] for row in result["next"]] == [f"Song {i}" for i in range(50, 55)]


def stage_extension(h, *, change=None):
    items = [track(i) for i in (1, 2, 3, 4)]
    cassette = {
        "id": h.playlist_id,
        "title": "Tape",
        "track_ids": [items[i]["id"] for i in (0, 1, 0, 3)],
    }
    if change == "metadata":
        items[0]["title"] = "Changed"
    elif change == "order":
        cassette["track_ids"][:2] = reversed(cassette["track_ids"][:2])
    elif change == "remove":
        items = items[1:]
        cassette["track_ids"] = [item["id"] for item in items]
    elif change == "duration":
        items[0]["duration_ms"] = 10000
    elif change == "rename":
        cassette["title"] = "Changed"
    gen = h.catalogue.begin(h.owner, h.generation, token(), len(items), 1)
    h.catalogue.append(h.owner, gen, 0, "tracks", items)
    h.catalogue.append(h.owner, gen, 1, "playlists", [cassette])
    return gen


@pytest.mark.parametrize("shuffle", [False, True])
@pytest.mark.parametrize("playlist", [False, True])
def test_extension_preserves_ready_epoch_clock_and_existing_order(h, shuffle, playlist):
    h.select(playlist=playlist)
    h.cmd("play")
    h.event("ready")
    h.cmd("next")
    h.event("ready")
    h.cmd("shuffle", {"enabled": shuffle})
    h.now += 2
    before = h.view()
    old = h.player.state
    generation = stage_extension(h)
    predecessor = h.catalogue.extension_predecessor(h.owner, generation)
    assert predecessor == h.generation
    h.catalogue.commit(h.owner, generation)
    assert h.player.adopt_extension(h.owner, predecessor, generation, old.epoch)
    after = h.view()
    assert after["revision"] == before["revision"] + 1
    assert after["playback_epoch"] == before["playback_epoch"]
    assert after["position_ms"] == before["position_ms"] == 2000
    assert after["readiness"] == "ready"
    assert after["source"]["generation"] == generation
    assert after["source"]["entry_index"] == before["source"]["entry_index"]
    assert after["source"]["track_id"] == before["source"]["track_id"]
    assert h.player.state.anchor == old.anchor
    assert h.player.state.order == old.order + (3,)
    assert not h.player.maintain()
    error("MUSIC_EVENT_STALE", h.event, "ended", generation=h.generation)
    h.now += 1
    assert h.view()["position_ms"] == 3000
    h.event("ended", generation=generation)
    assert h.view()["playback_epoch"] != old.epoch


@pytest.mark.parametrize("change", ["metadata", "order", "remove", "duration", "rename"])
def test_non_additive_catalogue_replacement_still_fails_closed(h, change):
    h.start()
    old = h.player.state
    generation = stage_extension(h, change=change)
    assert h.catalogue.extension_predecessor(h.owner, generation) is None
    h.catalogue.commit(h.owner, generation)
    assert not h.player.adopt_extension(h.owner, None, generation, old.epoch)
    assert h.player.maintain()
    assert h.view()["source"]["kind"] == "radio"


def test_extension_rejects_stale_epoch_and_preserves_normal_fallback(h):
    h.start()
    generation = stage_extension(h)
    predecessor = h.catalogue.extension_predecessor(h.owner, generation)
    h.catalogue.commit(h.owner, generation)
    assert not h.player.adopt_extension(h.owner, predecessor, generation, token())
    assert h.player.maintain()
    assert h.view()["source"]["kind"] == "radio"


def test_extension_never_bypasses_preparing_or_revocation(h):
    h.select()
    h.cmd("play")
    generation = stage_extension(h)
    predecessor = h.catalogue.extension_predecessor(h.owner, generation)
    h.catalogue.commit(h.owner, generation)
    assert not h.player.adopt_extension(h.owner, predecessor, generation, h.player.state.epoch)
    assert h.player.maintain()
    h.select(gen=generation)
    h.event("ready", generation=generation)
    h.catalogue.revoke(h.owner)
    assert h.player.maintain()
    assert h.view()["source"]["kind"] == "radio"


def test_m08_owner_filter_next_override_and_moderator_removal():
    h = Harness()
    h.player.sync_queue(h.owner)
    h.publishers.add(h.guest)
    generation = h.publish(h.guest)
    h.player.sync_queue(h.guest)
    rows = h.player.queue_view(h.guest)["entries"]
    h.cmd("queue_select_owner", {"id": rows[0]["id"]})
    assert h.player.queue_view(h.guest, extended=True)["owner_id"] == h.owner.publisher_id
    h.event("ready")
    h.event("ended")
    assert h.view()["source"]["publisher_id"] == h.owner.publisher_id
    h.event("ready")
    h.cmd("repeat", {"mode": "one"})
    h.cmd("shuffle", {"enabled": True})
    epoch = h.view()["playback_epoch"]
    h.cmd("queue_play_next", {"id": rows[3]["id"]})
    assert h.view()["playback_epoch"] == epoch
    assert h.player.queue_view(h.guest, extended=True)["next_id"] == rows[3]["id"]
    h.event("ended")
    assert h.view()["source"]["generation"] == generation
    assert h.player.queue_view(h.guest, extended=True)["owner_id"] is None
    assert h.player.queue_view(h.guest, extended=True)["next_id"] is None
    h.event("ready", actor=h.guest, generation=generation)
    error("ACCESS_DENIED", h.cmd, "queue_remove", {"id": rows[0]["id"]})
    h.player.moderator = lambda actor: actor == h.guest
    h.cmd("queue_remove", {"id": rows[0]["id"]})
    assert all(row["id"] != rows[0]["id"] for row in h.player.queue_view(h.guest)["entries"])


def test_m11_room_favorites_are_personal_marks_and_shared_projection():
    h = Harness()
    h.player.sync_queue(h.owner)
    row = h.player.queue_view(h.guest)["entries"][0]
    before = h.view()["playback_epoch"]
    h.cmd("queue_star", {"id": row["id"]}, actor=h.owner)
    h.cmd("queue_star", {"id": row["id"]}, actor=h.guest)
    h.cmd("queue_star", {"id": row["id"]}, actor=h.guest)
    projection = h.player.queue_view(h.admin, interactions=True)["interactions"]
    assert projection["counts"] == {row["id"]: 2}
    assert projection["mine"] == []
    assert h.player.queue_view(h.owner, interactions=True)["interactions"]["mine"] == [row["id"]]
    h.cmd("queue_unstar", {"id": row["id"]}, actor=h.guest)
    assert h.player.queue_view(h.guest, interactions=True)["interactions"]["counts"] == {
        row["id"]: 1
    }
    assert h.view()["playback_epoch"] == before
    error("REALTIME_REVOKED", h.cmd, "queue_star", {"id": row["id"]}, actor=h.outsider)
    h.active.remove(h.owner)
    h.player.maintain()
    assert h.player.queue_view(h.guest, interactions=True)["interactions"]["counts"] == {}


def test_m11_undo_is_actor_scoped_bounded_and_does_not_restart_playback():
    h = Harness()
    h.player.sync_queue(h.owner)
    rows = h.player.queue_view(h.guest)["entries"]
    row = rows[1]
    h.cmd("queue_remove", {"id": row["id"]}, actor=h.owner)
    assert h.player.queue_view(h.guest, interactions=True)["interactions"]["undo"] == []
    receipt = h.player.queue_view(h.owner, interactions=True)["interactions"]["undo"][0]
    assert receipt["id"] == row["id"]
    assert receipt["expires_ms"] - h.player.wall() == 10000
    error("MUSIC_UNDO_EXPIRED", h.cmd, "queue_restore", {"id": row["id"]}, actor=h.guest)
    before = h.view()["playback_epoch"]
    h.now += 9
    h.cmd("queue_restore", {"id": row["id"]}, actor=h.owner)
    assert h.player.queue_view(h.guest)["entries"] == rows
    assert h.view()["playback_epoch"] == before
    h.cmd("queue_remove", {"id": row["id"]}, actor=h.owner)
    h.now += 10
    error("MUSIC_UNDO_EXPIRED", h.cmd, "queue_restore", {"id": row["id"]}, actor=h.owner)
    assert h.player.queue_view(h.owner, interactions=True)["interactions"]["undo"] == []
    h.cmd("queue_add", {"track_id": row["track"]["id"]}, actor=h.owner)
    error(
        "MUSIC_QUEUE_DUPLICATE", h.cmd, "queue_add", {"track_id": row["track"]["id"]}, actor=h.owner
    )


def test_m08_queue_projection_remains_compatible_and_moderation_is_enforced():
    h = Harness()
    h.player.sync_queue(h.owner)
    row = h.player.queue_view(h.guest)["entries"][0]
    assert set(h.player.queue_view(h.guest)) == {"current_id", "entries"}
    h.player.denied.add(h.guest.publisher_id)
    for action, payload in (
        ("queue_select_owner", {"id": row["id"]}),
        ("queue_move", {"id": row["id"], "before": None}),
        ("queue_play_next", {"id": row["id"]}),
    ):
        error("ACCESS_DENIED", h.cmd, action, payload)
