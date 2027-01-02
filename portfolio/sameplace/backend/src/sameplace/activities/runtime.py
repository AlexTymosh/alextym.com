"""Composition adapter for reviewed activity modules on the existing room transport.

No fixture registration, database initialization, provider, or dedicated socket.
When no reviewed registry and authorization policy are supplied, it stays inactive.
"""

from threading import RLock
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from ..contracts.activity import Contract
from ..contracts.activity_runtime import ModuleRef, OpaqueId
from ..rooms.service import can, member, require
from . import persistence as p
from .bridge import HubPresence
from .host import ActivityHost
from .singleflight import ProjectionBatcher
from .state_cache import ProjectionStateCache
from .lobby import Guest, NextGameLobby
from .invitations import InvitationLobby
from .invitation_runtime import targeted_action
from . import space_runtime, defense_hints
from .spaces import space_members
from .social_locations import retained
from .registry import Access
from .ports import ActivityError
from .organizer_handoff import DEPUTY_ACTIONS
from ..rooms.service import RoomError
from .session_models import LobbyConfiguration, Roster


class LobbyRequest(Contract):
    connection_id: OpaqueId
    action: Literal[
        "view",
        "propose",
        "configure",
        "intent",
        "select",
        "promote",
        "technical_ready",
        "cancel_preparation",
        "deputy_propose",
        "deputy_accept",
        "deputy_clear",
        "organizer_claim",
        "invite",
        "cancel",
        "watch_active",
    ]
    expected_revision: Annotated[int, Field(ge=0)] | None = None
    launch_revision: Annotated[int, Field(ge=0)] | None = None
    target: OpaqueId | None = None
    roster: Roster | None = None
    configuration: LobbyConfiguration | None = None
    intent: Literal["play", "company", "undecided", "watch"] | None = None
    selected: Annotated[list[OpaqueId], Field(max_length=10)] | None = None
    recipients: Annotated[list[OpaqueId], Field(min_length=1, max_length=10)] | None = None
    isolate: bool | None = None

    @model_validator(mode="after")
    def validate_fields(self) -> Self:
        if (self.action != "view") != (self.expected_revision is not None):
            raise ValueError("Revision required for mutation")
        if (self.action == "deputy_propose") != (self.target is not None):
            raise ValueError("Target required only for deputy proposal")
        if (self.action == "technical_ready") != (self.launch_revision is not None):
            raise ValueError("Launch revision required only for technical readiness")
        if (self.action in {"configure", "invite"}) != (
            self.roster is not None or self.configuration is not None
        ) or (self.roster is not None and self.configuration is not None):
            raise ValueError("Exactly one configuration required only for configure")
        if self.action == "invite":
            if (
                self.configuration is None
                or self.roster is not None
                or self.recipients is None
                or self.isolate is None
            ):
                raise ValueError("Targeted invitation fields required")
        elif self.recipients is not None or self.isolate is not None:
            raise ValueError("Unexpected invitation fields")
        if (self.action == "intent") != (self.intent is not None):
            raise ValueError("Intent required only for willingness")
        if (self.action == "select") != (self.selected is not None):
            raise ValueError("Selection required only for roster selection")
        return self


class ActivityRuntime:
    def __init__(self, hub, registry, access_for, *, targeted=False, spaces=False):
        self.targeted = targeted
        self.spaces = spaces
        self.hub = hub
        self.registry = registry
        self.access_for = access_for
        self.process_id = uuid4().hex
        self.state_cache = ProjectionStateCache(self.process_id)
        self.projection_batcher = ProjectionBatcher()
        self.presence = HubPresence(hub, self.process_id, spaces=spaces)
        self._epoch_lock = RLock()
        self._registered = False

    @property
    def enabled(self):
        return self.registry.has_modules and self.access_for is not None

    def host(self, store):
        require(self.enabled, 404, "ACTIVITY_NOT_FOUND")
        # Once per process, outside the Hub lock. A displaced process must never
        # re-register on every request; subsequent transactions only read the fence.
        with self._epoch_lock:
            if not self._registered:
                store.run(
                    lambda unit: unit.set(p.RUNTIME_GENERATION_KEY, {"process_id": self.process_id})
                )
                self._registered = True
        return ActivityHost(
            store, self.registry, self.access_for, process_id=self.process_id, enforce_epoch=True
        )

    def fence_room_change(self, unit, room):
        # The host fence only uses the supplied UoW, never starts another transaction.
        if self.enabled:
            ActivityHost(
                None, self.registry, self.access_for, process_id=self.process_id
            ).fence_room_change(unit, room)

    def assistant_available_activities(self, unit, room, uid, presence):
        """Existing catalogue entitlement policy, same authorized request transaction."""
        if (
            not self.enabled
            or not self._registered
            or presence.get("location") not in {"lounge", "table"}
        ):
            return None
        host = ActivityHost(
            None, self.registry, self.access_for, process_id=self.process_id, enforce_epoch=True
        )
        try:
            host._epoch(unit)
            return [
                m.module_id
                for m in self.registry.catalogue(lambda ref: self.access_for(unit, room, uid, ref))
            ][:32]
        except (ActivityError, RoomError):
            return None

    def assistant_context(self, unit, room, uid, presence):
        # Same authorized UoW as the assistant's quota reservation.
        if (
            not self.enabled
            or not self._registered
            or (self.spaces and not presence.get("activity_space_member"))
        ):
            return None
        try:
            return ActivityHost(
                None, self.registry, self.access_for, process_id=self.process_id, enforce_epoch=True
            ).assistant_context_for_presence(unit, room, uid, presence)
        except ActivityError:
            return None
        except RoomError as error:
            if error.code in {
                "ACTIVITY_NOT_FOUND",
                "ACTIVITY_RECOVERY_REQUIRED",
                "ACTIVITY_STATE_UNAVAILABLE",
                "ACTIVITY_RUNTIME_FENCED",
            }:
                return None
            raise

    def changed(self, slug, proof, result=None):
        # Send an invalidation, not activity identifiers or private data.
        with self.hub.lock:
            meeting = self.hub.meetings.get(slug)
            if meeting and meeting.id == proof.meeting_id and meeting.room_id == proof.room_id:
                meeting.activity_revision += 1
                meeting.sequence += 1
                old = retained(meeting).get(getattr(proof, "scope_id", None))
                if old is not None:
                    old.retained_handoff_key = None
                self.hub.wakeups.notify(meeting.id)

    def snapshot(self, slug, uid, connection):
        with self.hub.lock:
            require(self.hub.alive(slug, uid, connection), 403, "REALTIME_REVOKED")
            meeting = self.hub.meetings[slug]
            notice = None
            if self.spaces:
                space_runtime.reconcile(self.hub, meeting)
            if (
                self.targeted
                and not self.spaces
                and isinstance(meeting.activity_lobby, InvitationLobby)
            ):
                lobby = meeting.activity_lobby
                before = lobby.revision
                notice = lobby.pending(meeting.people[uid].public_id)
                if lobby.revision != before:
                    meeting.activity_revision += 1
                    self.hub._touch(meeting)
                if (
                    not meeting.activity_session_active
                    and lobby.proposal is None
                    and meeting.activity_isolated
                ):
                    meeting.activity_isolated = False
                    self.hub._touch(meeting)
            snapshot = self.hub.snapshot(slug, uid, connection)
            space = space_runtime.projection(meeting, uid) if self.spaces else None
            # The socket suppresses activity.update for the pinned match. Advertising
            # it here would make the room reconnect even as realtime frames arrive.
            realtime = getattr(meeting, "realtime_scope", None)
            uses_realtime = bool(
                realtime
                and space
                and space["state"] == "joined"
                and space["activity_id"] == realtime[0]
            )
            pending_space = space_runtime.pending_projection(meeting, uid) if self.spaces else None
            cache = defense_hints.store(meeting, self.hub.version()) if self.spaces else None
            hints = cache.project(uid) if cache is not None else None
            return {
                **snapshot,
                "activity_runtime": {
                    "connection_id": connection,
                    "revision": meeting.activity_revision,
                    **({"invitation": notice} if self.targeted and not self.spaces else {}),
                    **(
                        {
                            "spaces": True,
                            "live_views": not uses_realtime,
                            "space": space,
                            **(
                                {"pending_space": pending_space}
                                if pending_space is not None
                                else {}
                            ),
                            **({"hints": hints} if hints is not None else {}),
                        }
                        if self.spaces
                        else {}
                    ),
                },
            }

    def departure(self, host, slug, room_id, meeting_id):
        with self.hub.lock:
            meeting = self.hub.meetings.get(slug)
            if meeting is None or meeting.id != meeting_id or meeting.room_id != room_id:
                live = set()
            else:
                live = {uid for uid, person in meeting.people.items() if person.connections}
                if self.spaces:
                    space_runtime.reconcile(self.hub, meeting)
                    live &= space_members(meeting)
        if host.interrupt_meeting(room_id, meeting_id, live):
            with self.hub.lock:
                meeting = self.hub.meetings.get(slug)
                if meeting and meeting.id == meeting_id:
                    meeting.activity_revision += 1
                    meeting.sequence += 1
                    self.hub.wakeups.notify(meeting.id)

    def _maintain_retained(self, host_factory, actor, slug, connection):
        with self.hub.lock:
            meeting = self.hub.meetings.get(slug)
            if meeting is None or not retained(meeting):
                return False
            proof = self.presence.capture(slug, actor.uid, connection)
            old = retained(meeting).get(proof.scope_id)
            if old is None:
                return False
            scoped_connections = tuple(
                (uid, links)
                for uid, links in proof.connections
                if uid in (proof.scope_members or ())
            )
            key = (
                proof.scope_activity,
                scoped_connections,
                proof.departed_public_ids,
                meeting.room_revision,
            )
            if (
                not proof.departed_public_ids
                or old.retained_handoff_busy
                or old.retained_handoff_key == key
                or self.hub.clock() < old.retained_handoff_retry
            ):
                return True
            old.retained_handoff_busy = True
        try:
            if host_factory().maintain_retained(actor, slug, proof):
                self.changed(slug, proof)
            with self.hub.lock:
                old.retained_handoff_key = key
        except Exception:
            with self.hub.lock:
                old.retained_handoff_retry = self.hub.clock() + 15
            raise
        finally:
            with self.hub.lock:
                old.retained_handoff_busy = False
        return True

    def maintain(self, host_factory, actor, slug, connection):
        """Called by existing realtime loop; no DB work without a change or due deadline."""
        if self.spaces and self._maintain_retained(host_factory, actor, slug, connection):
            return
        with self.hub.lock:
            # Capture presence and its revision under the same reentrant lock.
            proof = self.presence.capture(slug, actor.uid, connection)
            meeting = self.hub.meetings[slug]
            # A retained terminal scope must not drive the active game's maintenance.
            if self.spaces and proof.scope_id in retained(meeting):
                return
            # A lounge guest cannot resume an admitted game. Do not let that
            # guest consume the shared maintenance key before a scoped actor.
            # With no admitted members, keep ordinary restart recovery available.
            if (
                self.spaces
                and proof.scope_activity
                and proof.scope_members
                and actor.uid not in proof.scope_members
            ):
                return
            key = (
                proof.connections,
                proof.scope_members,
                proof.scope_id,
                proof.scope_activity,
                proof.departed_public_ids,
                meeting.activity_revision,
                meeting.room_revision,
            )
            if meeting.activity_sync_busy or self.hub.clock() < meeting.activity_retry_after:
                return
            due = meeting.activity_due_ms is not None and meeting.activity_due_ms <= self.hub.wall()
            if meeting.activity_sync_key == key and (
                not due or meeting.activity_due_owner != actor.uid
            ):
                return
            meeting.activity_sync_busy = True
        try:
            host = host_factory()
            if self.spaces:
                changed, state = host.maintain_activity(
                    actor,
                    slug,
                    proof,
                    spaces=True,
                    confirm_presence=lambda: self.presence.verify(slug, actor.uid, proof) == proof,
                )
            else:
                changed, state = host.maintain_activity(actor, slug, proof, spaces=False)
            if changed:
                self.changed(slug, proof)
            with self.hub.lock:
                if self.hub.meetings.get(slug) is meeting:
                    meeting.activity_sync_key = key
                    meeting.activity_due_ms = state[3] if state and state[2] == "running" else None
                    meeting.activity_due_owner = (
                        state[4] if meeting.activity_due_ms is not None else None
                    )
                    if self.targeted:
                        meeting.activity_session_active = state is not None
                    if self.spaces:
                        space_runtime.reconcile(self.hub, meeting)
                        return
                    # Seed arrivals before a game starts. Never label the initial group as newcomers.
                    if meeting.activity_lobby is None:
                        lobby_type = InvitationLobby if self.targeted else NextGameLobby
                        meeting.activity_lobby = lobby_type(meeting.id, clock=self.hub.clock)
                        active = False
                    else:
                        active = bool(state and state[2] in p.PLAYING)
                    meeting.activity_lobby.reconcile(
                        tuple(
                            Guest(person.public_id, person.nickname)
                            for person in meeting.people.values()
                        ),
                        active_game=active,
                    )
        except Exception:
            # Preserve room media and fail closed for activity commands. Retry boundedly.
            with self.hub.lock:
                if self.hub.meetings.get(slug) is meeting:
                    meeting.activity_retry_after = self.hub.clock() + 15
            raise
        finally:
            with self.hub.lock:
                if self.hub.meetings.get(slug) is meeting:
                    meeting.activity_sync_busy = False

    def recover(self, host, actor, slug, proof):
        # Triggered on explicit activity HTTP access only. No background polling.
        with self.hub.lock:
            meeting = self.hub.meetings.get(slug)
            if self.spaces and meeting is not None:
                focus = meeting.activity_space
                if proof.scope_id != (focus.id if focus else None):
                    return
        if host.reconcile(actor, slug, proof) is not None:
            self.changed(slug, proof)

    def catalogue(self, host, actor, slug, proof):
        def read(unit):
            room = host.rooms.authorized_room(unit, slug, actor)
            host._epoch(unit)
            host._present(room, actor, proof)

            def access(ref):
                value = self.access_for(unit, room, actor.uid, ref)
                require(isinstance(value, Access), 503, "ACTIVITY_UNAVAILABLE")
                return value

            return {
                "modules": [m.model_dump() for m in self.registry.catalogue(access)],
                "saved_modules": [m.model_dump() for m in self.registry.saved_catalogue(access)],
            }

        return host.store.run(read)

    def space_action(self, host, actor, slug, proof, body):
        require(self.spaces, 404, "ACTIVITY_NOT_FOUND")
        return space_runtime.space_action(self, host, actor, slug, proof, body)

    def lobby_action(self, host, actor, slug, proof, body):
        if self.spaces:
            return space_runtime.lobby_action(self, host, actor, slug, proof, body)
        if self.targeted:
            require(
                body.action not in {"technical_ready", "cancel_preparation"} | DEPUTY_ACTIONS,
                422,
                "NOT_SUPPORTED",
            )
            return targeted_action(self, host, actor, slug, proof, body)

        require(
            body.action not in {"technical_ready", "cancel_preparation"} | DEPUTY_ACTIONS,
            422,
            "NOT_SUPPORTED",
        )

        # Membership and organizer capability are read fresh, outside Hub lock.
        def read(unit):
            room = host.rooms.authorized_room(unit, slug, actor)
            host._epoch(unit)
            host._present(room, actor, proof)
            idx = p.index(unit, room["id"])
            running = False
            if idx["active"]:
                running = p.activity(unit, room["id"], idx["active"])["lifecycle"] in p.PLAYING
            config = body.configuration or (
                LobbyConfiguration.from_roster(body.roster) if body.roster else None
            )
            if config is not None:
                require(can(room, actor.uid, "organizer"))
                config = host.validate_lobby_config(unit, room, actor, config)
            return (
                can(room, actor.uid, "organizer"),
                set(uid for uid in room["members"] if member(room, uid)),
                running,
                config,
            )

        organizer, eligible, running, config = host.store.run(read)
        with self.hub.lock:
            latest = self.presence.verify(slug, actor.uid, proof)
            require(latest == proof, 409, "RETRY_REALTIME")
            meeting = self.hub.meetings[slug]
            if meeting.activity_lobby is None:
                meeting.activity_lobby = NextGameLobby(meeting.id, clock=self.hub.clock)
            lobby = meeting.activity_lobby
            lobby.reconcile(
                tuple(
                    Guest(person.public_id, person.nickname)
                    for uid, person in meeting.people.items()
                    if uid in eligible
                ),
                active_game=running,
            )
            participant = meeting.people[actor.uid].public_id
        expected = body.expected_revision
        action = body.action
        if action in {"propose", "configure"}:
            lobby.propose(participant, expected, organizer=organizer, roster=config)
        elif action == "intent":
            lobby.intent(participant, expected, body.intent)
        elif action == "select":
            lobby.select(participant, expected, body.selected, organizer=organizer)
        elif action == "promote":

            def create(command):
                current = self.presence.verify(slug, actor.uid, proof)
                require(current == proof, 409, "RETRY_REALTIME")
                return host.create(actor, slug, command, current)

            lobby.promote(participant, expected, organizer=organizer, create=create)
        if action != "view":
            self.changed(slug, proof)
        # The HTTP adapter rechecks current room ACL and connection before sending.
        snapshot = lobby.snapshot(participant)
        # Rule configuration is shared only with users currently entitled to this module.
        config = snapshot.get("configuration")
        if config is not None:

            def permitted(unit):
                room = host.rooms.authorized_room(unit, slug, actor)
                host._epoch(unit)
                return self.access_for(
                    unit, room, actor.uid, ModuleRef.model_validate(config["module"])
                ).permits()

            if not host.store.run(permitted):
                snapshot["configuration"] = None
        return {"lobby": snapshot, "can_organize": organizer}
