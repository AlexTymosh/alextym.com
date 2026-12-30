"""Pure scoped radio policy; service authorization is covered in social tests."""

import json
from types import SimpleNamespace

import pytest
from sameplace.decor.location_radio import LocationRadio, RadioError, initial_live_seed


REGISTRY = {
    "test_disco": {"id": "test_disco", "available": True, "mode": "recorded", "duration_ms": 8000},
    "test_retro": {"id": "test_retro", "available": True, "mode": "recorded", "duration_ms": 8000},
    "radio_roks": {
        "id": "radio_roks",
        "available": False,
        "mode": "live_radio",
        "duration_ms": None,
    },
}
SEED = dict(
    revision=19,
    source_id="test_disco",
    playback="playing",
    position_ms=1000,
    started_at_ms=1000,
    changed_by=None,
)


class Command(SimpleNamespace):
    def model_dump_json(self):
        return json.dumps(vars(self), sort_keys=True)


def cmd(action, revision=0, request_id="request", **kwargs):
    return Command(action=action, revision=revision, request_id=request_id, **kwargs)


def change(state, location, command, token="token", now=3000):
    return state.change(location, "user", token, command, SEED, REGISTRY, "public", now)


def page(state, location):
    return state.page(location, "token", SEED, REGISTRY, True, 3000)["state"]


def test_shared_initial_live_seed_prioritizes_approved_roks_without_mutating_saved_state():
    seed = dict(SEED, revision=0, playback="stopped", position_ms=0, started_at_ms=0)
    registry = {key: dict(value) for key, value in REGISTRY.items()}
    registry["other"] = {"available": True, "mode": "live_radio"}
    assert initial_live_seed(seed, registry)["source_id"] == "other"
    registry["radio_roks"]["available"] = True
    default = initial_live_seed(seed, registry)
    assert default["source_id"] == "radio_roks" and default["playback"] == "playing"
    assert seed["source_id"] == "test_disco" and seed["playback"] == "stopped"
    registry["radio_roks"]["available"] = False
    registry["other"]["available"] = False
    default = initial_live_seed(seed, registry)
    assert default["source_id"] == "radio_roks" and default["playback"] == "stopped"
    assert initial_live_seed(SEED, registry) == SEED
    assert initial_live_seed(dict(seed, changed_by="public"), registry)["source_id"] == "test_disco"
    channel = LocationRadio()
    channel.current("lounge", seed)
    assert channel.current("lounge", default)["source_id"] == "test_disco"
    assert channel.current("gossip", dict(default, playback="playing"))["playback"] == "stopped"


def test_initial_defaults_and_independent_channels():
    state = LocationRadio()
    assert page(state, "lounge")["playback"] == "playing"
    assert page(state, "child-one")["playback"] == "stopped"
    assert page(state, "gossip")["playback"] == "stopped"
    change(state, "child-one", cmd("select", source_id="test_retro"))
    assert page(state, "child-one")["source_id"] == "test_retro"
    assert page(state, "lounge")["source_id"] == "test_disco"
    assert page(state, "child-two")["source_id"] == "test_disco"
    assert state.revision("lounge") == 0
    assert state.revision("child-one") == 1


def test_receipt_and_conflicting_request():
    state = LocationRadio()
    request = cmd("stop")
    assert change(state, "lounge", request) == ({"revision": 1}, True)
    assert change(state, "lounge", request) == ({"revision": 1}, False)
    with pytest.raises(RadioError, match="REQUEST_CONFLICT"):
        change(state, "lounge", cmd("play"))
    with pytest.raises(RadioError, match="REQUEST_CONFLICT"):
        change(state, "lounge", request, token="new-generation")
    assert state.revision("lounge") == 1


def test_recorded_position_and_pause_resume():
    state = LocationRadio()
    change(state, "lounge", cmd("pause"), now=3000)
    assert page(state, "lounge")["position_ms"] == 3000
    change(state, "lounge", cmd("play", 1, "second"), now=10000)
    change(state, "lounge", cmd("pause", 2, "third"), now=18000)
    assert page(state, "lounge")["position_ms"] == 3000
    change(state, "lounge", cmd("seek", 3, "fourth", position_ms=0))
    assert page(state, "lounge")["position_ms"] == 0


@pytest.mark.parametrize(
    ("command", "code"),
    [
        (cmd("select", source_id="unknown"), "SOURCE_UNAVAILABLE"),
        (cmd("select", source_id="radio_roks"), "SOURCE_UNAVAILABLE"),
        (cmd("stop", 1), "MUSIC_CONFLICT"),
        (cmd("seek", position_ms=8000), "INVALID_SEEK"),
        (cmd("seek", position_ms=-1), "INVALID_SEEK"),
    ],
)
def test_rejected_commands_do_not_advance_revision(command, code):
    state = LocationRadio()
    with pytest.raises(RadioError, match=code):
        change(state, "lounge", command)
    assert state.revision("lounge") == 0


def test_cleanup_tracks_existing_bounded_channels_and_receipts():
    state = LocationRadio()
    for location in ("lounge", "child", "gossip"):
        page(state, location)
    change(state, "gossip", cmd("play"))
    state.sync(SimpleNamespace(channels={"lounge": {}, "child": {}}, memberships={}))
    assert set(state.channels) == {"lounge", "child"}
    assert not state.receipts
    assert page(state, "gossip")["playback"] == "stopped"


def test_page_is_a_copy_and_receipts_bounded():
    state = LocationRadio()
    for revision in range(70):
        change(state, "child", cmd("stop", revision, str(revision)))
    assert len(state.receipts["user"]) == 64
    result = page(state, "child")
    result["source_id"] = "other"
    assert page(state, "child")["source_id"] == "test_disco"
