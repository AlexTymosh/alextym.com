"""Scene, template and audio persistence over the real application services."""

from copy import deepcopy
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sameplace.decor.catalog import BACKGROUNDS, SKINS, SURFACES, THEMED_LAYOUTS, catalogue, preset
from sameplace.decor.models import DeleteTemplate, MusicCommand, PublishScene, SaveTemplate, Scene
from sameplace.decor.service import DecorService, position
from sameplace.decor.sources import sources
from sameplace.rooms import models as m
from sameplace.rooms.service import RoomError, RoomService
from sameplace.rooms.store import MemoryStore


def cmd(model, **kwargs):
    return model(request_id=uuid4().hex, **kwargs)


@pytest.fixture
def context():
    now = [10000]
    store = MemoryStore()
    core = RoomService(store, lambda: now[0])
    owner = m.Actor(uid="owner", platform_owner=True)
    guest = m.Actor(uid="guest")
    outsider = m.Actor(uid="outsider")
    core.create(owner, cmd(m.CreateRoom, slug="friday", name="Friday", capacity=4))
    invite = core.change(
        owner, "friday", "invite", cmd(m.Invite, version=1, target_kind="uid", target="guest")
    )
    core.redeem(guest, cmd(m.Redeem, token=invite["invitation_token"]))
    return core, DecorService(store, lambda: now[0]), store, owner, guest, outsider, now


def fails(code, callback):
    with pytest.raises(RoomError) as error:
        callback()
    assert error.value.code == code


def test_catalogue_is_bounded_and_every_scene_valid():
    assert len(BACKGROUNDS) == 16 and len(SKINS) == 3
    assert len(set(BACKGROUNDS)) == 16
    assert THEMED_LAYOUTS["film_strip"] == "film_strip"
    assert THEMED_LAYOUTS["memory_wall"] == "polaroid"
    assert THEMED_LAYOUTS["memory_wall_v11"] == "memory_wall_v11"
    assert preset("memory_wall")["opacity"] == 75
    assert preset("memory_wall_v11")["opacity"] == 100
    scene_ids = [item["id"] for item in catalogue()["scenes"]]
    assert len(scene_ids) == 16
    assert set(scene_ids) == set(BACKGROUNDS)
    for background in BACKGROUNDS:
        scene = Scene.model_validate(preset(background))
        assert scene.surface in SURFACES[background]
        assert len(SURFACES[background]) >= (1 if background in THEMED_LAYOUTS else 2)
    assert preset("beach")["surface"].startswith("mat")
    assert preset("kindergarten_boat")["surface"].startswith("boat")
    assert sum(o["asset_id"] == "speaker_s50" for o in preset("apartment")["objects"]) == 2


@pytest.mark.parametrize(
    "case", ["unknown", "duplicate", "wrong_surface", "bounds", "too_many", "url"]
)
def test_scene_rejects_untrusted_or_invalid_assets(case):
    scene = preset("apartment")
    if case == "unknown":
        scene["objects"][0]["asset_id"] = "unregistered"
    elif case == "duplicate":
        scene["objects"].append(scene["objects"][0])
    elif case == "wrong_surface":
        scene["surface"] = "mat_blue"
    elif case == "bounds":
        scene["objects"][0]["x"] = -1
    elif case == "too_many":
        scene["objects"] *= 20
    else:
        scene["objects"][0]["url"] = "https://example.invalid/asset"
    with pytest.raises(ValidationError):
        Scene.model_validate(scene)


def test_room_membership_read_is_private_and_read_only(context):
    _, decor, store, owner, guest, outsider, _ = context
    old = deepcopy(store.records)
    assert decor.get(owner, "friday")["can_design"]
    assert not decor.get(guest, "friday")["can_dj"]
    fails("ROOM_NOT_FOUND", lambda: decor.get(outsider, "friday"))
    assert old == store.records


def test_scene_conflicts_and_replay(context):
    core, decor, store, owner, guest, _, _ = context
    view = decor.get(owner, "friday")
    command = cmd(
        PublishScene,
        location="lounge",
        revision=0,
        room_version=view["room_version"],
        scene=Scene.model_validate(preset("beach")),
    )
    fails("ACCESS_DENIED", lambda: decor.publish(guest, "friday", command))
    result = decor.publish(owner, "friday", command)
    assert result["scenes"]["lounge"]["revision"] == 1
    assert result["scenes"]["table"]["revision"] == 0
    assert core.get(owner, "friday")["interior"] == "apartment"
    old = deepcopy(store.records)
    assert decor.publish(owner, "friday", command)["scenes"] == result["scenes"]
    assert old == store.records
    fails(
        "SCENE_CONFLICT",
        lambda: decor.publish(
            owner, "friday", command.model_copy(update={"request_id": uuid4().hex})
        ),
    )


def test_template_private_reusable_across_rooms_and_revisioned(context):
    core, decor, _, owner, guest, _, _ = context
    scene = Scene.model_validate(preset("garage"))
    result = decor.template(owner, "friday", cmd(SaveTemplate, name="My garage", scene=scene))
    item = result["templates"][0]
    assert decor.get(guest, "friday")["templates"] == []
    core.create(owner, cmd(m.CreateRoom, slug="second", name="Second", capacity=3))
    assert decor.get(owner, "second")["templates"][0]["id"] == item["id"]
    result = decor.template(
        owner,
        "second",
        cmd(SaveTemplate, name="New", scene=scene, template_id=item["id"], revision=1),
    )
    assert result["templates"][0]["revision"] == 2
    fails(
        "SCENE_CONFLICT",
        lambda: decor.template(
            owner, "friday", cmd(DeleteTemplate, template_id=item["id"], revision=1), delete=True
        ),
    )
    assert (
        decor.template(
            owner, "friday", cmd(DeleteTemplate, template_id=item["id"], revision=2), delete=True
        )["templates"]
        == []
    )


def test_music_permissions_epoch_inheritance_and_skin_independence(context):
    _, decor, _, owner, guest, _, now = context
    play = cmd(MusicCommand, scope="room", revision=0, action="play")
    fails("ACCESS_DENIED", lambda: decor.music(guest, "friday", play))
    view = decor.music(owner, "friday", play)
    track = view["music"]["room"]
    assert track["playback"] == "playing"
    now[0] += 2500
    assert position(track, view["sources"][track["source_id"]], now[0]) == 2500
    scene = preset("card_club")
    scene["skin"] = "mayak_233"
    result = decor.publish(
        owner,
        "friday",
        cmd(
            PublishScene,
            location="lounge",
            revision=0,
            room_version=view["room_version"],
            scene=Scene.model_validate(scene),
        ),
    )
    assert result["music"]["room"] == track
    override = decor.music(
        owner, "friday", cmd(MusicCommand, scope="table", revision=0, action="pause")
    )
    assert override["music"]["table"]["position_ms"] == 2500
    assert override["music"]["room"] == track
    inherited = decor.music(
        owner, "friday", cmd(MusicCommand, scope="table", revision=1, action="inherit")
    )
    assert "table" not in inherited["music"] and inherited["music_versions"]["table"] == 2
    fails(
        "MUSIC_CONFLICT",
        lambda: decor.music(
            owner, "friday", cmd(MusicCommand, scope="table", revision=0, action="play")
        ),
    )


def test_unverified_radio_never_selected(context, monkeypatch):
    _, decor, _, owner, _, _, _ = context
    monkeypatch.setenv("SAMEPLACE_RADIO_DISCO_URL", "https://radio.example.invalid/live")
    monkeypatch.delenv("SAMEPLACE_RADIO_DISCO_RIGHTS_VERIFIED", raising=False)
    assert not sources()["melodia_disco"]["available"]
    fails(
        "SOURCE_UNAVAILABLE",
        lambda: decor.music(
            owner,
            "friday",
            cmd(MusicCommand, scope="room", revision=0, action="select", source_id="melodia_disco"),
        ),
    )
    monkeypatch.setenv("SAMEPLACE_RADIO_DISCO_RIGHTS_VERIFIED", "true")
    assert sources()["melodia_disco"]["available"]
    monkeypatch.setenv(
        "SAMEPLACE_RADIO_DISCO_URL", "https://user:password@radio.example.invalid/live"
    )
    assert not sources()["melodia_disco"]["available"]


def test_gossip_scene_requires_platform_owner_even_for_room_owner(context):
    _, decor, _, owner, guest, _, _ = context
    ordinary_owner = m.Actor(uid=owner.uid, platform_owner=False)
    view = decor.get(owner, "friday")
    assert view["can_design_gossip"] is True
    assert decor.get(ordinary_owner, "friday")["can_design_gossip"] is False
    command = cmd(
        PublishScene,
        location="gossip",
        revision=0,
        room_version=view["room_version"],
        scene=Scene.model_validate(preset("apartment")),
    )
    fails("ACCESS_DENIED", lambda: decor.publish(ordinary_owner, "friday", command))
    fails("ACCESS_DENIED", lambda: decor.publish(guest, "friday", command))
    result = decor.publish(owner, "friday", command)
    assert result["scenes"]["gossip"]["revision"] == 1
    assert result["scenes"]["lounge"]["revision"] == 0
    assert decor.get(guest, "friday")["scenes"]["gossip"] == result["scenes"]["gossip"]


def test_published_lounge_caches_static_art_snapshot(context):
    from sameplace.rooms.service import room_key

    core, decor, store, owner, guest, outsider, _ = context
    room = core.get(owner, "friday")
    assert "catalogue_cover" not in room
    command = cmd(
        PublishScene,
        location="lounge",
        revision=0,
        room_version=room["version"],
        scene=Scene.model_validate(preset("beach")),
    )
    fails("ACCESS_DENIED", lambda: decor.publish(guest, "friday", command))
    assert "catalogue_cover" not in core.get(owner, "friday")
    decor.publish(owner, "friday", command)
    expected = core.get(owner, "friday")["catalogue_cover"]
    assert expected["asset"] == "beach" and expected["revision"] == 1
    assert expected["preview"]["lighting"] == "day"
    assert expected["preview"]["surface"] == "mat_blue"
    assert len(expected["preview"]["objects"]) == 2
    assert core.get(guest, "friday")["catalogue_cover"] == expected
    assert core.get(owner, "friday")["version"] == room["version"]
    fails("ROOM_NOT_FOUND", lambda: core.get(outsider, "friday"))
    before = deepcopy(store.records)
    decor.publish(owner, "friday", command)
    assert store.records == before
    decor.publish(
        owner,
        "friday",
        cmd(
            PublishScene,
            location="table",
            revision=0,
            room_version=room["version"],
            scene=Scene.model_validate(preset("garage")),
        ),
    )
    assert core.get(owner, "friday")["catalogue_cover"] == expected
    assert store.records[room_key(room["id"])]["catalogue_cover"] == expected
    decor.publish(
        owner,
        "friday",
        cmd(
            PublishScene,
            location="lounge",
            revision=1,
            room_version=room["version"],
            scene=Scene.model_validate(preset("garage")),
        ),
    )
    updated = core.get(guest, "friday")["catalogue_cover"]
    assert updated["asset"] == "garage" and updated["revision"] == 2
    assert updated["preview"]["surface"] == "table_round"


def test_catalogue_cover_drops_untrusted_fields_and_invalid_references():
    from sameplace.rooms.catalogue_cover import published_cover, read_cover

    assert read_cover({"asset": "https://example.invalid", "revision": 1}) is None
    assert read_cover({"asset": "__proto__", "revision": 1}) is None
    assert read_cover({"asset": "beach", "revision": True}) is None
    assert read_cover({"asset": "beach", "revision": 0}) is None
    assert read_cover({"asset": "beach", "revision": 2**53}) is None
    assert read_cover({"asset": "beach", "revision": 1, "private": "marker"}) == {
        "asset": "beach",
        "revision": 1,
    }
    assert published_cover(Scene.model_validate(preset("gazebo_v19")), 2) == {
        "asset": "gazebo_v19",
        "revision": 2,
    }


def test_individual_cover_contains_only_bounded_published_geometry(context):
    from sameplace.rooms.catalogue_cover import read_cover
    from sameplace.rooms.service import room_key

    core, decor, store, owner, guest, outsider, _ = context
    current = core.get(owner, "friday")
    scene = preset("beach")
    scene["lighting"] = "dim"
    scene["objects"][0].update(id="PRIVATE_MARKER", x=44, rotation=15)
    scene["show_surface"] = False
    command = cmd(
        PublishScene,
        location="lounge",
        revision=0,
        room_version=current["version"],
        scene=Scene.model_validate(scene),
    )
    decor.publish(owner, "friday", command)
    cover = core.get(guest, "friday")["catalogue_cover"]
    assert cover == store.records[room_key(current["id"])]["catalogue_cover"]
    assert cover["preview"]["lighting"] == "dim"
    assert cover["preview"]["show_surface"] is False
    assert cover["preview"]["objects"][0] == {
        "asset_id": "bag",
        "x": 44,
        "y": 76,
        "scale": 100,
        "rotation": 15,
        "z": 0,
    }
    assert "PRIVATE_MARKER" not in str(cover)
    assert "id" not in cover["preview"]["objects"][0]
    assert core.get(owner, "friday")["version"] == current["version"]
    fails("ROOM_NOT_FOUND", lambda: core.get(outsider, "friday"))
    # Unknown nested keys never leave storage; invalid geometry degrades to v1.
    dirty = deepcopy(cover)
    dirty["preview"]["objects"][0]["url"] = "https://example.invalid"
    dirty["preview"]["private"] = "SECRET"
    assert read_cover(dirty) == cover
    dirty["preview"]["objects"][0]["x"] = True
    assert read_cover(dirty) == {"asset": "beach", "revision": 1}
    assert read_cover({"asset": "beach", "revision": 1}) == {"asset": "beach", "revision": 1}


def test_cover_geometry_and_catalogue_payload_are_bounded():
    import json

    from sameplace.rooms.catalogue_cover import published_cover, read_cover

    scene = preset("apartment")
    scene["objects"] = [
        {
            "id": f"item{i}",
            "asset_id": "speaker_s50",
            "x": 92,
            "y": 88,
            "scale": 150,
            "rotation": -180,
            "z": 9,
        }
        for i in range(16)
    ]
    cover = published_cover(Scene.model_validate(scene), 1)
    assert len(cover["preview"]["objects"]) == 16
    assert len(json.dumps(cover, separators=(",", ":")).encode()) <= 2048
    assert len(json.dumps([cover] * 30, separators=(",", ":")).encode()) <= 65 * 1024
    for field, value in [
        ("opacity", 101),
        ("background_color", "url(evil)"),
        ("objects", [{}] * 17),
        ("skin", "unknown"),
        ("schema_version", 2),
    ]:
        dirty = deepcopy(cover)
        dirty["preview"][field] = value
        assert read_cover(dirty) == {"asset": "apartment", "revision": 1}
