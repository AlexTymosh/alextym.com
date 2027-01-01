"""Single scheduler and per-socket cursors for the existing room WebSocket.

No new endpoint or provider. The composition enables this only for a trusted
registry containing a realtime implementation. Never await a network write
while holding Hub.lock or MatchOwner.lock.
"""

import asyncio
from dataclasses import dataclass
import logging
from time import monotonic

from pydantic import ValidationError

from ...contracts.realtime import CONTROL_MODELS
from ...rooms.service import RoomError, require
from ..ports import ActivityError
from ..social_locations import remove_empty
from .departures import reset_departures
from .match_owner import MatchOwner
from .metrics import WORKER_NAMES, realtime_metrics
from .runtime import RuntimeErrorCode
from .start_owner import StartOwner

LOG = logging.getLogger(__name__)
PREFIX = "activity.realtime."
SNAPSHOT_SEND_SECONDS = 1.0
ERRORS = frozenset(
    {
        "ACCESS_DENIED",
        "ACTIVITY_NOT_FOUND",
        "ACTIVITY_RUNTIME_FENCED",
        "AUTHORIZATION_EXPIRED",
        "CONTROLLER_STALE",
        "DUPLICATE_RUNTIME",
        "INPUT_RATE_LIMIT",
        "INPUT_UNAVAILABLE",
        "INVALID_FRAME",
        "INVALID_INPUT",
        "INVALID_REBIND",
        "INVALID_SEQUENCE",
        "PLAYERS_NOT_READY",
        "RECONNECT_UNAVAILABLE",
        "RETRY_REALTIME",
        "REALTIME_REVOKED",
        "RUNTIME_CAPACITY",
        "SESSION_TERMINAL",
        "STALE_CONTROLLER",
        "STALE_EPOCH",
        "STALE_FENCE",
        "STALE_SEQUENCE",
        "STALE_VERSION",
    }
)


def error_code(exc):
    code = getattr(exc, "code", str(exc))
    return code if code in ERRORS else "ACTIVITY_UNAVAILABLE"


def validate_control(frame):
    """Explicit closed DTO allowlist; identity is derived from the socket."""
    if not isinstance(frame, dict) or not isinstance(frame.get("type"), str):
        raise RuntimeErrorCode("INVALID_FRAME")
    kind = frame["type"]
    model = CONTROL_MODELS.get(kind)
    if model is None:
        raise RuntimeErrorCode("INVALID_FRAME")
    try:
        model.model_validate(frame)
    except ValidationError as exc:
        raise RuntimeErrorCode("INVALID_FRAME") from exc
    return kind


@dataclass
class SocketCursor:
    fence: object = None
    grant: object = None
    last_tick: int = -1
    last_phase: str | None = None
    last_retired: frozenset | None = None
    retry_after: float = 0.0
    control_after: float = 0.0
    pending_error: str | None = None
    notice: dict | None = None

    def attach(self, fence, grant):
        self.fence, self.grant = fence, grant
        self.last_tick, self.last_phase, self.last_retired = -1, None, None
        self.retry_after = 0.0
        self.pending_error = None
        self.notice = None

    def clear(self, code="ACTIVITY_UNAVAILABLE"):
        aid = self.fence.activity_id if self.fence is not None else None
        self.attach(None, None)
        if aid is not None:
            self.notice = {"type": PREFIX + "unavailable", "activity_id": aid, "code": code}

    def take_notice(self):
        notice, self.notice = self.notice, None
        return notice


async def send_latest_snapshot(driver, cursor, packet, send_lock, send_text):
    """Do not queue optional physics frames behind control or heartbeat sends.

    A slow ASGI send times out on this socket only. The existing socket error
    handler closes that lease; no partial-send retry or replay is attempted.
    """
    if send_lock.locked():
        realtime_metrics.snapshot("busy")
        return False
    async with send_lock:
        if not await driver.deliverable(cursor, packet):
            realtime_metrics.snapshot("fenced")
            return False
        try:
            with realtime_metrics.measure("snapshot_send", "asgi"):
                await asyncio.wait_for(send_text(packet.text), SNAPSHOT_SEND_SECONDS)
        except asyncio.CancelledError:
            realtime_metrics.snapshot("cancelled")
            raise
        except TimeoutError:
            realtime_metrics.snapshot("timeout")
            raise
        except Exception:
            realtime_metrics.snapshot("error")
            raise
        driver.delivered(cursor, packet)
        realtime_metrics.snapshot("sent", len(packet.text.encode("utf-8")))
        return True


class SocketDriver:
    """One event-loop owner, one bounded worker call at a time.

    Existing socket readers await their own operations; no extra input queue.
    Ticks continue after the last socket disconnects. A task exists only while
    the owner has a live or unresolved prepared match. No I/O on idle ticks.
    """

    def __init__(self, hub, host_factory, enabled, *, clock=monotonic, owner=None):
        self.hub = hub
        self.host_factory = host_factory
        self.enabled = enabled
        self.clock = clock
        self.owner = owner
        self.lock = asyncio.Lock()
        self.task = None
        self.closed = False
        self._close_task = None
        self.next_notify = 0.0
        self.prepared_retry = 0.0

    async def _run(self, fn, *args):
        # Keep serialization even if the socket coroutine is cancelled while
        # the storage thread is completing a transaction.
        operation = WORKER_NAMES.get(getattr(fn, "__name__", ""), "other")
        async with realtime_metrics.worker(self.lock, operation):
            task = asyncio.create_task(asyncio.to_thread(fn, *args))
            try:
                return await asyncio.shield(task)
            except asyncio.CancelledError:
                # A second cancellation must not cancel the shielded worker
                # or release the lock while its transaction still executes.
                while not task.done():
                    try:
                        await asyncio.shield(task)
                    except asyncio.CancelledError:
                        continue
                    except Exception:
                        break
                if task.done() and not task.cancelled():
                    task.exception()  # consume the outcome; caller is cancelled
                raise

    def _ensure_owner(self):
        if self.owner is None:
            self.owner = MatchOwner(self.hub, StartOwner(self.host_factory()))
        return self.owner

    async def stop_match(self, actor, command, run):
        from .administration import stop_match

        def execute():
            require(not self.closed and self.enabled(), 503, "REALTIME_DISABLED")
            return stop_match(self.host_factory(), self.owner, actor, command)

        return await self._run(run, execute)

    def _fence(self, actor, slug, connection, activity_id):
        owner = self._ensure_owner()
        match = owner.matches.get(activity_id)
        if match is None:
            raise RuntimeErrorCode("ACTIVITY_NOT_FOUND")
        # Reject cross-room guessing before any durable read.
        if match.authorization.stamp.slug != slug:
            raise RuntimeErrorCode("ACTIVITY_NOT_FOUND")
        fence = match.fence
        with self.hub.lock:
            if not self.hub.alive(slug, actor.uid, connection):
                raise RuntimeErrorCode("REALTIME_REVOKED")
        return fence

    def _grant(self, actor, slug, connection, fence):
        owner = self.owner
        match, session = owner._match(fence)
        if actor.uid in match.humans:
            seat = match.humans.index(actor.uid)
            ctl = session.controllers[seat]
            if not ctl.retired and ctl.binding.connection != connection:
                # Observe dead lease before trying the existing transactional rebind.
                owner.pump(fence)
                if ctl.disconnected_until is not None:
                    return owner.reconnect(actor, slug, connection, fence)
        return owner.authorize(actor, slug, connection, fence)

    def _pin_scope(self, fence):
        match = self.owner.matches[fence.activity_id]
        from .. import persistence as p

        with self.hub.lock:
            meeting = self.hub.meetings.get(match.authorization.stamp.slug)
            if meeting and meeting.id == fence.meeting_id and meeting.activity_space:
                if meeting.activity_space.activity_id == fence.activity_id:
                    meeting.realtime_scope = (
                        fence.activity_id,
                        frozenset(map(p.public_id, match.humans)),
                    )
                    reset_departures(meeting, fence.activity_id)
                    meeting.activity_session_active = True
                    meeting.activity_revision += 1
                    self.hub._touch(meeting)

    def _control(self, actor, slug, connection, cursor, frame, kind):
        if self.closed or not self.enabled():
            raise RuntimeErrorCode("ACTIVITY_NOT_FOUND")
        aid = frame["activity_id"]
        if kind == PREFIX + "start":
            owner = self._ensure_owner()
            existing = owner.matches.get(aid)
            if existing is not None:
                # Exact start retry only; different requests must attach explicitly.
                fence = self._fence(actor, slug, connection, aid)
                if (
                    fence.request_id != frame["request_id"]
                    or existing.authorization.actor.uid != actor.uid
                ):
                    raise RuntimeErrorCode("DUPLICATE_RUNTIME")
            else:
                fence = owner.start(
                    actor, slug, connection, aid, frame["revision"], frame["request_id"]
                )
                self._pin_scope(fence)
            cursor.attach(fence, self._grant(actor, slug, connection, fence))
        elif kind == PREFIX + "attach":
            fence = self._fence(actor, slug, connection, aid)
            cursor.attach(fence, self._grant(actor, slug, connection, fence))
        else:
            fence, grant = cursor.fence, cursor.grant
            if fence is None or aid != fence.activity_id or frame.get("epoch") != fence.epoch:
                raise RuntimeErrorCode("STALE_FENCE")
            if grant is None:
                # A control can cross an in-flight renewal. Reject it without
                # making the client discard its subscription to this epoch.
                raise RuntimeErrorCode("RETRY_REALTIME")
            if kind == PREFIX + "input":
                self.owner.submit(grant, fence, frame)
            else:
                self.owner.set_paused(grant, fence, frame["paused"])

    async def receive(self, actor, slug, connection, cursor, frame):
        """Errors are game-scoped, not a forced room/media disconnect."""
        try:
            kind = validate_control(frame)
            if kind != PREFIX + "input":
                now = self.clock()
                if now < cursor.control_after:
                    raise RuntimeErrorCode("INPUT_RATE_LIMIT")
                cursor.control_after = now + 0.25
            await self._run(self._control, actor, slug, connection, cursor, frame, kind)
            return None
        except (RoomError, ActivityError, RuntimeErrorCode) as exc:
            code = error_code(exc)
        except Exception as exc:
            LOG.warning("Realtime control failed (%s)", type(exc).__name__)
            code = "ACTIVITY_UNAVAILABLE"
        finally:
            self._ensure_task()
        # Coalesce high-frequency errors; no acknowledgement for each input.
        if cursor.pending_error != code:
            cursor.pending_error = code
            return {"type": PREFIX + "error", "code": code}
        return None

    def _ensure_task(self):
        if not self.closed and self.owner is not None and (self.task is None or self.task.done()):
            if self.owner.matches or self.owner.start_owner.ports.entries:
                self.task = asyncio.create_task(self._loop())

    def _step(self):
        owner = self.owner
        if owner is None:
            return False
        if not self.enabled() or self.closed:
            for match in tuple(owner.matches.values()):
                owner.start_owner.session(match.fence).interrupt()
        # Recover a failed prepare/cancel without ever starting its RAM physics.
        if self.clock() >= self.prepared_retry:
            for aid, port in tuple(owner.start_owner.ports.entries.items()):
                if aid not in owner.matches:
                    try:
                        owner.start_owner.cancel_prepared(port.fence)
                    except Exception as exc:
                        LOG.warning("Realtime cancellation pending (%s)", type(exc).__name__)
            self.prepared_retry = self.clock() + 2.0
        meetings = {
            match.fence.activity_id: match.fence.meeting_id for match in owner.matches.values()
        }
        report = owner.step()
        if report.failures:
            LOG.warning("Realtime scheduler failures=%d", report.failures)
        finalized = dict(report.finalized)
        if finalized:
            with self.hub.lock:
                for meeting in self.hub.meetings.values():
                    scope = getattr(meeting, "realtime_scope", None)
                    if scope and scope[0] in finalized and meeting.id == meetings.get(scope[0]):
                        meeting.realtime_scope = None
                        reset_departures(meeting, None)
                        space = meeting.activity_space
                        if space is not None and space.activity_id == scope[0]:
                            remove_empty(meeting, space)
                        meeting.activity_session_active = False
                        meeting.activity_revision += 1
                        self.hub._touch(meeting)
        now = self.clock()
        if now >= self.next_notify or finalized:
            for meeting_id in set(meetings.values()):
                self.hub.wakeups.notify(meeting_id)
            self.next_notify = now + 0.1
        realtime_metrics.scheduler(
            report.ticks,
            report.dropped_ticks,
            report.failures,
            len(owner.matches),
            len(owner.start_owner.ports.entries),
        )
        return bool(owner.matches or owner.start_owner.ports.entries)

    async def _loop(self):
        while not self.closed:
            try:
                if not await self._run(self._step):
                    return
            except Exception as exc:
                realtime_metrics.scheduler_error()
                LOG.warning("Realtime scheduler unavailable (%s)", type(exc).__name__)
                await asyncio.sleep(1)
                continue
            # Monotonic runtime handles elapsed time and bounded catch-up.
            await asyncio.sleep(1 / 60)

    def _latest(self, actor, slug, connection, cursor):
        if cursor.fence is None:
            return None
        if self.closed or not self.enabled():
            cursor.clear()
            return None
        fence = cursor.fence
        if fence.activity_id not in self.owner.matches:
            cursor.clear("SESSION_TERMINAL")
            return None
        if self.owner.start_owner.session(fence).phase == "interrupted":
            return None
        try:
            if cursor.grant is None:
                raise RuntimeErrorCode("AUTHORIZATION_EXPIRED")
            return self.owner.snapshot(
                cursor.grant,
                fence,
                last_tick=cursor.last_tick,
                last_phase=cursor.last_phase,
                last_retired=cursor.last_retired,
            )
        except RuntimeErrorCode as exc:
            if str(exc) not in {
                "RETRY_REALTIME",
                "AUTHORIZATION_EXPIRED",
                "REALTIME_REVOKED",
                "STALE_CONTROLLER",
            }:
                cursor.clear(error_code(exc))
                return None
        # A changed policy/lease requires fresh durable authorization, not a
        # read each wakeup. Rejected renewals retry at most once per second.
        if cursor.grant is not None:
            cursor.notice = {
                "type": PREFIX + "unavailable",
                "activity_id": fence.activity_id,
                "code": "RETRY_REALTIME",
            }
        cursor.grant = None
        if self.clock() < cursor.retry_after:
            return None
        cursor.retry_after = self.clock() + 1.0
        try:
            grant = self._grant(actor, slug, connection, fence)
            cursor.attach(fence, grant)
            return self.owner.snapshot(grant, fence)
        except (RoomError, ActivityError, RuntimeErrorCode) as exc:
            if error_code(exc) not in {"RETRY_REALTIME", "AUTHORIZATION_EXPIRED"}:
                cursor.clear(error_code(exc))
            return None

    async def latest(self, actor, slug, connection, cursor):
        if cursor.fence is None:
            return None
        try:
            return await self._run(self._latest, actor, slug, connection, cursor)
        except Exception as exc:
            LOG.warning("Realtime projection unavailable (%s)", type(exc).__name__)
            cursor.clear()
            return None

    async def deliverable(self, cursor, packet):
        if (
            self.lock.locked()
            or self.closed
            or not self.enabled()
            or cursor.fence is None
            or cursor.grant is not packet.grant
        ):
            return False

        # Revalidate in the worker after acquiring its serialization lock.
        def current():
            return (
                self.enabled() and not self.closed and self.owner.deliverable(packet, cursor.fence)
            )

        return await self._run(current)

    @staticmethod
    def delivered(cursor, packet):
        cursor.last_tick, cursor.last_phase, cursor.last_retired = (
            packet.tick,
            packet.phase,
            packet.retired,
        )
        cursor.pending_error = None

    async def close(self):
        # Mounted router lifespans may call the same handler twice.
        if self._close_task is None:
            self.closed = True
            self._close_task = asyncio.create_task(self._finish_close())
        await asyncio.shield(self._close_task)

    async def _finish_close(self):
        if self.task is not None:
            await self.task
        # A single best-effort shutdown pass; unresolved durable records are
        # recovered as interrupted by the next process, never reconstructed.
        if self.owner is not None:
            await self._run(self._step)
