"""Lifecycle candidate tests with real domain, injected time and transactional fake."""

from copy import deepcopy
from dataclasses import replace

import pytest
from sameplace.activities.realtime.lifecycle import (
    Fence,
    LifecycleCoordinator,
    Terminal,
    encode_result,
    mark_started,
    mark_terminal,
    recover_interrupted,
)
from sameplace.activities.realtime.runtime import SECOND, Binding, RuntimeErrorCode
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical
from sameplace.games.battle_of_captains_activity.runtime_adapter import create_session

F = Fence("activity", "room", "meeting", "process", "epoch", "request")
B = Binding(0, "connection", 1)
STEP = (SECOND + 29) // 30


def records(fence=F):
    return (
        {
            "id": fence.activity_id,
            "room_id": fence.room_id,
            "meeting_id": fence.meeting_id,
            "process_id": fence.process_id,
            "lifecycle": "running",
            "state_revision": None,
            "result_available": False,
        },
        {"active": fence.activity_id, "unfinished": [fence.activity_id]},
    )


def transition(record, index, terminal):
    record["lifecycle"] = "completed" if terminal.phase == "completed" else "abandoned"
    record["result_available"] = terminal.phase == "completed"
    index["active"] = None
    index["unfinished"].remove(record["id"])


class DurableFake:
    """Copy-on-write test port; failure after commit models a lost response.

    Does NOT implement real ActivityHost ACL, result writes, or seat locks.
    """

    def __init__(self):
        self.record, self.index = records()
        self.calls = []
        self.fail = None
        self.effects = 0

    def begin(self, fence):
        self.calls.append("begin")
        record, index = deepcopy((self.record, self.index))
        if self.fail == "before":
            raise OSError("before commit")
        mark_started(record, index, fence)
        self.record, self.index = record, index
        if self.fail == "after":
            raise OSError("lost start response")

    def finish(self, fence, terminal):
        self.calls.append("finish")
        record, index = deepcopy((self.record, self.index))
        if self.fail == "before":
            raise OSError("before commit")
        changed = mark_terminal(
            record, index, fence, terminal, lambda: transition(record, index, terminal)
        )
        self.record, self.index = record, index
        self.effects += int(changed)
        if self.fail == "after":
            raise OSError("lost finish response")

    def cancel_start(self, fence):
        self.calls.append("cancel")
        if self.record.get("realtime_marker") is not None:
            self.finish(fence, Terminal("interrupted"))


def setup():
    port = DurableFake()
    coordinator = LifecycleCoordinator(F.process_id, port)
    state = game.create(tropical(1), game.Rules(duration=30, early_percent=None), (None,), 42)
    session = create_session(F.activity_id, F.epoch, state, (B,), 0)
    coordinator.prepare(F, session)
    return coordinator, port, session


def activate(coordinator, now=0):
    coordinator.confirm_start(F, now)
    coordinator.activate_after_commit(F, now)


def complete(session):
    # Actual domain deadline, one tick left. No synthetic result payload.
    session.state.tick = session.state.rules.duration * game.HZ - 1


def test_marker_start_idempotent_and_no_state_revision():
    record, index = records()
    assert mark_started(record, index, F)
    assert not mark_started(record, index, F)
    assert record["state_revision"] is None
    with pytest.raises(RuntimeErrorCode, match="START_CONFLICT"):
        mark_started(record, index, replace(F, request_id="different"))


@pytest.mark.parametrize(
    "key,value", [("room_id", "wrong"), ("meeting_id", "wrong"), ("process_id", "wrong")]
)
def test_start_fence_mismatch(key, value):
    record, index = records()
    record[key] = value
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        mark_started(record, index, F)
    assert "realtime_marker" not in record


@pytest.mark.parametrize(
    "key,value", [("lifecycle", "ready"), ("state_revision", 1), ("result_available", True)]
)
def test_start_requires_activation_without_durable_physics(key, value):
    record, index = records()
    record[key] = value
    with pytest.raises(RuntimeErrorCode, match="INVALID_ACTIVATION"):
        mark_started(record, index, F)


def test_start_uncertain_retains_same_session_and_no_ticks():
    coordinator, port, session = setup()
    port.fail = "after"
    with pytest.raises(OSError):
        coordinator.confirm_start(F, 0)
    assert port.record["realtime_marker"]["epoch"] == F.epoch
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        coordinator.pump(F, SECOND)
    assert session.ticks == 0
    port.fail = None
    coordinator.confirm_start(F, SECOND)
    with pytest.raises(RuntimeErrorCode, match="START_UNCONFIRMED"):
        coordinator.session(F)
    coordinator.activate_after_commit(F, 2 * SECOND)
    assert coordinator.session(F) is session
    assert coordinator.pump(F, 2 * SECOND + STEP).ticks == 1
    assert port.calls == ["begin", "begin"]


def test_precommit_failure_releases_only_after_confirmed_cancel():
    coordinator, port, session = setup()
    port.fail = "before"
    with pytest.raises(OSError):
        coordinator.confirm_start(F, 0)
    with pytest.raises(RuntimeErrorCode, match="DUPLICATE_RUNTIME"):
        coordinator.prepare(F, session)
    port.fail = None
    coordinator.cancel_prepared(F)
    assert session.phase == "interrupted"
    assert port.calls == ["begin", "cancel"]
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        coordinator.session(F)


def test_cancel_uncertain_start_interrupts_exact_durable_marker():
    coordinator, port, session = setup()
    port.fail = "after"
    with pytest.raises(OSError):
        coordinator.confirm_start(F, 0)
    with pytest.raises(OSError):
        coordinator.cancel_prepared(F)
    port.fail = None
    coordinator.cancel_prepared(F)
    assert port.record["lifecycle"] == "abandoned"
    assert port.effects == 1
    assert session.phase == "interrupted"


def test_duplicate_activation_cannot_resume_paused_game():
    coordinator, port, session = setup()
    activate(coordinator)
    session.pause(0)
    with pytest.raises(RuntimeErrorCode, match="INVALID_START"):
        coordinator.activate_after_commit(F, SECOND)
    assert session.phase == "paused"
    assert port.calls == ["begin"]


def test_no_durable_io_on_input_pump_snapshot_or_pause():
    coordinator, port, session = setup()
    activate(coordinator)
    session.submit(F.epoch, B, 1, game.Input(4), 0)
    coordinator.pump(F, STEP)
    session.snapshot()
    session.pause(STEP)
    coordinator.pump(F, SECOND)
    session.resume(SECOND)
    assert port.calls == ["begin"]


def test_finish_uncertain_retries_identical_frozen_result_once():
    coordinator, port, session = setup()
    activate(coordinator)
    complete(session)
    coordinator.pump(F, STEP)
    assert port.calls == ["begin"]
    port.fail = "after"
    with pytest.raises(OSError):
        coordinator.flush_terminal(F)
    assert port.effects == 1
    assert port.record["lifecycle"] == "completed"
    # Mutating trusted domain state after terminal cannot alter frozen receipt.
    session.state.boats[0].kills += 100
    port.fail = None
    terminal = coordinator.flush_terminal(F)
    assert port.record["realtime_marker"]["terminal"] == terminal.record()
    assert '"kills":0' in terminal.result_json
    assert port.effects == 1
    assert port.index["active"] is None
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        coordinator.session(F)


def test_interrupted_has_no_result_and_releases_capacity():
    coordinator, port, session = setup()
    activate(coordinator)
    session.interrupt()
    terminal = coordinator.flush_terminal(F)
    assert terminal == Terminal("interrupted")
    assert port.record["result_available"] is False
    assert port.record["lifecycle"] == "abandoned"
    assert port.index["unfinished"] == []


def test_restart_never_restores_or_releases_completed_result():
    record, index = records()
    mark_started(record, index, F)
    terminal = Terminal("completed", encode_result({"winner": 0}))
    mark_terminal(record, index, F, terminal, lambda: transition(record, index, terminal))
    index["active"] = "new-game"
    assert not recover_interrupted(record, index, F, "new-process", lambda: pytest.fail("mutated"))
    assert index["active"] == "new-game"
    assert record["result_available"] is True


def test_old_process_recovery_interrupts_once_and_same_process_rejected():
    record, index = records()
    mark_started(record, index, F)
    terminal = Terminal("interrupted")
    with pytest.raises(RuntimeErrorCode, match="RECOVERY_NOT_ALLOWED"):
        recover_interrupted(record, index, F, F.process_id, lambda: pytest.fail("mutated"))
    assert recover_interrupted(
        record, index, F, "new-process", lambda: transition(record, index, terminal)
    )
    assert not recover_interrupted(record, index, F, "new-process", lambda: pytest.fail("mutated"))
    assert record["lifecycle"] == "abandoned"


def test_old_epoch_cannot_finalize_new_runtime():
    record, index = records()
    mark_started(record, index, F)
    with pytest.raises(RuntimeErrorCode, match="STALE_FENCE"):
        mark_terminal(
            record,
            index,
            replace(F, epoch="other"),
            Terminal("interrupted"),
            lambda: pytest.fail("mutated"),
        )


def test_invalid_terminal_callback_detected_before_confirmation():
    record, index = records()
    mark_started(record, index, F)
    with pytest.raises(RuntimeErrorCode, match="INVALID_TERMINAL_TRANSITION"):
        mark_terminal(record, index, F, Terminal("interrupted"), lambda: None)
    assert record["realtime_marker"]["terminal"] is None


def test_invalid_or_oversized_result_rejected():
    for value in ([], {"x": float("nan")}, {"x": "x" * 8192}):
        with pytest.raises(RuntimeErrorCode, match="INVALID_RESULT"):
            encode_result(value)


def test_invalid_engine_result_fails_closed_without_awarding_points():
    coordinator, port, session = setup()
    activate(coordinator)
    complete(session)
    session.engine.result = lambda state: {"x": float("nan")}
    with pytest.raises(RuntimeErrorCode, match="INVALID_RESULT"):
        coordinator.pump(F, STEP)
    assert coordinator.flush_terminal(F) == Terminal("interrupted")
    assert not port.record["result_available"]


def test_recovery_rejects_inconsistent_terminal_marker():
    record, index = records()
    mark_started(record, index, F)
    terminal = Terminal("completed", encode_result({"winner": 0}))
    mark_terminal(record, index, F, terminal, lambda: transition(record, index, terminal))
    record["result_available"] = False
    with pytest.raises(RuntimeErrorCode, match="TERMINAL_CONFLICT"):
        recover_interrupted(record, index, F, "new-process", lambda: pytest.fail("mutated"))


def test_finish_retry_cannot_replace_committed_result():
    record, index = records()
    mark_started(record, index, F)
    terminal = Terminal("completed", encode_result({"winner": 0}))
    mark_terminal(record, index, F, terminal, lambda: transition(record, index, terminal))
    with pytest.raises(RuntimeErrorCode, match="TERMINAL_CONFLICT"):
        mark_terminal(
            record,
            index,
            F,
            Terminal("completed", encode_result({"winner": 1})),
            lambda: pytest.fail("mutated"),
        )


def test_pending_entry_blocks_second_runtime_in_same_room():
    coordinator, _, _ = setup()
    fence = replace(F, activity_id="different", epoch="other")
    state = game.create(tropical(1), game.Rules(), (None,), 42)
    session = create_session(fence.activity_id, fence.epoch, state, (B,), 0)
    with pytest.raises(RuntimeErrorCode, match="RUNTIME_CAPACITY"):
        coordinator.prepare(fence, session)


def test_no_finish_before_terminal():
    coordinator, port, _ = setup()
    activate(coordinator)
    with pytest.raises(RuntimeErrorCode, match="RESULT_UNAVAILABLE"):
        coordinator.flush_terminal(F)
    assert port.calls == ["begin"]
