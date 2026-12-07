"""Versioned public layout used by the isolated OLI03 presentation candidate."""

import json
from pathlib import Path

import pytest
from oligarch_fixtures import country, zaporizhzhia
from sameplace.activities.ports import Viewer
from sameplace.games.oligarch_activity import board_projection

from test_oligarch_activity import module_for, running
from test_oligarch_extreme_wire import large_edition
from test_oligarch_turns import active, buy


def examples():
    result = []
    for factory in (zaporizhzhia, country, large_edition):
        ed = factory()
        game = active(ed, position=len(ed.cells) - 1)
        first = next(c for c in ed.cells if c.kind == "property")
        game = buy(game, ed, "bob", first.id)
        view = module_for(ed).project(running(ed, game), Viewer("player", "alice"))
        result.append(view)
    return result


@pytest.mark.parametrize("factory", [zaporizhzhia, country, large_edition])
def test_board_layout_exact_order_and_public_economics(factory):
    ed = factory()
    game = active(ed)
    module = module_for(ed)
    state = running(ed, game)
    player = module.project(state, Viewer("player", "alice"))
    public = module.project(state, Viewer("spectator", spectator_mode="public_board"))
    assert player["board_layout"] == public["board_layout"]
    assert player["board_layout"]["version"] == 1
    rows = player["board_layout"]["cells"]
    assert len(rows) == len(ed.cells)
    seen = []
    for row, cell in zip(rows, ed.cells, strict=True):
        kind, asset, group, deck, price, build, tax, rents = row
        assert board_projection.KINDS[kind] == cell.kind
        assert (price, build, tax) == (cell.price * 100, cell.build_cost * 100, cell.tax * 100)
        assert rents == [r * 100 for r in cell.rents]
        assert (group >= 0) == (cell.group is not None)
        assert (deck >= 0) == (cell.deck is not None)
        if asset >= 0:
            assert player["assets"][asset]["cell"] == cell.id
            seen.append(asset)
        else:
            assert cell.kind not in {"property", "transport", "utility"}
    assert sorted(seen) == list(range(len(player["assets"])))
    assert "offers" not in public and "held" not in public
    summary = module.project(state, Viewer("spectator", spectator_mode="public_summary"))
    assert "board_layout" not in summary and "assets" not in summary
    assert module.project(state, Viewer("spectator", spectator_mode="social_only")) == {}


def test_frontend_fixture_matches_actual_authorized_projection():
    fixture = Path(__file__).with_name("oligarch-board.fixture.json")
    assert json.loads(fixture.read_text(encoding="utf-8")) == examples()
