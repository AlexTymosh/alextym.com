"""Replacement ports use the same versioned snapshot and SDK transition contract."""

from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.games.oligarch.domain import clocks
from sameplace.games.oligarch_activity import codec

from test_oligarch_activity import SERVER, WALL, config, module_for, running
from test_oligarch_market import propose
from test_oligarch_turns import SEATS, active, buy


@pytest.mark.parametrize("technical", [False, True])
@pytest.mark.parametrize("express", [None, 1_800_000])
def test_adapter_handoff_resumes_exact_checkpoint(technical, express):
    ed = zaporizhzhia()
    module = module_for(ed)
    game = buy(active(ed), ed, "bob", "c5")
    game = propose(ed, game, "alice", "bob").state
    game = propose(ed, game, "bob", "cara").state
    game = propose(ed, game, "cara", "alice").state
    state = running(ed, game, express=express)
    budget = express
    if not technical:
        pause = module.pause(state, CommandContext(SERVER, WALL + 2000, "pause"))
        state, budget = pause.state, pause.remaining_ms
    context = CommandContext(SERVER, WALL + 3_600_000, "handoff", budget)
    assert module.manifest().capabilities.replace_controller
    assert module.allows_absent_controller_replacement is True
    assert module.can_replace(state, "bob", context)
    output = module.replace_controller(state, "bob", context)
    assert output.remaining_ms == budget
    assert output.result is None and not output.events and not output.notebook_pages
    assert (
        output.retired_seats is None and not output.round_completed and not output.review_required
    )
    _, before, _ = module._load(state)
    _, after, _ = module._load(output.state)
    assert after == replace(before, game=replace(game, offers=(game.offers[2],)))
    assert module.project(output.state, Viewer("player", "bob"))["offers"] == []
    assert len(module.project(output.state, Viewer("player", "alice"))["offers"]) == 1
    assert module.decode(output.state, 1) == output.state
    if technical:
        resumed = module.resume_from_checkpoint(output.state, context)
    else:
        resumed = module.resume(output.state, context)
    assert resumed.remaining_ms == budget
    assert module._load(resumed.state)[1] == replace(after, paused=False, anchor_ms=context.now_ms)


@pytest.mark.parametrize("case", ["unstarted", "unknown", "wrong_budget", "counter", "corrupt"])
def test_adapter_rejects_unavailable_handoff(case):
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed, express=1_800_000)
    seat = "bob"
    budget = 1_800_000
    if case == "unstarted":
        state = module.create_state(config(ed), SEATS, "test")
        budget = None
    elif case == "unknown":
        seat = "missing"
    elif case == "wrong_budget":
        budget -= 1
    elif case == "counter":
        _, timed, _ = module._load(state)
        result = clocks.apply(ed, timed, "bob", "counter_start", {}, seed="test", now_ms=WALL)
        state = codec.pack(ed, result.state, started=True)
        budget = 180_000
    elif case == "corrupt":
        state = {"invalid": True}
    context = CommandContext(SERVER, WALL + 1000, "handoff", budget)
    assert not module.can_replace(state, seat, context)
    with pytest.raises(ActivityError, match="UNSAFE_HANDOFF"):
        module.replace_controller(state, seat, context)
