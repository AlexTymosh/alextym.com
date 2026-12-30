"""Fast launch policy regression checks, independent of network and storage."""

from types import SimpleNamespace

import pytest

from sameplace.activities.launch_policy import (
    default_selection,
    invitation_error,
    ready_connections,
)


def config(count=3, master=None, spectator="public_board"):
    return SimpleNamespace(player_count=count, game_master=master, spectator_mode=spectator)


@pytest.mark.parametrize(
    "role,bound,revision,spectator,error",
    [
        ("play", False, 1, "public_board", None),
        ("watch", False, 1, "public_summary", None),
        ("play", True, 1, "public_board", "INVALID_ACTIVITY_PHASE"),
        ("watch", True, 1, "public_board", None),
        ("watch", True, 1, "social_only", "NOT_SUPPORTED"),
        ("watch", False, 1, None, "NOT_SUPPORTED"),
        ("play", False, 0, "public_board", "STALE_VERSION"),
        (None, False, 1, "public_board", "INVALID_REQUEST"),
    ],
)
def test_addressed_consent(role, bound, revision, spectator, error):
    assert invitation_error(config(spectator=spectator), 1, revision, role, bound) == error


def test_automatic_selection_excludes_watchers_and_master():
    intents = {"a": "play", "b": "company", "c": "play", "d": "play", "e": "undecided"}
    assert default_selection(config(master="d"), intents) == ["a", "c"]
    assert default_selection(config(count=2), intents) == []
    assert default_selection(config(), intents) == ["a", "c", "d"]


def test_technical_ready_is_bound_to_actual_live_connection():
    ready = {"a": "x", "b": "y", "c": "z"}
    live = {"a": ("x",), "b": ("y",), "c": ("z",)}
    assert ready_connections(["a", "b"], ready, live) == {"a": "x", "b": "y"}
    assert ready_connections(["a", "b"], ready, {**live, "b": ("new",)}) is None
    assert ready_connections(["a", "b"], ready, {**live, "a": ("x", "x2")}) is None
    assert ready_connections(["a", "a"], ready, live) is None
    assert ready_connections(["a", "d"], ready, live) is None
    assert ready_connections([], ready, live) is None
