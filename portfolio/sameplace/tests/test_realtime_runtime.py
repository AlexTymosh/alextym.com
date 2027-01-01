"""Realtime kernel tests, with the real Captains domain and no provider calls."""

import pytest
from sameplace.activities.realtime.runtime import (
    SECOND,
    Binding,
    RuntimeErrorCode,
    RuntimePool,
    Session,
)
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical
from sameplace.games.battle_of_captains_activity.runtime_adapter import (
    CaptainsEngine,
    create_session,
)

A = Binding(0, "connection-a", 1)
B = Binding(1, "connection-b", 1)
EPOCH = "epoch-1"
STEP = (SECOND + game.HZ - 1) // game.HZ


def make(roster=(None, None), bindings=(A, B), **kwargs):
    match = game.create(tropical(len(roster)), game.Rules(early_percent=None), roster, 42)
    return Session("activity-1", EPOCH, CaptainsEngine(), match, bindings, 0, **kwargs)


def test_rational_clock_no_drift():
    session = make()
    for i in range(1, 101):
        session.pump(i * 10_000_000)
    assert session.ticks == session.state.tick == 30
    assert session.dropped_ticks == 0


def test_catchup_is_bounded_and_debt_is_dropped():
    session = make()
    report = session.pump(SECOND)
    assert (report.ticks, report.dropped_ticks) == (5, 25)
    assert session.pump(SECOND).ticks == 0
    assert session.pump(SECOND + STEP).ticks == 1
    assert session.dropped_ticks == 25


def test_latest_input_and_boost_edge_are_coalesced():
    session = make()
    session.submit(EPOCH, A, 1, game.Input(2, True), 0)
    session.submit(EPOCH, A, 2, game.Input(3), 0)
    session.submit(EPOCH, A, 3, game.Input(4), 0)
    assert session.ack(EPOCH, A) == -1
    assert session.controllers[0].pending == game.Input(4, True)
    session.pump(STEP)
    assert session.ack(EPOCH, A) == 3
    assert session.state.boats[0].desired == 4
    assert session.state.boats[0].boost_until == 60
    assert session.controllers[0].pending is None


@pytest.mark.parametrize("seq", [-1, True, 2**53, 1])
def test_invalid_or_duplicate_sequence(seq):
    session = make()
    session.submit(EPOCH, A, 1, game.Input(4), 0)
    with pytest.raises(RuntimeErrorCode, match="STALE_SEQUENCE"):
        session.submit(EPOCH, A, seq, game.Input(2), 0)
    assert session.controllers[0].pending == game.Input(4)


def test_old_epoch_and_wrong_connection_rejected():
    session = make()
    with pytest.raises(RuntimeErrorCode, match="STALE_EPOCH"):
        session.submit("old", A, 1, game.Input(0), 0)
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.submit(EPOCH, Binding(0, "wrong", 1), 1, game.Input(0), 0)
    assert session.controllers[0].pending is None


def test_input_rate_refill_and_no_sequence_consumed_on_rejection():
    session = make(input_rate=2)
    session.submit(EPOCH, A, 1, game.Input(1), 0)
    session.submit(EPOCH, A, 2, game.Input(2), 0)
    with pytest.raises(RuntimeErrorCode, match="INPUT_RATE_LIMIT"):
        session.submit(EPOCH, A, 3, game.Input(3), 0)
    session.submit(EPOCH, A, 3, game.Input(3), SECOND // 2)
    assert session.controllers[0].received == 3


def test_invalid_payload_does_not_consume_sequence():
    session = make()
    with pytest.raises(ValueError, match="INVALID_INPUT"):
        session.submit(EPOCH, A, 1, {"heading": 4}, 0)
    session.submit(EPOCH, A, 1, game.Input(4), 0)


def test_pause_freezes_domain_and_drops_stale_input():
    session = make()
    session.submit(EPOCH, A, 1, game.Input(3, True), 0)
    session.pause(0)
    assert session.pump(10 * SECOND).ticks == 0
    assert session.state.tick == 0
    with pytest.raises(RuntimeErrorCode, match="INPUT_UNAVAILABLE"):
        session.submit(EPOCH, A, 2, game.Input(5), 10 * SECOND)
    session.resume(10 * SECOND)
    session.pump(10 * SECOND + STEP)
    assert session.state.tick == 1
    assert session.ack(EPOCH, A) == -1
    assert session.state.boats[0].boost_until == 0


def test_disconnect_preserves_last_applied_direction_not_queued_direction():
    session = make()
    session.submit(EPOCH, A, 1, game.Input(3), 0)
    session.pump(STEP)
    session.submit(EPOCH, A, 2, game.Input(7), STEP)
    session.disconnect(EPOCH, A, STEP)
    session.pump(STEP * 2)
    assert session.state.boats[0].desired == 3
    assert session.ack(EPOCH, A) == 1
    with pytest.raises(RuntimeErrorCode, match="INPUT_UNAVAILABLE"):
        session.submit(EPOCH, A, 3, game.Input(9), STEP * 2)


def test_rebind_before_deadline_preserves_boat_and_fences_old_tab():
    session = make()
    session.disconnect(EPOCH, A, 0)
    replacement = Binding(0, "new-connection", 2)
    boat = session.state.boats[0]
    session.rebind(EPOCH, A, replacement, 30 * SECOND - 1)
    assert session.state.boats[0] is boat
    assert session.ack(EPOCH, replacement) == -1
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.submit(EPOCH, A, 1, game.Input(4), 30 * SECOND - 1)
    session.submit(EPOCH, replacement, 0, game.Input(4), 30 * SECOND - 1)


def test_grace_exact_boundary_expires_even_while_paused():
    session = make()
    session.pause(0)
    session.disconnect(EPOCH, A, 0)
    session.disconnect(EPOCH, A, SECOND)  # repeated disconnect cannot extend deadline
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.rebind(EPOCH, A, Binding(0, "new", 2), 30 * SECOND)
    assert session.phase == "paused"
    assert session.state.tick == 0
    assert session.state.boats[0].status == "dnf"
    assert session.state.areas()[0] == 0


def test_rebind_cannot_reset_rate_limit_or_reuse_generation():
    session = make(input_rate=1)
    session.submit(EPOCH, A, 1, game.Input(1), 0)
    with pytest.raises(RuntimeErrorCode, match="INVALID_REBIND"):
        session.rebind(EPOCH, A, Binding(0, "new", 1), 0)
    with pytest.raises(RuntimeErrorCode, match="INVALID_REBIND"):
        session.rebind(EPOCH, A, Binding(0, B.connection, 2), 0)
    replacement = Binding(0, "new", 2)
    session.rebind(EPOCH, A, replacement, 0)
    with pytest.raises(RuntimeErrorCode, match="INPUT_RATE_LIMIT"):
        session.submit(EPOCH, replacement, 0, game.Input(3), 0)


def test_explicit_retirement_is_immediate_and_all_humans_departing_stops_bots():
    session = make(roster=(None, "Normal"), bindings=(A,))
    session.retire(EPOCH, A, 0)
    assert session.state.boats[0].status == "dnf"
    assert session.phase == "interrupted"
    assert session.pump(SECOND).ticks == 0
    with pytest.raises(RuntimeErrorCode, match="RESULT_UNAVAILABLE"):
        session.result()


def test_finish_only_once_and_result_detached():
    session = make()
    session.state.tick = session.state.rules.duration * game.HZ - 1
    session.pump(STEP)
    assert session.phase == "completed"
    result = session.result()
    result["players"][0]["area"] = -999
    assert session.result()["players"][0]["area"] >= 0
    session.interrupt()
    session.pump(SECOND)
    assert session.phase == "completed"
    assert session.ticks == 1


def test_snapshot_detached_and_no_private_binding_in_projection():
    session = make()
    view = session.snapshot()
    view["projection"]["owners"][0] = -999
    assert session.snapshot()["projection"]["owners"][0] != -999
    assert "connection-a" not in str(session.snapshot())


def test_capacity_duplicate_epoch_and_terminal_cleanup():
    pool = RuntimePool(1)
    session = make()
    pool.add(session)
    assert pool.get("activity-1", EPOCH) is session
    with pytest.raises(RuntimeErrorCode, match="DUPLICATE_RUNTIME"):
        pool.add(make())
    with pytest.raises(RuntimeErrorCode, match="STALE_EPOCH"):
        pool.get("activity-1", "old")
    with pytest.raises(RuntimeErrorCode, match="RUNTIME_ACTIVE"):
        pool.remove("activity-1", EPOCH)
    other = make()
    other.activity_id = "activity-2"
    with pytest.raises(RuntimeErrorCode, match="RUNTIME_CAPACITY"):
        pool.add(other)
    session.interrupt()
    pool.remove("activity-1", EPOCH)
    pool.add(other)


def test_clock_regression_rejected():
    session = make()
    session.pump(STEP)
    with pytest.raises(RuntimeErrorCode, match="INVALID_CLOCK"):
        session.pump(0)


def test_real_adapter_validates_human_bindings_and_bot_seats():
    match = game.create(tropical(2), game.Rules(), (None, "Hard"), 42)
    with pytest.raises(RuntimeErrorCode, match="INVALID_HUMAN_BINDINGS"):
        create_session("activity", EPOCH, match, (A, B), 0)
    session = create_session("activity", EPOCH, match, (A,), 0)
    assert session.pump(STEP).ticks == 1
    with pytest.raises(RuntimeErrorCode, match="STALE_CONTROLLER"):
        session.submit(EPOCH, B, 0, game.Input(0), STEP)


def test_engine_failure_stops_instead_of_retrying_partial_mutation():
    class Broken(CaptainsEngine):
        def advance(self, state, inputs):
            state.tick += 1
            raise RuntimeError("engine fault")

    match = game.create(tropical(2), game.Rules(), (None, None), 42)
    session = Session("activity", EPOCH, Broken(), match, (A, B), 0)
    with pytest.raises(RuntimeError, match="engine fault"):
        session.pump(STEP)
    assert session.phase == "interrupted"
    assert session.pump(2 * STEP).ticks == 0
    assert match.tick == 1


def test_eight_slots_runtime_advances_bots_without_human_bindings():
    roster = (None, "Easy", "Normal", "Hard", "Easy", "Normal", "Hard", "Hard")
    match = game.create(tropical(8), game.Rules(early_percent=None), roster, 42)
    session = create_session("activity", EPOCH, match, (A,), 0)
    for tick in range(1, 301):
        now = (tick * SECOND + game.HZ - 1) // game.HZ
        session.submit(EPOCH, A, tick, game.Input(tick // 35 % 16), now)
        assert session.pump(now).ticks == 1
    assert session.ticks == match.tick == 300
    assert session.ack(EPOCH, A) == 300
    assert session.dropped_ticks == 0
    assert len(session.controllers) == 1
    assert len(session.snapshot()["projection"]["boats"]) == 8


def test_invalid_binding_and_duplicate_roster_fail_before_allocation():
    with pytest.raises(RuntimeErrorCode, match="INVALID_BINDING"):
        Binding(True, "connection", 1)
    with pytest.raises(RuntimeErrorCode, match="INVALID_ROSTER"):
        make(bindings=(A, A))
    with pytest.raises(RuntimeErrorCode, match="INVALID_ROSTER"):
        make(bindings=(A, Binding(1, A.connection, 2)))
