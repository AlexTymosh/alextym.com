"""Retirement blocks new selections without breaking existing rooms or scenes."""

import json
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

import pytest

from sameplace.decor.catalog import BACKGROUNDS, CREATABLE_BACKGROUNDS, preset
from sameplace.decor.models import DeleteTemplate, PublishScene, SaveTemplate, Scene
from sameplace.decor.retirement import RETIRED_INTERIORS, RETIRED_LAYOUTS, scene_allowed
from sameplace.decor.retirement_inventory import inventory
from sameplace.decor.service import DecorService
from sameplace.rooms import models as m
from sameplace.rooms.service import RoomError, RoomService, room_key
from sameplace.rooms.store import MemoryStore


def cmd(model, **kwargs):
    return model(request_id=uuid4().hex, **kwargs)


def rejects(callback):
    with pytest.raises(RoomError) as exc:
        callback()
    assert exc.value.code == "TEMPLATE_RETIRED"


def world():
    store = MemoryStore()
    core = RoomService(store, lambda: 10000)
    owner = m.Actor(uid="owner", platform_owner=True)
    room = core.create(owner, cmd(m.CreateRoom, slug="friday", name="Room", capacity=4))
    return store, core, DecorService(store, lambda: 10000), owner, room


@pytest.mark.parametrize("interior", sorted(RETIRED_INTERIORS))
def test_retired_room_creation_denied_but_existing_room_can_be_managed(interior):
    store, core, _, owner, room = world()
    assert interior in BACKGROUNDS and interior not in CREATABLE_BACKGROUNDS
    assert Scene.model_validate(preset(interior)).background == interior
    before = deepcopy(store.records)
    rejects(
        lambda: core.create(
            owner, cmd(m.CreateRoom, slug="other", name="Room", capacity=3, interior=interior)
        )
    )
    rejects(
        lambda: core.change(
            owner, "friday", "design", cmd(m.DesignRoom, version=room["version"], interior=interior)
        )
    )
    rejects(
        lambda: core.change(
            owner,
            "friday",
            "update",
            cmd(m.UpdateRoom, version=room["version"], name="Room", capacity=4, interior=interior),
        )
    )
    assert store.records == before
    store.records[room_key(room["id"])]["interior"] = interior
    existing = core.get(owner, "friday")
    assert existing["interior"] == interior
    edited = core.change(
        owner,
        "friday",
        "update",
        cmd(
            m.UpdateRoom, version=existing["version"], name="Renamed", capacity=4, interior=interior
        ),
    )
    assert edited["interior"] == interior
    migrated = core.change(
        owner,
        "friday",
        "design",
        cmd(m.DesignRoom, version=edited["version"], interior="memory_wall_v11"),
    )
    assert migrated["interior"] == "memory_wall_v11"
    rejects(
        lambda: core.change(
            owner,
            "friday",
            "design",
            cmd(m.DesignRoom, version=migrated["version"], interior=interior),
        )
    )


def test_scene_retirement_and_unchanged_existing_scene():
    store, _, decor, owner, room = world()
    view = decor.get(owner, "friday")
    old = Scene.model_validate(preset("film_strip"))

    def publish(scene, revision=0):
        return cmd(
            PublishScene,
            location="lounge",
            room_version=view["room_version"],
            revision=revision,
            scene=scene,
        )

    before = deepcopy(store.records)
    rejects(lambda: decor.publish(owner, "friday", publish(old)))
    rejects(lambda: decor.template(owner, "friday", cmd(SaveTemplate, name="Old", scene=old)))
    assert store.records == before
    # Simulate a pre-retirement record, not a new selection via an API.
    store.records["decor_" + room["id"]] = {
        "schema_version": 1,
        "scenes": {"lounge": {"revision": 1, "scene": old.model_dump()}},
        "music": {},
        "music_versions": {},
    }
    edited = old.model_copy(update={"opacity": 42})
    result = decor.publish(owner, "friday", publish(edited, 1))
    assert result["scenes"]["lounge"]["scene"]["opacity"] == 42
    mixed = Scene.model_validate({**preset("window_house"), "layout": "gallery"})
    rejects(lambda: decor.publish(owner, "friday", publish(mixed, 2)))
    assert not scene_allowed(mixed.model_dump(), edited.model_dump())


def test_old_library_read_edit_delete_but_no_new_copy():
    store, _, decor, owner, _ = world()
    old = Scene.model_validate(preset("memory_wall"))
    key = decor._library_key(owner)
    store.records[key] = {
        "schema_version": 1,
        "templates": [
            {
                "id": "old",
                "revision": 1,
                "name": "Old",
                "scene": old.model_dump(),
                "updated_at_ms": 1,
            }
        ],
    }
    assert decor.get(owner, "friday")["templates"][0]["id"] == "old"
    rejects(lambda: decor.template(owner, "friday", cmd(SaveTemplate, name="Copy", scene=old)))
    updated = decor.template(
        owner, "friday", cmd(SaveTemplate, name="Rename", scene=old, template_id="old", revision=1)
    )
    assert updated["templates"][0]["revision"] == 2
    result = decor.template(
        owner, "friday", cmd(DeleteTemplate, template_id="old", revision=2), delete=True
    )
    assert result["templates"] == []


def test_frontend_retirement_sets_match_server():
    source = Path(__file__).resolve().parents[1] / "frontend/src/decor/retirement.ts"
    for name, expected in (
        ("RETIRED_INTERIORS", RETIRED_INTERIORS),
        ("RETIRED_LAYOUTS", RETIRED_LAYOUTS),
    ):
        line = next(
            line
            for line in source.read_text(encoding="utf-8").splitlines()
            if f"const {name} =" in line
        )
        assert set(json.loads(line.split(" = ", 1)[1].split(" as const", 1)[0])) == expected


def test_inventory_is_read_only_and_does_not_expose_payloads():
    records = {
        "room_r": {"id": "r", "interior": "film_strip", "status": "archived", "name": "private"},
        "room_ok": {"id": "ok", "interior": "memory_wall_v11", "status": "active"},
        "room_other": {"id": "other", "interior": "apartment", "status": "active"},
        "decor_other": {
            "scenes": {"lounge": {"scene": {"background": "apartment", "layout": "gallery"}}}
        },
        "activity_a": {"id": "a", "room_id": "r", "state": "private"},
        "activity_state_a": {"encoded": "private"},
        "social_x": {"favourites": ["r"], "nickname": "private"},
        "scene_library_x": {"templates": [{"scene": {"background": "memory_wall"}}]},
        "personal_groups_x": {"groups": [{"room_ids": ["r"]}]},
    }
    before = deepcopy(records)
    report = inventory(records, scan_complete=True)
    assert records == before
    assert report["deletion_authorized"] is False and report["live_presence_checked"] is False
    rows = {row["room_id"]: row for row in report["affected_rooms"]}
    assert set(rows) == {"r", "other"}
    assert rows["r"]["candidate_reference_documents"]["game_state"] == 1
    assert rows["r"]["candidate_reference_documents"]["social_profile"] == 1
    assert rows["r"]["candidate_reference_documents"]["personal_groups"] == 1
    assert report["retired_library_scenes"] == 1
    assert "private" not in str(report)
