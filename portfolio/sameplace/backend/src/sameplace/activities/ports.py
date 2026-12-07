"""Minimal deterministic engine seam; the host will own transaction and actor authorization."""

from dataclasses import dataclass
from typing import Literal, Protocol

from pydantic import JsonValue

from ..contracts.activity import ActivityManifest
from ..contracts.activity_runtime import ViewerRole

State = dict[str, JsonValue]


class ActivityError(Exception):
    """Safe machine code, not a raw module exception or private payload."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


@dataclass(frozen=True)
class Viewer:
    """Server-only; never parse from a client request."""

    role: ViewerRole
    seat_id: str | None = None
    spectator_mode: str | None = None
    organizer: bool = False
    remaining_ms: int | None = None


@dataclass(frozen=True)
class CommandContext:
    """Inputs pinned before transaction retries, not browser-supplied authority."""

    viewer: Viewer
    now_ms: int
    seed: str
    remaining_ms: int | None = None
    # Optional host-resolved journal entry; never deserialized from a client.
    archived_notebook_entry: State | None = None


@dataclass(frozen=True)
class SemanticEvent:
    kind: str
    payload: State
    audience: Literal["public", "seat", "game_master", "server_only"] = "server_only"
    audience_seat: str | None = None

    def __post_init__(self):
        if (self.audience == "seat") != (self.audience_seat is not None):
            raise ValueError("Seat audience requires exact seat ID")


@dataclass(frozen=True)
class Transition:
    state: State
    events: tuple[SemanticEvent, ...] = ()
    round_completed: bool = False
    result: State | None = None
    remaining_ms: int | None = None
    review_required: bool = False
    # Optional monotone retirement declaration from a trusted module transition.
    retired_seats: tuple[str, ...] | None = None
    # Trusted append-only score pages, committed atomically with the state.
    notebook_pages: tuple[State, ...] = ()


class ActivityModule(Protocol):
    def manifest(self) -> ActivityManifest: ...

    def validate_config(self, config: State, seats: tuple[str, ...]) -> State: ...

    def create_state(self, config: State, seats: tuple[str, ...], seed: str) -> State: ...

    def start(self, state: State, context: CommandContext) -> Transition: ...

    def legal_actions(self, state: State, viewer: Viewer) -> tuple[str, ...]: ...

    def apply_command(
        self, state: State, action: str, payload: State, context: CommandContext
    ) -> Transition: ...

    def project(self, state: State, viewer: Viewer) -> State: ...

    def encode(self, state: State) -> State: ...

    def decode(self, payload: State, version: int) -> State: ...

    def rule_excerpt(self, config: State) -> str: ...


class PauseModule(Protocol):
    def pause(self, state: State, context: CommandContext) -> Transition: ...

    def resume(self, state: State, context: CommandContext) -> Transition: ...


class DeadlineModule(Protocol):
    def on_deadline(self, state: State, context: CommandContext) -> Transition: ...


class ReplacementModule(Protocol):
    def can_replace(self, state: State, seat_id: str, context: CommandContext) -> bool: ...

    def replace_controller(
        self, state: State, seat_id: str, context: CommandContext
    ) -> Transition: ...


class RankingModule(Protocol):
    def ranking_delta(
        self, result: State, seat_ids: tuple[str, ...]
    ) -> dict[str, dict[str, int]]: ...
