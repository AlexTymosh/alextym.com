from sameplace.games.preferans_activity import shared_overlay


def test_private_discard_and_widow_review_actions_are_explicit():
    result = shared_overlay.actions(
        {}, None, may_open=True, last_trick=False, discard_replay=True, widow=True
    )
    assert result["overlay_open"] == [
        {"kind": "score_sheet"},
        {"kind": "discard_replay"},
        {"kind": "widow"},
    ]
    assert shared_overlay.actions({}, None, may_open=True, last_trick=False)["overlay_open"] == [
        {"kind": "score_sheet"}
    ]


def test_private_discard_review_does_not_expose_cards_or_allow_play():
    control = {"sequence": 1}
    shared_overlay.start(control, "discard_replay", 2, 5000)
    assert shared_overlay.project(control["shared_overlay"]) == {
        "id": 1,
        "kind": "discard_replay",
        "seat": 2,
    }
    assert shared_overlay.actions(
        {"play": [{}], "counter_start": [{}]},
        control["shared_overlay"],
        may_open=False,
        last_trick=False,
    ) == {"overlay_close": [{"id": 1}]}
