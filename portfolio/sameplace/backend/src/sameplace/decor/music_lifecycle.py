"""Internal Hub/media bridge. Every call is under the existing Hub lock.

No database access. The HTTP adapter performs fresh ACL checks before
invoking this bridge. Consent is live and connection-bound.
"""

import os
from dataclasses import dataclass, replace
from hashlib import sha256
from uuid import uuid4

from .music_catalogue import CatalogueError, MusicCatalogues, Scope, opaque
from .music_handoff_radio import (
    RadioHandoff,
    capture_radio_handoff,
    prune_radio_handoffs,
    remember_radio_handoff,
)
from .music_handoff_personal import activate_personal, cancel_personal, maintain_personal, pending
from .music_playback import LocationPlayback
from .music_radio_bridge import mirror
from .sources import sources
from ..media.track_layout import MUSIC_LAYOUT

MAX_LOCATIONS_PER_MEETING = 32
MAX_LOCATIONS = 256


def configured_shared_music():
    return os.getenv("SAMEPLACE_SHARED_MUSIC_ENABLED") == "true"


def catalogue_stamp(publishers):
    generations = sorted((entry["publisher_id"], entry["generation"]) for entry in publishers)
    return sha256("".join(p + g for p, g in generations).encode()).hexdigest()


def transient_socket_loss(reason, code):
    # A normal close, auth failure, invalid input or unknown reason fails closed.
    return (reason == "peer_disconnect" and code in (1006, 1012, 1013)) or (
        code == 4000
        and reason
        in (
            "client_heartbeat_timeout",
            "client_ws_transport_error",
            "client_snapshot_timeout",
            "client_client_reconnect",
        )
    )


def require(ok, status=403, code="REALTIME_REVOKED"):
    if not ok:
        raise CatalogueError(status, code)


@dataclass(frozen=True, slots=True, repr=False)
class Consent:
    scope: Scope
    generation: str
    allowed: bool


class MusicLifecycle:
    def __init__(self, hub, media, public_id, *, enabled=configured_shared_music, registry=sources):
        self.hub = hub
        self.media = media
        self.public_id = public_id
        self.enabled = enabled
        self.registry = registry
        self.catalogue = MusicCatalogues(self.authorize, hub.clock)
        self.consents: dict[tuple[str, str], Consent] = {}
        self.controllers: dict[tuple[str, str], LocationPlayback] = {}
        self.radio_handoffs: dict[tuple[str, str], RadioHandoff] = {}

    def active(self):
        return self.enabled() and self.media.enabled() and self.media.music_layout()

    def capture_radio_handoff(self, meeting, locations, uid):
        return capture_radio_handoff(self, meeting, locations, uid)

    def remember_radio_handoff(self, meeting, uid, candidate):
        remember_radio_handoff(self, meeting, uid, candidate)

    def complete_handoff_move(self, meeting, uid, previous):
        """An explicit committed move, not generic loss or recovery."""
        current = meeting.local_chat.memberships.get(uid)
        person = meeting.people.get(uid)
        if (
            not self.active()
            or previous is None
            or current is None
            or current[0] == previous[0]
            or person is None
        ):
            return
        player = self.controllers.get((meeting.id, previous[0]))
        selected = player.state.personal if player is not None else None
        if (
            selected is not None
            and selected.scope.publisher_id == person.public_id
            and selected.scope.membership_id == previous[1]
        ):
            # Do not advance the shared queue on a voluntary location move.
            # Normal transient-loss, decoder failure and end rules are unchanged.
            player._commit(player._radio_fallback(player.state), fallback_reason="explicit_loss")
            self._notify(meeting.id)

    def activate_handoff(self, meeting, controller, scope):
        return activate_personal(self, meeting, controller, scope)

    def _meeting(self, meeting_id):
        return next((m for m in self.hub.meetings.values() if m.id == meeting_id), None)

    def _person(self, meeting, publisher_id):
        if meeting is None:
            return None, None
        return next(
            ((uid, p) for uid, p in meeting.people.items() if p.public_id == publisher_id),
            (None, None),
        )

    def _current(self, scope, *, endpoint=False):
        if not self.active() or not isinstance(scope, Scope):
            return False
        meeting = self._meeting(scope.meeting_id)
        uid, person = self._person(meeting, scope.publisher_id)
        if person is None or person.connections.get(scope.connection_id, 0) <= self.hub.clock():
            return False
        if meeting.local_chat.memberships.get(uid) != (scope.location_id, scope.membership_id):
            return False
        if scope.location_id not in meeting.local_chat.channels:
            return False
        if endpoint:
            session = self.media.sessions.get(meeting.id)
            own = session.endpoints.get(uid) if session else None
            return bool(
                own
                and own.connection == scope.connection_id
                and own.public_id == scope.publisher_id
                and own.track_layout_version == MUSIC_LAYOUT
            )
        return True

    def scope_for(self, slug, uid, connection):
        """Derive proof from the trusted caller's already authorized identity.

        Never accept a client-supplied publisher, meeting or location as authority.
        Do not call Hub.alive here: its cleanup invokes this bridge.
        """
        meeting = self.hub.meetings.get(slug)
        person = meeting.people.get(uid) if meeting else None
        require(self.active() and person is not None)
        membership = meeting.local_chat.memberships.get(uid)
        require(membership is not None)
        scope = Scope(meeting.id, membership[0], person.public_id, connection, membership[1])
        require(self._current(scope))
        return scope

    def authorize(self, scope, publishing):
        if not self._current(scope, endpoint=publishing):
            return False
        if not publishing:
            return True
        consent = self.consents.get(scope.key)
        return bool(consent and consent.scope == scope and consent.allowed)

    def require_consent(self, scope, generation):
        """Future command adapter must call on every publication batch/commit."""
        require(self.authorize(scope, True))
        require(
            opaque(generation) and self.consents[scope.key].generation == generation,
            409,
            "MUSIC_CONSENT_STALE",
        )

    def hint(self, slug, uid, connection):
        # Bounded change token only; no names, tracks or publisher proofs in snapshots.
        try:
            scope = self.scope_for(slug, uid, connection)
            version = catalogue_stamp(self.catalogue.publishers(scope))
        except CatalogueError:
            return None
        return {"protocol": 1, "catalogue_version": version}

    def continuity_hint(self, slug, uid, connection, version):
        """A current ready epoch, never a grant or a stale-state grace period."""
        try:
            scope = self.scope_for(slug, uid, connection)
        except CatalogueError:
            return None
        controller = self.controllers.get(scope.location)
        if controller is None:
            return None
        state = controller.state
        selected = state.personal
        if (
            selected is None
            or state.desired != "playing"
            or state.readiness != "ready"
            or state.recovery
            or state.deadline is not None
            or not controller._current(state)
        ):
            return None
        return {
            "membership_id": scope.membership_id,
            "catalogue_version": version,
            "revision": state.revision,
            "epoch": state.epoch,
            "own_playlist_id": selected.playlist_id if selected.scope == scope else None,
        }

    def _notify(self, meeting_id):
        meeting = self._meeting(meeting_id)
        if meeting is not None:
            for key, controller in self.controllers.items():
                if key[0] == meeting_id:
                    mirror(controller, meeting, self.hub.wall())
            meeting.sequence += 1
            self.hub.wakeups.notify(meeting_id)

    def set_consent(self, scope, allowed, expected):
        require(self._current(scope, endpoint=True))
        require(
            type(allowed) is bool and (expected is None or opaque(expected)),
            422,
            "INVALID_MUSIC_CONSENT",
        )
        old = self.consents.get(scope.key)
        require(old is None or old.scope == scope, 409, "MUSIC_CONSENT_STALE")
        require(expected == (old.generation if old else None), 409, "MUSIC_CONSENT_STALE")
        if old is not None and old.allowed == allowed:
            return old.generation
        # Keep a revoked tombstone for the current endpoint so an old enable
        # request cannot resurrect consent after an explicit withdrawal.
        consent = Consent(scope, uuid4().hex, allowed)
        self.consents[scope.key] = consent
        if not allowed:
            self._revoke(scope, transient=False)
            self._cancel_owner(scope.meeting_id, scope.publisher_id, location=scope.location)
            meeting = self._meeting(scope.meeting_id)
            if meeting is not None:
                prune_radio_handoffs(self, {m.id: m for m in self.hub.meetings.values()})
                controller = self.controllers.get(scope.location)
                if controller is not None:
                    maintain_personal(self, meeting, controller)
        self._notify(scope.meeting_id)
        return consent.generation

    def controller(self, scope):
        require(self.authorize(scope, False))
        current = self.controllers.get(scope.location)
        if current is None:
            require(
                len(self.controllers) < MAX_LOCATIONS
                and sum(k[0] == scope.meeting_id for k in self.controllers)
                < MAX_LOCATIONS_PER_MEETING,
                409,
                "MUSIC_LOCATION_LIMIT",
            )
            # B2b must seed/bridge the legacy radio before exposing commands.
            # Moderation is deliberately denied until the fresh ACL adapter exists.
            current = LocationPlayback(
                scope.location,
                self.catalogue,
                self.authorize,
                lambda _scope: False,
                self.registry,
                self.hub.clock,
                self.hub.wall,
            )
            self.controllers[scope.location] = current
        return current

    def _revoke(self, scope, *, transient, explicit_departure=False):
        controller = self.controllers.get(scope.location)
        changed = False
        selected = controller.state.personal if controller is not None else None
        if selected is not None and selected.scope == scope:
            changed = controller.loss(
                scope,
                selected.generation,
                transient=transient,
                explicit_departure=explicit_departure,
            )
        return self.catalogue.revoke(scope) or changed

    def _cancel_owner(self, meeting_id, publisher_id, *, location=None, explicit_departure=False):
        changed = False
        for key, controller in self.controllers.items():
            if key[0] != meeting_id or (location is not None and key != location):
                continue
            selected = controller.state.personal
            if selected is not None and selected.scope.publisher_id == publisher_id:
                changed = (
                    controller.loss(
                        selected.scope,
                        selected.generation,
                        transient=False,
                        explicit_departure=explicit_departure,
                    )
                    or changed
                )
        return changed

    def connection_lost(self, meeting, uid, connection, *, transient=False):
        person = meeting.people.get(uid)
        if person is None:
            return
        key = (meeting.id, person.public_id)
        consent = self.consents.get(key)
        if consent is None or consent.scope.connection_id != connection:
            # An explicit media.leave from the current endpoint can cancel a
            # pending recovery even before new consent is installed. A passive
            # or stale tab must not cancel another endpoint's recovery.
            session = self.media.sessions.get(meeting.id)
            endpoint = session.endpoints.get(uid) if session else None
            membership = meeting.local_chat.memberships.get(uid)
            if (
                consent is None
                and not transient
                and endpoint is not None
                and endpoint.connection == connection
                and membership is not None
            ):
                if self._cancel_owner(
                    meeting.id,
                    person.public_id,
                    location=(meeting.id, membership[0]),
                    explicit_departure=True,
                ):
                    self._notify(meeting.id)
            return
        del self.consents[key]
        changed = self._revoke(
            consent.scope,
            transient=transient and self.active(),
            explicit_departure=not transient,
        )
        if changed or consent.allowed:
            self._notify(meeting.id)

    def expire_connections(self, now):
        # Classify every expired publisher before any roster mutation triggers
        # a generic sweep (several leases may expire in the same cleanup).
        if not self.consents or not self.active():
            return
        for consent in list(self.consents.values()):
            scope = consent.scope
            meeting = self._meeting(scope.meeting_id)
            uid, person = self._person(meeting, scope.publisher_id)
            if (
                person is not None
                and scope.connection_id in person.connections
                and person.connections[scope.connection_id] <= now
                and meeting.local_chat.memberships.get(uid)
                == (scope.location_id, scope.membership_id)
            ):
                self.connection_lost(meeting, uid, scope.connection_id, transient=True)

    def invalidate(self, meeting, uid=None, *, explicit_departure=False):
        # Explicit core revocation also cancels recovery after the person left.
        person = meeting.people.get(uid)
        identities = None if uid is None else {self.public_id(uid)}
        if identities is not None and person is not None:
            identities.add(person.public_id)
        changed = False
        for key, seed in list(self.radio_handoffs.items()):
            if (
                key[0] == meeting.id
                and seed.personal is not None
                and (identities is None or seed.personal.publisher_id in identities)
            ):
                self.radio_handoffs[key] = replace(seed, personal=None)
        for key, controller in self.controllers.items():
            reservation = pending(controller)
            if (
                key[0] == meeting.id
                and reservation is not None
                and (identities is None or reservation[0].publisher_id in identities)
            ):
                changed = cancel_personal(controller, fallback=True) or changed
        for key, consent in list(self.consents.items()):
            if key[0] == meeting.id and (identities is None or key[1] in identities):
                del self.consents[key]
                changed = (
                    self._revoke(
                        consent.scope, transient=False, explicit_departure=explicit_departure
                    )
                    or changed
                    or consent.allowed
                )
        for key, controller in self.controllers.items():
            selected = controller.state.personal
            if (
                key[0] == meeting.id
                and selected is not None
                and (identities is None or selected.scope.publisher_id in identities)
            ):
                changed = (
                    controller.loss(
                        selected.scope,
                        selected.generation,
                        transient=False,
                        explicit_departure=explicit_departure,
                    )
                    or changed
                )
        if changed:
            self._notify(meeting.id)

    def sync(self):
        """Existing lifecycle and maintenance only; no storage calls or timer."""
        if not self.consents and not self.controllers and not self.radio_handoffs:
            return
        if not self.active():
            affected = {key[0] for key in self.consents} | {key[0] for key in self.controllers}
            self.consents.clear()
            self.controllers.clear()
            self.radio_handoffs.clear()
            self.catalogue.sync()
            for meeting_id in affected:
                self._notify(meeting_id)
            return
        meetings = {m.id: m for m in self.hub.meetings.values()}
        prune_radio_handoffs(self, meetings)
        changed = set()
        for key, consent in list(self.consents.items()):
            if not self._current(consent.scope, endpoint=True):
                del self.consents[key]
                # Known transport loss is classified before this generic sweep.
                # Moves, unknown loss and revocations fail closed immediately.
                if self._revoke(consent.scope, transient=False) or consent.allowed:
                    changed.add(key[0])
        changed.update(key[0] for key in self.catalogue.sync())
        for key, controller in list(self.controllers.items()):
            meeting = meetings.get(key[0])
            if meeting is None:
                del self.controllers[key]
                continue
            selected = controller.state.personal
            if selected is not None:
                uid, person = self._person(meeting, selected.scope.publisher_id)
                membership = meeting.local_chat.memberships.get(uid)
                # A returned publisher in another location must not restore an
                # old source. An absent owner may recover only a surviving location.
                # Retain bounded denial policies until meeting expiry; B2b must
                # seed any newly active transient radio channel from its own defaults.
                if key[1] not in meeting.local_chat.channels or (
                    person is not None and membership is not None and membership[0] != key[1]
                ):
                    if controller.loss(selected.scope, selected.generation, transient=False):
                        changed.add(key[0])
            if controller.maintain():
                changed.add(key[0])
            if maintain_personal(self, meeting, controller):
                changed.add(key[0])
        for meeting_id in changed:
            self._notify(meeting_id)
