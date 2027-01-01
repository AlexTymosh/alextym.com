"""Bounded, single-owner realtime simulation. All control calls are host-internal.

No authentication, sockets, scheduling tasks or storage are implemented here.
The future host must authorize every call and invalidate bindings on revocation.
"""

from dataclasses import dataclass
from typing import Generic, Protocol, TypeVar

from .metrics import realtime_metrics

State = TypeVar("State")
Input = TypeVar("Input")
SECOND = 1_000_000_000
MAX_SEQ = 2**53 - 1


class RuntimeErrorCode(ValueError):
    """Stable internal rejection code, not yet a wire error contract."""


class Engine(Protocol[State, Input]):
    def validate(self, value: Input) -> Input: ...

    def merge(self, previous: Input | None, latest: Input) -> Input: ...

    def advance(self, state: State, inputs: dict[int, Input]) -> None: ...

    def retire(self, state: State, seat: int) -> None: ...

    def finished(self, state: State) -> bool: ...

    def project(self, state: State) -> dict: ...

    def result(self, state: State) -> dict: ...


@dataclass(frozen=True)
class Binding:
    seat: int
    connection: str
    generation: int

    def __post_init__(self):
        if (
            type(self.seat) is not int
            or not 0 <= self.seat < 8
            or not isinstance(self.connection, str)
            or not 1 <= len(self.connection) <= 128
            or type(self.generation) is not int
            or not 1 <= self.generation <= MAX_SEQ
        ):
            raise RuntimeErrorCode("INVALID_BINDING")


@dataclass
class Controller(Generic[Input]):
    binding: Binding
    pending: Input | None = None
    received: int = -1
    applied: int = -1
    disconnected_until: int | None = None
    retired: bool = False
    retired_by_departure: bool = False
    rate_credit: int = 0
    rate_ns: int = 0


@dataclass(frozen=True)
class PumpResult:
    ticks: int
    dropped_ticks: int
    phase: str


class Session(Generic[State, Input]):
    """One activity/epoch, driven by a trusted single-threaded owner.

    Bindings are host-derived, never credentials from a browser. A separate host
    authorization/fencing layer is mandatory before exposing this kernel.
    """

    def __init__(
        self,
        activity_id: str,
        epoch: str,
        engine: Engine[State, Input],
        state: State,
        bindings: tuple[Binding, ...],
        now_ns: int,
        *,
        hz: int = 30,
        max_catchup: int = 5,
        input_rate: int = 30,
        grace_seconds: int = 30,
    ):
        if any(not isinstance(s, str) or not 1 <= len(s) <= 128 for s in (activity_id, epoch)):
            raise RuntimeErrorCode("INVALID_SCOPE")
        if not 1 <= len(bindings) <= 8 or len({b.seat for b in bindings}) != len(bindings):
            raise RuntimeErrorCode("INVALID_ROSTER")
        if len({b.connection for b in bindings}) != len(bindings):
            raise RuntimeErrorCode("INVALID_ROSTER")
        for value, low, high in (
            (hz, 1, 60),
            (max_catchup, 1, 10),
            (input_rate, 1, 60),
            (grace_seconds, 1, 120),
        ):
            if type(value) is not int or not low <= value <= high:
                raise RuntimeErrorCode("INVALID_LIMIT")
        if type(now_ns) is not int or now_ns < 0 or engine.finished(state):
            raise RuntimeErrorCode("INVALID_START")
        self.activity_id = activity_id
        self.epoch = epoch
        self.engine = engine
        self.state = state
        self.phase = "running"
        self.phase_revision = 0
        self.hz = hz
        self.max_catchup = max_catchup
        self.input_rate = input_rate
        self.grace_ns = grace_seconds * SECOND
        self.controllers: dict[int, Controller[Input]] = {
            b.seat: Controller(b, rate_credit=input_rate * SECOND, rate_ns=now_ns) for b in bindings
        }
        self._last_now = now_ns
        self._last_pump = now_ns
        self._credit = 0
        self.ticks = 0
        self.dropped_ticks = 0

    def _time(self, now_ns: int):
        if type(now_ns) is not int or now_ns < self._last_now:
            raise RuntimeErrorCode("INVALID_CLOCK")
        self._last_now = now_ns

    def _controller(self, epoch: str, binding: Binding) -> Controller[Input]:
        if epoch != self.epoch:
            raise RuntimeErrorCode("STALE_EPOCH")
        current = self.controllers.get(binding.seat)
        if current is None or current.binding != binding or current.retired:
            raise RuntimeErrorCode("STALE_CONTROLLER")
        return current

    def retired_indices(self) -> frozenset[int]:
        """Historical human bindings remain; retired controllers never revive."""
        return frozenset(i for i, c in self.controllers.items() if c.retired)

    def _terminal(self):
        if self.phase in ("running", "paused"):
            # Optional pure engine hook. Physical elimination is not DNF:
            # do not call engine.retire again or remove its territory.
            retired_humans = getattr(self.engine, "retired_humans", None)
            if callable(retired_humans):
                try:
                    indices = retired_humans(self.state)
                    if (
                        not isinstance(indices, tuple)
                        or any(type(i) is not int or i not in self.controllers for i in indices)
                        or len(set(indices)) != len(indices)
                    ):
                        raise RuntimeErrorCode("INVALID_MODULE_TRANSITION")
                    for i in indices:
                        controller = self.controllers[i]
                        controller.retired = True
                        controller.pending = None
                        controller.disconnected_until = None
                except Exception:
                    self.interrupt()
                    raise
        if self.phase in ("running", "paused") and self.engine.finished(self.state):
            self.phase = "completed"
            self._clear_pending()

    def _clear_pending(self):
        for controller in self.controllers.values():
            controller.pending = None

    def _expire(self, now_ns: int):
        if self.phase not in ("running", "paused"):
            return
        for seat, controller in self.controllers.items():
            if (
                not controller.retired
                and controller.disconnected_until is not None
                and now_ns >= controller.disconnected_until
            ):
                self._retire(seat)
                if self.phase == "completed":
                    break

    def _retire(self, seat: int):
        controller = self.controllers[seat]
        controller.retired = True
        # A host departure or expired lease is not a natural game elimination.
        # Keep the distinction for administrative continuity within this epoch.
        controller.retired_by_departure = True
        controller.pending = None
        controller.disconnected_until = None
        try:
            self.engine.retire(self.state, seat)
        except Exception:
            self.interrupt()
            raise
        self._terminal()
        if all(c.retired for c in self.controllers.values()):
            self.interrupt()

    def submit(self, epoch: str, binding: Binding, seq: int, value: Input, now_ns: int):
        """Latest direction + one pending boost edge, no unbounded input queue."""
        self._time(now_ns)
        self._expire(now_ns)
        controller = self._controller(epoch, binding)
        if self.phase != "running" or controller.disconnected_until is not None:
            raise RuntimeErrorCode("INPUT_UNAVAILABLE")
        if type(seq) is not int or not 0 <= seq <= MAX_SEQ or seq <= controller.received:
            raise RuntimeErrorCode("STALE_SEQUENCE")
        credit = min(
            self.input_rate * SECOND,
            controller.rate_credit + (now_ns - controller.rate_ns) * self.input_rate,
        )
        if credit < SECOND:
            raise RuntimeErrorCode("INPUT_RATE_LIMIT")
        # Validate before changing accepted sequence or pending state.
        validated = self.engine.validate(value)
        pending = self.engine.merge(controller.pending, validated)
        controller.rate_credit = credit - SECOND
        controller.rate_ns = now_ns
        controller.pending = pending
        controller.received = seq

    def disconnect(self, epoch: str, binding: Binding, now_ns: int):
        self._time(now_ns)
        self._expire(now_ns)
        controller = self._controller(epoch, binding)
        if self.phase not in ("running", "paused"):
            return
        if controller.disconnected_until is None:
            controller.disconnected_until = now_ns + self.grace_ns
            controller.pending = None

    def rebind(self, epoch: str, previous: Binding, replacement: Binding, now_ns: int):
        """Only the host may establish that both bindings represent the same human."""
        self._time(now_ns)
        self._expire(now_ns)
        controller = self._controller(epoch, previous)
        if self.phase not in ("running", "paused"):
            raise RuntimeErrorCode("SESSION_TERMINAL")
        if (
            replacement.seat != previous.seat
            or replacement.generation <= previous.generation
            or any(
                c is not controller
                and not c.retired
                and c.binding.connection == replacement.connection
                for c in self.controllers.values()
            )
        ):
            raise RuntimeErrorCode("INVALID_REBIND")
        controller.binding = replacement
        controller.disconnected_until = None
        controller.pending = None
        controller.received = controller.applied = -1
        # Preserve the rate budget across rebinds.

    def retire(self, epoch: str, binding: Binding, now_ns: int):
        """Explicit host departure/revocation; no reconnect grace."""
        self._time(now_ns)
        # Validate the original binding before expiration. At the exact grace
        # boundary expiration may already retire this same controller.
        controller = self._controller(epoch, binding)
        self._expire(now_ns)
        if not controller.retired and self.phase in ("running", "paused"):
            self._retire(controller.binding.seat)

    def pause(self, now_ns: int):
        """Host-only: authorization, reservation and organizer policy are external."""
        self._time(now_ns)
        self._expire(now_ns)
        if self.phase == "running":
            self.phase = "paused"
            self.phase_revision += 1
            self._clear_pending()
            self._credit = 0
            self._last_pump = now_ns

    def resume(self, now_ns: int):
        self._time(now_ns)
        self._expire(now_ns)
        if self.phase == "paused":
            self.phase = "running"
            self.phase_revision += 1
            self._last_pump = now_ns
            self._credit = 0

    def hold_clock(self, now_ns: int):
        """Discard tick debt during an authorization barrier, not disconnect grace."""
        self._time(now_ns)
        self._clear_pending()
        self._credit = 0
        self._last_pump = now_ns

    def pump(self, now_ns: int) -> PumpResult:
        """Monotonic rational clock; bounded catch-up, explicitly count dropped debt."""
        self._time(now_ns)
        self._expire(now_ns)
        elapsed = now_ns - self._last_pump
        self._last_pump = now_ns
        if self.phase != "running":
            return PumpResult(0, 0, self.phase)
        due, self._credit = divmod(self._credit + elapsed * self.hz, SECOND)
        dropped = max(0, due - self.max_catchup)
        self.dropped_ticks += dropped
        advanced = 0
        for _ in range(min(due, self.max_catchup)):
            inputs = {
                seat: controller.pending
                for seat, controller in self.controllers.items()
                if controller.pending is not None
            }
            try:
                with realtime_metrics.measure("engine_tick", "advance"):
                    self.engine.advance(self.state, inputs)
            except Exception:
                self.interrupt()
                raise
            for seat in inputs:
                controller = self.controllers[seat]
                controller.applied = controller.received
                controller.pending = None
            advanced += 1
            self.ticks += 1
            self._terminal()
            if self.phase != "running":
                break
        return PumpResult(advanced, dropped, self.phase)

    def interrupt(self):
        """Process-local stop; durable interrupted marker is owned by the host."""
        if self.phase in ("running", "paused"):
            self.phase = "interrupted"
            self._clear_pending()

    def snapshot(self) -> dict:
        """Trusted internal snapshot only; not an authorized client response."""
        return {
            "activity_id": self.activity_id,
            "epoch": self.epoch,
            "phase": self.phase,
            "tick": self.ticks,
            "projection": self.engine.project(self.state),
        }

    def ack(self, epoch: str, binding: Binding) -> int:
        return self._controller(epoch, binding).applied

    def result(self) -> dict:
        if self.phase != "completed":
            raise RuntimeErrorCode("RESULT_UNAVAILABLE")
        return self.engine.result(self.state)


class RuntimePool:
    """Bounded admission; host owns durable locks, completion and removal."""

    def __init__(self, limit: int = 1):
        if type(limit) is not int or not 1 <= limit <= 16:
            raise RuntimeErrorCode("INVALID_LIMIT")
        self.limit = limit
        self._sessions: dict[str, Session] = {}

    def add(self, session: Session):
        if session.activity_id in self._sessions:
            raise RuntimeErrorCode("DUPLICATE_RUNTIME")
        if len(self._sessions) >= self.limit:
            raise RuntimeErrorCode("RUNTIME_CAPACITY")
        if session.phase != "running":
            raise RuntimeErrorCode("INVALID_START")
        self._sessions[session.activity_id] = session

    def get(self, activity_id: str, epoch: str) -> Session:
        session = self._sessions.get(activity_id)
        if session is None or session.epoch != epoch:
            raise RuntimeErrorCode("STALE_EPOCH")
        return session

    def remove(self, activity_id: str, epoch: str):
        session = self.get(activity_id, epoch)
        if session.phase in ("running", "paused"):
            raise RuntimeErrorCode("RUNTIME_ACTIVE")
        del self._sessions[activity_id]
