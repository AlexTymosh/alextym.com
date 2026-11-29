"""Strict host-level intents. Authority and presence are separate server-only inputs."""

from typing import Annotated, Literal, Self

from pydantic import Field, JsonValue, model_validator

from ..contracts.activity import Contract, Identifier, SpectatorMode
from ..contracts.activity_runtime import (
    ModuleRef,
    OpaqueId,
    RequestId,
    Revision,
    bounded_json,
)


class Roster(Contract):
    module: ModuleRef
    config: dict[str, JsonValue]
    participants: Annotated[list[OpaqueId], Field(min_length=1, max_length=10)]
    spectator_mode: SpectatorMode | None = None

    @model_validator(mode="after")
    def validate_roster(self) -> Self:
        if len(set(self.participants)) != len(self.participants):
            raise ValueError("Duplicate participants")
        bounded_json(self.config, max_nodes=512, max_text=8192)
        return self


class CreateSession(Roster):
    request_id: RequestId


class SessionIntent(Contract):
    request_id: RequestId
    activity_id: OpaqueId
    expected_revision: Revision
    action: Literal[
        "configure",
        "ready",
        "unready",
        "start",
        "pause_propose",
        "pause_accept",
        "pause_decline",
        "resume",
        "abandon_propose",
        "abandon_accept",
        "abandon_decline",
        "archive",
        "takeover",
        "review_confirm",
        "transfer_propose",
        "transfer_accept",
    ]
    roster: Roster | None = None
    target: OpaqueId | None = None

    @model_validator(mode="after")
    def validate_payload(self) -> Self:
        if (self.action == "configure") != (self.roster is not None):
            raise ValueError("Configuration required only for configure")
        if (self.action == "transfer_propose") != (self.target is not None):
            raise ValueError("Target required only for transfer proposal")
        return self


class SeatSummary(Contract):
    seat_id: Identifier
    participant_id: OpaqueId
    ready: bool


class SessionSummary(Contract):
    activity_id: OpaqueId
    module: ModuleRef
    revision: Revision
    lifecycle: Literal[
        "configuring",
        "ready",
        "running",
        "paused",
        "final_review",
        "completed",
        "abandoned",
        "archived",
    ]
    organizer: OpaqueId
    seats: Annotated[list[SeatSummary], Field(max_length=10)]
    can_organize: bool
    previous_phase: Literal["running", "final_review"] | None = None
    pause_reason: str | None = None
    result_available: bool = False
    compatible: bool = True
