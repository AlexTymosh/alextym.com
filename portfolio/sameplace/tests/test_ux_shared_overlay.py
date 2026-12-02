from copy import deepcopy

import pytest

from sameplace.activities.ports import ActivityError
from sameplace.games.preferans_activity import clock, shared_overlay


def test_overlay_freezes_remaining_timer_and_rebases_after_close():
    controls = {"sequence": 4, "timer": {"deadline_ms": 1500}}
    shared_overlay.start(controls, "score_sheet", 0, clock.remaining_ms(controls, 1000))
    assert clock.remaining_ms(controls, 20000) is None
    clock.rebase(controls, 20000, None)
    shared_overlay.close(controls, 4)
    assert clock.remaining_ms(controls, 20000) == 500
    assert clock.remaining_ms(controls, 20250) == 250


def test_stale_overlay_close_cannot_change_new_overlay():
    controls = {"sequence": 5}
    shared_overlay.start(controls, "last_trick", 2, None)
    before = deepcopy(controls)
    with pytest.raises(ActivityError):
        shared_overlay.close(controls, 4)
    assert controls == before
    assert shared_overlay.project(controls["shared_overlay"]) == {
        "id": 5,
        "kind": "last_trick",
        "seat": 2,
    }


def test_score_sheet_and_replay_preserve_only_authorized_actions():
    allowed = {
        "play": [{"owner": 1}],
        "score_adjust": [],
        "undo_request": [],
        "sheet_discard": [{"confirm": True}],
    }
    score = shared_overlay.actions(
        allowed.copy(), {"id": 1, "kind": "score_sheet"}, may_open=False, last_trick=True
    )
    assert set(score) == {"overlay_close", "score_adjust", "sheet_discard"}
    replay = shared_overlay.actions(
        allowed.copy(), {"id": 2, "kind": "last_trick"}, may_open=False, last_trick=True
    )
    assert replay["play"] == allowed["play"]
    assert "score_adjust" not in replay and "undo_request" not in replay
    assert shared_overlay.actions({}, None, may_open=True, last_trick=False) == {
        "overlay_open": [{"kind": "score_sheet"}]
    }


def test_clear_removes_overlay_and_existing_clocks():
    controls = {"sequence": 2}
    clock.start_next(controls, 1000)
    shared_overlay.start(controls, "score_sheet", 1, 5000)
    clock.clear(controls)
    assert "shared_overlay" not in controls
    assert clock.active(controls) == (None, None)
