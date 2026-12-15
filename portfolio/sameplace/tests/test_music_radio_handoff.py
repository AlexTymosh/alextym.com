"""Server radio seed contract, without storage, transport or synthetic grants."""

from types import SimpleNamespace as NS

import pytest

from sameplace.decor.music_handoff_radio import (
    RadioHandoff,
    capture_radio_handoff,
    consume_radio_handoff,
    prune_radio_handoffs,
    remember_radio_handoff,
)


SOURCE, TARGET = "lounge", "1" * 32
KEY = ("meeting", TARGET)
DEFAULT = {
    "revision": 0,
    "source_id": "radio_roks",
    "playback": "stopped",
    "position_ms": 0,
    "started_at_ms": 0,
    "changed_by": None,
}


@pytest.fixture
def world():
    registry = {
        "radio_roks": {"mode": "live_radio", "available": True},
        "other": {"mode": "live_radio", "available": True},
        "recorded": {"mode": "recorded", "available": True},
    }
    legacy = dict(DEFAULT, source_id="other", playback="playing")
    state = NS(
        desired="playing",
        readiness="ready",
        recovery=False,
        deadline=None,
        radio="other",
        personal=None,
        last_radio="other",
    )
    controller = NS(state=state, legacy_channel=legacy, _current=lambda s: True)
    meeting = NS(
        id="meeting",
        people={
            "first": NS(public_id="first-id", connections={"connection": 200}),
            "other": NS(public_id="other-id", connections={"connection": 200}),
        },
        local_chat=NS(
            memberships={"first": (SOURCE, "old"), "other": (SOURCE, "other")},
            channels={SOURCE: object()},
        ),
        local_radio=NS(channels={SOURCE: legacy}),
    )
    life = NS(
        active=lambda: True,
        hub=NS(clock=lambda: 100),
        registry=lambda: registry,
        controllers={(meeting.id, SOURCE): controller},
        radio_handoffs={},
        authorize=lambda scope, publishing: True,
    )
    return NS(
        life=life,
        meeting=meeting,
        state=state,
        registry=registry,
        locations={"first": TARGET, "other": SOURCE},
    )


def capture(w):
    return capture_radio_handoff(w.life, w.meeting, w.locations, "first")


def commit(w, candidate):
    w.meeting.local_chat.memberships["first"] = (w.locations["first"], "new")
    w.meeting.local_chat.channels[w.locations["first"]] = object()
    remember_radio_handoff(w.life, w.meeting, "first", candidate)


def consume(w, location=TARGET, seed=DEFAULT):
    consume_radio_handoff(w.life, w.meeting, location, seed, w.registry, 1000)
    return w.meeting.local_radio.channels.get(location)


@pytest.mark.parametrize("desired", ["playing", "paused"])
def test_live_radio_selection_and_pause_are_carried(world, desired):
    world.state.desired = desired
    world.state.readiness = "idle" if desired == "paused" else "ready"
    candidate = capture(world)
    assert candidate == (TARGET, RadioHandoff("other", desired))
    assert not world.life.radio_handoffs  # capture is not a commit
    commit(world, candidate)
    assert world.life.radio_handoffs[KEY] == candidate[1]
    target = consume(world)
    assert target == dict(DEFAULT, source_id="other", playback=desired, started_at_ms=1000)
    assert world.state.desired == desired
    assert not world.life.radio_handoffs
    target["playback"] = "stopped"
    assert consume(world)["playback"] == "stopped"  # no replay


@pytest.mark.parametrize(
    "case",
    [
        "stopped",
        "unavailable",
        "recorded",
        "gossip",
        "occupied",
        "batch",
        "expired",
        "disabled",
        "same",
        "new_identity",
        "unready",
    ],
)
def test_no_handoff_on_ineligible_move(world, case):
    w = world
    if case == "stopped":
        w.state.desired = "stopped"
    elif case == "unavailable":
        w.registry["other"]["available"] = False
    elif case == "recorded":
        w.state.radio = "recorded"
    elif case == "gossip":
        w.locations["first"] = "gossip"
    elif case == "occupied":
        w.meeting.local_chat.memberships["other"] = (TARGET, "other")
    elif case == "batch":
        w.locations["other"] = TARGET
    elif case == "expired":
        w.meeting.people["first"].connections = {"connection": 100}
    elif case == "disabled":
        w.life.active = lambda: False
    elif case == "same":
        w.locations["first"] = SOURCE
    elif case == "new_identity":
        del w.meeting.local_chat.memberships["first"]
    elif case == "unready":
        w.state.readiness = "preparing"
    assert capture(w) is None
    assert not w.life.radio_handoffs


def test_source_gossip_is_never_exported(world):
    world.meeting.local_chat.memberships["first"] = ("gossip", "old")
    world.meeting.local_radio.channels["gossip"] = dict(DEFAULT, playback="playing")
    assert capture(world) is None


def test_existing_explicit_stop_preserved_even_if_empty(world):
    stopped = dict(DEFAULT, revision=9, changed_by="user", started_at_ms=900)
    world.meeting.local_radio.channels[TARGET] = stopped
    assert capture(world) is None
    assert consume(world) is stopped


def test_fresh_durable_stop_beats_pending_seed(world):
    world.locations["first"] = "table"
    commit(world, capture(world))
    assert world.life.radio_handoffs[("meeting", "table")].source_id == "other"
    assert consume(world, "table", dict(DEFAULT, revision=1, started_at_ms=1)) is None
    assert not world.life.radio_handoffs


def test_pending_seed_does_not_override_a_newly_created_channel(world):
    commit(world, capture(world))
    world.meeting.local_radio.channels[TARGET] = dict(DEFAULT, revision=4, playback="stopped")
    assert consume(world)["revision"] == 4
    assert not world.life.radio_handoffs


def test_missing_station_between_transition_and_bind_stays_silent(world):
    commit(world, capture(world))
    del world.registry["other"]
    assert consume(world)["playback"] == "stopped"


def test_pending_retention_follows_existing_channel_lifetime(world):
    commit(world, capture(world))
    del world.meeting.local_chat.memberships["first"]
    prune_radio_handoffs(world.life, {"meeting": world.meeting})
    assert KEY in world.life.radio_handoffs
    del world.meeting.local_chat.channels[TARGET]
    prune_radio_handoffs(world.life, {"meeting": world.meeting})
    assert not world.life.radio_handoffs


def test_meeting_expiry_releases_pending_selection(world):
    commit(world, capture(world))
    prune_radio_handoffs(world.life, {})
    assert not world.life.radio_handoffs


def test_capture_without_committed_membership_has_no_effect(world):
    remember_radio_handoff(world.life, world.meeting, "first", capture(world))
    assert not world.life.radio_handoffs


@pytest.mark.parametrize("desired", ["playing", "paused"])
def test_guest_gets_reserve_radio_and_owner_gets_personal_intent(world, desired):
    world.state.personal = NS(scope=NS(publisher_id="other-id"))
    world.state.desired = desired
    world.state.readiness = "idle" if desired == "paused" else "ready"
    assert capture(world) == (TARGET, RadioHandoff("other", "playing"))
    world.state.personal.scope.publisher_id = "first-id"
    world.state.personal.entries = (("track", 60000),)
    world.state.cursor = 0
    world.life.controllers[(world.meeting.id, SOURCE)]._position = lambda state: 1200
    candidate = capture(world)
    assert candidate[0] == TARGET
    assert candidate[1].personal.track_id == "track"
    assert candidate[1].personal.desired == desired
    assert candidate[1].personal.position_ms == 1200


def test_guest_reserve_does_not_export_stale_publication(world):
    world.state.personal = NS(scope=NS(publisher_id="other-id"))
    world.life.authorize = lambda scope, publishing: False
    assert capture(world) is None


def test_guest_reserve_unavailable_stops_instead_of_playing_fixture(world):
    world.state.personal = NS(scope=NS(publisher_id="other-id"))
    world.registry["other"]["available"] = False
    world.registry["radio_roks"]["available"] = False
    commit(world, capture(world))
    assert world.life.radio_handoffs[KEY] == RadioHandoff(None, "stopped")
    assert consume(world)["playback"] == "stopped"


def test_later_arrival_never_replaces_pending_reserve(world):
    world.state.personal = NS(scope=NS(publisher_id="other-id"))
    commit(world, capture(world))
    assert (
        capture_radio_handoff(
            world.life, world.meeting, {"first": TARGET, "other": TARGET}, "other"
        )
        is None
    )
    assert consume(world)["source_id"] == "other"


def test_fast_stable_child_hop_before_first_view(world):
    commit(world, capture(world))
    third = "2" * 32
    world.locations["first"] = third
    assert capture(world) == (third, RadioHandoff("other", "playing"))


def test_legacy_radio_without_bound_shared_controller(world):
    world.life.controllers.clear()
    assert capture(world) == (TARGET, RadioHandoff("other", "playing"))
