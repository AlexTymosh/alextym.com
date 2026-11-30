"""Strict, renderer-independent activity envelopes; no runtime or infrastructure imports."""

from typing import Annotated, Literal, Self

from pydantic import Field, JsonValue, StringConstraints, field_validator, model_validator

from .activity import Contract, ContractVersion, Identifier, SchemaVersion, Version

OpaqueId = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
RequestId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{16,64}$")]
Revision = Annotated[int, Field(ge=0, le=9007199254740991)]
Generation = Annotated[int, Field(ge=1, le=9007199254740991)]
Lifecycle = Literal[
    "created",
    "configuring",
    "ready",
    "running",
    "paused",
    "final_review",
    "completed",
    "abandoned",
    "archived",
]
ViewerRole = Literal["player", "spectator", "game_master"]
Intent = Literal["undecided", "play", "company"]


def bounded_json(value: JsonValue, *, max_nodes: int = 1024, max_text: int = 8192) -> JsonValue:
    """Limit JSON complexity before module schema validation; no binary/unsafe numbers."""
    remaining = max_nodes
    text = max_text
    stack = [(value, 0)]
    while stack:
        item, depth = stack.pop()
        remaining -= 1
        if remaining < 0 or depth > 12:
            raise ValueError("JSON complexity limit")
        if isinstance(item, dict):
            if len(item) > 64:
                raise ValueError("JSON object limit")
            for key, child in item.items():
                text -= len(key.encode("utf-8"))
                if not key or len(key) > 128 or key in {"__proto__", "constructor", "prototype"}:
                    raise ValueError("Invalid JSON key")
                stack.append((child, depth + 1))
        elif isinstance(item, list):
            if len(item) > 256:
                raise ValueError("JSON array limit")
            stack.extend((child, depth + 1) for child in item)
        elif isinstance(item, str):
            text -= len(item.encode("utf-8"))
        elif type(item) is int and abs(item) > 9007199254740991:
            raise ValueError("Unsafe JSON integer")
        elif type(item) is float and not -1e100 <= item <= 1e100:
            raise ValueError("Unsafe JSON number")
        if text < 0:
            raise ValueError("JSON text limit")
    return value


class ModuleRef(Contract):
    module_id: Identifier
    module_version: Version
    contract_version: ContractVersion
    state_schema_version: Annotated[SchemaVersion, Field(le=9007199254740991)]
    rules_schema_version: Annotated[SchemaVersion, Field(le=9007199254740991)]


class ActivityCommand(Contract):
    """Client intent only. UID, role, time and seat authority are server-derived."""

    request_id: RequestId
    activity_id: OpaqueId
    expected_revision: Revision
    controller_generation: Generation | None
    module: ModuleRef
    action: Identifier
    payload: dict[str, JsonValue]

    @field_validator("payload")
    @classmethod
    def limit_payload(cls, value):
        return bounded_json(value, max_nodes=512, max_text=8192)


class ActionDescriptor(Contract):
    action: Identifier


class PublicSeat(Contract):
    seat_id: Identifier
    order: Annotated[int, Field(ge=0, le=9)]
    participant_id: OpaqueId | None = None
    controller: Literal["human", "bot", "vacant"]

    @model_validator(mode="after")
    def identity(self) -> Self:
        if (self.controller == "human") != (self.participant_id is not None):
            raise ValueError("Only a human seat has a participant ID")
        return self


class AuthorizedView(Contract):
    """Recipient-scoped view, never a serialization of the stored engine state."""

    activity_id: OpaqueId
    module: ModuleRef
    revision: Revision
    lifecycle: Lifecycle
    role: ViewerRole
    viewer_seat_id: Identifier | None = None
    controller_generation: Generation | None = None
    seats: Annotated[list[PublicSeat], Field(max_length=10)]
    actions: Annotated[list[ActionDescriptor], Field(max_length=64)]
    view: dict[str, JsonValue]

    @model_validator(mode="after")
    def validate_view(self) -> Self:
        ids = [seat.seat_id for seat in self.seats]
        order = [seat.order for seat in self.seats]
        humans = [seat.participant_id for seat in self.seats if seat.controller == "human"]
        if len(set(humans)) != len(humans):
            raise ValueError("Duplicate human controller")
        if len(set(ids)) != len(ids) or order != list(range(len(order))):
            raise ValueError("Invalid seat order or duplicate seat")
        if self.role == "player":
            if self.viewer_seat_id not in ids or self.controller_generation is None:
                raise ValueError("Player requires seat and controller generation")
            if self.seats[ids.index(self.viewer_seat_id)].controller != "human":
                raise ValueError("Human player must control a human seat")
        elif self.role == "game_master":
            if self.viewer_seat_id is not None or (
                self.actions and self.controller_generation is None
            ):
                raise ValueError(
                    "Game master has no seat and actions require a controller generation"
                )
        elif self.viewer_seat_id is not None or self.controller_generation is not None:
            raise ValueError("Spectator cannot own a seat")
        if self.role == "spectator" and self.actions:
            raise ValueError("Spectator cannot issue module actions")
        if self.lifecycle not in {"running", "final_review"} and self.actions:
            raise ValueError("No module actions outside running/review")
        if len({action.action for action in self.actions}) != len(self.actions):
            raise ValueError("Duplicate action")
        bounded_json(self.view, max_nodes=4096, max_text=32768)
        return self


class CommandReceipt(Contract):
    """No raw state, payload, actor identity or hidden event in a receipt."""

    activity_id: OpaqueId
    request_id: RequestId
    revision: Revision
    status: Literal["committed"]


class PresentationDescriptor(Contract):
    """Separate from game versions and saved state; only static loader keys."""

    presentation_id: Identifier
    mode_id: Identifier
    adapter_version: Version
    host_contract_version: ContractVersion
    loader_key: Identifier
    layout_profiles: Annotated[list[Identifier], Field(min_length=1, max_length=32)]
    scene_surfaces: Annotated[list[Identifier], Field(min_length=1, max_length=32)]

    @model_validator(mode="after")
    def unique_values(self) -> Self:
        if len(set(self.layout_profiles)) != len(self.layout_profiles):
            raise ValueError("Duplicate layout")
        if len(set(self.scene_surfaces)) != len(self.scene_surfaces):
            raise ValueError("Duplicate surface")
        return self
