"""Version-one realtime wire DTOs shared by the host and generated client types."""

from typing import Annotated, Literal

from pydantic import Field, JsonValue, StringConstraints

from .activity import Contract

WireId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,128}$")]
ErrorCode = Annotated[str, StringConstraints(pattern=r"^[A-Z_]{3,50}$")]
Counter = Annotated[int, Field(ge=0, le=9007199254740991)]
Generation = Annotated[int, Field(ge=1, le=9007199254740991)]
Acknowledgment = Annotated[int, Field(ge=-1, le=9007199254740991)]


class RealtimeStart(Contract):
    type: Literal["activity.realtime.start"]
    activity_id: WireId
    revision: Counter
    request_id: WireId


class RealtimeAttach(Contract):
    type: Literal["activity.realtime.attach"]
    activity_id: WireId


class RealtimePause(Contract):
    type: Literal["activity.realtime.pause"]
    activity_id: WireId
    epoch: WireId
    paused: bool


class RealtimeInput(Contract):
    type: Literal["activity.realtime.input"]
    activity_id: WireId
    epoch: WireId
    seq: Counter
    payload: dict[str, JsonValue]


class _Snapshot(Contract):
    type: Literal["activity.realtime.snapshot"]
    activity_id: WireId
    epoch: WireId
    tick: Counter
    phase: Literal["running", "paused"]
    projection: dict[str, JsonValue]


class RealtimePlayerSnapshot(_Snapshot):
    role: Literal["player"]
    seat: Annotated[int, Field(ge=0, le=7)]
    generation: Generation
    ack: Acknowledgment


class RealtimeSpectatorSnapshot(_Snapshot):
    role: Literal["spectator"]


class RealtimeUnavailable(Contract):
    type: Literal["activity.realtime.unavailable"]
    activity_id: WireId
    code: ErrorCode


class RealtimeError(Contract):
    type: Literal["activity.realtime.error"]
    code: ErrorCode


REALTIME_MODELS = (
    RealtimeStart,
    RealtimeAttach,
    RealtimePause,
    RealtimeInput,
    RealtimePlayerSnapshot,
    RealtimeSpectatorSnapshot,
    RealtimeUnavailable,
    RealtimeError,
)

CONTROL_MODELS = {
    "activity.realtime.start": RealtimeStart,
    "activity.realtime.attach": RealtimeAttach,
    "activity.realtime.pause": RealtimePause,
    "activity.realtime.input": RealtimeInput,
}
