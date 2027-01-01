"""Closed shared realtime DTOs and exact runtime control admission."""

import pytest
from pydantic import ValidationError
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.activities.realtime.socket_driver import validate_control
from sameplace.contracts.realtime import (
    RealtimeError,
    RealtimeInput,
    RealtimePlayerSnapshot,
    RealtimeSpectatorSnapshot,
    RealtimeUnavailable,
)


@pytest.mark.parametrize(
    "frame",
    [
        {"type": "activity.realtime.start", "activity_id": "a", "revision": 0, "request_id": "r"},
        {"type": "activity.realtime.attach", "activity_id": "a"},
        {"type": "activity.realtime.pause", "activity_id": "a", "epoch": "e", "paused": True},
        {
            "type": "activity.realtime.input",
            "activity_id": "a",
            "epoch": "e",
            "seq": 0,
            "payload": {},
        },
    ],
)
def test_control_matches_wire_schema(frame):
    assert validate_control(frame) == frame["type"]
    with pytest.raises(RuntimeErrorCode, match="INVALID_FRAME"):
        validate_control({**frame, "uid": "not_authority"})


@pytest.mark.parametrize("changes", [{"seq": True}, {"seq": -1}, {"seq": 2**53}, {"payload": []}])
def test_invalid_input_dto(changes):
    frame = {
        "type": "activity.realtime.input",
        "activity_id": "a",
        "epoch": "e",
        "seq": 0,
        "payload": {},
    }
    with pytest.raises(ValidationError):
        RealtimeInput.model_validate({**frame, **changes})


def snapshot():
    return {
        "type": "activity.realtime.snapshot",
        "activity_id": "a",
        "epoch": "e",
        "tick": 5,
        "phase": "running",
        "projection": {"owners": [0, -1, -2], "boats": []},
        "role": "player",
        "seat": 0,
        "generation": 1,
        "ack": -1,
    }


@pytest.mark.parametrize(
    "changes",
    [
        {"seat": 8},
        {"generation": 0},
        {"ack": -2},
        {"tick": True},
        {"phase": "completed"},
        {"uid": "secret"},
    ],
)
def test_player_snapshot_rejects_invalid_authority(changes):
    with pytest.raises(ValidationError):
        RealtimePlayerSnapshot.model_validate({**snapshot(), **changes})


def test_role_specific_contracts_do_not_leak_controller_fields():
    frame = snapshot()
    assert RealtimePlayerSnapshot.model_validate(frame).model_dump() == frame
    spectator = {k: v for k, v in frame.items() if k not in {"seat", "generation", "ack"}}
    spectator["role"] = "spectator"
    assert RealtimeSpectatorSnapshot.model_validate(spectator).model_dump() == spectator
    with pytest.raises(ValidationError):
        RealtimeSpectatorSnapshot.model_validate({**spectator, "seat": 0})
    with pytest.raises(ValidationError):
        RealtimePlayerSnapshot.model_validate(spectator)


def test_error_and_notice_wire_schema():
    error = {"type": "activity.realtime.error", "code": "INVALID_FRAME"}
    assert RealtimeError.model_validate(error).model_dump() == error
    notice = {"type": "activity.realtime.unavailable", "activity_id": "a", "code": "RETRY_REALTIME"}
    assert RealtimeUnavailable.model_validate(notice).model_dump() == notice
    with pytest.raises(ValidationError):
        RealtimeError.model_validate({**error, "code": "internal details"})
