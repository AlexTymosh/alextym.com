"""Authoritative activity service, independent of HTTP, renderer and provider SDKs.

Only server composition may construct MeetingProof and Access. Test adapters inject
these ports; browser claims are never authority. All durable transitions are atomic.
"""

from dataclasses import dataclass
from secrets import token_hex
from time import time
from typing import Callable
from uuid import uuid4

from ..contracts.activity_runtime import (
    ActionDescriptor,
    ActivityCommand,
    AuthorizedView,
    ModuleRef,
    PublicSeat,
    bounded_json,
)
from ..contracts.presentation_events import committed_events
from ..rooms import child_rooms
from ..rooms.service import RoomError, RoomService, can, member, require
from ..rooms.store import attribute_game
from . import controller_handoff, domino_trophy, early_rated, notebook_archive
from . import persistence as p
from .ports import ActivityError, CommandContext, Transition, Viewer
from .organizer_handoff import DEPUTY_ACTIONS, successor
from .registry import Access, Registry, module_ref
from .rankings import apply_rankings, table_rankings as read_table_rankings
from .session_models import (
    CreateSession,
    LobbyConfiguration,
    Roster,
    SeatSummary,
    SessionIntent,
    SessionSummary,
)

VOTE_MS = 120_000


@dataclass(frozen=True)
class MeetingProof:
    """Server-captured live connections, not an HTTP request model."""

    room_id: str
    meeting_id: str
    process_id: str
    connections: tuple[tuple[str, tuple[str, ...]], ...]
    connection: str | None = None
    # None preserves injected SDK test/adapter behavior. An empty tuple is an
    # explicit production scope with no admitted space members.
    scope_members: tuple[str, ...] | None = None
    scope_id: str | None = None
    scope_activity: str | None = None
    departed_public_ids: tuple[str, ...] = ()

    def live(self, uid):
        if self.scope_members is not None and uid not in self.scope_members:
            return ()
        return dict(self.connections).get(uid, ())

    def require_activity(self, uid, activity_id):
        if self.scope_members is not None:
            require(
                uid in self.scope_members and self.scope_id and self.scope_activity == activity_id,
                404,
                "ACTIVITY_NOT_FOUND",
            )

    def actor_connection(self, uid):
        require(
            self.connection and self.connection in dict(self.connections).get(uid, ()),
            409,
            "JOIN_MEETING_REQUIRED",
        )
        return self.connection


class ActivityHost:
    def __init__(
        self,
        store,
        registry: Registry,
        access_for: Callable,
        *,
        now=None,
        process_id=None,
        enforce_epoch=False,
    ):
        self.store = store
        self.registry = registry
        # Policy port reads only the transaction unit and trusted room/actor identity.
        self.access_for = access_for
        self.now = now or (lambda: int(time() * 1000))
        self.process_id = process_id or uuid4().hex
        self.rooms = RoomService(store, self.now)
        self.enforce_epoch = enforce_epoch

    def _epoch(self, unit):
        if self.enforce_epoch:
            require(
                unit.get(p.RUNTIME_GENERATION_KEY) == {"process_id": self.process_id},
                409,
                "ACTIVITY_RUNTIME_FENCED",
            )

    def _access(self, unit, room, uid, ref):
        access = self.access_for(unit, room, uid, ref)
        require(
            isinstance(access, Access) and member(room, uid) and access.permits(),
            404,
            "ACTIVITY_NOT_FOUND",
        )
        return access

    def _present(self, room, actor, proof):
        require(
            proof.room_id == room["id"] and proof.process_id == self.process_id,
            409,
            "RETRY_REALTIME",
        )
        return proof.actor_connection(actor.uid)

    def _seat(self, record, uid):
        return next((seat for seat in p.command_seats(record) if seat["uid"] == uid), None)

    def _historical_seat(self, record, uid):
        return next((seat for seat in record["seats"] if seat["uid"] == uid), None)

    @staticmethod
    def _requires_organizer_controller(module):
        return getattr(module, "requires_organizer_controller", False) is True

    def _check_organizer_controller(self, module, uid, seats, master):
        if self._requires_organizer_controller(module):
            require(
                any(s["uid"] == uid for s in [*seats, *([master] if master else [])]),
                422,
                "INVALID_ROSTER",
            )

    def _master(self, record, uid):
        master = record.get("game_master")
        return master if master and master["uid"] == uid else None

    def _controller(self, record, uid):
        return self._seat(record, uid) or self._master(record, uid)

    def _organizer(self, room, record, uid):
        return bool(
            can(room, uid, "organizer") and (record["organizer"] == uid or room["owner_uid"] == uid)
        )

    def _succession_child(self, unit, room, record, proof):
        if (
            not proof.scope_id
            or proof.scope_members is None
            or proof.scope_activity != record["id"]
        ):
            return None
        child = child_rooms.by_session(unit, room["id"], record["id"])
        return child if child and child["id"] == proof.scope_id else None

    def _eligible_successor(self, unit, room, record, module, proof, child, uid):
        if not (
            uid
            and child
            and uid != record["organizer"]
            and proof.live(uid)
            and can(room, uid, "organizer")
            and p.public_id(uid) in child["grants"]
        ):
            return False
        if self._requires_organizer_controller(module) and not self._controller(record, uid):
            return False
        return self.access_for(
            unit, room, uid, ModuleRef.model_validate(record["module"])
        ).permits()

    @staticmethod
    def _organizer_departed(record, proof):
        return (
            not proof.live(record["organizer"])
            and p.public_id(record["organizer"]) in proof.departed_public_ids
        )

    def _change_organizer(self, unit, record, target):
        # Retired administrative controller is the only seat lock affected by
        # this operation. Never transfer the former organizer's private seat.
        p.transfer_retired_organizer(unit, record)
        record.update(organizer=target, transfer=None, vote=None, deputy=None, deputy_offer=None)

    def _deputy_action(self, unit, room, record, module, proof, actor, command, now):
        child = self._succession_child(unit, room, record, proof)
        require(child and p.public_id(actor.uid) in child["grants"], 404, "ACTIVITY_NOT_FOUND")
        require(record["lifecycle"] != "archived", 409, "INVALID_ACTIVITY_PHASE")
        if record["lifecycle"] in p.PLAYING:
            require(
                record["meeting_id"] == proof.meeting_id
                and record["process_id"] == self.process_id,
                409,
                "ACTIVITY_RECOVERY_REQUIRED",
            )
        action = command.action
        if action in {"deputy_propose", "deputy_clear"}:
            require(record["organizer"] == actor.uid and can(room, actor.uid, "organizer"))
        if action == "deputy_propose":
            target = next(
                (uid for uid in room["members"] if p.public_id(uid) == command.target), None
            )
            require(
                self._eligible_successor(unit, room, record, module, proof, child, target),
                422,
                "INVALID_ROSTER",
            )
            record["deputy_offer"] = {"target": target, "expires_ms": now + VOTE_MS}
        elif action == "deputy_accept":
            offer = record.get("deputy_offer") or {}
            require(
                offer.get("target") == actor.uid and offer.get("expires_ms", 0) > now,
                409,
                "TRANSFER_UNAVAILABLE",
            )
            require(
                proof.live(record["organizer"]) and can(room, record["organizer"], "organizer"),
                409,
                "TRANSFER_UNAVAILABLE",
            )
            require(self._eligible_successor(unit, room, record, module, proof, child, actor.uid))
            record.update(deputy=actor.uid, deputy_offer=None)
        elif action == "deputy_clear":
            record.update(deputy=None, deputy_offer=None)
        else:
            require(self._organizer_departed(record, proof), 409, "TRANSFER_UNAVAILABLE")
            deputy = record.get("deputy")
            eligible = {
                uid
                for uid in (actor.uid, deputy)
                if self._eligible_successor(unit, room, record, module, proof, child, uid)
            }
            target = successor(
                record["organizer"], {record["organizer"]}, eligible, deputy, actor.uid
            )
            require(target == actor.uid, 409, "TRANSFER_UNAVAILABLE")
            self._change_organizer(unit, record, target)

    def _automatic_handoff(self, unit, room, proof):
        # Also works for paused and completed bound sessions whose active slot
        # is already free. No polling: the existing maintenance key changes on grace expiry.
        if (
            not proof.departed_public_ids
            or not proof.scope_activity
            or not proof.scope_id
            or proof.scope_members is None
        ):
            return False
        record = p.activity(unit, room["id"], proof.scope_activity)
        if record["lifecycle"] == "archived" or not self._organizer_departed(record, proof):
            return False
        deputy = record.get("deputy")
        if not deputy:
            return False
        child = self._succession_child(unit, room, record, proof)
        try:
            module = self.registry.resolve_saved(ModuleRef.model_validate(record["module"]))
        except ActivityError:
            return False
        if not self._eligible_successor(unit, room, record, module, proof, child, deputy):
            return False
        # A stale live runtime must not modify a newly started session.
        if record["lifecycle"] in p.PLAYING and (
            record["meeting_id"] != proof.meeting_id or record["process_id"] != self.process_id
        ):
            return False
        record["revision"] += 1
        self._change_organizer(unit, record, deputy)
        p.save_activity(unit, record)
        return True

    def _module(self, unit, room, uid, record):
        ref = ModuleRef.model_validate(record["module"])
        self._access(unit, room, uid, ref)
        return self.registry.resolve_saved(ref)

    def _roster(self, unit, room, actor, roster: Roster):
        access = self._access(unit, room, actor.uid, roster.module)
        module = self.registry.activate(roster.module, access)
        manifest = module.manifest()
        require(module_ref(manifest) == roster.module, 409, "MODULE_VERSION_UNAVAILABLE")
        require(
            manifest.roles.game_master != "required" or roster.game_master is not None,
            409,
            "GAME_MASTER_REQUIRED",
        )
        require(
            manifest.roles.game_master != "none" or roster.game_master is None, 422, "NOT_SUPPORTED"
        )
        require(
            len(roster.participants) in manifest.players.allowed
            and len(roster.participants) + int(roster.game_master is not None) <= room["capacity"],
            422,
            "INVALID_ROSTER",
        )
        require(
            roster.spectator_mode is None or roster.spectator_mode in manifest.spectator_modes,
            422,
            "NOT_SUPPORTED",
        )
        members = {p.public_id(uid): uid for uid in room["members"] if member(room, uid)}
        seats = []
        for i, participant in enumerate(roster.participants):
            require(participant in members, 422, "INVALID_ROSTER")
            uid = members[participant]
            self._access(unit, room, uid, roster.module)
            seats.append(
                {
                    "seat_id": f"seat_{i + 1}",
                    "uid": uid,
                    "ready": False,
                    "generation": 1,
                    "connection": None,
                }
            )
        master = None
        if roster.game_master is not None:
            require(
                roster.game_master in members and roster.game_master not in roster.participants,
                422,
                "INVALID_ROSTER",
            )
            uid = members[roster.game_master]
            self._access(unit, room, uid, roster.module)
            master = {
                "seat_id": "game_master",
                "uid": uid,
                "ready": False,
                "generation": 1,
                "connection": None,
            }
        config = module.validate_config(roster.config, tuple(s["seat_id"] for s in seats))
        bounded_json(config, max_nodes=512, max_text=8192)
        return module, config, seats, master

    def validate_lobby_config(self, unit, room, actor, configuration: LobbyConfiguration):
        access = self._access(unit, room, actor.uid, configuration.module)
        module = self.registry.activate(configuration.module, access)
        manifest = module.manifest()
        require(
            configuration.player_count in manifest.players.allowed
            and configuration.player_count + int(configuration.game_master is not None)
            <= room["capacity"],
            422,
            "INVALID_ROSTER",
        )
        require(
            manifest.roles.game_master != "required" or configuration.game_master is not None,
            409,
            "GAME_MASTER_REQUIRED",
        )
        require(
            manifest.roles.game_master != "none" or configuration.game_master is None,
            422,
            "NOT_SUPPORTED",
        )
        require(
            configuration.spectator_mode is None
            or configuration.spectator_mode in manifest.spectator_modes,
            422,
            "NOT_SUPPORTED",
        )
        if configuration.game_master:
            uid = next(
                (
                    uid
                    for uid in room["members"]
                    if p.public_id(uid) == configuration.game_master and member(room, uid)
                ),
                None,
            )
            require(uid, 422, "INVALID_ROSTER")
            self._access(unit, room, uid, configuration.module)
        config = module.validate_config(
            configuration.config, tuple(f"seat_{i + 1}" for i in range(configuration.player_count))
        )
        bounded_json(config, max_nodes=512, max_text=8192)
        return configuration.model_copy(update={"config": config}, deep=True)

    def _summary(self, room, actor, record, proof=None):
        compatible = True
        module = None
        try:
            module = self.registry.resolve_saved(ModuleRef.model_validate(record["module"]))
        except ActivityError:
            compatible = False
        vote = record.get("vote") or {}
        transfer = record.get("transfer") or {}
        master = record.get("game_master")
        current_vote = vote.get("expires_ms", 0) > self.now()
        scoped = bool(
            proof
            and proof.scope_id
            and proof.scope_activity == record["id"]
            and proof.live(actor.uid)
        )
        if vote.get("kind") == "early_rated":
            current_vote = bool(
                scoped
                and early_rated.supported(module, record)
                and early_rated.current(record, vote, self.now(), proof.scope_id)
            )
        rated_details = bool(
            current_vote
            and vote.get("kind") == "early_rated"
            and (actor.uid in vote["eligible"] or actor.uid == record["organizer"])
        )
        deputy = record.get("deputy") if scoped else None
        offer = record.get("deputy_offer") or {}
        offer_id = (
            offer.get("target") if scoped and offer.get("expires_ms", 0) > self.now() else None
        )
        eligible = (
            scoped
            and compatible
            and record["lifecycle"] != "archived"
            and can(room, actor.uid, "organizer")
            and (
                not self._requires_organizer_controller(module)
                or self._controller(record, actor.uid) is not None
            )
        )
        return SessionSummary(
            activity_id=record["id"],
            module=ModuleRef.model_validate(record["module"]),
            revision=record["revision"],
            lifecycle=record["lifecycle"],
            organizer=p.public_id(record["organizer"]),
            seats=[
                SeatSummary(
                    seat_id=s["seat_id"], participant_id=p.public_id(s["uid"]), ready=s["ready"]
                )
                for s in record["seats"]
            ],
            can_organize=self._organizer(room, record, actor.uid)
            and (
                record.get("realtime_marker") is None
                or record["lifecycle"] not in p.PLAYING
                or record["organizer"] == actor.uid
            ),
            previous_phase=record.get("previous_phase"),
            pause_reason=record.get("pause_reason"),
            result_available=record.get("result_available", False),
            compatible=compatible,
            config=p.JSON_OBJECT.validate_json(record["config_json"], strict=True),
            game_master=SeatSummary(
                seat_id="game_master",
                participant_id=p.public_id(master["uid"]),
                ready=master["ready"],
            )
            if master
            else None,
            vote_kind=vote.get("kind") if current_vote else None,
            can_vote=current_vote
            and actor.uid in vote.get("eligible", [])
            and actor.uid not in vote.get("accepted", []),
            can_confirm_review=record["lifecycle"] == "final_review"
            and self._controller(record, actor.uid) is not None
            and actor.uid not in record.get("review", []),
            can_accept_transfer=transfer.get("target") == actor.uid
            and transfer.get("expires_ms", 0) > self.now(),
            replacement_target=p.public_id(vote["target"])
            if current_vote and vote.get("kind") == "replacement"
            else None,
            replacement_seat_id=vote.get("seat_id")
            if current_vote and vote.get("kind") == "replacement"
            else None,
            discarded=record.get("discarded", False),
            early_rated_available=bool(
                scoped
                and actor.uid == record["organizer"]
                and can(room, actor.uid, "organizer")
                and early_rated.supported(module, record)
                and record.get("early_rated_next_ms", 0) <= self.now()
                and (record["deadline_ms"] is None or record["deadline_ms"] > self.now())
                and not current_vote
            ),
            early_rated_preview=vote["preview"] if rated_details else None,
            early_rated_expires_ms=vote["expires_ms"] if rated_details else None,
            early_rated_completed=record.get("early_rated_completed", False),
            deputy_id=p.public_id(deputy) if deputy else None,
            deputy_offer_id=p.public_id(offer_id) if offer_id else None,
            deputy_candidates=sorted(
                p.public_id(uid)
                for uid in (proof.scope_members or ())
                if uid != actor.uid
                and proof.live(uid)
                and can(room, uid, "organizer")
                and (
                    not self._requires_organizer_controller(module)
                    or self._controller(record, uid) is not None
                )
            )
            if eligible and actor.uid == record["organizer"]
            else [],
            can_accept_deputy=bool(
                eligible and offer_id == actor.uid and proof.live(record["organizer"])
            ),
            can_claim_organizer=bool(eligible and self._organizer_departed(record, proof)),
        )

    def create(
        self,
        actor,
        slug,
        command: CreateSession,
        proof: MeetingProof,
        *,
        start=False,
        launch_connections=None,
        deputy_uid=None,
    ):
        now, seed = self.now(), token_hex(32)
        require(launch_connections is None or start, 403, "ACCESS_DENIED")
        require(deputy_uid is None or (start and proof.scope_id), 403, "ACCESS_DENIED")
        if start:
            # Only a server-captured activity-space consent can request atomic start.
            require(proof.scope_members is not None and proof.scope_id, 403, "ACCESS_DENIED")

        # Stable ID even if the caller retries a committed create after a lost response.
        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            require(can(room, actor.uid, "organizer"))
            self._access(unit, room, actor.uid, command.module)
            # A space requests a launch, but only the host may select atomic start.
            # Modules with explicit consent bind a configuring session instead.
            saved_module = self.registry.resolve_saved(command.module) if start else None
            atomic_start = (
                start
                and saved_module.manifest().kind != "realtime"
                and (
                    launch_connections is not None
                    or not getattr(saved_module, "requires_explicit_ready", False)
                )
            )
            activity_id = p.digest(room["id"] + "\0" + actor.uid + "\0" + command.request_id)[:32]
            old = unit.get("activity_" + activity_id)
            if old:
                require(
                    old["room_id"] == room["id"]
                    and old["creator"] == actor.uid
                    and old["create_fingerprint"] == p.fingerprint(command),
                    409,
                    "REQUEST_CONFLICT",
                )
                if proof.scope_members is not None:
                    child = child_rooms.by_session(unit, room["id"], activity_id)
                    require(child and child["id"] == proof.scope_id, 409, "RETRY_REALTIME")
                require(
                    not atomic_start or old["state_revision"] is not None, 409, "REQUEST_CONFLICT"
                )
                return old["create_receipt"].copy()
            idx = p.index(unit, room["id"])
            require(idx["active"] is None, 409, "ACTIVITY_SLOT_OCCUPIED")
            require(
                len(idx["ids"]) < p.MAX_SESSIONS and len(idx["unfinished"]) < p.MAX_UNFINISHED,
                409,
                "ACTIVITY_STORAGE_LIMIT",
            )
            module, config, seats, master = self._roster(unit, room, actor, command)
            self._check_organizer_controller(module, actor.uid, seats, master)
            if proof.scope_members is not None:
                require(
                    proof.scope_id
                    and proof.live(actor.uid)
                    and all(
                        proof.live(seat["uid"]) for seat in [*seats, *([master] if master else [])]
                    ),
                    422,
                    "INVALID_ROSTER",
                )
            if proof.scope_members is not None:
                child_rooms.bind(
                    unit,
                    room["id"],
                    proof.scope_id,
                    activity_id,
                    command.module.model_dump(mode="json"),
                    [
                        p.public_id(actor.uid),
                        *[p.public_id(s["uid"]) for s in seats],
                        *([p.public_id(master["uid"])] if master else []),
                    ],
                )
            record = {
                "schema_version": 1,
                "id": activity_id,
                "room_id": room["id"],
                "creator": actor.uid,
                "organizer": actor.uid,
                "module": command.module.model_dump(),
                "config_json": p.checked_json(config),
                "seats": seats,
                "game_master": master,
                "spectator_mode": command.spectator_mode,
                "revision": 1,
                "state_revision": None,
                "lifecycle": "configuring",
                "created_ms": now,
                "meeting_id": proof.meeting_id,
                "process_id": self.process_id,
                "receipts": {},
                "events": [],
                "vote": None,
                "transfer": None,
                "create_fingerprint": p.fingerprint(command),
                "result_available": False,
                "previous_phase": None,
                "pause_reason": None,
                "remaining_ms": None,
                "deadline_ms": None,
                "pending_result": None,
                "review": [],
                "eligibility": "human_only",
                "occupancy": [],
            }
            if deputy_uid:
                # A deputy's optional appointment must not prevent an otherwise valid start.
                child = child_rooms.by_session(unit, room["id"], activity_id)
                if self._eligible_successor(unit, room, record, module, proof, child, deputy_uid):
                    record["deputy"] = deputy_uid
            idx["active"] = activity_id
            idx["ids"].append(activity_id)
            idx["unfinished"].append(activity_id)
            if atomic_start:
                if record["module"]["module_id"] == "domino":
                    record["previous_company_losers"] = domino_trophy.previous(unit, record, idx)
                # Entering the game room is consent to play if selected. Bind a
                # single actual live connection per controller; never impersonate
                # another HTTP actor or choose arbitrarily between multiple tabs.
                controllers = p.controllers(record)
                if launch_connections is not None:
                    require(
                        set(launch_connections) == {c["uid"] for c in controllers},
                        409,
                        "PLAYERS_NOT_READY",
                    )
                for controller in controllers:
                    uid = controller["uid"]
                    links = proof.live(uid)
                    if launch_connections is not None:
                        connection = launch_connections[uid]
                        require(
                            connection in links
                            and (uid != actor.uid or connection == proof.actor_connection(uid)),
                            409,
                            "PLAYERS_NOT_READY",
                        )
                        if getattr(module, "requires_explicit_ready", False):
                            from .rule_acknowledgments import remember

                            remember(unit, uid, record)
                    else:
                        require(
                            bool(links) and (uid == actor.uid or len(links) == 1),
                            409,
                            "PLAYERS_NOT_READY",
                        )
                        connection = proof.actor_connection(uid) if uid == actor.uid else links[0]
                    controller.update(ready=True, connection=connection)
                self._activate(unit, room, record, proof, idx)
                state = module.create_state(config, tuple(s["seat_id"] for s in seats), seed)
                ctx = CommandContext(Viewer("spectator", spectator_mode="social_only"), now, seed)
                record["lifecycle"] = "running"
                self._transition(unit, record, module, module.start(state, ctx), idx, now)
            response = p.record_receipt(record, actor.uid, command)
            record["create_receipt"] = response.copy()
            p.save_index(unit, room["id"], idx)
            p.save_activity(unit, record)
            return response

        return self.store.run(execute)

    def list_sessions(
        self, actor, slug, *, offset=0, limit=20, include_id=None, scoped=False, proof=None
    ):
        require(
            type(offset) is int
            and 0 <= offset <= p.MAX_SESSIONS
            and type(limit) is int
            and 1 <= limit <= 20,
            422,
            "INVALID_REQUEST",
        )

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            idx = p.index(unit, room["id"])
            rows = []
            ids = list(reversed(idx["ids"]))[offset : offset + limit]

            def admitted(record):
                if not scoped:
                    return True
                row = child_rooms.by_session(unit, room["id"], record["id"])
                if row is not None:
                    return p.public_id(actor.uid) in row["grants"] or self._organizer(
                        room, record, actor.uid
                    )
                return (
                    self._organizer(room, record, actor.uid)
                    or self._historical_seat(record, actor.uid) is not None
                    or self._master(record, actor.uid) is not None
                )

            page_count = len(ids)
            if include_id and include_id not in ids:
                if include_id in idx["ids"]:
                    ids = [*ids, include_id]
                elif scoped:
                    child = child_rooms.by_session(unit, room["id"], include_id)
                    if child and p.public_id(actor.uid) in child["grants"]:
                        ids = [*ids, include_id]
            for activity_id in ids:
                record = p.activity(unit, room["id"], activity_id)
                ref = ModuleRef.model_validate(record["module"])
                if record.get("discarded") and activity_id != include_id:
                    continue
                if admitted(record) and self.access_for(unit, room, actor.uid, ref).permits():
                    rows.append(self._summary(room, actor, record, proof).model_dump())
            # Do not leak the ID of an active but unentitled module.
            active = None
            if idx["active"]:
                record = p.activity(unit, room["id"], idx["active"])
                if (
                    admitted(record)
                    and self.access_for(
                        unit, room, actor.uid, ModuleRef.model_validate(record["module"])
                    ).permits()
                ):
                    active = self._summary(room, actor, record, proof).model_dump()
            return {
                "active": active,
                "sessions": rows,
                "next_offset": offset + page_count
                if offset + page_count < len(idx["ids"])
                else None,
            }

        return self.store.run(read)

    def _require_continuity(self, room, record, proof, unit):
        require(record.get("realtime_marker") is None, 409, "REALTIME_RUNTIME_REQUIRED")
        require(
            record["process_id"] == self.process_id and record["meeting_id"] == proof.meeting_id,
            409,
            "ACTIVITY_RECOVERY_REQUIRED",
        )
        require(
            can(room, record["organizer"], "organizer")
            and proof.live(record["organizer"])
            and all(member(room, s["uid"]) and proof.live(s["uid"]) for s in p.controllers(record)),
            409,
            "ACTIVITY_RECOVERY_REQUIRED",
        )
        ref = ModuleRef.model_validate(record["module"])
        for seat in p.controllers(record):
            self._access(unit, room, seat["uid"], ref)

    def _ready(self, record, proof, room, unit):
        ref = ModuleRef.model_validate(record["module"])
        for seat in p.controllers(record):
            self._access(unit, room, seat["uid"], ref)
            require(
                seat["ready"] and seat["connection"] in proof.live(seat["uid"]),
                409,
                "PLAYERS_NOT_READY",
            )
        require(len(p.controllers(record)) <= room["capacity"], 409, "CAPACITY_LIMIT")
        require(
            proof.live(record["organizer"]) and can(room, record["organizer"], "organizer"),
            409,
            "ORGANIZER_REQUIRED",
        )

    def _activate(self, unit, room, record, proof, idx):
        require(idx["active"] in {None, record["id"]}, 409, "ACTIVITY_SLOT_OCCUPIED")
        self._ready(record, proof, room, unit)
        self._recover_old_locks(unit, record)
        p.claim(unit, record)
        idx["active"] = record["id"]
        p.save_index(unit, room["id"], idx)
        record["meeting_id"] = proof.meeting_id
        record["process_id"] = self.process_id

    def _recover_old_locks(self, unit, record):
        """Single-worker restart recovery, inside the new activation transaction.

        No age-based stealing, no arbitrary deletion, no user-facing other-room ID.
        If the referenced record is still live in this process, refuse activation.
        A malformed or inconsistent lock fails closed for operator investigation.
        """
        for seat in p.controllers(record):
            lock = unit.get(p.lock_key(seat["uid"]))
            if not lock or lock.get("activity_id") is None:
                continue
            previous = unit.get("activity_" + lock["activity_id"])
            require(previous and previous.get("schema_version") == 1, 409, "ACTIVE_SEAT_OCCUPIED")
            old_seat = self._controller(previous, seat["uid"])
            require(
                old_seat and lock == p.lock_value(previous, old_seat), 409, "ACTIVE_SEAT_OCCUPIED"
            )
            old_index = p.index(unit, previous["room_id"])
            if previous["lifecycle"] in p.PLAYING:
                require(
                    previous["process_id"] != self.process_id
                    and old_index["active"] == previous["id"],
                    409,
                    "ACTIVE_SEAT_OCCUPIED",
                )
                previous["revision"] += 1
                self._pause(unit, previous, None, old_index, 0, "", "restart", True)
                p.save_activity(unit, previous)
            elif previous["lifecycle"] in p.TERMINAL | {"paused"}:
                require(old_index["active"] != previous["id"], 409, "ACTIVE_SEAT_OCCUPIED")
                unit.set(p.lock_key(seat["uid"]), {"activity_id": None})
            else:
                require(False, 409, "ACTIVE_SEAT_OCCUPIED")

    def _finish_slot(self, unit, record, idx, terminal):
        if record["lifecycle"] in p.PLAYING:
            p.release(unit, record)
        if idx["active"] == record["id"]:
            idx["active"] = None
        if terminal and record["id"] in idx["unfinished"]:
            idx["unfinished"].remove(record["id"])
        p.save_index(unit, record["room_id"], idx)

    def _complete(self, unit, record, idx, result, now, module, *, early=False):
        require(isinstance(result, dict), 503, "INVALID_MODULE_RESULT")
        bounded_json(result, max_nodes=1024, max_text=8192)
        key = "activity_result_" + record["id"]
        require(unit.get(key) is None, 409, "RESULT_ALREADY_EXISTS")
        ranking_family = apply_rankings(unit, record, module, result)
        domino_trophy.remember(idx, record, result, now)
        self._finish_slot(unit, record, idx, True)
        unit.set(
            key,
            {
                "schema_version": 1,
                "activity_id": record["id"],
                "module": record["module"],
                "revision": record["revision"],
                "completed_ms": now,
                "eligibility": record["eligibility"],
                "ranking_family": ranking_family,
                **({"completion_mode": "early_rated"} if early else {}),
                "result_json": p.checked_json(result),
            },
        )
        if early:
            record["early_rated_completed"] = True
        record.update(
            lifecycle="completed",
            result_available=True,
            pending_result=None,
            deadline_ms=None,
            remaining_ms=None,
            vote=None,
            review=[],
        )

    def _transition(self, unit, record, module, transition, idx, now, *, allow_result=True):
        require(isinstance(transition, Transition), 503, "INVALID_MODULE_TRANSITION")
        if transition.notebook_pages:
            notebook_archive.append(unit, record, module, transition.notebook_pages)
        p.write_state(unit, record, module, transition.state)
        if transition.retired_seats is not None:
            require(
                getattr(module, "supports_seat_retirement", False) is True,
                503,
                "INVALID_MODULE_TRANSITION",
            )
            p.retire_seats(unit, record, transition.retired_seats)
        require(len(transition.events) <= p.MAX_EVENTS, 503, "ACTIVITY_EVENT_LIMIT")
        for event in transition.events:
            # Only retain public descriptors; private animation is reconstructed by projection.
            if event.audience == "public":
                require(
                    isinstance(event.kind, str) and 0 < len(event.kind) <= 64,
                    503,
                    "INVALID_MODULE_EVENT",
                )
                bounded_json(event.payload, max_nodes=128, max_text=1024)
                record["events"].append(
                    {
                        "revision": record["revision"],
                        "ordinal": max(
                            (
                                row.get("ordinal", -1)
                                for row in record["events"]
                                if row["revision"] == record["revision"]
                            ),
                            default=-1,
                        )
                        + 1,
                        "kind": event.kind,
                        "payload_json": p.checked_json(event.payload, max_nodes=128, max_text=1024),
                    }
                )
        record["events"] = record["events"][-p.MAX_EVENTS :]
        if transition.remaining_ms is not None:
            require(
                type(transition.remaining_ms) is int and 0 <= transition.remaining_ms <= 86_400_000,
                503,
                "INVALID_DEADLINE",
            )
        record["remaining_ms"] = transition.remaining_ms
        record["deadline_ms"] = (
            None if transition.remaining_ms is None else now + transition.remaining_ms
        )
        if transition.result is not None:
            require(allow_result, 503, "INVALID_MODULE_TRANSITION")
            if transition.review_required:
                bounded_json(transition.result, max_nodes=1024, max_text=8192)
                record.update(
                    lifecycle="final_review",
                    pending_result=p.checked_json(transition.result),
                    review=[],
                    vote=None,
                    deadline_ms=None,
                    remaining_ms=None,
                )
            else:
                self._complete(unit, record, idx, transition.result, now, module)

    def _preserve_deadline_on_pause(self, record, module):
        # Existing Preferans semantics remain unchanged. Trusted modules can opt in
        # without another hard-coded module identifier or any storage reads.
        if record["module"]["module_id"] == "preferans":
            return True
        try:
            decoder = module or self.registry.resolve_saved(
                ModuleRef.model_validate(record["module"])
            )
        except ActivityError:
            return False
        return getattr(decoder, "preserve_live_deadline_on_pause", False) is True

    def _pause(self, unit, record, module, idx, now, seed, reason, technical):
        previous = record["lifecycle"]
        require(previous in p.PLAYING, 409, "INVALID_ACTIVITY_PHASE")
        if record.get("realtime_marker") is not None:
            require(technical, 409, "REALTIME_RUNTIME_REQUIRED")
            from .realtime.host_lifecycle import interrupt_marked

            interrupt_marked(self, unit, record, idx, now)
            return
        # Technical interruption keeps the last proven snapshot and remaining budget.
        remaining = record["remaining_ms"]
        if record["deadline_ms"] is not None and (
            not technical
            or (
                now > 0 and reason != "restart" and self._preserve_deadline_on_pause(record, module)
            )
        ):
            remaining = max(0, record["deadline_ms"] - now)
        if not technical:
            require(module.manifest().capabilities.pause, 409, "NOT_SUPPORTED")
            transition = module.pause(
                p.read_state(unit, record, module),
                CommandContext(Viewer("spectator", spectator_mode="social_only"), now, seed),
            )
            self._transition(unit, record, module, transition, idx, now, allow_result=False)
            if transition.remaining_ms is not None:
                remaining = transition.remaining_ms
        self._finish_slot(unit, record, idx, False)
        record.update(
            lifecycle="paused",
            previous_phase=previous,
            pause_reason=reason,
            remaining_ms=remaining,
            deadline_ms=None,
            vote=None,
            transfer=None,
        )
        for seat in p.controllers(record):
            seat.update(ready=False, connection=None, generation=seat["generation"] + 1)

    def _early_rated_action(self, unit, record, module, idx, proof, actor, command, now):
        action = command.action
        require(proof.scope_id and proof.scope_members is not None, 403, "ACCESS_DENIED")
        require(early_rated.supported(module, record), 409, "NOT_SUPPORTED")
        require(idx["active"] == record["id"], 409, "ACTIVITY_SLOT_OCCUPIED")
        voters = early_rated.electorate(record)
        # Recheck every exact current controller, not merely a live browser tab.
        for voter in voters:
            p.check_lock(unit, record, voter)
            require(voter["connection"] in proof.live(voter["uid"]), 409, "CONTROLLER_STALE")
        if action == "early_rated_propose":
            require(record["organizer"] == actor.uid, 403, "ACCESS_DENIED")
            require(record.get("early_rated_next_ms", 0) <= now, 409, "VOTE_PENDING")
            existing = record.get("vote") or {}
            require(existing.get("expires_ms", 0) <= now, 409, "VOTE_PENDING")
            require(
                record["deadline_ms"] is None or now < record["deadline_ms"],
                409,
                "DEADLINE_EXPIRED",
            )
            # The trusted module, never the SDK or the browser, supplies the result.
            result = module.early_rated_result(p.read_state(unit, record, module))
            require(result is not None, 409, "NOT_SUPPORTED")
            result_json = p.checked_json(result)
            preview = module.project_result(p.JSON_OBJECT.validate_json(result_json, strict=True))
            p.checked_json(preview, max_nodes=512, max_text=8192)
            record["vote"] = early_rated.proposal(record, now, proof.scope_id, result_json, preview)
            record["early_rated_next_ms"] = now + early_rated.VOTE_MS
            return
        vote = record.get("vote")
        require(
            early_rated.current(record, vote, now, proof.scope_id, revision=record["revision"] - 1),
            409,
            "VOTE_UNAVAILABLE",
        )
        require(actor.uid in vote["eligible"], 403, "ACCESS_DENIED")
        if action == "early_rated_decline":
            record["vote"] = None
            return
        require(actor.uid not in vote["accepted"], 409, "ALREADY_VOTED")
        elect = getattr(module, "early_rated_accept", None)
        if callable(elect):
            voter = next(s for s in voters if s["uid"] == actor.uid)
            result = elect(
                p.JSON_OBJECT.validate_json(vote["result_json"], strict=True),
                voter["seat_id"],
                tuple(s["seat_id"] for s in record["seats"]),
                command.early_rated_choices,
            )
            vote["result_json"] = p.checked_json(result)
            vote["preview"] = module.project_result(result)
            p.checked_json(vote["preview"], max_nodes=512, max_text=8192)
        else:
            require(command.early_rated_choices is None, 400, "INVALID_REQUEST")
        if early_rated.accept(record, vote, actor.uid):
            self._complete(
                unit,
                record,
                idx,
                p.JSON_OBJECT.validate_json(vote["result_json"], strict=True),
                now,
                module,
                early=True,
            )

    def lifecycle(self, actor, slug, command: SessionIntent, proof: MeetingProof):
        proof.require_activity(actor.uid, command.activity_id)
        now, seed = self.now(), token_hex(32)

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            connection = self._present(room, actor, proof)
            record = p.activity(unit, room["id"], command.activity_id)
            module = self._module(unit, room, actor.uid, record)
            organizer = self._organizer(room, record, actor.uid)
            seat = self._controller(record, actor.uid)
            action, phase = command.action, record["lifecycle"]
            require(
                record.get("realtime_marker") is None or phase not in p.PLAYING,
                409,
                "REALTIME_RUNTIME_REQUIRED",
            )
            if proof.scope_id and record["module"]["module_id"] == "preferans":
                require(
                    action not in {"pause_propose", "pause_accept", "pause_decline"},
                    409,
                    "NOT_SUPPORTED",
                )
            player_actions = {
                "ready",
                "unready",
                "pause_propose",
                "pause_accept",
                "pause_decline",
                "abandon_accept",
                "abandon_decline",
                "early_rated_accept",
                "early_rated_decline",
                "takeover",
                "review_confirm",
            }
            if action in player_actions:
                require(seat is not None)
            elif action in {"replacement_accept", "replacement_decline"}:
                vote = record.get("vote") or {}
                prior = p.receipt(record, actor.uid, command)
                if prior:
                    return prior
                require(vote.get("kind") == "replacement" and actor.uid in vote.get("eligible", []))
            elif action == "transfer_accept" or action in DEPUTY_ACTIONS:
                require(can(room, actor.uid, "organizer"))
            else:
                require(organizer)
            old = p.receipt(record, actor.uid, command)
            if old:
                return old
            require(record["revision"] == command.expected_revision, 409, "STALE_VERSION")
            idx = p.index(unit, room["id"])
            if phase in p.PLAYING and action not in DEPUTY_ACTIONS | {
                "transfer_propose",
                "transfer_accept",
                "early_discard",
            }:
                self._require_continuity(room, record, proof, unit)
                if action in player_actions and action != "takeover":
                    p.check_lock(unit, record, seat)
                    require(seat["connection"] == connection, 409, "CONTROLLER_STALE")
            record["revision"] += 1
            ctx = CommandContext(Viewer("spectator", spectator_mode="social_only"), now, seed)
            # A successful unrelated lifecycle mutation atomically invalidates this vote.
            if (
                action not in early_rated.ACTIONS
                and (record.get("vote") or {}).get("kind") == "early_rated"
            ):
                record["vote"] = None
            if action in early_rated.ACTIONS:
                self._early_rated_action(unit, record, module, idx, proof, actor, command, now)
            elif action in DEPUTY_ACTIONS:
                self._deputy_action(unit, room, record, module, proof, actor, command, now)
            elif action == "configure":
                require(phase in {"configuring", "ready"}, 409, "INVALID_ACTIVITY_PHASE")
                require(
                    command.roster.module == ModuleRef.model_validate(record["module"]),
                    409,
                    "MODULE_VERSION_UNAVAILABLE",
                )
                _, config, seats, master = self._roster(unit, room, actor, command.roster)
                self._check_organizer_controller(module, record["organizer"], seats, master)
                record.update(
                    config_json=p.checked_json(config),
                    seats=seats,
                    game_master=master,
                    spectator_mode=command.roster.spectator_mode,
                    lifecycle="configuring",
                    vote=None,
                )
            elif action in {"ready", "unready"}:
                require(phase in {"configuring", "ready", "paused"}, 409, "INVALID_ACTIVITY_PHASE")
                seat.update(
                    ready=action == "ready", connection=connection if action == "ready" else None
                )
                if (
                    action == "ready"
                    and phase != "paused"
                    and getattr(module, "requires_explicit_ready", False)
                ):
                    from .rule_acknowledgments import remember

                    remember(unit, actor.uid, record)
                if phase != "paused":
                    record["lifecycle"] = (
                        "ready" if all(s["ready"] for s in p.controllers(record)) else "configuring"
                    )
            elif action == "start":
                require(module.manifest().kind != "realtime", 409, "REALTIME_RUNTIME_REQUIRED")
                require(
                    self._access(
                        unit, room, actor.uid, ModuleRef.model_validate(record["module"])
                    ).allows_new(),
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
                require(
                    phase == "ready" and idx["active"] == record["id"], 409, "PLAYERS_NOT_READY"
                )
                if record["module"]["module_id"] == "domino":
                    record["previous_company_losers"] = domino_trophy.previous(unit, record, idx)
                self._activate(unit, room, record, proof, idx)
                state = module.create_state(
                    p.JSON_OBJECT.validate_json(record["config_json"], strict=True),
                    tuple(s["seat_id"] for s in record["seats"]),
                    seed,
                )
                record["lifecycle"] = "running"
                self._transition(unit, record, module, module.start(state, ctx), idx, now)
            elif action == "resume":
                require(phase == "paused", 409, "INVALID_ACTIVITY_PHASE")
                require(
                    not record["vote"] or record["vote"]["expires_ms"] <= now, 409, "VOTE_PENDING"
                )
                record["vote"] = None
                self._activate(unit, room, record, proof, idx)
                state = p.read_state(unit, record, module)
                remaining = record["remaining_ms"]
                previous = record["previous_phase"]
                technical = record["pause_reason"] != "voluntary"
                caps = module.manifest().capabilities
                require(caps.resume or (technical and caps.reconnect), 409, "NOT_SUPPORTED")
                record.update(lifecycle=previous, previous_phase=None, pause_reason=None)
                if not technical:
                    self._transition(
                        unit,
                        record,
                        module,
                        module.resume(state, ctx),
                        idx,
                        now,
                        allow_result=False,
                    )
                elif callable(getattr(module, "resume_from_checkpoint", None)):
                    # Opt-in: technical pause preserved the last committed snapshot and budget.
                    # Legacy modules still resume without a state write. This hook is internal
                    # and runs inside the same activation transaction, after authorization.
                    transition = module.resume_from_checkpoint(
                        state,
                        CommandContext(ctx.viewer, now, seed, remaining),
                    )
                    require(
                        isinstance(transition, Transition)
                        and transition.remaining_ms == remaining
                        and transition.result is None
                        and not transition.events
                        and not transition.notebook_pages
                        and transition.retired_seats is None,
                        503,
                        "INVALID_MODULE_TRANSITION",
                    )
                    self._transition(unit, record, module, transition, idx, now, allow_result=False)
                record["remaining_ms"] = remaining
                record["deadline_ms"] = None if remaining is None else now + remaining
            elif action == "takeover":
                require(
                    phase in p.PLAYING and module.manifest().capabilities.reconnect,
                    409,
                    "NOT_SUPPORTED",
                )
                p.check_lock(unit, record, seat)
                seat.update(connection=connection, generation=seat["generation"] + 1)
                unit.set(p.lock_key(actor.uid), p.lock_value(record, seat))
            elif action == "early_discard":
                # Only the current activity organizer may discard. Room-owner override
                # for other management operations is not authority to discard a game.
                require(proof.scope_id and record["organizer"] == actor.uid, 403, "ACCESS_DENIED")
                require(phase in p.PLAYING | {"paused"}, 409, "INVALID_ACTIVITY_PHASE")
                require(not record.get("result_available"), 409, "RESULT_ALREADY_EXISTS")
                # A discarded game must not consume a user-history slot or hide
                # older completed parties. Preserve the direct terminal receipt
                # and the current child binding independently of the history index.
                if record["id"] in idx["ids"]:
                    idx["ids"].remove(record["id"])
                self._finish_slot(unit, record, idx, True)
                # The existing Store port supports set, not delete. Atomically
                # replace the current state with a content-free tombstone, without
                # a new collection or a scan of historical notebook pages.
                if record["state_revision"] is not None:
                    unit.set(
                        "activity_state_" + record["id"],
                        {
                            "revision": record["revision"],
                            "discarded": True,
                        },
                    )
                for controller in p.controllers(record):
                    controller.update(
                        ready=False, connection=None, generation=controller["generation"] + 1
                    )
                record.update(
                    lifecycle="abandoned",
                    discarded=True,
                    result_available=False,
                    state_revision=None,
                    pending_result=None,
                    vote=None,
                    transfer=None,
                    events=[],
                    review=[],
                    deadline_ms=None,
                    remaining_ms=None,
                    previous_phase=None,
                    pause_reason=None,
                )
            elif action in {"pause_propose", "abandon_propose"}:
                kind = action.split("_")[0]
                require(
                    phase
                    in (
                        p.PLAYING
                        if kind == "pause"
                        else p.PLAYING | {"paused", "configuring", "ready"}
                    ),
                    409,
                    "INVALID_ACTIVITY_PHASE",
                )
                if kind == "pause":
                    require(module.manifest().capabilities.pause, 409, "NOT_SUPPORTED")
                if kind == "pause" and len(p.controllers(record)) == 1:
                    self._pause(unit, record, module, idx, now, seed, "voluntary", False)
                elif kind == "abandon" and (
                    phase in {"configuring", "ready"} or (len(p.controllers(record)) == 1 and seat)
                ):
                    self._finish_slot(unit, record, idx, True)
                    record.update(lifecycle="abandoned", vote=None, deadline_ms=None)
                else:
                    existing = record["vote"]
                    require(not existing or existing["expires_ms"] <= now, 409, "VOTE_PENDING")
                    record["vote"] = {
                        "kind": kind,
                        "eligible": [s["uid"] for s in p.controllers(record)],
                        "accepted": [actor.uid] if seat else [],
                        "expires_ms": now + VOTE_MS,
                    }
            elif action in {"pause_accept", "pause_decline", "abandon_accept", "abandon_decline"}:
                kind, answer = action.split("_")
                vote = record["vote"]
                require(
                    vote
                    and vote["kind"] == kind
                    and vote["expires_ms"] > now
                    and actor.uid in vote["eligible"],
                    409,
                    "VOTE_UNAVAILABLE",
                )
                if answer == "decline":
                    record["vote"] = None
                else:
                    require(actor.uid not in vote["accepted"], 409, "ALREADY_VOTED")
                    vote["accepted"].append(actor.uid)
                    if set(vote["accepted"]) == set(vote["eligible"]):
                        if kind == "pause":
                            self._pause(unit, record, module, idx, now, seed, "voluntary", False)
                        else:
                            self._finish_slot(unit, record, idx, True)
                            record.update(lifecycle="abandoned", vote=None, deadline_ms=None)
            elif action == "replacement_propose":
                require(module.manifest().capabilities.replace_controller, 409, "NOT_SUPPORTED")
                target = next(
                    (
                        uid
                        for uid in room["members"]
                        if member(room, uid) and p.public_id(uid) == command.target
                    ),
                    None,
                )
                require(
                    not record["vote"] or record["vote"]["expires_ms"] <= now, 409, "VOTE_PENDING"
                )
                plan = self._replacement_plan(
                    unit, room, record, module, proof, command.seat_id, target
                )
                handoff_ctx = CommandContext(ctx.viewer, now, seed, record["remaining_ms"])
                require(
                    module.can_replace(
                        p.read_state(unit, record, module), plan.seat_id, handoff_ctx
                    ),
                    409,
                    "NOT_SUPPORTED",
                )
                record["vote"] = {
                    "kind": "replacement",
                    **plan.vote_fields(),
                    "accepted": [],
                    "expires_ms": now + VOTE_MS,
                }
            elif action in {"replacement_accept", "replacement_decline"}:
                vote = record["vote"]
                require(
                    phase == "paused"
                    and record["previous_phase"] == "running"
                    and vote["expires_ms"] > now,
                    409,
                    "VOTE_UNAVAILABLE",
                )
                if action == "replacement_decline":
                    record["vote"] = None
                else:
                    require(actor.uid not in vote["accepted"], 409, "ALREADY_VOTED")
                    vote["accepted"].append(actor.uid)
                    if set(vote["accepted"]) == set(vote["eligible"]):
                        self._replace(unit, room, record, module, idx, proof, ctx, vote)
            elif action == "review_confirm":
                require(
                    phase == "final_review" and record["pending_result"] is not None,
                    409,
                    "INVALID_ACTIVITY_PHASE",
                )
                p.check_lock(unit, record, seat)
                require(seat["connection"] == connection, 409, "CONTROLLER_STALE")
                require(actor.uid not in record["review"], 409, "ALREADY_VOTED")
                record["review"].append(actor.uid)
                if set(record["review"]) == {s["uid"] for s in p.controllers(record)}:
                    self._complete(
                        unit,
                        record,
                        idx,
                        p.JSON_OBJECT.validate_json(record["pending_result"], strict=True),
                        now,
                        module,
                    )
            elif action == "transfer_propose":
                require(phase not in p.TERMINAL, 409, "INVALID_ACTIVITY_PHASE")
                target = next(
                    (
                        uid
                        for uid in room["members"]
                        if p.public_id(uid) == command.target and can(room, uid, "organizer")
                    ),
                    None,
                )
                require(
                    target and target != record["organizer"] and proof.live(target),
                    422,
                    "INVALID_ROSTER",
                )
                if self._requires_organizer_controller(module):
                    require(self._controller(record, target) is not None, 422, "INVALID_ROSTER")
                record["transfer"] = {"target": target, "expires_ms": now + VOTE_MS}
            elif action == "transfer_accept":
                transfer = record["transfer"]
                require(
                    phase not in p.TERMINAL
                    and transfer
                    and transfer["target"] == actor.uid
                    and transfer["expires_ms"] > now,
                    409,
                    "TRANSFER_UNAVAILABLE",
                )
                if self._requires_organizer_controller(module):
                    require(self._controller(record, actor.uid) is not None, 422, "INVALID_ROSTER")
                self._change_organizer(unit, record, actor.uid)
            elif action == "archive":
                require(phase in {"completed", "abandoned"}, 409, "INVALID_ACTIVITY_PHASE")
                record["lifecycle"] = "archived"
            else:
                require(False, 422, "INVALID_REQUEST")
            response = p.record_receipt(record, actor.uid, command)
            p.save_activity(unit, record)
            return response

        return self.store.run(execute)

    def _replacement_plan(self, unit, room, record, module, proof, seat_id, target):
        require(can(room, record["organizer"], "organizer"), 409, "ORGANIZER_REQUIRED")
        try:
            plan = controller_handoff.plan(
                record,
                p.controllers(record),
                seat_id,
                target,
                proof.live,
                allow_absent=getattr(module, "allows_absent_controller_replacement", False),
            )
            controller_handoff.verify_scope(
                plan,
                child_rooms.by_session(unit, room["id"], record["id"]),
                scope_id=proof.scope_id,
                scope_activity=proof.scope_activity,
                scope_members=proof.scope_members,
                activity_id=record["id"],
                public_id=p.public_id,
            )
        except controller_handoff.HandoffError as exc:
            raise RoomError(exc.status, exc.code) from exc
        ref = ModuleRef.model_validate(record["module"])
        # Absence is not licence or membership revocation. Do not treat a
        # revoked controller as an ordinary voluntarily replaceable seat.
        for uid in dict.fromkeys((*plan.eligible, plan.outgoing)):
            self._access(unit, room, uid, ref)
        return plan

    def _replace(self, unit, room, record, module, idx, proof, ctx, vote):
        require(module.manifest().capabilities.replace_controller, 409, "NOT_SUPPORTED")
        plan = self._replacement_plan(
            unit, room, record, module, proof, vote["seat_id"], vote["target"]
        )
        try:
            plan.verify_vote(vote)
        except controller_handoff.HandoffError as exc:
            raise RoomError(exc.status, exc.code) from exc
        seat = next(s for s in record["seats"] if s["seat_id"] == plan.seat_id)
        state = p.read_state(unit, record, module)
        remaining = record["remaining_ms"]
        ctx = CommandContext(ctx.viewer, ctx.now_ms, ctx.seed, remaining)
        require(module.can_replace(state, seat["seat_id"], ctx), 409, "NOT_SUPPORTED")
        transition = module.replace_controller(state, seat["seat_id"], ctx)
        require(
            isinstance(transition, Transition)
            and transition.result is None
            and not transition.review_required
            and not transition.round_completed
            and not transition.notebook_pages
            and (
                transition.retired_seats is None
                or set(transition.retired_seats) == set(record.get("retired_seats", []))
            )
            and (transition.remaining_ms is None or transition.remaining_ms == remaining),
            503,
            "INVALID_MODULE_TRANSITION",
        )
        # The reviewed module must rotate/remove predecessor-private data at the safe boundary.
        self._transition(unit, record, module, transition, idx, ctx.now_ms, allow_result=False)
        record.setdefault("occupancy", []).append(
            {
                "seat_id": seat["seat_id"],
                "outgoing": plan.outgoing,
                "incoming": plan.incoming,
                "revision": record["revision"],
            }
        )
        seat["uid"] = plan.incoming
        for controller in p.controllers(record):
            controller.update(ready=False, connection=None, generation=controller["generation"] + 1)
        record.update(
            eligibility="mixed", vote=None, transfer=None, deadline_ms=None, remaining_ms=remaining
        )

    def command(self, actor, slug, command: ActivityCommand, proof: MeetingProof):
        proof.require_activity(actor.uid, command.activity_id)
        now, seed = self.now(), token_hex(32)

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            connection = self._present(room, actor, proof)
            record = p.activity(unit, room["id"], command.activity_id)
            module = self._module(unit, room, actor.uid, record)
            seat = self._controller(record, actor.uid)
            master = self._master(record, actor.uid)
            require(
                not master or module.manifest().roles.game_master in {"optional", "required"},
                403,
                "ACCESS_DENIED",
            )
            require(
                seat and command.module == ModuleRef.model_validate(record["module"]),
                403,
                "ACCESS_DENIED",
            )
            # A previous controller must not retrieve a receipt after takeover.
            require(
                seat["generation"] == command.controller_generation
                and seat["connection"] == connection,
                409,
                "CONTROLLER_STALE",
            )
            attribute_game(unit, record["module"]["module_id"], "command")
            old = p.receipt(record, actor.uid, command)
            if old:
                return old
            require(record["revision"] == command.expected_revision, 409, "STALE_VERSION")
            require(record["lifecycle"] == "running", 409, "INVALID_ACTIVITY_PHASE")
            self._require_continuity(room, record, proof, unit)
            idx = p.index(unit, room["id"])
            require(idx["active"] == record["id"], 409, "ACTIVITY_SLOT_OCCUPIED")
            p.check_lock(unit, record, seat)
            state = p.read_state(unit, record, module)
            remaining = (
                None if record["deadline_ms"] is None else max(0, record["deadline_ms"] - now)
            )
            viewer = Viewer(
                "game_master" if master else "player",
                None if master else seat["seat_id"],
                organizer=self._organizer(room, record, actor.uid),
                remaining_ms=remaining,
            )
            require(command.action in module.legal_actions(state, viewer), 422, "ILLEGAL_ACTION")
            require(
                record["deadline_ms"] is None or now < record["deadline_ms"],
                409,
                "DEADLINE_EXPIRED",
            )
            record["revision"] += 1
            # A move invalidates an outstanding vote tied to the previous position.
            record["vote"] = None
            archived_entry = notebook_archive.reference(
                unit, record, module, command.action, command.payload
            )
            transition = module.apply_command(
                state,
                command.action,
                command.payload,
                CommandContext(viewer, now, seed, remaining, archived_entry),
            )
            self._transition(unit, record, module, transition, idx, now)
            response = p.record_receipt(record, actor.uid, command)
            p.save_activity(unit, record)
            return response

        return self.store.run(execute)

    def reconcile(self, actor, slug, proof: MeetingProof, *, _unit=None, _timing=None):
        """Lazy technical recovery on a fresh server presence snapshot; never client-controlled."""
        now, seed = _timing if _timing is not None else (self.now(), token_hex(32))

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            idx = p.index(unit, room["id"])
            if idx["active"] is None:
                return None
            record = p.activity(unit, room["id"], idx["active"])
            if record["lifecycle"] not in p.PLAYING:
                return None
            reason = None
            realtime = record.get("realtime_marker") is not None
            if record["process_id"] != self.process_id or record["meeting_id"] != proof.meeting_id:
                reason = "restart"
            elif (
                proof.scope_members is not None
                and proof.scope_id
                and proof.scope_activity != record["id"]
            ):
                return None
            elif not can(room, record["organizer"], "organizer") or (
                not realtime and not proof.live(record["organizer"])
            ):
                reason = "organizer_unavailable"
            elif any(
                not member(room, seat["uid"]) or (not realtime and not proof.live(seat["uid"]))
                for seat in p.controllers(record)
            ):
                reason = "participant_unavailable"
            elif any(
                not self.access_for(
                    unit, room, seat["uid"], ModuleRef.model_validate(record["module"])
                ).permits()
                for seat in p.controllers(record)
            ):
                reason = "entitlement_revoked"
            if reason is None:
                return None
            # Technical pause requires no module decoding and works even if the module is absent.
            record["revision"] += 1
            self._pause(unit, record, None, idx, now, seed, reason, True)
            p.save_activity(unit, record)
            return record["id"]

        return execute(_unit) if _unit is not None else self.store.run(execute)

    def view(
        self,
        actor,
        slug,
        activity_id,
        proof: MeetingProof,
        *,
        live_packet=False,
        notebook_offset=None,
        notebook_revision=None,
        table_rankings=False,
        _projection_unit=None,
        _state_reader=None,
    ):
        if _projection_unit is not None or _state_reader is not None:
            require(
                live_packet
                and notebook_offset is None
                and not table_rankings
                and _projection_unit is not None
                and _state_reader is not None,
                409,
                "ACTIVITY_NOT_FOUND",
            )
        proof.require_activity(actor.uid, activity_id)
        now = self.now()

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            connection = self._present(room, actor, proof)
            record = p.activity(unit, room["id"], activity_id)
            ref = ModuleRef.model_validate(record["module"])
            access = self._access(unit, room, actor.uid, ref)
            module = self.registry.resolve_saved(ref)
            seat = self._seat(record, actor.uid)
            master = self._master(record, actor.uid)
            controller = seat or master
            role = "player" if seat else "game_master" if master else "spectator"
            mode = record["spectator_mode"]
            privileged_master = bool(
                master and module.manifest().roles.game_master in {"optional", "required"}
            )
            remaining = record.get("remaining_ms")
            if record["deadline_ms"] is not None:
                remaining = max(0, record["deadline_ms"] - now)
            viewer = Viewer(
                role,
                seat["seat_id"] if seat else None,
                mode,
                organizer=bool(
                    (seat or (privileged_master and self._requires_organizer_controller(module)))
                    and self._organizer(room, record, actor.uid)
                ),
                remaining_ms=remaining,
            )
            if master and not privileged_master:
                viewer = Viewer("spectator", spectator_mode=mode or "social_only")
            content, actions = {}, []
            if record["lifecycle"] in p.PLAYING:
                self._require_continuity(room, record, proof, unit)
            if record.get("discarded"):
                require(not table_rankings and notebook_offset is None, 404, "ACTIVITY_NOT_FOUND")
            if table_rankings:
                child = child_rooms.by_session(unit, room["id"], activity_id)
                require(
                    not live_packet
                    and notebook_offset is None
                    and seat
                    and proof.scope_members is not None
                    and child
                    and child["id"] == proof.scope_id
                    and all(
                        member(room, s["uid"]) and p.public_id(s["uid"]) in child["grants"]
                        for s in record["seats"]
                    )
                    and record["module"]["module_id"] == "preferans",
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
                content = {"table_rankings": read_table_rankings(unit, record, module)}
            elif notebook_offset is not None:
                # Optional module read capability, not a game command or a second ACL.
                child = child_rooms.by_session(unit, room["id"], activity_id)
                reader = getattr(module, "project_notebook_page", None)
                # A retired historical seat is not a controller. Only an explicit
                # read-only module hook may expose its notebook, under the same ACL.
                historical = self._historical_seat(record, actor.uid)
                retired_reader = getattr(module, "project_retired_notebook_page", None)
                retired_history = bool(
                    historical
                    and historical["seat_id"] in record.get("retired_seats", [])
                    and callable(retired_reader)
                )
                subject = viewer
                if retired_history:
                    reader = retired_reader
                    subject = historical["seat_id"]
                require(
                    not live_packet
                    and (
                        seat
                        or retired_history
                        or (privileged_master and self._requires_organizer_controller(module))
                    )
                    and proof.scope_members is not None
                    and child
                    and child["id"] == proof.scope_id
                    and p.public_id(actor.uid) in child["grants"]
                    and record["state_revision"] is not None
                    and callable(reader),
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
                require(record["revision"] == notebook_revision, 409, "STALE_VERSION")
                state = p.read_state(unit, record, module)
                if getattr(module, "notebook_archive_page_size", None) is not None:
                    page = reader(
                        state,
                        subject,
                        notebook_offset,
                        read_archived=lambda offset, count: notebook_archive.read_rows(
                            unit, record, module, offset, count
                        ),
                    )
                else:
                    page = reader(state, subject, notebook_offset)
                content = {"notebook_page": page}
            elif (
                not live_packet
                and record["lifecycle"] in {"configuring", "ready"}
                and controller
                and getattr(module, "requires_explicit_ready", False)
            ):
                from .rule_acknowledgments import status

                content = {"rules_confirmation": status(unit, actor.uid, record)}
            elif record["state_revision"] is not None and (
                seat or privileged_master or mode in {"public_summary", "public_board"}
            ):
                early_projection = getattr(module, "project_early_rated", None)
                if (
                    record["lifecycle"] in {"completed", "archived"}
                    and record.get("early_rated_completed")
                    and callable(early_projection)
                ):
                    # Replace, rather than augment, the unfinished private hand projection.
                    saved = unit.get("activity_result_" + record["id"])
                    require(
                        saved and saved.get("completion_mode") == "early_rated",
                        409,
                        "ACTIVITY_STATE_UNAVAILABLE",
                    )
                    content = early_projection(
                        p.JSON_OBJECT.validate_json(saved["result_json"], strict=True), viewer
                    )
                else:
                    state = (
                        _state_reader(unit, record, module)
                        if _state_reader is not None
                        else p.read_state(unit, record, module)
                    )
                    content = module.project(state, viewer)
                    if seat and ref.module_id == "domino" and content:
                        content["previous_company_losers"] = record.get(
                            "previous_company_losers", []
                        )
                    if (
                        (seat or privileged_master)
                        and controller["connection"] == connection
                        and record["lifecycle"] == "running"
                    ):
                        p.check_lock(unit, record, controller)
                        actions = [
                            ActionDescriptor(action=a) for a in module.legal_actions(state, viewer)
                        ]
            projected = AuthorizedView(
                activity_id=activity_id,
                module=ModuleRef.model_validate(record["module"]),
                revision=record["revision"],
                lifecycle=record["lifecycle"],
                role=role,
                viewer_seat_id=seat["seat_id"] if seat else None,
                controller_generation=controller["generation"] if controller else None,
                seats=[
                    PublicSeat(
                        seat_id=s["seat_id"],
                        order=i,
                        participant_id=p.public_id(s["uid"]),
                        controller="human",
                    )
                    for i, s in enumerate(record["seats"])
                ],
                actions=actions,
                view=content,
            )
            if not live_packet:
                return projected
            # A saved grant is distinct from presence and must still exist.
            child = child_rooms.by_session(unit, room["id"], activity_id)
            require(
                child
                and child["id"] == proof.scope_id
                and p.public_id(actor.uid) in child["grants"],
                404,
                "ACTIVITY_NOT_FOUND",
            )
            events = (
                committed_events(
                    activity_id,
                    [row for row in record["events"] if row["revision"] == record["revision"]],
                )
                if content
                else ()
            )
            return {
                "session": self._summary(room, actor, record, proof).model_dump(mode="json"),
                "view": projected.model_dump(mode="json"),
                "events": [event.model_dump(mode="json") for event in events],
                "presentations": [
                    item.model_dump(mode="json")
                    for item in self.registry.presentations(ref, access)
                ],
            }

        return read(_projection_unit) if _projection_unit is not None else self.store.run(read)

    def live_views(self, requests, state_cache):
        """One fresh transaction for a batch; authorization remains per recipient."""
        if not requests or len(requests) > 20:
            raise ValueError("Invalid projection batch")

        def read(unit):
            session = state_cache.session()
            results = []
            for actor, slug, activity_id, proof in requests:
                try:
                    result = self.view(
                        actor,
                        slug,
                        activity_id,
                        proof,
                        live_packet=True,
                        _projection_unit=unit,
                        _state_reader=session.read,
                    )
                except RoomError as error:
                    # Return plain data across the Store boundary (MemoryStore deepcopies).
                    results.append(("room_error", (error.status, error.code)))
                except ActivityError as error:
                    results.append(("activity_error", error.code))
                else:
                    results.append(("ok", result))
            # Attribute one homogeneous, fully authorized batch once, not per recipient.
            # Partial failures and mixed modules remain only in the existing global metrics.
            if all(kind == "ok" for kind, _ in results):
                games = {value["view"]["module"]["module_id"] for _, value in results}
                if len(games) == 1:
                    attribute_game(unit, next(iter(games)), "projection")
            return results, session.staged

        try:
            results, staged = self.store.run(read)
        except Exception:
            state_cache.clear()
            raise
        state_cache.publish(staged)
        for (_, _, activity_id, proof), (kind, value) in zip(requests, results, strict=True):
            if kind == "ok" and value["view"]["lifecycle"] in p.TERMINAL:
                state_cache.retire(proof.room_id, activity_id)
        return [
            RoomError(*value)
            if kind == "room_error"
            else ActivityError(value)
            if kind == "activity_error"
            else value
            for kind, value in results
        ]

    def _require_history_grant(self, unit, room, record, uid):
        child = child_rooms.by_session(unit, room["id"], record["id"])
        require(
            self._organizer(room, record, uid)
            or (
                p.public_id(uid) in child["grants"]
                if child is not None
                else (
                    self._historical_seat(record, uid) is not None
                    or self._master(record, uid) is not None
                )
            ),
            404,
            "ACTIVITY_NOT_FOUND",
        )

    def result_view(self, actor, slug, activity_id, proof):
        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            record = p.activity(unit, room["id"], activity_id)
            ref = ModuleRef.model_validate(record["module"])
            self._access(unit, room, actor.uid, ref)
            if proof.scope_members is not None:
                self._require_history_grant(unit, room, record, actor.uid)
            saved = unit.get("activity_result_" + activity_id)
            require(record.get("result_available") and saved, 404, "ACTIVITY_NOT_FOUND")
            content = {}
            try:
                module = self.registry.resolve_saved(ref)
            except ActivityError:
                module = None
            if callable(getattr(module, "project_result", None)) and (
                self._historical_seat(record, actor.uid)
                or self._master(record, actor.uid)
                or record["spectator_mode"] in {"public_summary", "public_board"}
            ):
                project = module.project_result
                if (
                    not self._historical_seat(record, actor.uid)
                    and record["spectator_mode"] != "public_board"
                ):
                    project = getattr(module, "project_result_summary", project)
                content = project(p.JSON_OBJECT.validate_json(saved["result_json"], strict=True))
                p.checked_json(content, max_nodes=512, max_text=8192)
            return {
                "activity_id": activity_id,
                "module": saved["module"],
                "revision": saved["revision"],
                "completed_ms": saved["completed_ms"],
                "eligibility": saved["eligibility"],
                **(
                    {"completion_mode": "early_rated"}
                    if saved.get("completion_mode") == "early_rated"
                    else {}
                ),
                **({"history_scoped": True} if proof.scope_members is not None else {}),
                "result": content,
            }

        return self.store.run(read)

    def presentation_options(self, actor, slug, activity_id, proof):
        proof.require_activity(actor.uid, activity_id)

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            record = p.activity(unit, room["id"], activity_id)
            ref = ModuleRef.model_validate(record["module"])
            access = self._access(unit, room, actor.uid, ref)
            return {
                "activity_id": activity_id,
                "presentations": [
                    item.model_dump() for item in self.registry.presentations(ref, access)
                ],
            }

        return self.store.run(read)

    def _public_game_context(self, unit, room, uid, meeting_id, present):
        """Read within the caller's UoW; no provider access or player projection."""
        idx = p.index(unit, room["id"])
        if not idx["active"]:
            return None
        record = p.activity(unit, room["id"], idx["active"])
        if record["lifecycle"] not in p.PLAYING or record.get("realtime_marker") is not None:
            return None
        require(
            record["process_id"] == self.process_id and record["meeting_id"] == meeting_id,
            409,
            "ACTIVITY_RECOVERY_REQUIRED",
        )
        ref = ModuleRef.model_validate(record["module"])
        access = self._access(unit, room, uid, ref)
        require(
            can(room, record["organizer"], "organizer")
            and record["organizer"] in present
            and all(
                member(room, seat["uid"]) and seat["uid"] in present
                for seat in p.controllers(record)
            ),
            409,
            "ACTIVITY_RECOVERY_REQUIRED",
        )
        for seat in p.controllers(record):
            self._access(unit, room, seat["uid"], ref)
        module = self.registry.resolve_saved(ref)
        config = p.JSON_OBJECT.validate_json(record["config_json"], strict=True)
        rules = self.registry.verified_rules(
            ref, access, config, tuple(s["seat_id"] for s in record["seats"])
        )
        summary = {}
        if (
            record["spectator_mode"] == "public_summary"
            and "public_summary" in module.manifest().spectator_modes
        ):
            summary = module.project(
                p.read_state(unit, record, module),
                Viewer("spectator", spectator_mode="public_summary"),
            )
            p.checked_json(summary, max_nodes=256, max_text=1200, max_bytes=1600)
        return {
            "activity_id": record["id"],
            "module": ref.model_dump(),
            "revision": record["revision"],
            "phase": record["lifecycle"],
            "rules_source": rules.source_id,
            "rules": rules.text,
            "public_summary": summary,
        }

    def assistant_context_for_presence(self, unit, room, uid, presence):
        """Injection port for AssistantService's existing authorized quota transaction."""
        self._epoch(unit)
        require(room["id"] == presence["room_id"], 409, "RETRY_REALTIME")
        present = set(presence.get("present_uids", (person[0] for person in presence["people"])))
        require(uid in present, 409, "JOIN_MEETING_REQUIRED")
        return self._public_game_context(unit, room, uid, presence["meeting_id"], present)

    def assistant_context(self, actor, slug, proof: MeetingProof):
        """Read-only public rule context, not a player projection or raw state."""

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            return self._public_game_context(
                unit,
                room,
                actor.uid,
                proof.meeting_id,
                {uid for uid, connections in proof.connections if connections},
            )

        return self.store.run(read)

    def fence_room_change(self, unit, room):
        """Call inside the same Room Core transaction, after proposed ACL mutation.

        No hub/provider access. A revoked player cannot leave durable locks stranded
        when an active room is archived. Never call after a speculative client leave.
        """
        child_rooms.prune(
            unit, room["id"], {p.public_id(uid) for uid in room["members"] if member(room, uid)}
        )
        idx = p.index(unit, room["id"])
        if idx["active"] is None:
            return False
        record = p.activity(unit, room["id"], idx["active"])
        if record["lifecycle"] not in p.ACTIVE:
            return False
        if (
            room["status"] == "active"
            and can(room, record["organizer"], "organizer")
            and len(p.controllers(record)) <= room["capacity"]
            and all(member(room, seat["uid"]) for seat in p.controllers(record))
            and all(
                self.access_for(
                    unit, room, seat["uid"], ModuleRef.model_validate(record["module"])
                ).permits()
                for seat in p.controllers(record)
            )
        ):
            return False
        record["revision"] += 1
        if record["lifecycle"] in p.PLAYING:
            self._pause(unit, record, None, idx, 0, "", "room_policy_changed", True)
        else:
            self._finish_slot(unit, record, idx, True)
            record.update(
                lifecycle="abandoned", pause_reason="room_policy_changed", vote=None, transfer=None
            )
        p.save_activity(unit, record)
        return True

    def interrupt_meeting(self, room_id, meeting_id, live_uids):
        """Internal server-only technical pause on a proven meeting departure.

        An old meeting/process event must not pause a newly activated session.
        No actor-controlled parameters reach this port via HTTP.
        """

        def execute(unit):
            self._epoch(unit)
            idx = p.index(unit, room_id)
            if idx["active"] is None:
                return False
            record = p.activity(unit, room_id, idx["active"])
            if (
                record["lifecycle"] not in p.PLAYING
                or record["process_id"] != self.process_id
                or record["meeting_id"] != meeting_id
            ):
                return False
            # Live transport departures are owned by the realtime grace timer.
            if record.get("realtime_marker") is not None:
                return False
            if record["organizer"] in live_uids and all(
                s["uid"] in live_uids for s in p.controllers(record)
            ):
                return False
            record["revision"] += 1
            self._pause(unit, record, None, idx, self.now(), "", "participant_unavailable", True)
            p.save_activity(unit, record)
            return True

        return self.store.run(execute)

    def resume_admitted_preferans(
        self, actor, slug, proof: MeetingProof, *, _unit=None, _timing=None
    ):
        """Server-only, called on existing scoped-presence changes, never polling.

        Admission to a saved child room is consent to continue that game. A
        unique live connection per controller is required to avoid tab takeover.
        The activation transaction still checks grants, roles and global locks.
        """
        if not proof.scope_activity or not proof.scope_id or proof.scope_members is None:
            return False
        if actor.uid not in proof.scope_members:
            return False
        now, seed = _timing if _timing is not None else (self.now(), token_hex(32))

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            idx = p.index(unit, room["id"])
            if idx["active"] is not None:
                return False
            if proof.scope_activity not in idx["unfinished"]:
                return False
            record = p.activity(unit, room["id"], proof.scope_activity)
            if record["lifecycle"] != "paused":
                return False
            module_id = record["module"]["module_id"]
            if module_id != "preferans" and not (
                module_id == "domino"
                and record["pause_reason"]
                in {"participant_unavailable", "organizer_unavailable", "restart"}
                and record["previous_phase"] == "running"
            ):
                return False
            if record.get("vote") or record.get("transfer"):
                return False
            child = child_rooms.by_session(unit, room["id"], record["id"])
            if not child or child["id"] != proof.scope_id:
                return False
            controllers = p.controllers(record)
            if module_id == "preferans" and len(controllers) != 3:
                return False
            if module_id == "domino" and not 1 <= len(controllers) <= 7:
                return False
            organizer = record["organizer"]
            required = {organizer, *(seat["uid"] for seat in controllers)}
            ref = ModuleRef.model_validate(record["module"])
            if not can(room, organizer, "organizer") or any(
                not member(room, uid)
                or not proof.live(uid)
                or p.public_id(uid) not in child["grants"]
                or not self.access_for(unit, room, uid, ref).permits()
                for uid in required
            ):
                return False
            if any(len(proof.live(seat["uid"])) != 1 for seat in controllers):
                return False
            # Never steal a lock or interrupt a different game on implicit resume.
            for seat in controllers:
                lock = unit.get(p.lock_key(seat["uid"]))
                if lock and lock.get("activity_id") is not None:
                    return False
            module = self.registry.resolve_saved(ref)
            technical = record["pause_reason"] != "voluntary"
            caps = module.manifest().capabilities
            if not (caps.resume or (technical and caps.reconnect)):
                return False
            state = p.read_state(unit, record, module)
            for seat in controllers:
                seat.update(ready=True, connection=proof.live(seat["uid"])[0])
            self._activate(unit, room, record, proof, idx)
            remaining = record["remaining_ms"]
            record["revision"] += 1
            record.update(
                lifecycle=record["previous_phase"], previous_phase=None, pause_reason=None
            )
            if not technical:
                ctx = CommandContext(Viewer("spectator", spectator_mode="social_only"), now, seed)
                self._transition(
                    unit, record, module, module.resume(state, ctx), idx, now, allow_result=False
                )
            record["remaining_ms"] = remaining
            record["deadline_ms"] = None if remaining is None else now + remaining
            p.save_activity(unit, record)
            return True

        return execute(_unit) if _unit is not None else self.store.run(execute)

    def runtime_status(self, actor, slug, proof: MeetingProof, *, _unit=None):
        """Server-only metadata for bounded deadline scheduling, not a projection."""

        def read(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            idx = p.index(unit, room["id"])
            if idx["active"] is None:
                return None
            record = p.activity(unit, room["id"], idx["active"])
            return (
                record["id"],
                record["revision"],
                record["lifecycle"],
                record["deadline_ms"],
                record["organizer"],
            )

        return read(_unit) if _unit is not None else self.store.run(read)

    def finalize_deadline(
        self,
        actor,
        slug,
        proof: MeetingProof,
        activity_id,
        expected_revision,
        *,
        _unit=None,
        _timing=None,
    ):
        """Server-triggered deadline; no client command can set a deadline or clock.

        Composition must schedule this only on the actual active session. If a
        module has no deadline handler, recovery pauses conservatively instead.
        """
        now, seed = _timing if _timing is not None else (self.now(), token_hex(32))

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            record = p.activity(unit, room["id"], activity_id)
            module = self._module(unit, room, actor.uid, record)
            if record["revision"] != expected_revision or record["lifecycle"] != "running":
                return False
            self._require_continuity(room, record, proof, unit)
            if record["deadline_ms"] is None or record["deadline_ms"] > now:
                return False
            idx = p.index(unit, room["id"])
            require(idx["active"] == activity_id, 409, "ACTIVITY_SLOT_OCCUPIED")
            record["revision"] += 1
            if (record.get("vote") or {}).get("kind") == "early_rated":
                record["vote"] = None
            if callable(getattr(module, "on_deadline", None)):
                ctx = CommandContext(Viewer("spectator", spectator_mode="social_only"), now, seed)
                self._transition(
                    unit,
                    record,
                    module,
                    module.on_deadline(p.read_state(unit, record, module), ctx),
                    idx,
                    now,
                )
            else:
                self._pause(unit, record, None, idx, now, seed, "deadline_recovery", True)
            p.save_activity(unit, record)
            return True

        return execute(_unit) if _unit is not None else self.store.run(execute)

    def maintain_retained(self, actor, slug, proof):
        """Only terminal organizer succession; never reconcile or resume another game."""

        def execute(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            self._present(room, actor, proof)
            proof.require_activity(actor.uid, proof.scope_activity)
            record = p.activity(unit, room["id"], proof.scope_activity)
            if record["lifecycle"] != "completed" and not record.get("discarded"):
                return False
            return self._automatic_handoff(unit, room, proof)

        return self.store.run(execute)

    def _restore_orphaned_links(self, unit, room, actor, proof, confirm_presence):
        """Recover a dead transport, not a seat or another live browser tab.

        The authorized scope and persisted grants must agree. The old controller
        generation is retired atomically with its lock; no command is replayed.
        """
        if not proof.scope_id or not proof.scope_activity or not proof.live(actor.uid):
            return False
        record = p.activity(unit, room["id"], proof.scope_activity)
        if (
            record["lifecycle"] != "running"
            or record["process_id"] != self.process_id
            or record["meeting_id"] != proof.meeting_id
        ):
            return False
        candidates = []
        for seat in p.controllers(record):
            links = proof.live(seat["uid"])
            if seat["connection"] and seat["connection"] not in links and len(links) == 1:
                candidates.append((seat, links[0]))
        if not candidates:
            return False
        if p.index(unit, room["id"])["active"] != record["id"]:
            return False
        child = child_rooms.by_session(unit, room["id"], record["id"])
        if not child or child["id"] != proof.scope_id:
            return False
        if any(
            p.public_id(uid) not in child["grants"]
            for uid in {actor.uid, record["organizer"], *(s["uid"] for s in p.controllers(record))}
        ):
            return False
        self._require_continuity(room, record, proof, unit)
        ref = ModuleRef.model_validate(record["module"])
        if not self.registry.resolve_saved(ref).manifest().capabilities.reconnect:
            return False
        for seat, _ in candidates:
            p.check_lock(unit, record, seat)
        # Recheck the live roster immediately before buffering writes. Never
        # hold Hub.lock across storage I/O. A racing transport loss will be
        # reconciled on the next presence revision; old generations stay fenced.
        if not confirm_presence():
            return False
        for seat, link in candidates:
            seat.update(connection=link, generation=seat["generation"] + 1)
            unit.set(p.lock_key(seat["uid"]), p.lock_value(record, seat))
        record["revision"] += 1
        p.save_activity(unit, record)
        return True

    def maintain_activity(self, actor, slug, proof, *, spaces, confirm_presence=None):
        """Atomic maintenance on one buffered UoW; publish only after commit."""
        now = self.now()
        recover_timing, resume_timing, deadline_timing = ((now, token_hex(32)) for _ in range(3))

        def execute(unit):
            changed = False
            if spaces and proof.scope_activity and proof.live(actor.uid):
                room = self.rooms.authorized_room(unit, slug, actor)
                self._epoch(unit)
                self._present(room, actor, proof)
                changed = self._automatic_handoff(unit, room, proof)
            changed = (
                self.reconcile(actor, slug, proof, _unit=unit, _timing=recover_timing) is not None
            ) or changed
            if spaces and proof.scope_activity and proof.live(actor.uid) and confirm_presence:
                changed = (
                    self._restore_orphaned_links(unit, room, actor, proof, confirm_presence)
                    or changed
                )
            if spaces and self.resume_admitted_preferans(
                actor, slug, proof, _unit=unit, _timing=resume_timing
            ):
                changed = True
            state = self.runtime_status(actor, slug, proof, _unit=unit)
            if (
                state
                and state[2] == "running"
                and state[3] is not None
                and state[3] <= now
                and state[4] == actor.uid
            ):
                if self.finalize_deadline(
                    actor, slug, proof, state[0], state[1], _unit=unit, _timing=deadline_timing
                ):
                    changed = True
                state = self.runtime_status(actor, slug, proof, _unit=unit)
            return changed, state

        return self.store.run(execute)

    def authorize_response(self, actor, slug, result):
        """Fresh ACL and entitlement check before transport returns a view/receipt."""

        def check(unit):
            room = self.rooms.authorized_room(unit, slug, actor)
            self._epoch(unit)
            if isinstance(result, AuthorizedView):
                record = p.activity(unit, room["id"], result.activity_id)
                self._access(unit, room, actor.uid, result.module)
                require(record["revision"] == result.revision, 409, "STALE_VERSION")
                seat = self._seat(record, actor.uid)
                master = self._master(record, actor.uid)
                require(
                    result.role == ("player" if seat else "game_master" if master else "spectator"),
                    409,
                    "STALE_VERSION",
                )
                if master and result.view.get("organizer_controls") is True:
                    module = self.registry.resolve_saved(result.module)
                    if self._requires_organizer_controller(module):
                        require(self._organizer(room, record, actor.uid), 403, "ACCESS_DENIED")
                if "notebook_page" in result.view or "table_rankings" in result.view:
                    child = child_rooms.by_session(unit, room["id"], result.activity_id)
                    notebook_master = False
                    if master and "notebook_page" in result.view:
                        module = self.registry.resolve_saved(result.module)
                        notebook_master = self._requires_organizer_controller(
                            module
                        ) and module.manifest().roles.game_master in {"optional", "required"}
                    require(
                        (seat or notebook_master)
                        and child
                        and p.public_id(actor.uid) in child["grants"],
                        404,
                        "ACTIVITY_NOT_FOUND",
                    )
                    if "table_rankings" in result.view:
                        require(
                            all(
                                member(room, s["uid"]) and p.public_id(s["uid"]) in child["grants"]
                                for s in record["seats"]
                            ),
                            404,
                            "ACTIVITY_NOT_FOUND",
                        )
                if seat or master:
                    require(
                        (seat["seat_id"] if seat else None) == result.viewer_seat_id
                        and (seat or master)["generation"] == result.controller_generation,
                        409,
                        "CONTROLLER_STALE",
                    )
            elif isinstance(result, dict):
                for entry in result.get("room_directory", []):
                    ref = ModuleRef.model_validate(entry["module"])
                    access = self._access(unit, room, actor.uid, ref)
                    child = child_rooms.find(unit, room["id"], entry["id"])
                    if child is not None:
                        require(
                            p.public_id(actor.uid) in child["grants"]
                            and child_rooms.primary(child) == entry["module"]
                            and child["activity_id"] == entry["activity_id"],
                            404,
                            "ROOM_NOT_FOUND",
                        )
                    else:
                        require(entry["activity_id"] == entry["id"], 404, "ROOM_NOT_FOUND")
                        record = p.activity(unit, room["id"], entry["id"])
                        require(
                            actor.uid == record["organizer"] or self._controller(record, actor.uid),
                            404,
                            "ROOM_NOT_FOUND",
                        )
                    if not entry["activity_id"]:
                        require(access.allows_new(), 404, "ACTIVITY_NOT_FOUND")
                lobby = result.get("lobby")
                if isinstance(lobby, dict):
                    if any("skills" in row for row in lobby.get("people", [])):
                        require(can(room, actor.uid, "organizer"))
                    if lobby.get("configuration"):
                        ref = ModuleRef.model_validate(lobby["configuration"]["module"])
                        require(
                            self._access(unit, room, actor.uid, ref).allows_new(),
                            404,
                            "ACTIVITY_NOT_FOUND",
                        )
                if "templates" in result or "template_id" in result:
                    require(can(room, actor.uid, "organizer"))
                    for draft in result.get("templates", [result] if "module" in result else []):
                        self._access(
                            unit, room, actor.uid, ModuleRef.model_validate(draft["module"])
                        )
                rows = [result] if "activity_id" in result else list(result.get("sessions", []))
                if result.get("active"):
                    rows.append(result["active"])
                for row in rows:
                    record = p.activity(unit, room["id"], row["activity_id"])
                    self._access(unit, room, actor.uid, ModuleRef.model_validate(record["module"]))
                    if "result" in row and (
                        row.get("history_scoped")
                        or child_rooms.by_session(unit, room["id"], record["id"]) is not None
                    ):
                        self._require_history_grant(unit, room, record, actor.uid)
                    if "lifecycle" in row:
                        require(record["revision"] == row["revision"], 409, "STALE_VERSION")

        self.store.run(check)
