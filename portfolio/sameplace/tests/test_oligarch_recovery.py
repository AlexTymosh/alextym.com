"""Direct SDK recovery contract; exact saved clock rebasing without offline accrual."""

from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from test_oligarch_activity import SERVER, WALL, context, module_for, running
from test_oligarch_turns import active, seed_for

from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.games.oligarch.domain import clocks
from sameplace.games.oligarch_activity import codec


def recovery_context(now, remaining):
    return CommandContext(SERVER, now, "recovery", remaining)


@pytest.mark.parametrize("offline_ms", [1, 500_000, 86_400_000])
def test_counter_and_express_recovery_from_checkpoint(offline_ms):
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed, express=1_800_000)
    started = module.apply_command(
        state, "counter_start", {}, context("bob", WALL + 1000, remaining=1_799_000)
    )
    assert started.remaining_ms == 180_000
    saved = started.state.copy()
    now = WALL + 1000 + offline_ms
    resumed = module.resume_from_checkpoint(saved, recovery_context(now, 180_000))
    assert resumed.remaining_ms == 180_000
    assert not resumed.events and not resumed.notebook_pages and resumed.result is None
    assert resumed.retired_seats is None
    catalog = codec.EditionCatalog([ed])
    _, before, _ = codec.unpack(catalog, saved, 1)
    _, after, _ = codec.unpack(catalog, resumed.state, 1)
    assert after == replace(before, anchor_ms=now)
    assert started.state == saved
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.on_deadline(resumed.state, recovery_context(now + 179_999, None))
    charged = module.on_deadline(resumed.state, recovery_context(now + 180_000, None))
    assert charged.remaining_ms == 1_619_000
    assert module.project(charged.state, Viewer("player", "alice"))["players"][0]["cash"] == 145_000
    assert "counter_start" not in module.legal_actions(charged.state, Viewer("player", "bob"))


def test_auction_reservation_and_budget_survive_recovery():
    ed = zaporizhzhia()
    module = module_for(ed)
    game = active(ed)
    state = running(ed, game, express=1_800_000)
    rolled = module.apply_command(
        state, "roll", {}, context("alice", seed=seed_for(game, (1, 2)), remaining=1_800_000)
    )
    auction = module.apply_command(
        rolled.state, "decline_purchase", {}, context("alice", remaining=1_800_000)
    )
    bid = module.apply_command(
        auction.state,
        "auction_bid",
        {"amount": 100},
        context("bob", WALL + 1000, remaining=14_000),
    )
    resumed = module.resume_from_checkpoint(bid.state, recovery_context(WALL + 400_000, 15_000))
    assert resumed.remaining_ms == 15_000
    before = module.project(bid.state, Viewer("player", "bob"))
    after = module.project(resumed.state, Viewer("player", "bob"))
    assert before == after
    assert after["players"][1]["available"] == 149_900
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.on_deadline(resumed.state, recovery_context(WALL + 414_999, None))
    settled = module.on_deadline(resumed.state, recovery_context(WALL + 415_000, None))
    assert settled.remaining_ms == 1_784_000
    assert (
        next(
            a
            for a in module.project(settled.state, Viewer("player", "alice"))["assets"]
            if a["cell"] == "c3"
        )["owner"]
        == "bob"
    )


@pytest.mark.parametrize("wrong", [None, 0, 179_999, 180_001])
def test_wrong_host_budget_rejected_without_mutating_saved_state(wrong):
    ed = zaporizhzhia()
    module = module_for(ed)
    started = module.apply_command(running(ed), "counter_start", {}, context("bob"))
    saved = started.state.copy()
    with pytest.raises(ActivityError, match="CLOCK_RECOVERY_FAILED"):
        module.resume_from_checkpoint(saved, recovery_context(WALL + 500_000, wrong))
    assert saved == started.state


def test_no_timer_and_voluntary_pause_are_distinct():
    ed = zaporizhzhia()
    module = module_for(ed)
    initial = running(ed)
    resumed = module.resume_from_checkpoint(initial, recovery_context(WALL + 100_000, None))
    assert resumed.remaining_ms is None
    assert module.legal_actions(resumed.state, Viewer("player", "alice"))
    paused = module.pause(resumed.state, recovery_context(WALL + 100_100, None))
    assert not module.legal_actions(paused.state, Viewer("player", "alice"))
    with pytest.raises(ActivityError, match="CLOCK_RECOVERY_FAILED"):
        module.resume_from_checkpoint(paused.state, recovery_context(WALL + 200_000, None))
    restored = module.resume(paused.state, recovery_context(WALL + 200_000, None))
    assert restored.remaining_ms is None
    assert module.legal_actions(restored.state, Viewer("player", "alice"))


def test_projection_does_not_claim_snapshot_is_host_lifecycle():
    ed = zaporizhzhia()
    module = module_for(ed)
    view = module.project(running(ed), Viewer("player", "alice"))
    assert "actions" not in view and "paused" not in view
    assert view["snapshot_paused"] is False


def test_zero_budget_remains_due_after_recovery():
    ed = zaporizhzhia()
    module = module_for(ed)
    catalog = codec.EditionCatalog([ed])
    started = module.apply_command(running(ed), "counter_start", {}, context("bob"))
    _, timed, _ = codec.unpack(catalog, started.state, 1)
    due = clocks.next_deadline(timed)
    overdue = replace(timed, elapsed_ms=due.logical_ms, anchor_ms=due.wall_ms)
    saved = codec.pack(ed, overdue, started=True)
    resumed = module.resume_from_checkpoint(saved, recovery_context(due.wall_ms + 500_000, 0))
    assert resumed.remaining_ms == 0
    out = module.on_deadline(resumed.state, recovery_context(due.wall_ms + 500_000, None))
    assert out.remaining_ms is None
    assert module.project(out.state, Viewer("player", "alice"))["players"][0]["cash"] == 145_000
