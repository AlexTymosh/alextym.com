"""Exact immutable city draft, public label bundle and real SDK integration."""

import json
from dataclasses import replace
from hashlib import sha256
from pathlib import Path

import pytest
from oligarch_fixtures import zaporizhzhia as economic_fixture
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.games.oligarch.domain.edition import ASSET_KINDS, validate
from sameplace.games.oligarch.editions.zaporizhzhia import edition, presentation_manifest
from sameplace.games.oligarch_activity import codec
from sameplace.games.oligarch_activity.registration import test_registration as registration
from test_oligarch_activity import config, context, module_for, running
from test_oligarch_turns import active, buy

ROOT = Path(__file__).resolve().parents[1]
ECONOMIC_HASH = "c90933b0bbfc215031b049ce72bb06d4e3aa2e556c0a1692f504b98f17fe224d"
CONTENT_HASH = "5866bbb0c0e35ca7310f49df260a9bbf13485eda98b87e7b97e2f1c476d21efd"


def test_city_uses_exact_draft_economics_and_stable_identity():
    ed = validate(edition())
    old = economic_fixture()
    assert (ed.id, ed.version, ed.digest) == ("zaporizhzhia", 1, ECONOMIC_HASH)
    assert len(ed.cells) == 40
    assert sum(c.kind in ASSET_KINDS for c in ed.cells) == 28
    assert len(ed.decks) == 2 and all(len(d.cards) == 16 for d in ed.decks)
    assert (ed.initial_cash, ed.salary, ed.jail_fee) == (1500, 200, 50)
    assert (ed.ordinary_stock, ed.final_stock) == (32, 12)
    assert [len(ed.group(g)) for g in "abcdefgh"] == [2, 3, 3, 3, 3, 3, 3, 2]
    assert [c.id for c in sorted(ed.cells, key=lambda c: c.price)[-2:]] == [
        "motor_sich",
        "zaporizhstal",
    ]
    mapping = {a.id: b.id for a, b in zip(old.cells, ed.cells, strict=True)}
    for before, after in zip(old.cells, ed.cells, strict=True):
        assert replace(before, id=after.id) == after
    for before, after in zip(old.decks, ed.decks, strict=True):
        assert (
            replace(
                before,
                cards=tuple(
                    replace(card, target=mapping.get(card.target, card.target))
                    for card in before.cards
                ),
            )
            == after
        )


def test_presentation_is_complete_fresh_and_content_addressed():
    m = presentation_manifest()
    assert m["status"] == "draft" and m["artwork"] == []
    assert m["economic_digest"] == ECONOMIC_HASH
    assert m["content_hash"] == CONTENT_HASH
    content = {k: v for k, v in m.items() if k != "content_hash"}
    canonical = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    assert sha256(canonical.encode("utf-8")).hexdigest() == CONTENT_HASH
    for row in [*m["cells"], *m["cards"]]:
        assert set(row["labels"]) == {"ru", "uk", "en"}
        assert all(isinstance(v, str) and v.strip() for v in row["labels"].values())
        assert all("<" not in v and ">" not in v for v in row["labels"].values())
    assert (
        m["cells"][39]["labels"]["ru"]
        == "\u0417\u0430\u043f\u043e\u0440\u043e\u0436\u0441\u0442\u0430\u043b\u044c"
    )
    assert m["cells"][37]["labels"]["uk"] == "\u041c\u043e\u0442\u043e\u0440 \u0421\u0456\u0447"
    assert [c["id"] for c in m["cards"] if "{guest}" in c["labels"]["en"]] == ["b01", "b04"]
    m["cells"][0]["labels"]["ru"] = "mutated"
    assert presentation_manifest()["cells"][0]["labels"]["ru"] != "mutated"


def test_frontend_manifest_matches_python_exactly():
    source = (ROOT / "frontend/src/activities/oligarch-ui/zaporizhzhia.generated.ts").read_text(
        encoding="utf-8"
    )
    raw = source.split("export const ZAPORIZHZHIA = ", 1)[1].removesuffix(" as const;\n")
    assert json.loads(raw) == presentation_manifest()


@pytest.mark.parametrize("count", range(2, 7))
def test_draft_roundtrip_in_actual_adapter_without_production_registration(count):
    ed = edition()
    entry = registration(codec.EditionCatalog([ed]))
    assert entry.test_only and not entry.available_for_new
    module = entry.module
    seats = tuple(f"seat_{i}" for i in range(count))
    raw = module.create_state(config(ed), seats, "city-setup")
    started = module.start(raw, CommandContext(Viewer("spectator"), 1000000, "city-setup"))
    moved = module.apply_command(started.state, "order_roll", {}, context(seats[0]))
    assert module.decode(json.loads(codec.canonical(moved.state)), 1) == moved.state
    view = module.project(moved.state, Viewer("player", seats[0]))
    assert view["edition"] == {"id": ed.id, "version": ed.version, "digest": ed.digest}
    assert len(view["board_layout"]["cells"]) == 40
    assert all(p["cash"] == 150000 for p in view["players"])
    assert "board_layout" not in module.project(
        moved.state, Viewer("spectator", spectator_mode="public_summary")
    )
    with pytest.raises(ActivityError, match="INVALID_CONFIG"):
        module.create_state(config(ed, edition_digest=economic_fixture().digest), seats, "bad")


def city_projection():
    ed = edition()
    game = buy(active(ed, position=39), ed, "bob", "motor_sich")
    return module_for(ed).project(running(ed, game), Viewer("player", "alice"))


def test_city_projection_fixture_is_real_server_view():
    expected = json.loads((ROOT / "tests/oligarch-city.fixture.json").read_text(encoding="utf-8"))
    assert expected == city_projection()
    assert "cards" not in expected and "piles" not in expected
