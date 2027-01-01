"""Server-only authorization capabilities for the existing meeting Hub.

This is an internal, opt-in bridge. No socket handler, scheduler, network send,
provider access under Hub.lock or production registration is introduced here.
The serialized runtime owner must validate again before mutation and delivery.
"""

from dataclasses import dataclass, field
from time import monotonic_ns

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.service import RoomError, require
from .. import persistence as p
from ..bridge import HubPresence
from .host_lifecycle import _current, _module
from .lifecycle import Fence
from .policy_guard import policy_state
from .runtime import Binding, RuntimeErrorCode

SECOND = 1_000_000_000


@dataclass(frozen=True, repr=False)
class Stamp:
    slug: str
    uid: str
    connection: str
    room_id: str
    meeting_id: str
    scope_id: str
    activity_id: str
    hub_epoch: int
    policy_epoch: int
    room_revision: int
    activity_revision: int


def capture(hub, process_id, slug, uid, connection, activity_id):
    """Pin actual live scope and revisions, not client-provided membership."""
    with hub.lock:
        busy, policy_epoch = policy_state(hub)
        require(not busy, 409, "RETRY_REALTIME")
        proof = HubPresence(hub, process_id, spaces=True).capture(slug, uid, connection)
        proof.require_activity(uid, activity_id)
        meeting = hub.meetings[slug]
        require(not meeting.activity_space_mutating, 409, "RETRY_REALTIME")
        stamp = Stamp(
            slug,
            uid,
            connection,
            proof.room_id,
            proof.meeting_id,
            proof.scope_id,
            activity_id,
            hub.version(),
            policy_epoch,
            meeting.room_revision,
            meeting.activity_revision,
        )
        return stamp, proof


def matches_fence(stamp, process_id, fence):
    return (
        stamp.activity_id == fence.activity_id
        and stamp.room_id == fence.room_id
        and stamp.meeting_id == fence.meeting_id
        and process_id == fence.process_id
    )


class HubStartAuthorization:
    """Concrete StartOwner callbacks backed by the existing Hub, not a lambda True.

    Pin the entire ready proof until activation. Any membership, connection,
    room or activity change during the transaction handoff requires a fresh start.
    The caller owns cancel/retry of a prepared or uncertain durable activation.
    """

    def __init__(self, hub, host, actor, slug, connection, activity_id):
        self.hub = hub
        self.host = host
        self.actor = actor
        self.stamp, self.proof = capture(
            hub, host.process_id, slug, actor.uid, connection, activity_id
        )

    def authorize(self):
        stamp, proof = capture(
            self.hub,
            self.host.process_id,
            self.stamp.slug,
            self.actor.uid,
            self.stamp.connection,
            self.stamp.activity_id,
        )
        require(stamp == self.stamp and proof == self.proof, 409, "RETRY_REALTIME")
        return self.actor, self.stamp.slug, proof

    def live_check(self, fence):
        if not matches_fence(self.stamp, self.host.process_id, fence):
            return False
        try:
            self.authorize()
        except RoomError:
            return False
        return True


@dataclass(frozen=True, repr=False)
class LiveGrant:
    """Opaque process-local capability; never deserialize or put on the wire."""

    fence: Fence
    stamp: Stamp
    binding: Binding | None
    spectator_mode: str | None
    organizer: bool
    issued_ns: int
    expires_ns: int
    issuer: object = field(repr=False, compare=False)


class HubAccess:
    """Fresh durable admission, then bounded revision-fenced local validation.

    No durable ACL read per tick/input. A grant becomes unusable on any captured
    revision change or lease expiry; reissue requires a new durable transaction.
    Production still needs commit-to-Hub invalidation ordering and a serialized
    send/input owner. The grant alone is not an authenticated public endpoint.
    """

    def __init__(self, hub, host, *, clock=monotonic_ns, max_age_seconds=60):
        if type(max_age_seconds) is not int or not 1 <= max_age_seconds <= 60:
            raise RuntimeErrorCode("INVALID_LIMIT")
        self.hub = hub
        self.host = host
        self.clock = clock
        self.max_age_ns = max_age_seconds * SECOND
        self._issuer = object()

    def issue(self, actor, slug, connection, fence):
        started = self.clock()
        stamp, proof = capture(
            self.hub, self.host.process_id, slug, actor.uid, connection, fence.activity_id
        )
        require(matches_fence(stamp, self.host.process_id, fence), 409, "STALE_FENCE")
        host = self.host

        def read(unit):
            room = host.rooms.authorized_room(unit, slug, actor)
            host._present(room, actor, proof)
            record, index = _current(host, unit, fence)
            module = _module(host, record)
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
            host._access(unit, room, actor.uid, ref)
            child = child_rooms.find(unit, room["id"], stamp.scope_id)
            require(
                child
                and child["activity_id"] == fence.activity_id
                and child_rooms.primary(child) == record["module"]
                and p.public_id(actor.uid) in child["grants"],
                403,
                "ACCESS_DENIED",
            )
            organizer = record["organizer"] == actor.uid and host._organizer(
                room, record, actor.uid
            )
            retired = record.get("retired_seats", [])
            for i, seat in enumerate(record["seats"]):
                if seat["uid"] == actor.uid and seat["seat_id"] not in retired:
                    require(seat["connection"] == connection, 409, "CONTROLLER_STALE")
                    p.check_lock(unit, record, seat)
                    return Binding(i, connection, seat["generation"]), None, organizer
            mode = record.get("spectator_mode")
            require(
                mode in {"public_summary", "public_board"}
                and mode in module.manifest().spectator_modes,
                403,
                "ACCESS_DENIED",
            )
            return None, mode, organizer

        # No provider or external transaction callback while holding Hub.lock.
        binding, mode, organizer = host.store.run(read)
        grant = LiveGrant(
            fence,
            stamp,
            binding,
            mode,
            organizer,
            started,
            started + self.max_age_ns,
            self._issuer,
        )
        self.check(grant, fence)
        return grant

    def _owned(self, grant, fence):
        if (
            not isinstance(grant, LiveGrant)
            or grant.issuer is not self._issuer
            or grant.fence != fence
            or not matches_fence(grant.stamp, self.host.process_id, fence)
        ):
            raise RuntimeErrorCode("STALE_FENCE")

    def check(self, grant, fence):
        """Local only; call immediately before use, and again before actual send."""
        self._owned(grant, fence)
        now = self.clock()
        if not grant.issued_ns <= now < grant.expires_ns:
            raise RuntimeErrorCode("AUTHORIZATION_EXPIRED")
        stamp = grant.stamp
        try:
            latest, _ = capture(
                self.hub,
                self.host.process_id,
                stamp.slug,
                stamp.uid,
                stamp.connection,
                fence.activity_id,
            )
        except RoomError as exc:
            if exc.code == "RETRY_REALTIME":
                raise RuntimeErrorCode("RETRY_REALTIME") from exc
            raise RuntimeErrorCode("REALTIME_REVOKED") from exc
        if latest != stamp:
            raise RuntimeErrorCode("RETRY_REALTIME")
        return grant

    def controller(self, grant, fence, session):
        """Resolve exact current RAM controller; actor/seat never comes from a frame."""
        self.check(grant, fence)
        binding = grant.binding
        if binding is None:
            raise RuntimeErrorCode("ACCESS_DENIED")
        if session.activity_id != fence.activity_id or session.epoch != fence.epoch:
            raise RuntimeErrorCode("STALE_FENCE")
        if session.phase not in ("running", "paused"):
            raise RuntimeErrorCode("SESSION_TERMINAL")
        current = session.controllers.get(binding.seat)
        if (
            current is None
            or current.binding != binding
            or current.retired
            or current.disconnected_until is not None
        ):
            raise RuntimeErrorCode("STALE_CONTROLLER")
        return binding

    def viewer(self, grant, fence, session):
        """Return authorized scope only; the module must project for this viewer.

        In particular public_summary is not permission for a full board snapshot.
        Terminal results go through the existing durable authorized result path.
        """
        self.check(grant, fence)
        if session.activity_id != fence.activity_id or session.epoch != fence.epoch:
            raise RuntimeErrorCode("STALE_FENCE")
        if session.phase not in ("running", "paused"):
            raise RuntimeErrorCode("SESSION_TERMINAL")
        if grant.binding is not None:
            binding = self.controller(grant, fence, session)
            return "player", binding.seat
        return "spectator", grant.spectator_mode

    def disconnected(self, grant, fence, session):
        """Translate a proven dead lease to ordinary grace, not an ACL revocation.

        Only the serialized owner may call this for its known prior controller.
        A removed scope with a live connection is NOT a transport disconnection.
        Explicit policy revocation must be handled separately before any pump/send.
        """
        self._owned(grant, fence)
        binding = grant.binding
        if binding is None:
            return False
        if session.activity_id != fence.activity_id or session.epoch != fence.epoch:
            raise RuntimeErrorCode("STALE_FENCE")
        if session.phase not in ("running", "paused"):
            return False
        stamp = grant.stamp
        with self.hub.lock:
            if self.hub.alive(stamp.slug, stamp.uid, stamp.connection):
                return False
            meeting = self.hub.meetings.get(stamp.slug)
            # Do not confuse policy invalidation with ordinary transport loss.
            # An owner must reclassify ambiguous departures before pumping.
            if (
                self.hub.version() != stamp.hub_epoch
                or policy_state(self.hub) != (0, stamp.policy_epoch)
                or meeting is None
                or meeting.id != stamp.meeting_id
                or meeting.room_id != stamp.room_id
                or meeting.room_revision != stamp.room_revision
                or meeting.activity_revision != stamp.activity_revision
                or meeting.activity_space_mutating
                or meeting.activity_space is None
                or meeting.activity_space.id != stamp.scope_id
                or meeting.activity_space.activity_id != stamp.activity_id
            ):
                raise RuntimeErrorCode("RETRY_REALTIME")
        current = session.controllers.get(binding.seat)
        if current is None or current.binding != binding or current.retired:
            return False
        # Runtime may retire seats during expiration, so do not call under Hub.lock.
        session.disconnect(fence.epoch, binding, self.clock())
        return True
