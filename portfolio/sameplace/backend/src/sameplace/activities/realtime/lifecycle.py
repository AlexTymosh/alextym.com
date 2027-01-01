"""Internal lifecycle coordination; no routes, ACL decisions, or provider I/O.

The durable port must use the existing ActivityHost transaction and locks.
Only a serialized, authorized host may call the coordinator or marker helpers.
"""

from dataclasses import dataclass
from hashlib import sha256
import json
from typing import Callable, Protocol

from .runtime import RuntimeErrorCode, Session

MAX_RESULT_BYTES = 8192


@dataclass(frozen=True)
class Fence:
    activity_id: str
    room_id: str
    meeting_id: str
    process_id: str
    epoch: str
    request_id: str

    def __post_init__(self):
        if any(not isinstance(v, str) or not 1 <= len(v) <= 128 for v in vars(self).values()):
            raise RuntimeErrorCode("INVALID_FENCE")

    def marker(self):
        return {"version": 1, **vars(self)}


@dataclass(frozen=True)
class Terminal:
    phase: str
    result_json: str | None = None

    def __post_init__(self):
        if self.phase == "interrupted" and self.result_json is None:
            return
        if self.phase != "completed" or not isinstance(self.result_json, str):
            raise RuntimeErrorCode("INVALID_TERMINAL")
        try:
            if len(self.result_json.encode("utf-8")) > MAX_RESULT_BYTES:
                raise RuntimeErrorCode("INVALID_RESULT")
            obj = json.loads(self.result_json)
            canonical = encode_result(obj)
        except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
            raise RuntimeErrorCode("INVALID_RESULT") from exc
        if canonical != self.result_json:
            raise RuntimeErrorCode("INVALID_RESULT")

    def record(self):
        return {
            "phase": self.phase,
            "result_digest": (
                sha256(self.result_json.encode("utf-8")).hexdigest()
                if self.result_json is not None
                else None
            ),
        }


def encode_result(value):
    if not isinstance(value, dict):
        raise RuntimeErrorCode("INVALID_RESULT")
    try:
        encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
        if len(encoded.encode("utf-8")) > MAX_RESULT_BYTES:
            raise RuntimeErrorCode("INVALID_RESULT")
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        raise RuntimeErrorCode("INVALID_RESULT") from exc
    return encoded


def _check_record(record, fence):
    if any(
        record.get(key) != getattr(fence, attr)
        for key, attr in (
            ("id", "activity_id"),
            ("room_id", "room_id"),
            ("meeting_id", "meeting_id"),
            ("process_id", "process_id"),
        )
    ):
        raise RuntimeErrorCode("STALE_FENCE")


def mark_started(record, index, fence):
    """Stage marker in existing authorized activation transaction, not a second record.

    Caller claims seat locks, binds scope, and saves activity/index atomically.
    A retry returns False; a terminal record cannot restart. Never call from a tick.
    """
    _check_record(record, fence)
    expected = {**fence.marker(), "terminal": None}
    old = record.get("realtime_marker")
    if old is not None:
        if (
            old == expected
            and record.get("lifecycle") == "running"
            and index.get("active") == fence.activity_id
            and fence.activity_id in index.get("unfinished", [])
            and record.get("state_revision") is None
            and record.get("result_available") is False
        ):
            return False
        raise RuntimeErrorCode("START_CONFLICT")
    if (
        record.get("lifecycle") != "running"
        or index.get("active") != fence.activity_id
        or fence.activity_id not in index.get("unfinished", [])
        or record.get("state_revision") is not None
        or record.get("result_available") is not False
    ):
        raise RuntimeErrorCode("INVALID_ACTIVATION")
    record["realtime_marker"] = expected
    return True


def mark_terminal(record, index, fence, terminal, apply: Callable[[], None]):
    """Stage terminal marker with existing result/lock/index mutations.

    `apply` must be a deterministic transaction-only callback: no runtime, clock,
    messages or external effects. It releases only exact existing locks and sets
    lifecycle/result availability. The caller must roll back the entire unit on
    exception. Existing public lifecycle uses abandoned for interrupted matches.
    """
    _check_record(record, fence)
    marker = record.get("realtime_marker")
    if (
        not isinstance(marker, dict)
        or "terminal" not in marker
        or {k: v for k, v in marker.items() if k != "terminal"} != fence.marker()
    ):
        raise RuntimeErrorCode("STALE_FENCE")
    expected = "completed" if terminal.phase == "completed" else "abandoned"
    completed = terminal.phase == "completed"
    if marker.get("terminal") is not None:
        if (
            marker["terminal"] == terminal.record()
            and record.get("lifecycle") == expected
            and record.get("result_available") is completed
            and index.get("active") != fence.activity_id
            and fence.activity_id not in index.get("unfinished", [])
        ):
            return False
        raise RuntimeErrorCode("TERMINAL_CONFLICT")
    if (
        record.get("lifecycle") not in ("running", "paused")
        or index.get("active") != fence.activity_id
        or fence.activity_id not in index.get("unfinished", [])
        or record.get("result_available") is not False
    ):
        raise RuntimeErrorCode("STALE_FENCE")
    apply()
    if (
        record.get("lifecycle") != expected
        or record.get("result_available") is not completed
        or index.get("active") == fence.activity_id
        or fence.activity_id in index.get("unfinished", [])
        or record.get("realtime_marker") != {**fence.marker(), "terminal": None}
    ):
        raise RuntimeErrorCode("INVALID_TERMINAL_TRANSITION")
    record["realtime_marker"] = {**fence.marker(), "terminal": terminal.record()}
    return True


def recover_interrupted(record, index, fence, current_process_id, apply: Callable[[], None]):
    """Old-process recovery inside authorized host transaction; never restore physics.

    Caller must prove current_process_id is the authoritative process epoch.
    A committed terminal result is immutable; no attempt to release its locks.
    """
    if not current_process_id or current_process_id == fence.process_id:
        raise RuntimeErrorCode("RECOVERY_NOT_ALLOWED")
    _check_record(record, fence)
    marker = record.get("realtime_marker")
    if (
        not isinstance(marker, dict)
        or "terminal" not in marker
        or {k: v for k, v in marker.items() if k != "terminal"} != fence.marker()
    ):
        raise RuntimeErrorCode("STALE_FENCE")
    if marker.get("terminal") is not None:
        terminal = marker["terminal"]
        if not isinstance(terminal, dict):
            raise RuntimeErrorCode("TERMINAL_CONFLICT")
        phase, digest = terminal.get("phase"), terminal.get("result_digest")
        completed = phase == "completed"
        valid = (
            completed
            and isinstance(digest, str)
            and len(digest) == 64
            and all(c in "0123456789abcdef" for c in digest)
        ) or (phase == "interrupted" and digest is None)
        if (
            not valid
            or set(terminal) != {"phase", "result_digest"}
            or record.get("lifecycle") != ("completed" if completed else "abandoned")
            or record.get("result_available") is not completed
            or index.get("active") == fence.activity_id
            or fence.activity_id in index.get("unfinished", [])
        ):
            raise RuntimeErrorCode("TERMINAL_CONFLICT")
        return False
    return mark_terminal(record, index, fence, Terminal("interrupted"), apply)


class DurableLifecycle(Protocol):
    """Calls return only after confirmed atomic commit or exact receipt recovery.

    Begin must reject an old process or different start request. Finish must use
    exact marker and lock fences. Exceptions (including uncertain commit) never
    authorize a running runtime or a published terminal result.
    """

    def begin(self, fence: Fence) -> None: ...

    def finish(self, fence: Fence, terminal: Terminal) -> None: ...

    def cancel_start(self, fence: Fence) -> None:
        """Atomically confirm absence or interrupt exact marker; never steal locks."""
        ...


@dataclass
class Entry:
    fence: Fence
    session: Session
    committed: bool = False
    activated: bool = False
    terminal: Terminal | None = None


class LifecycleCoordinator:
    """Bounded single-owner registry with explicit durable commit boundaries.

    No automatic I/O in pump, no storage reads for input, no background retries.
    A host scheduler must drive pumps, bounded retry/backoff, revocation and
    shutdown. A process restart must reconcile durable markers, never allocate
    a fresh session for an already-started marker from an older process.
    """

    def __init__(self, process_id: str, durable: DurableLifecycle, limit: int = 1):
        if not isinstance(process_id, str) or not 1 <= len(process_id) <= 128:
            raise RuntimeErrorCode("INVALID_FENCE")
        if type(limit) is not int or not 1 <= limit <= 16:
            raise RuntimeErrorCode("INVALID_LIMIT")
        self.process_id = process_id
        self.durable = durable
        self.limit = limit
        self._entries: dict[str, Entry] = {}

    def _entry(self, fence):
        entry = self._entries.get(fence.activity_id)
        if entry is None or entry.fence != fence or fence.process_id != self.process_id:
            raise RuntimeErrorCode("STALE_FENCE")
        return entry

    def prepare(self, fence: Fence, session: Session):
        """Reserve RAM before attempting durable start; no simulation yet."""
        if fence.activity_id in self._entries:
            raise RuntimeErrorCode("DUPLICATE_RUNTIME")
        if (
            fence.process_id != self.process_id
            or (session.activity_id, session.epoch) != (fence.activity_id, fence.epoch)
            or session.phase != "running"
            or session.ticks != 0
        ):
            raise RuntimeErrorCode("INVALID_START")
        if len(self._entries) >= self.limit or any(
            entry.fence.room_id == fence.room_id for entry in self._entries.values()
        ):
            raise RuntimeErrorCode("RUNTIME_CAPACITY")
        self._entries[fence.activity_id] = Entry(fence, session)

    def confirm_start(self, fence: Fence, now_ns: int):
        """Retry exact prepared start after uncertainty; do not recreate state."""
        entry = self._entry(fence)
        if entry.committed:
            return
        # Exclude storage latency from the first game's tick budget. The prepared
        # session has never been exposed to a controller or scheduler.
        entry.session.pause(now_ns)
        self.durable.begin(fence)
        # Clock is injected at the event boundary. Caller should pass a fresh
        # timestamp to activate_after_commit before the first pump.
        entry.committed = True

    def activate_after_commit(self, fence: Fence, now_ns: int):
        entry = self._entry(fence)
        if not entry.committed or entry.terminal is not None:
            raise RuntimeErrorCode("START_UNCONFIRMED")
        # Only initial activation. Later pause/resume belongs to host policy.
        if entry.activated or entry.session.phase != "paused" or entry.session.ticks != 0:
            raise RuntimeErrorCode("INVALID_START")
        entry.session.resume(now_ns)
        entry.activated = True

    def cancel_prepared(self, fence: Fence):
        entry = self._entry(fence)
        if entry.activated:
            raise RuntimeErrorCode("RUNTIME_ACTIVE")
        self.durable.cancel_start(fence)
        entry.session.interrupt()
        del self._entries[fence.activity_id]

    def session(self, fence: Fence):
        entry = self._entry(fence)
        if not entry.committed or not entry.activated:
            raise RuntimeErrorCode("START_UNCONFIRMED")
        return entry.session

    def pump(self, fence: Fence, now_ns: int):
        """Never invoke the durable port, even at terminal transition."""
        entry = self._entry(fence)
        session = self.session(fence)
        try:
            return session.pump(now_ns)
        finally:
            self._freeze(entry)

    def _freeze(self, entry):
        if entry.terminal is not None:
            return
        if entry.session.phase == "completed":
            try:
                entry.terminal = Terminal("completed", encode_result(entry.session.result()))
            except Exception:
                # Invalid engine output must not leave a durable running marker
                # forever or accidentally award points. No winner is persisted.
                entry.terminal = Terminal("interrupted")
                raise
        elif entry.session.phase == "interrupted":
            entry.terminal = Terminal("interrupted")

    def accept_interruption(self, fence: Fence, confirm):
        """Discard RAM only after a trusted read proves the exact durable interruption."""
        entry = self._entry(fence)
        self.session(fence)
        terminal = Terminal("interrupted")
        confirm(fence, terminal)
        entry.session.interrupt()
        del self._entries[fence.activity_id]
        return terminal

    def flush_terminal(self, fence: Fence):
        """Explicit retryable finalization; never publish before this returns."""
        entry = self._entry(fence)
        self.session(fence)
        self._freeze(entry)
        if entry.terminal is None:
            raise RuntimeErrorCode("RESULT_UNAVAILABLE")
        self.durable.finish(fence, entry.terminal)
        terminal = entry.terminal
        del self._entries[fence.activity_id]
        return terminal
