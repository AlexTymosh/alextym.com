"""Regression tests for first-class template creation and scene round trips."""

import pytest
from pydantic import ValidationError

from sameplace.decor.catalog import THEMED_LAYOUTS, preset
from sameplace.decor.models import Scene
from sameplace.rooms.models import CreateRoom


@pytest.mark.parametrize("interior,layout", list(THEMED_LAYOUTS.items()))
def test_new_room_template(interior, layout):
    room = CreateRoom(
        request_id="template-test-0001", slug="new-room", name="Room", capacity=4, interior=interior
    )
    scene = Scene.model_validate(preset(room.interior))
    assert scene.layout == layout
    assert scene.show_surface is False
    assert scene.show_stereo is False
    assert scene.objects == []
    assert Scene.model_validate(scene.model_dump()) == scene


@pytest.mark.parametrize(
    "interior", ["apartment", "garage", "beach", "kindergarten_boat", "card_club"]
)
def test_existing_interiors_remain_valid(interior):
    assert Scene.model_validate(preset(interior)).background == interior


def test_reject_unknown_layout_and_non_boolean_visibility():
    for values in ({"layout": "unknown"}, {"show_surface": "false"}, {"show_stereo": 1}):
        with pytest.raises(ValidationError):
            Scene.model_validate({**preset("art_gallery"), **values})
