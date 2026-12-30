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
    game_master: OpaqueId | None = None

    @model_validator(mode="after")
    def validate_roster(self) -> Self:
        if len(set(self.participants)) != len(self.participants):
            raise ValueError("Duplicate participants")
        if self.game_master in self.participants:
            raise ValueError("Game master cannot occupy a player seat")
        bounded_json(self.config, max_nodes=512, max_text=8192)
        return self


class LobbyConfiguration(Contract):
    module: ModuleRef
    config: dict[str, JsonValue]
    player_count: Annotated[int, Field(ge=1, le=10)]
    spectator_mode: SpectatorMode | None = None
    game_master: OpaqueId | None = None

    @model_validator(mode="after")
    def validate_config(self) -> Self:
        bounded_json(self.config, max_nodes=512, max_text=8192)
        return self

    @classmethod
    def from_roster(cls, roster: Roster):
        return cls(
            module=roster.module,
            config=roster.config,
            player_count=len(roster.participants),
            spectator_mode=roster.spectator_mode,
            game_master=roster.game_master,
        )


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
        "early_discard",
        "early_rated_propose",
        "early_rated_accept",
        "early_rated_decline",
        "abandon_propose",
        "abandon_accept",
        "abandon_decline",
        "archive",
        "takeover",
        "review_confirm",
        "transfer_propose",
        "transfer_accept",
        "deputy_propose",
        "deputy_accept",
        "deputy_clear",
        "organizer_claim",
        "replacement_propose",
        "replacement_accept",
        "replacement_decline",
    ]
    roster: Roster | None = None
    target: OpaqueId | None = None
    seat_id: Identifier | None = None
    early_rated_choices: dict[str, JsonValue] | None = None

    @model_validator(mode="after")
    def validate_payload(self) -> Self:
        if (self.action == "configure") != (self.roster is not None):
            raise ValueError("Configuration required only for configure")
        if (self.action in {"transfer_propose", "replacement_propose", "deputy_propose"}) != (
            self.target is not None
        ):
            raise ValueError("Target required only for a transfer or replacement proposal")
        if (self.action == "replacement_propose") != (self.seat_id is not None):
            raise ValueError("Seat required only for replacement proposal")
        if self.early_rated_choices is not None:
            if self.action != "early_rated_accept":
                raise ValueError("Elections are allowed only on early-rated acceptance")
            if len(self.early_rated_choices) > 2 or any(
                key not in {"0", "1", "2"} or type(value) is not int or value < 0
                for key, value in self.early_rated_choices.items()
            ):
                raise ValueError("Invalid early-rated elections")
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
    config: dict[str, JsonValue] | None = None
    game_master: SeatSummary | None = None
    vote_kind: Literal["pause", "abandon", "replacement", "early_rated"] | None = None
    can_vote: bool = False
    can_confirm_review: bool = False
    can_accept_transfer: bool = False
    replacement_target: OpaqueId | None = None
    replacement_seat_id: Identifier | None = None
    discarded: bool = False
    deputy_id: OpaqueId | None = None
    deputy_offer_id: OpaqueId | None = None
    deputy_candidates: Annotated[list[OpaqueId], Field(max_length=10)] = Field(default_factory=list)
    can_accept_deputy: bool = False
    can_claim_organizer: bool = False
    early_rated_available: bool = False
    early_rated_preview: dict[str, JsonValue] | None = None
    early_rated_expires_ms: int | None = None
    early_rated_completed: bool = False
