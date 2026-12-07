"""Internal start owner: authorized ready record -> prepared RAM -> committed start.

The caller must serialize operations and supply server-side presence and a live
fence. There are intentionally no public routes or scheduler tasks in this file.
"""

from secrets import randbits, token_hex
from time import monotonic_ns

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.service import require
from .. import persistence as p
from .host_lifecycle import HostLifecyclePort, StartPlan, _epoch, _module
from .lifecycle import Fence, LifecycleCoordinator
from .runtime import RuntimeErrorCode


class _Ports:
    def __init__(self):
        self.entries = {}

    def _port(self, fence):
        port = self.entries.get(fence.activity_id)
        if port is None or port.fence != fence:
            raise RuntimeErrorCode("STALE_FENCE")
        return port

    def begin(self, fence):
        self._port(fence).begin(fence)

    def finish(self, fence, terminal):
        self._port(fence).finish(fence, terminal)

    def cancel_start(self, fence):
        self._port(fence).cancel_start(fence)


class StartOwner:
    """Bounded, single-owner internal API, not a public authorization boundary.

    `authorize` is a trusted callback returning (actor, slug, fresh MeetingProof).
    `live_check` must be a trusted synchronous check of the *current* local hub
    scope, authority and generation. It is required again after durable commit.
    No client DTO may provide those callbacks. Public exposure is deferred until
    the real hub invalidation and dispatch path is implemented and tested.
    """

    def __init__(self, host, *, limit=1, clock=monotonic_ns):
        self.host = host
        self.clock = clock
        self.ports = _Ports()
        self.coordinator = LifecycleCoordinator(host.process_id, self.ports, limit=limit)

    def prepare(self, activity_id, expected_revision, request_id, authorize):
        host = self.host
        if activity_id in self.ports.entries:
            raise RuntimeErrorCode("DUPLICATE_RUNTIME")
        if len(self.ports.entries) >= self.coordinator.limit:
            raise RuntimeErrorCode("RUNTIME_CAPACITY")
        actor, slug, proof = authorize()
        proof.require_activity(actor.uid, activity_id)

        def read(unit):
            _epoch(host, unit)
            room = host.rooms.authorized_room(unit, slug, actor)
            host._present(room, actor, proof)
            record = p.activity(unit, room["id"], activity_id)
            require(
                proof.scope_id
                and proof.scope_activity == activity_id
                and proof.scope_members is not None
                and proof.meeting_id == record["meeting_id"]
                and record["process_id"] == host.process_id,
                409,
                "RETRY_REALTIME",
            )
            require(host._organizer(room, record, actor.uid), 403, "ACCESS_DENIED")
            require(
                record["revision"] == expected_revision
                and record["lifecycle"] == "ready"
                and record.get("realtime_marker") is None
                and p.index(unit, room["id"])["active"] == activity_id,
                409,
                "STALE_VERSION",
            )
            _module(host, record)
            ref = ModuleRef.model_validate(record["module"])
            host.registry.activate(ref, host._access(unit, room, actor.uid, ref))
            require(record.get("game_master") is None, 409, "NOT_SUPPORTED")
            child = child_rooms.find(unit, room["id"], proof.scope_id)
            uids = {actor.uid, record["organizer"], *(s["uid"] for s in record["seats"])}
            require(
                child
                and child["activity_id"] == activity_id
                and child_rooms.primary(child) == record["module"]
                and {p.public_id(uid) for uid in uids} <= set(child["grants"]),
                403,
                "ACCESS_DENIED",
            )
            for uid in uids:
                require(host._access(unit, room, uid, ref).allows_new(), 404, "ACTIVITY_NOT_FOUND")
            host._ready(record, proof, room, unit)
            # MemoryStore deep-copies results; do not return an executable module.
            return record

        record = host.store.run(read)
        fence = Fence(
            activity_id,
            record["room_id"],
            record["meeting_id"],
            host.process_id,
            token_hex(16),
            request_id,
        )
        plan = StartPlan.from_record(record, proof.scope_id)
        # Module lookup and bounded pure construction outside the transaction.
        module = host.registry.resolve_saved(ModuleRef.model_validate(record["module"]))
        factory = getattr(module, "create_realtime_session", None)
        if not callable(factory):
            raise RuntimeErrorCode("NOT_SUPPORTED")
        config = p.JSON_OBJECT.validate_json(record["config_json"], strict=True)
        session = factory(
            config, record["seats"], activity_id, fence.epoch, randbits(64), self.clock()
        )
        port = HostLifecyclePort(host, fence, plan, authorize)
        self.coordinator.prepare(fence, session)
        self.ports.entries[activity_id] = port
        return fence

    def confirm_and_activate(self, fence, live_check):
        """Failure after commit leaves a non-running reservation for cancel/retry."""
        port = self.ports._port(fence)
        if live_check(fence) is not True:
            raise RuntimeErrorCode("RETRY_REALTIME")
        self.coordinator.confirm_start(fence, self.clock())
        # Exact replay is read-only: proves current durable ACL/locks/marker again.
        port.begin(fence)
        if live_check(fence) is not True:
            raise RuntimeErrorCode("RETRY_REALTIME")
        self.coordinator.activate_after_commit(fence, self.clock())

    def session(self, fence):
        return self.coordinator.session(fence)

    def pump(self, fence):
        return self.coordinator.pump(fence, self.clock())

    def cancel_prepared(self, fence):
        self.coordinator.cancel_prepared(fence)
        del self.ports.entries[fence.activity_id]

    def accept_interruption(self, fence, confirm):
        terminal = self.coordinator.accept_interruption(fence, confirm)
        del self.ports.entries[fence.activity_id]
        return terminal

    def flush_terminal(self, fence):
        terminal = self.coordinator.flush_terminal(fence)
        del self.ports.entries[fence.activity_id]
        return terminal
