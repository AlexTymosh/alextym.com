"""Shared fixture: actual authorized private offers and ledger page, not mock rules."""

import json
from pathlib import Path

from sameplace.activities.ports import Viewer
from sameplace.games.oligarch.domain import economy
from sameplace.games.oligarch.editions.zaporizhzhia import edition

from test_oligarch_activity import context, module_for, running
from test_oligarch_market import bundle, item, with_economy
from test_oligarch_turns import active, buy


def examples():
    ed = edition()
    module = module_for(ed)
    game = buy(buy(active(ed), ed, "alice", "motor_sich"), ed, "bob", ed.cells[1].id)
    game = with_economy(ed, game, economy.mortgage, "alice", "motor_sich")
    state = running(ed, game)
    payload = {
        "recipient": "bob",
        "give": bundle(money=1000, assets=[item("motor_sich", mortgaged=True, redeem=True)]),
        "receive": bundle(money=2000, assets=[item(ed.cells[1].id)]),
        "counter_id": None,
    }
    proposed = module.apply_command(state, "trade_propose", payload, context("alice")).state
    views = {
        seat: module.project(proposed, Viewer("player", seat)) for seat in ("alice", "bob", "cara")
    }
    accepted = module.apply_command(proposed, "trade_accept", {"offer_id": 1}, context("bob")).state
    page = module.project_notebook_page(accepted, Viewer("player", "alice"), 0)
    final = module.project(accepted, Viewer("player", "alice"))
    return {"views": views, "payload": payload, "page": page, "final": final}


def test_finance_fixture_exact_server_outputs():
    data = examples()
    assert (
        json.loads(
            Path(__file__).with_name("oligarch-finance.fixture.json").read_text(encoding="utf-8")
        )
        == data
    )
    assert data["views"]["cara"]["offers"] == []
    assert data["views"]["alice"]["offers"] == data["views"]["bob"]["offers"]
    assert data["page"]["rows"][-1]["kind"] == "trade"
    assert data["page"]["rows"][-1]["trade"]["fee_recipient"] == 19250
