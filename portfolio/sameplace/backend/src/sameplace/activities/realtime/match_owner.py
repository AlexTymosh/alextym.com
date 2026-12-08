"""Serialized internal match owner for the existing Hub and durable lifecycle.

No public route or socket task: composition must own the single scheduler and
bind each call to its authenticated connection. Storage is never called under
Hub.lock. Only bounded in-memory simulation and authorization consume that lock.
"""

from dataclasses import dataclass
import json
from threading import RLock

from ...contracts.activity_runtime import ModuleRef
from ...contracts.realtime import RealtimeInput, RealtimePlayerSnapshot, RealtimeSpectatorSnapshot
from ...rooms import child_rooms
from ...rooms.service import RoomError, require
from .. import persistence as p
from .controller_rebind import rebind_controller
from .departures import departed_participants
from .host_lifecycle import _current, _module, _verify_result
from .hub_access import SECOND, HubAccess, HubStartAuthorization, LiveGrant
from .lifecycle import Fence, mark_terminal
from .policy_guard import policy_state
from .retirement import persist_retirement
from .runtime import Binding, RuntimeErrorCode

MAX_FRAME_BYTES = 95_000
MAX_INPUT_BYTES = 512
MAX_SNAPSHOT_AGE_NS = SECOND // 10


@dataclass
class ActiveMatch:
    fence: Fence
    authorization: HubStartAuthorization
    humans: tuple[str, ...] = ()
    stamp: tuple | None = None
    verified_until: int = 0
    blocked: bool = False
    retry_after: int = 0
    failures: int = 0
    committed_retired: frozenset[int] = frozenset()


@dataclass(frozen=True, repr=False)
class SnapshotPacket:
    grant: LiveGrant
    text: str
    tick: int
    phase: str
    retired: frozenset[int]
    created_ns: int
    phase_revision: int


@dataclass(frozen=True)
class StepReport:
    ticks: int
    dropped_ticks: int
    finalized: tuple[tuple[str, str], ...]
    failures: int


def parse_input(frame, fence):
    try:
        encoded = json.dumps(frame, allow_nan=False, separators=(",", ":"))
        if len(encoded.encode("utf-8")) > MAX_INPUT_BYTES:
            raise RuntimeErrorCode("INVALID_FRAME")
        command = RealtimeInput.model_validate(frame)
    except (TypeError, ValueError, RecursionError) as exc:
        raise RuntimeErrorCode("INVALID_FRAME") from exc
    if command.activity_id != fence.activity_id or command.epoch != fence.epoch:
        raise RuntimeErrorCode("INVALID_FRAME")
    return command.seq, command.payload


class MatchOwner:
    """One process-local owner; reuse the existing StartOwner and HubAccess.

    Per-match authorization is revalidated on policy/room/activity changes and
    at most 60 seconds after the previous transaction. Per-frame grants have
    independent revision and lease checks. No tick or input provider polling.
    """

    def __init__(self, hub, start_owner):
        self.hub = hub
        self.start_owner = start_owner
        self.host = start_owner.host
        self.clock = start_owner.clock
        self.access = HubAccess(hub, self.host, clock=self.clock)
        self.lock = RLock()
        self.matches: dict[str, ActiveMatch] = {}

    def _match(self, fence):
        match = self.matches.get(fence.activity_id)
        if match is None or match.fence != fence:
            raise RuntimeErrorCode("STALE_FENCE")
        return match, self.start_owner.session(fence)

    def _stamp(self, match):
        """Caller holds Hub.lock; None means pause for policy/space mutation."""
        busy, epoch = policy_state(self.hub)
        meeting = self.hub.meetings.get(match.authorization.stamp.slug)
        fence = match.fence
        if (
            meeting is None
            or meeting.id != fence.meeting_id
            or meeting.room_id != fence.room_id
            or meeting.activity_space is None
            or meeting.activity_space.id != match.authorization.stamp.scope_id
            or meeting.activity_space.activity_id != fence.activity_id
        ):
            raise RuntimeErrorCode("STALE_FENCE")
        if busy or meeting.activity_space_mutating:
            return None
        return (epoch, self.hub.version(), meeting.room_revision, meeting.activity_revision)

    def _refresh(self, match, session):
        """Trusted all-human check, including disconnected seats; no fake actors."""
        with self.hub.lock:
            stamp = self._stamp(match)
            if stamp is None:
                return False
            if match.stamp == stamp and self.clock() < match.verified_until:
                return True
            # Pending steering authorized under an obsolete proof must not run.
            session._clear_pending()
        host, fence = self.host, match.fence
        auth = match.authorization
        started = self.clock()

        def read(unit):
            record, index = _current(host, unit, fence)
            room = host.rooms.authorized_room(unit, auth.stamp.slug, auth.actor)
            _module(host, record)
            require(
                room["id"] == fence.room_id
                and record.get("realtime_marker") == {**fence.marker(), "terminal": None}
                and record["lifecycle"] == "running"
                and record.get("state_revision") is None
                and index["active"] == fence.activity_id
                and fence.activity_id in index["unfinished"],
                409,
                "STALE_FENCE",
            )
            ref = ModuleRef.model_validate(record["module"])
            child = child_rooms.find(unit, room["id"], auth.stamp.scope_id)
            require(
                child
                and child["activity_id"] == fence.activity_id
                and child_rooms.primary(child) == record["module"],
                403,
                "ACCESS_DENIED",
            )
            require(host._organizer(room, record, record["organizer"]), 403, "ACCESS_DENIED")
            humans = tuple(seat["uid"] for seat in record["seats"])
            retired_ids = set(record.get("retired_seats", []))
            retired = frozenset(
                i for i, seat in enumerate(record["seats"]) if seat["seat_id"] in retired_ids
            )
            require(len(retired) == len(retired_ids), 409, "CONTROLLER_STALE")
            organizer = record["organizer"]
            current = p.controllers(record)
            for uid in {organizer, *(seat["uid"] for seat in current)}:
                host._access(unit, room, uid, ref)  # saved access, not publication
                require(p.public_id(uid) in child["grants"], 403, "ACCESS_DENIED")
            bindings = []
            for i, seat in enumerate(record["seats"]):
                if i in retired and seat["uid"] != organizer:
                    continue
                p.check_lock(unit, record, seat)
                bindings.append(Binding(i, seat["connection"], seat["generation"]))
            return humans, tuple(bindings), retired, organizer

        humans, bindings, retired, organizer = host.store.run(read)
        with self.hub.lock:
            if self._stamp(match) != stamp or self.clock() >= started + 60 * SECOND:
                return False
            if (
                (match.humans and match.humans != humans)
                or len(humans) != len(set(humans))
                or set(session.controllers) != set(range(len(humans)))
                or not match.committed_retired <= retired <= session.retired_indices()
                or {b.seat: b for b in bindings}
                != {
                    i: c.binding
                    for i, c in session.controllers.items()
                    if i not in retired or humans[i] == organizer
                }
            ):
                raise RuntimeErrorCode("CONTROLLER_STALE")
            # No catch-up for time spent obtaining a fresh durable proof.
            session.hold_clock(self.clock())
            match.humans = humans
            match.committed_retired = retired
            match.stamp = stamp
            match.verified_until = started + 60 * SECOND
            return True

    def activate(self, fence, authorization):
        """Complete a prepared start. A failed activation is never exposed."""
        with self.lock:
            if fence.activity_id in self.matches:
                raise RuntimeErrorCode("DUPLICATE_RUNTIME")
            try:
                self.start_owner.confirm_and_activate(fence, authorization.live_check)
            except Exception:
                # A failed/uncertain cancellation remains reserved in StartOwner.
                self.start_owner.cancel_prepared(fence)
                raise
            session = self.start_owner.session(fence)
            match = ActiveMatch(fence, authorization)
            self.matches[fence.activity_id] = match
            try:
                if not all(
                    callable(getattr(session.engine, name, None))
                    for name in ("decode_input", "project_for")
                ):
                    raise RuntimeErrorCode("NOT_SUPPORTED")
                if not self._refresh(match, session):
                    raise RuntimeErrorCode("RETRY_REALTIME")
            except Exception:
                session.interrupt()
                # Release a confirmed failed activation if the store is reachable.
                # On uncertainty keep the bounded entry for terminal retry.
                self.flush(fence)
                raise
            return fence

    def start(self, actor, slug, connection, activity_id, revision, request_id):
        with self.lock:
            auth = HubStartAuthorization(self.hub, self.host, actor, slug, connection, activity_id)
            fence = self.start_owner.prepare(activity_id, revision, request_id, auth.authorize)
            return self.activate(fence, auth)

    def _sync_retired(self, match, session, *, terminal=False):
        desired = session.retired_indices()
        if desired == match.committed_retired:
            return True
        if not match.committed_retired <= desired:
            raise RuntimeErrorCode("CONTROLLER_STALE")
        if policy_state(self.hub)[0]:
            return False
        # Caller holds owner lock, never Hub.lock across provider I/O.
        committed = persist_retirement(
            self.host,
            match.fence,
            match.humans,
            tuple(c.binding for c in session.controllers.values()),
            desired,
            allow_terminal=terminal,
        )
        if committed:
            match.committed_retired = desired
        # Do not run catch-up physics after a storage handoff.
        if session.phase in ("running", "paused"):
            session.hold_clock(self.clock())
        return committed or terminal

    def _current_local(self, match, *, allow_departures=False):
        stamp = self._stamp(match)
        session = self.start_owner.session(match.fence)
        if (
            stamp is None
            or stamp != match.stamp
            or self.clock() >= match.verified_until
            or match.committed_retired != session.retired_indices()
        ):
            raise RuntimeErrorCode("RETRY_REALTIME")
        if not allow_departures:
            meeting = self.hub.meetings[match.authorization.stamp.slug]
            departed = departed_participants(meeting, match.fence.activity_id)
            if departed and any(
                p.public_id(uid) in departed and not session.controllers[i].retired
                for i, uid in enumerate(match.humans)
            ):
                # A leave followed by immediate reentry cannot restore a seat.
                # Only the scheduler may settle pending retirement.
                raise RuntimeErrorCode("RETRY_REALTIME")

    def authorize(self, actor, slug, connection, fence):
        """Socket admission/renewal; not a per-frame operation."""
        with self.lock:
            match, session = self._match(fence)
            if session.phase not in ("running", "paused"):
                raise RuntimeErrorCode("SESSION_TERMINAL")
            if not self._refresh(match, session):
                raise RuntimeErrorCode("RETRY_REALTIME")
            with self.hub.lock:
                self._current_local(match)
            grant = self.access.issue(actor, slug, connection, fence)
            with self.hub.lock:
                self._current_local(match)
                self.access.viewer(grant, fence, session)
            return grant

    def submit(self, grant, fence, frame):
        with self.lock, self.hub.lock:
            match, session = self._match(fence)
            self._current_local(match)
            binding = self.access.controller(grant, fence, session)
            seq, payload = parse_input(frame, fence)
            value = session.engine.decode_input(payload)
            session.submit(fence.epoch, binding, seq, value, self.clock())

    def _departures(self, match, session):
        slug = match.authorization.stamp.slug
        meeting = self.hub.meetings[slug]
        departed = departed_participants(meeting, match.fence.activity_id)
        for i, uid in enumerate(match.humans):
            controller = session.controllers[i]
            if controller.retired or session.phase not in ("running", "paused"):
                continue
            binding = controller.binding
            if p.public_id(uid) in departed:
                # Confirmed scope departure wins even if the old tab died or
                # the user has already rejoined the child room as an observer.
                session.retire(match.fence.epoch, binding, self.clock())
            elif not self.hub.alive(slug, uid, binding.connection):
                # Policy changes have already been reauthorized by _refresh.
                if controller.disconnected_until is None:
                    session.disconnect(match.fence.epoch, binding, self.clock())
            elif meeting.people[uid].public_id not in meeting.activity_space.joined:
                # Explicit departure while still connected is not reconnect grace.
                session.retire(match.fence.epoch, binding, self.clock())

    def pump(self, fence):
        """Single scheduler call; no provider I/O for steady-state ticks."""
        with self.lock:
            match, session = self._match(fence)
            if session.phase not in ("running", "paused"):
                return None
            try:
                if not self._refresh(match, session):
                    match.blocked = True
                    session.hold_clock(self.clock())
                    return None
                if not self._sync_retired(match, session):
                    match.blocked = True
                    session.hold_clock(self.clock())
                    return None
                with self.hub.lock:
                    self._current_local(match, allow_departures=True)
                    if match.blocked:
                        session.hold_clock(self.clock())
                        match.blocked = False
                    self._departures(match, session)
                    report = self.start_owner.pump(fence)
                if session.phase in ("running", "paused"):
                    if not self._sync_retired(match, session):
                        match.blocked = True
                        session.hold_clock(self.clock())
                return report
            except RoomError:
                # Definitive durable denial or old epoch. Do not run on stale state.
                session.interrupt()
                raise
            except RuntimeErrorCode as exc:
                if str(exc) == "RETRY_REALTIME":
                    match.blocked = True
                    session.hold_clock(self.clock())
                    return None
                session.interrupt()
                raise
            except Exception:
                session.interrupt()
                raise

    def reconnect(self, actor, slug, connection, fence):
        with self.lock:
            match, session = self._match(fence)
            if not self._refresh(match, session):
                raise RuntimeErrorCode("RETRY_REALTIME")
            with self.hub.lock:
                self._current_local(match)
            if actor.uid not in match.humans:
                raise RuntimeErrorCode("ACCESS_DENIED")
            seat = match.humans.index(actor.uid)
            previous = session.controllers[seat].binding
            grant = rebind_controller(
                self.access, fence, session, actor, slug, connection, previous
            )
            return grant

    def set_paused(self, grant, fence, paused):
        if type(paused) is not bool:
            raise RuntimeErrorCode("INVALID_FRAME")
        with self.lock, self.hub.lock:
            match, session = self._match(fence)
            self._current_local(match)
            self.access.viewer(grant, fence, session)
            if not grant.organizer:
                raise RuntimeErrorCode("ACCESS_DENIED")
            if paused:
                session.pause(self.clock())
            else:
                session.resume(self.clock())

    def snapshot(self, grant, fence, *, last_tick=-1, last_phase=None, last_retired=None):
        """Latest-only full snapshot, at most 10 Hz at 30 Hz simulation.

        The cursor belongs to the trusted transport, not the browser. Phase changes
        bypass the cadence. No user IDs, connection IDs, grants or seed on wire.
        """
        with self.lock, self.hub.lock:
            match, session = self._match(fence)
            self._current_local(match)
            role, detail = self.access.viewer(grant, fence, session)
            if (
                last_phase == session.phase
                and (
                    last_retired == match.committed_retired
                    or (last_retired is None and not match.committed_retired)
                )
                and last_tick >= 0
                and session.ticks - last_tick < max(1, (session.hz + 9) // 10)
            ):
                return None
            created_ns = self.clock()
            data = {
                "type": "activity.realtime.snapshot",
                "activity_id": fence.activity_id,
                "epoch": fence.epoch,
                "tick": session.ticks,
                "phase": session.phase,
                "role": role,
                "projection": session.engine.project_for(session.state, role, detail),
            }
            if role == "player":
                data["seat"] = detail
                data["generation"] = grant.binding.generation
                data["ack"] = session.ack(fence.epoch, grant.binding)
            try:
                model = RealtimePlayerSnapshot if role == "player" else RealtimeSpectatorSnapshot
                model.model_validate(data)
                text = json.dumps(data, allow_nan=False, separators=(",", ":"))
            except (TypeError, ValueError, RecursionError) as exc:
                raise RuntimeErrorCode("INVALID_FRAME") from exc
            if len(text.encode("utf-8")) > MAX_FRAME_BYTES:
                raise RuntimeErrorCode("SNAPSHOT_LIMIT")
            return SnapshotPacket(
                grant,
                text,
                session.ticks,
                session.phase,
                match.committed_retired,
                created_ns,
                session.phase_revision,
            )

    def deliverable(self, packet, fence):
        """Recheck a queued packet immediately before transport delivery."""
        if not isinstance(packet, SnapshotPacket):
            return False
        with self.lock, self.hub.lock:
            try:
                match, session = self._match(fence)
                self._current_local(match)
                self.access.viewer(packet.grant, fence, session)
                return (
                    packet.phase == session.phase
                    and packet.phase_revision == session.phase_revision
                    and 0 <= self.clock() - packet.created_ns <= MAX_SNAPSHOT_AGE_NS
                    and 0 <= session.ticks - packet.tick <= max(1, (session.hz + 19) // 20)
                    and packet.retired == match.committed_retired
                )
            except RuntimeErrorCode:
                return False

    def _confirm_interrupted(self, fence, terminal):
        """Read-only proof that the existing host committed this exact interruption."""

        def read(unit):
            record, index = _current(self.host, unit, fence)
            require(
                record.get("realtime_marker") == {**fence.marker(), "terminal": terminal.record()},
                409,
                "TERMINAL_CONFLICT",
            )

            def forbidden():
                raise RuntimeErrorCode("TERMINAL_CONFLICT")

            if mark_terminal(record, index, fence, terminal, forbidden):
                raise RuntimeErrorCode("TERMINAL_CONFLICT")
            _verify_result(unit, record, terminal)

        self.host.store.run(read)

    def flush(self, fence):
        """Durable terminal I/O is separate from pump. Failure retains the entry."""
        with self.lock:
            match, session = self._match(fence)
            if policy_state(self.hub)[0]:
                raise RuntimeErrorCode("RETRY_REALTIME")
            if session.phase == "completed" and not self._sync_retired(
                match, session, terminal=True
            ):
                raise RuntimeErrorCode("RETRY_REALTIME")
            try:
                terminal = self.start_owner.flush_terminal(fence)
            except (RoomError, RuntimeErrorCode) as exc:
                if getattr(exc, "code", str(exc)) != "TERMINAL_CONFLICT":
                    raise
                # Room ACL mutation can commit abandonment before a local finish.
                # Release RAM only after verifying that exact durable terminal;
                # never overwrite a result or abandon a still-running record.
                terminal = self.start_owner.accept_interruption(fence, self._confirm_interrupted)
            del self.matches[fence.activity_id]
            return terminal

    def step(self):
        """One call from a single server scheduler; terminal retries are bounded."""
        ticks = dropped = failures = 0
        finalized = []
        with self.lock:
            for match in tuple(self.matches.values()):
                fence = match.fence
                session = self.start_owner.session(fence)
                if session.phase in ("running", "paused"):
                    try:
                        report = self.pump(fence)
                        if report is not None:
                            ticks += report.ticks
                            dropped += report.dropped_ticks
                    except Exception:
                        # pump fails closed; do not stop other matches.
                        failures += 1
                if session.phase not in ("running", "paused") and self.clock() >= match.retry_after:
                    if policy_state(self.hub)[0]:
                        continue
                    try:
                        terminal = self.flush(fence)
                        finalized.append((fence.activity_id, terminal.phase))
                    except Exception:
                        failures += 1
                        match.failures += 1
                        match.retry_after = (
                            self.clock() + min(10, 2 ** min(match.failures - 1, 4)) * SECOND
                        )
        return StepReport(ticks, dropped, tuple(finalized), failures)
