"""Authoring and static content parity. Runtime tests use the actual registered adapter."""

import json
from copy import deepcopy
from dataclasses import replace
from pathlib import Path

import pytest
from sameplace.games.oligarch.editions._reviewed import PACKAGES_JSON
from sameplace.games.oligarch.editions.authoring import (
    MAX_PACKAGE_BYTES,
    canonical,
    frontend_entry,
    from_builtin,
    read_json,
    reviewed,
    validate_package,
)

ROOT = Path(__file__).resolve().parents[1]


def package():
    return json.loads(PACKAGES_JSON)[0]


def draft():
    value = package()
    value.pop("content_hash")
    return value


def test_ukraine_distinct_immutable_identity_and_exact_roundtrip():
    data = package()
    ed, manifest, checked = validate_package(data)
    assert ed.id == "ukraine" and ed.version == 1
    assert len(ed.cells) == 24 and sum(len(d.cards) for d in ed.decks) == 16
    assert ed.digest == "e7f0a0407de8bf43fcc998eec2d29590238a4c8f2c22d44f3e82ac0433f374e5"
    assert checked == data
    assert manifest["economic_digest"] == ed.digest and manifest["artwork"] == []
    assert validate_package(read_json(canonical(checked).encode()))[2] == checked
    assert from_builtin(ed, manifest) == checked
    checked["titles"]["en"] = "Changed"
    assert package()["titles"]["en"] != "Changed"


def test_registered_versions_append_only_and_labels_cannot_replace_same_version():
    ed, _, original = validate_package(package())
    builtin = replace(ed, id="zaporizhzhia")
    changed = draft()
    changed["titles"]["en"] = "Different presentation"
    changed = validate_package(changed)[2]
    with pytest.raises(ValueError, match="EDITION_CONFLICT"):
        reviewed([original, changed], builtin)
    new = deepcopy(changed)
    new.pop("content_hash")
    new["economy"]["version"] = 2
    new = validate_package(new)[2]
    entries = reviewed([original, new], builtin)
    assert entries[0][0].digest == ed.digest and entries[1][0].digest != ed.digest
    with pytest.raises(ValueError, match="EDITION_CONFLICT"):
        reviewed([original], ed)
    with pytest.raises(ValueError, match="PACKAGE_HASH_REQUIRED"):
        reviewed([draft()], builtin)


@pytest.mark.parametrize(
    "raw",
    [
        b'{"a":1,"a":2}',
        b'{"n":NaN}',
        b'{"n":Infinity}',
        b"\xff",
        b"[" * 2000,
        b" " * (MAX_PACKAGE_BYTES + 1),
    ],
    ids=["duplicate", "nan", "infinity", "encoding", "depth", "size"],
)
def test_import_rejects_unbounded_or_ambiguous_json(raw):
    with pytest.raises(ValueError):
        read_json(raw)


@pytest.mark.parametrize(
    "mutate",
    [
        lambda p: p.update(script="x"),
        lambda p: p.update(schema_version=True),
        lambda p: p.update(artwork=[{"url": "https://example.com/a.svg"}]),
        lambda p: p["titles"].update(en="<script>x</script>"),
        lambda p: p["titles"].update(en="file:/secret"),
        lambda p: p["titles"].update(en="Bad\u202eText"),
        lambda p: p["titles"].update(en="{guest}"),
        lambda p: p["titles"].pop("uk"),
        lambda p: p["card_labels"]["b02"].update(en="Missing guest"),
        lambda p: p["card_labels"]["b02"].update(en="{guest} {other}"),
        lambda p: p["cell_labels"].update(unknown={"ru": "x", "uk": "x", "en": "x"}),
        lambda p: p["economy"].update(initial_cash=True),
        lambda p: p["economy"].update(initial_cash=2.5),
        lambda p: p["economy"]["cells"][1].update(price=-1),
        lambda p: p["economy"]["cells"][1].update(group="unpaired"),
        lambda p: p["economy"]["cells"][1].update(rents=[10]),
        lambda p: p["economy"]["cells"][1].update(id="start"),
        lambda p: p["economy"]["decks"][0]["cards"][1].update(target="missing"),
        lambda p: p["economy"]["decks"][0]["cards"][1].update(target="chance"),
        lambda p: p["economy"]["decks"][0]["cards"][1].update(effect="exec"),
    ],
)
def test_invalid_draft_fails_closed(mutate):
    value = draft()
    mutate(value)
    with pytest.raises(ValueError):
        validate_package(value)


def test_export_hash_detects_tampering():
    data = package()
    data["titles"]["en"] = "Tampered"
    with pytest.raises(ValueError, match="PACKAGE_HASH_MISMATCH"):
        validate_package(data)


def test_frontend_generated_exactly_matches_server_and_real_city_unchanged():
    from sameplace.games.oligarch.editions.reviewed import installed_editions, reviewed_entries
    from sameplace.games.oligarch.editions.zaporizhzhia import edition, presentation_manifest

    entries = reviewed_entries()
    path = ROOT / "frontend/src/activities/oligarch-ui/reviewed.generated.ts"
    raw = (
        path.read_text("utf-8").split("export const REVIEWED = ", 1)[1].removesuffix(" as const;\n")
    )
    assert json.loads(raw) == [frontend_entry(ed, manifest) for ed, manifest, _ in entries]
    installed = installed_editions()
    assert installed[0].digest == "c90933b0bbfc215031b049ce72bb06d4e3aa2e556c0a1692f504b98f17fe224d"
    assert installed[1].id == "ukraine"
    assert from_builtin(edition(), presentation_manifest())["economy"]["id"] == "zaporizhzhia"


@pytest.mark.parametrize("count", range(2, 7))
def test_ukraine_real_registered_adapter_and_saved_roundtrip(count):
    from sameplace.activities.ports import ActivityError, CommandContext, Viewer
    from sameplace.games.oligarch_activity import codec
    from sameplace.games.oligarch_activity.registration import default_config, oligarch_registration

    ed, _, _ = validate_package(package())
    cfg = {
        **default_config(),
        "edition_id": ed.id,
        "edition_version": ed.version,
        "edition_digest": ed.digest,
    }
    seats = tuple(f"seat_{i}" for i in range(count))
    module = oligarch_registration().module
    assert module.validate_config(cfg, seats) == cfg
    raw = module.create_state(cfg, seats, "country-review")
    start = module.start(raw, CommandContext(Viewer("spectator"), 1_000_000, "country-review"))
    reloaded = oligarch_registration().module
    assert reloaded.decode(json.loads(codec.canonical(start.state)), 1) == start.state
    view = reloaded.project(start.state, Viewer("player", seats[0]))
    assert len(view["board_layout"]["cells"]) == 24
    assert view["edition"] == {"id": ed.id, "version": ed.version, "digest": ed.digest}
    assert all(p["cash"] == 150_000 for p in view["players"])
    for bad in (
        {**cfg, "edition_digest": "0" * 64},
        {**cfg, "edition_version": 2},
        {**cfg, "edition_id": "zaporizhzhia"},
    ):
        with pytest.raises(ActivityError, match="INVALID_CONFIG"):
            reloaded.validate_config(bad, seats)
