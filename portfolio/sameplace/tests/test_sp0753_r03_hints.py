"""Ephemeral cue authorization never depends on client-provided visibility."""

from types import SimpleNamespace as NS
from sameplace.activities.defense_hints import Hints, store, eligible

A = {"suit": "S", "rank": 7}
B = {"suit": "C", "rank": 8}
HIDDEN = {"suit": "H", "rank": 14}


def view(seat, *, revision=3, opened=True, mode="open", role="player", kind="regular"):
    return {
        "role": role,
        "lifecycle": "running",
        "module": {"module_id": "preferans"},
        "revision": revision,
        "view": {
            "my_seat": seat,
            "declarer": 0,
            "session_phase": "playing",
            "phase": "play",
            "mode": mode,
            "contract": {"kind": kind},
            "defense": [None, "vist", "pass"],
            "hand": [A if seat == 1 else B],
            "open_hands": [{"seat": 2 if seat == 1 else 1, "cards": [B if seat == 1 else A]}]
            if opened
            else [],
        },
    }


def test_shared_cues_require_both_authorized_views_and_never_reach_declarer():
    h = Hints(("meeting", "space", "activity", 4))
    assert h.remember("a", view(1))
    assert h.project("a") is None
    h.remember("b", view(2))
    h.remember("declarer", view(0))
    h.remember("observer", view(2, role="spectator"))
    assert h.change("a", 3, 1, A, True)
    assert h.project("b")["raised"] == [{"owner": 1, "card": A}]
    assert h.project("declarer") is None and h.project("observer") is None
    assert not h.change("a", 3, 1, HIDDEN, True)
    assert not h.change("a", 2, 1, A, False)
    assert h.change("b", 3, 1, A, False)
    assert not h.project("a")["raised"]


def test_closed_or_asymmetric_visibility_is_not_shared():
    h = Hints(("meeting", "space", "activity", 4))
    assert eligible(view(1, mode="closed")) is None
    h.remember("a", view(1, opened=False, kind="misere"))
    h.remember("b", view(2, opened=False, kind="misere"))
    assert h.project("a")["cards"] == []
    assert not h.change("a", 3, 1, A, True)
    h.remember("b", view(2, revision=4, kind="misere"))
    assert h.project("a") is None


def test_connection_and_revision_changes_destroy_old_cues():
    meeting = NS(
        id="meeting",
        activity_revision=4,
        room_revision=1,
        activity_space=NS(id="space", activity_id="activity", joined={"pa", "pb"}),
        activity_space_mutating=False,
        people={
            "a": NS(public_id="pa", connections={"ca": 1}),
            "b": NS(public_id="pb", connections={"cb": 1}),
        },
    )
    first = store(meeting, 0)
    first.remember("a", view(1))
    first.remember("b", view(2))
    assert first.change("a", 3, 1, A, True)
    meeting.people["b"].connections = {"new": 1}
    assert store(meeting, 0) is not first
    assert store(meeting, 0).project("a") is None
    second = store(meeting, 0)
    meeting.activity_revision += 1
    assert store(meeting, 0) is not second
