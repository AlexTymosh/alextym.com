"""Coordinate space admission and the existing authoritative Activity Host.

No provider IO under Hub.lock. Durable Room SDK grants are distinct from
process-local invitations and presence. The Activity Host owns game state.
"""

from uuid import uuid4

from ..rooms import child_rooms as rooms
from ..rooms.service import can, member, require
from ..social.service import blocked, profile, public_id
from ..social.transition import check_transition, commit_transition
from ..rooms.transition_metrics import transition_metrics
from . import persistence as p
from .catalogue import project
from .invitations import invitation_people
from .lobby import Guest
from .launch_policy import ready_connections
from .organizer_handoff import DEPUTY_ACTIONS, OFFER_SECONDS, successor
from .spaces import ActivitySpace, sync_joined_locations
from ..contracts.activity_runtime import ModuleRef


def _touch(hub, meeting):
    meeting.activity_revision += 1
    hub._touch(meeting)


def reconcile(hub, meeting):
    space = meeting.activity_space
    if space is None or getattr(meeting, "activity_space_mutating", False):
        return
    before = (
        set(space.joined),
        set(space.invited),
        space.predeal.revision,
        space.reported_departures,
    )
    space.reconcile({person.public_id for person in meeting.people.values()})
    space.reported_departures = space.confirmed_departures()
    if (
        space.module.module_id == "preferans"
        and space.activity_id is None
        and space.setup is not None
    ):
        space.setup["config"]["dealer"] = space.predeal.dealer
    if not space.busy and not space.joined and not space.invited:
        meeting.activity_space = None
    if (
        before != (space.joined, space.invited, space.predeal.revision, space.reported_departures)
        or meeting.activity_space is None
    ):
        _touch(hub, meeting)


def projection(meeting, uid):
    space = meeting.activity_space
    if space is None:
        return None
    name = next(
        (person.nickname for person in meeting.people.values() if person.public_id == space.sender),
        "",
    )
    return space.project(meeting.people[uid].public_id, name)


def _capture(runtime, slug, actor, proof):
    hub = runtime.hub
    meeting = hub.meetings.get(slug)
    require(
        meeting is not None and runtime.presence.verify(slug, actor.uid, proof) == proof,
        409,
        "RETRY_REALTIME",
    )
    return meeting


def _legacy_grants(room, record):
    return {
        public_id(uid)
        for uid in {record["organizer"], *[s["uid"] for s in p.controllers(record)]}
        if member(room, uid)
    }


def _legacy_room(room, record):
    return {
        "id": record["id"],
        "kind": "activity",
        "modules": {"primary": record["module"]},
        "owner": public_id(record["organizer"]),
        "grants": sorted(_legacy_grants(room, record)),
        "isolate": True,
        "activity_id": record["id"],
    }


def _materialize(unit, room, row):
    existing = rooms.find(unit, room["id"], row["id"])
    if existing is not None:
        return existing
    return rooms.create(
        unit,
        room["id"],
        row["id"],
        rooms.primary(row),
        row["owner"],
        row["grants"],
        row["isolate"],
        row["activity_id"],
    )


def _can_enter(unit, runtime, room, actor, row, record):
    participant = public_id(actor.uid)
    if participant not in row["grants"]:
        return False
    owner = next(
        (uid for uid in room["members"] if public_id(uid) == row["owner"] and member(room, uid)),
        None,
    )
    if owner and owner != actor.uid and blocked(profile(unit, actor.uid), profile(unit, owner)):
        return False
    ref = ModuleRef.model_validate(rooms.primary(row))
    access = runtime.access_for(unit, room, actor.uid, ref)
    if record is not None:
        return record["lifecycle"] not in p.TERMINAL and access.permits()
    return access.allows_new()


def directory(unit, runtime, room, actor, open_id, occupants):
    """One bounded read on explicit status, never a socket polling query."""
    idx = p.index(unit, room["id"])
    rows = list(rooms.load(unit, room["id"])["rooms"].values())
    linked = {row["activity_id"] for row in rows}
    for aid in idx["unfinished"]:
        if aid not in linked:
            rows.append(_legacy_room(room, p.activity(unit, room["id"], aid)))
    visible = []
    for row in rows:
        if public_id(actor.uid) not in row["grants"]:
            continue
        aid = row["activity_id"]
        record = p.activity(unit, room["id"], aid) if aid else None
        if not _can_enter(unit, runtime, room, actor, row, record):
            continue
        phase = record["lifecycle"] if record else "configuring"
        available = open_id in {None, row["id"]} and idx["active"] in {None, aid}
        visible.append(
            {
                "id": row["id"],
                "module": rooms.primary(row),
                "activity_id": aid,
                "phase": phase,
                "occupants": occupants if open_id == row["id"] else 0,
                "can_enter": available,
            }
        )
    return visible


def space_action(runtime, host, actor, slug, proof, body):
    hub = runtime.hub
    action = body.action
    with hub.lock:
        meeting = _capture(runtime, slug, actor, proof)
        checked = check_transition(hub, meeting, actor.uid, "activity", action, body)
        if checked is not None and checked[0] == "replayed":
            transition_metrics.guard("activity", "replayed")
            # This is an acknowledgement only; no previously authorized view is replayed.
            return {"space": None, "transition_replayed": True}
        space = meeting.activity_space
        participant = meeting.people[actor.uid].public_id
        require(
            not meeting.activity_space_mutating and not (space and space.busy),
            409,
            "LOBBY_PROMOTING",
        )
        if action == "invite":
            require(space is None, 409, "ACTIVITY_SLOT_OCCUPIED")
        elif action == "join":
            require(space is None or space.id == body.space_id, 409, "ACTIVITY_SLOT_OCCUPIED")
        else:
            require(space and space.id == body.space_id, 404, "LOBBY_NOT_FOUND")
        joined = bool(space and participant in space.joined)
        if action == "answer":
            require(
                space.pending(participant)
                or (body.accept and joined)
                or (not body.accept and participant in space.declined),
                404,
                "LOBBY_NOT_FOUND",
            )
        if action == "answer" and body.accept:
            if space.lobby.invitation_flow:
                space.lobby.guard_invitation(
                    body.launch_revision, body.participation, space.activity_id is not None
                )
            else:
                require(body.participation is None, 409, "NOT_SUPPORTED")
        if action in {
            "leave",
            "close",
            "watch",
            "setup",
            "again",
            "next_intent",
            "restart",
            "seat_roster",
            "seat_swap_offer",
            "seat_swap_vote",
            "finish_leave",
            "finish_exit",
        }:
            require(joined, 404, "LOBBY_NOT_FOUND")
        if action in {"seat_roster", "seat_swap_offer", "seat_swap_vote"}:
            require(
                space.module.module_id == "preferans" and space.activity_id is None,
                409,
                "INVALID_ACTIVITY_PHASE",
            )
        if action == "setup":
            require(not space.predeal.proposal, 409, "VOTE_PENDING")
            require(
                space.activity_id is None and body.configuration.module == space.module,
                409,
                "INVALID_ACTIVITY_PHASE",
            )
        if action in {"again", "next_intent", "restart", "finish_leave", "finish_exit"}:
            require(space.activity_id == body.expected_activity_id, 409, "STALE_VERSION")
        if action == "restart" and not space.lobby.invitation_flow:
            require(space.joined <= space.rematch | {participant}, 409, "PLAYERS_NOT_READY")
        epoch = hub.version()
        revision = meeting.activity_revision
        meeting.activity_space_mutating = True
    new_id = uuid4().hex

    def read(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
        host._epoch(unit)
        host._present(room, actor, proof)
        parent = room["id"]
        organizer = can(room, actor.uid, "organizer")
        idx = p.index(unit, parent)
        if action == "invite":
            require(organizer)
            ref = body.module
            aid = body.resume_id
            require(idx["active"] in {None, aid}, 409, "ACTIVITY_SLOT_OCCUPIED")
            access = runtime.access_for(unit, room, actor.uid, ref)
            if aid:
                record = p.activity(unit, parent, aid)
                require(
                    record["lifecycle"] in {"paused", "configuring", "ready"}
                    and host._organizer(room, record, actor.uid)
                    and ModuleRef.model_validate(record["module"]) == ref,
                    409,
                    "INVALID_ACTIVITY_PHASE",
                )
                require(access.permits(), 404, "ACTIVITY_NOT_FOUND")
                runtime.registry.resolve_saved(ref)
            else:
                runtime.registry.activate(ref, access)
            eligible = invitation_people(
                unit, actor.uid, [u for u, _ in proof.connections if member(room, u)]
            )
            require(set(body.recipients) <= set(eligible), 422, "INVALID_ROSTER")
            for target in body.recipients:
                target_access = runtime.access_for(unit, room, eligible[target]["uid"], ref)
                require(
                    target_access.permits() if aid else target_access.allows_new(),
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
            launch_config = (
                host.validate_lobby_config(unit, room, actor, body.configuration)
                if body.configuration is not None
                else None
            )
            if launch_config is not None:
                require(
                    launch_config.game_master is None
                    or launch_config.game_master in {*body.recipients, participant},
                    422,
                    "INVALID_ROSTER",
                )
            if aid:
                row = rooms.by_session(unit, parent, aid) or _materialize(
                    unit, room, _legacy_room(room, record)
                )
                return rooms.grant(unit, parent, row["id"], participant)
            # Retire only descriptors of completed games; preserve all session records.
            for old in rooms.load(unit, parent)["rooms"].values():
                if (
                    old["activity_id"]
                    and p.activity(unit, parent, old["activity_id"])["lifecycle"] in p.TERMINAL
                ):
                    rooms.retire(unit, parent, old["id"], terminal=True)
            row = rooms.create(
                unit,
                parent,
                new_id,
                ref.model_dump(mode="json"),
                participant,
                [participant],
                True,
            )
            return {**row, "_launch_config": launch_config}
        child = body.space_id
        row = rooms.find(unit, parent, child)
        if row is None and action == "join" and child in idx["unfinished"]:
            require(rooms.by_session(unit, parent, child) is None, 404, "ROOM_NOT_FOUND")
            row = _legacy_room(room, p.activity(unit, parent, child))
        if row is None and action in {"leave", "close"}:
            # A durable close may have committed while the live projection was stale.
            require(action != "close" or organizer)
            return None
        require(row is not None, 404, "ROOM_NOT_FOUND")
        aid = row["activity_id"]
        record = p.activity(unit, parent, aid) if aid else None
        if action == "join":
            # A lost ephemeral preparation must not be recreated by a reconnect.
            # If start committed meanwhile, recover the already-bound durable game.
            require(
                not body.existing_only or space is not None or aid is not None,
                404,
                "LOBBY_NOT_FOUND",
            )
            require(_can_enter(unit, runtime, room, actor, row, record), 404, "ROOM_NOT_FOUND")
            require(idx["active"] in {None, aid}, 409, "ACTIVITY_SLOT_OCCUPIED")
            ref = ModuleRef.model_validate(rooms.primary(row))
            if aid:
                runtime.registry.resolve_saved(ref)
            else:
                runtime.registry.activate(ref, runtime.access_for(unit, room, actor.uid, ref))
            return _materialize(unit, room, row)
        if action == "answer" and body.accept:
            sender = next((u for u, _ in proof.connections if public_id(u) == space.sender), None)
            require(
                sender
                and member(room, sender)
                and can(room, sender, "organizer")
                and (
                    sender == actor.uid
                    or not blocked(profile(unit, actor.uid), profile(unit, sender))
                ),
                404,
                "LOBBY_NOT_FOUND",
            )
            ref = ModuleRef.model_validate(rooms.primary(row))
            access = runtime.access_for(unit, room, actor.uid, ref)
            require(access.permits() if aid else access.allows_new(), 404, "ACTIVITY_NOT_FOUND")
            require(
                not record or record["lifecycle"] not in p.TERMINAL, 409, "INVALID_ACTIVITY_PHASE"
            )
            if space.lobby.invitation_flow and record is not None:
                require(
                    body.participation == "watch"
                    and record["spectator_mode"] in {"public_board", "public_summary"},
                    409,
                    "INVALID_ACTIVITY_PHASE",
                )
            return rooms.grant(unit, parent, child, participant)
        if action in {"seat_roster", "seat_swap_offer", "seat_swap_vote"}:
            require(record is None and participant in row["grants"], 404, "LOBBY_NOT_FOUND")
            require(
                runtime.access_for(unit, room, actor.uid, space.module).allows_new(),
                404,
                "ACTIVITY_NOT_FOUND",
            )
            if action == "seat_roster":
                require(not space.lobby.invitation_flow, 409, "NOT_SUPPORTED")
                require(
                    organizer
                    and (not space.require_sender_confirmation or participant == space.sender)
                )
            roster = body.seat_roster if action == "seat_roster" else space.predeal.order
            eligible = {
                public_id(uid)
                for uid, _ in proof.connections
                if public_id(uid) in roster
                and member(room, uid)
                and runtime.access_for(unit, room, uid, space.module).allows_new()
            }
            require(
                set(roster) <= eligible and set(roster) <= set(row["grants"]),
                404,
                "LOBBY_NOT_FOUND",
            )
            return row
        if action == "setup":
            require(organizer and record is None and participant in row["grants"])
            require(not space.lobby.invitation_flow, 409, "NOT_SUPPORTED")
            require(not space.require_sender_confirmation or participant == space.sender)
            return host.validate_lobby_config(unit, room, actor, body.configuration)
        if action == "next_intent":
            require(
                record
                and aid == body.expected_activity_id
                and participant in row["grants"]
                and (
                    record["lifecycle"] in p.PLAYING | {"paused", "completed"}
                    or record.get("discarded")
                ),
                409,
                "INVALID_ACTIVITY_PHASE",
            )
            return row
        if action in {"finish_leave", "finish_exit"}:
            require(
                aid == body.expected_activity_id
                and record
                and (record["lifecycle"] == "completed" or record.get("discarded"))
                and participant in row["grants"],
                409,
                "INVALID_ACTIVITY_PHASE",
            )
            return row
        if action in {"again", "restart"}:
            require(
                aid == body.expected_activity_id
                and record
                and (record["lifecycle"] == "completed" or record.get("discarded"))
                and participant in row["grants"],
                409,
                "INVALID_ACTIVITY_PHASE",
            )
            ref = ModuleRef.model_validate(rooms.primary(row))
            runtime.registry.activate(ref, runtime.access_for(unit, room, actor.uid, ref))
            if action == "restart":
                require(organizer and idx["active"] is None, 409, "ACTIVITY_SLOT_OCCUPIED")
                require(
                    not space.lobby.invitation_flow or record["organizer"] == actor.uid,
                    403,
                    "ACCESS_DENIED",
                )
                return rooms.reset_completed(unit, parent, child, aid, terminal=True)
            return row
        if action == "watch":
            require(
                _can_enter(unit, runtime, room, actor, row, record)
                and record
                and record["spectator_mode"] in {"public_summary", "public_board"}
                and not host._controller(record, actor.uid),
                404,
                "ACTIVITY_NOT_FOUND",
            )
        if action == "close":
            require(organizer)
            require(not space.lobby.invitation_flow or not space.joined, 409, "NOT_SUPPORTED")
            rooms.retire(
                unit, parent, child, terminal=bool(record and record["lifecycle"] in p.TERMINAL)
            )
        return row

    try:
        row = host.store.run(read)
        with hub.lock:
            require(
                _capture(runtime, slug, actor, proof) is meeting
                and hub.version() == epoch
                and meeting.activity_space is space
                and meeting.activity_revision == revision,
                409,
                "RETRY_REALTIME",
            )
            # Recheck after the durable transaction: a social move can race it.
            check_transition(hub, meeting, actor.uid, "activity", action, body)
            if action in {"invite", "join"}:
                if space is None:
                    space = ActivitySpace(
                        meeting.id,
                        ModuleRef.model_validate(rooms.primary(row)),
                        participant,
                        body.recipients or [],
                        row["isolate"],
                        clock=hub.clock,
                        activity_id=row["activity_id"],
                        space_id=row["id"],
                        sender_pending=action == "invite",
                    )
                    space.invitation_names = {
                        person.public_id: person.nickname
                        for person in meeting.people.values()
                        if person.public_id in space.invitation_ids
                    }
                    if row.get("_launch_config") is not None:
                        space.lobby.seed_invitation(participant, row["_launch_config"])
                    meeting.activity_space = space
                else:
                    space.joined.add(participant)
                    space.invited.discard(participant)
                    space.declined.discard(participant)
                    space.activity_id = row["activity_id"]
            elif action == "answer":
                # Consent was checked before the durable grant transaction. A lost
                # response can be recovered through the directory, not a new invite.
                if body.accept:
                    if space.lobby.invitation_flow:
                        space.lobby.guard_invitation(
                            body.launch_revision, body.participation, row["activity_id"] is not None
                        )
                    space.joined.add(participant)
                    space.invited.discard(participant)
                    if space.lobby.invitation_flow:
                        if row["activity_id"] is None:
                            space.lobby.reconcile(
                                tuple(
                                    Guest(p.public_id, p.nickname)
                                    for p in meeting.people.values()
                                    if p.public_id in space.joined
                                ),
                                active_game=False,
                            )
                            space.lobby.accept_invitation(participant, body.participation)
                        if body.participation == "watch":
                            space.watchers.add(participant)
                else:
                    space.answer(participant, False)
            elif action in {"seat_roster", "seat_swap_offer", "seat_swap_vote"}:
                try:
                    space.sync_predeal()
                    if action == "seat_roster":
                        space.predeal.select(space.joined, body.seat_roster, body.seat_revision)
                    elif action == "seat_swap_offer":
                        space.predeal.offer(participant, body.seat_target, body.seat_revision)
                    else:
                        space.predeal.vote(participant, body.accept, body.seat_revision)
                    if space.setup is not None:
                        space.setup["config"]["dealer"] = space.predeal.dealer
                except ValueError as exc:
                    require(False, 409, str(exc))
            elif action == "setup":
                space.setup = row.model_dump(mode="json")
                if space.module.module_id == "preferans":
                    space.predeal.configure_dealer(space.setup["config"].get("dealer", 2))
            elif action == "next_intent":
                (space.rematch.add if body.accept else space.rematch.discard)(participant)
            elif action == "again":
                space.rematch.add(participant)
                if space.module.module_id in {"preferans", "domino"}:
                    space.record_finish_choice(
                        participant, meeting.people[actor.uid].nickname, "again"
                    )
            elif action == "restart":
                if space.module.module_id in {"preferans", "domino"}:
                    space.record_finish_choice(
                        participant, meeting.people[actor.uid].nickname, "again"
                    )
                space.activity_id = None
                space.setup = None
                space.setup_generation += 1
                space.predeal.reset()
                if space.lobby.invitation_flow:
                    previous = space.lobby.published_config
                    candidates = set(space.rematch)
                    space.sender = participant
                    space.deputy = None
                    space.deputy_offer = None
                    space.require_sender_confirmation = True
                    space.lobby.cancel_preparation()
                    if previous is not None:
                        space.lobby.seed_invitation(participant, previous)
                        space.lobby.reconcile(
                            tuple(
                                Guest(g.public_id, g.nickname)
                                for g in meeting.people.values()
                                if g.public_id in space.joined
                            ),
                            active_game=False,
                        )
                        for candidate in sorted(candidates & space.joined):
                            space.lobby.accept_invitation(candidate, "play")
                else:
                    space.require_sender_confirmation = False
                space.rematch.clear()
                space.watchers.clear()
                space.invitation_ids = set(space.joined)
                space.invitation_names = {
                    person.public_id: person.nickname
                    for person in meeting.people.values()
                    if person.public_id in space.joined
                }
                space.invited.clear()
                space.declined.clear()
                space.expired.clear()
                meeting.activity_session_active = False
            elif action in {"leave", "finish_leave", "finish_exit"}:
                if action != "leave":
                    space.record_finish_choice(
                        participant,
                        meeting.people[actor.uid].nickname,
                        "exit" if action == "finish_exit" else "lounge",
                    )
                space.leave(participant)
            elif action == "watch":
                space.watchers.add(participant)
            elif action == "close":
                space.joined.clear()
                space.invited.clear()
                space.watchers.clear()
            if space.module.module_id == "preferans" and space.activity_id is None:
                space.sync_predeal()
                if space.setup is not None:
                    space.setup["config"]["dealer"] = space.predeal.dealer
            sync_joined_locations(space, meeting.people.values())
            for person in meeting.people.values():
                if (
                    person.public_id not in space.joined
                    and person.location != "gossip"
                    and (person.public_id == participant or action == "close")
                ):
                    person.location, person.role = "lounge", "visit"
            if not space.joined and not space.invited:
                meeting.activity_space = None
            _touch(hub, meeting)
            result = {"space": projection(meeting, actor.uid)}
            commit_transition(meeting.people[actor.uid], "activity", body, checked)
        if action in {"leave", "close", "finish_leave", "finish_exit"}:
            runtime.departure(host, slug, proof.room_id, proof.meeting_id)
        return result
    finally:
        with hub.lock:
            meeting.activity_space_mutating = False


def lobby_action(runtime, host, actor, slug, proof, body):
    hub = runtime.hub
    with hub.lock:
        meeting = _capture(runtime, slug, actor, proof)
        space = meeting.activity_space
        participant = meeting.people[actor.uid].public_id
        joined = bool(space and participant in space.joined)
        revision = meeting.activity_revision
        epoch = hub.version()
        open_id = space.id if space else None
        occupants = len(space.joined) if space else 0
        require(not meeting.activity_space_mutating, 409, "RETRY_REALTIME")
        public_to_uid = {
            person.public_id: uid
            for uid, person in meeting.people.items()
            if joined and person.public_id in space.joined
        }
        live_by_public = {pid: proof.live(uid) for pid, uid in public_to_uid.items()}
        guests = tuple(
            Guest(person.public_id, person.nickname)
            for person in meeting.people.values()
            if joined and person.public_id in space.joined
        )

    def read(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
        host._epoch(unit)
        host._present(room, actor, proof)
        organizer = can(room, actor.uid, "organizer")
        eligible = (
            invitation_people(unit, actor.uid, [u for u, _ in proof.connections if member(room, u)])
            if organizer
            else {}
        )
        config = None
        row = rooms.find(unit, room["id"], space.id) if joined else None
        require(not joined or row is not None, 409, "RETRY_REALTIME")
        bound = row["activity_id"] if row else None
        handoff_eligible = set()
        sender_authorized = False
        if joined and not bound and space.lobby.invitation_flow:
            # Role candidates must be admitted and have organizer ACL. Recheck
            # entitlements for the actual proposed/accepted/claiming candidate
            # (and any deputy preferred by an automatic handoff).
            handoff_eligible = {
                pid
                for pid, uid in public_to_uid.items()
                if pid != space.sender
                and pid in row["grants"]
                and can(room, uid, "organizer")
                and proof.live(uid)
            }
            sender_uid = public_to_uid.get(space.sender)
            sender_authorized = bool(
                sender_uid
                and can(room, sender_uid, "organizer")
                and space.sender in row["grants"]
                and proof.live(sender_uid)
            )
            checked = {space.deputy, participant, body.target}
            for pid in handoff_eligible & checked:
                if not runtime.access_for(
                    unit, room, public_to_uid[pid], space.module
                ).allows_new():
                    handoff_eligible.discard(pid)
        if body.action != "view":
            require(
                joined and bound is None and space.activity_id is None, 409, "LOBBY_NOT_CONFIGURED"
            )
            require(
                body.action
                in {
                    "configure",
                    "intent",
                    "select",
                    "promote",
                    "technical_ready",
                    "cancel_preparation",
                }
                | DEPUTY_ACTIONS,
                422,
                "INVALID_REQUEST",
            )
            require(body.action in {"intent", "technical_ready"} or organizer)
            if body.action in DEPUTY_ACTIONS:
                require(space.lobby.invitation_flow, 409, "NOT_SUPPORTED")
            if body.action not in {"intent", "technical_ready", "deputy_accept", "organizer_claim"}:
                require(not space.require_sender_confirmation or participant == space.sender)
            require(
                runtime.access_for(unit, room, actor.uid, space.module).allows_new(),
                404,
                "ACTIVITY_NOT_FOUND",
            )
            if body.action == "configure":
                require(
                    body.configuration is not None and body.configuration.module == space.module,
                    422,
                    "INVALID_ROSTER",
                )
                config = host.validate_lobby_config(unit, room, actor, body.configuration)
                require(
                    config.game_master is None
                    or config.game_master in {g.public_id for g in guests},
                    422,
                    "INVALID_ROSTER",
                )
            if body.action == "promote":
                require(p.index(unit, room["id"])["active"] is None, 409, "ACTIVITY_SLOT_OCCUPIED")
        visible = bool(joined and runtime.access_for(unit, room, actor.uid, space.module).permits())
        return (
            organizer,
            eligible,
            config,
            project(unit, room),
            visible,
            bound,
            handoff_eligible,
            sender_authorized,
            directory(unit, runtime, room, actor, open_id, occupants)
            if body.action == "view"
            else [],
            p.index(unit, room["id"])["active"] is not None,
        )

    (
        organizer,
        eligible,
        config,
        catalogue,
        visible,
        bound,
        handoff_eligible,
        sender_authorized,
        room_directory,
        slot_occupied,
    ) = host.store.run(read)
    with hub.lock:
        require(
            _capture(runtime, slug, actor, proof) is meeting
            and hub.version() == epoch
            and meeting.activity_space is space
            and meeting.activity_revision == revision
            and not meeting.activity_space_mutating,
            409,
            "RETRY_REALTIME",
        )
        if not joined or not visible:
            require(body.action == "view", 404, "LOBBY_NOT_FOUND")
            rows = [
                {
                    "id": person.public_id,
                    "name": person.nickname,
                    "intent": "undecided",
                    "selected": False,
                }
                for person in meeting.people.values()
            ]
            snapshot = {
                "revision": 0,
                "proposal_id": None,
                "people": rows,
                "arrivals": [],
                "configuration": None,
                "configured": False,
                "promoting": False,
            }
        else:
            if space.activity_id != bound:
                space.activity_id = bound
                sync_joined_locations(space, meeting.people.values())
                _touch(hub, meeting)
            lobby = space.lobby
            lobby.reconcile(guests, active_game=False)
            if body.action != "view":
                require(not space.busy, 409, "LOBBY_PROMOTING")
            departed = space.confirmed_departures()
            if body.action == "view" and not bound and not space.busy and lobby.invitation_flow:
                target = successor(space.sender, departed, handoff_eligible, space.deputy)
                if target:
                    space.handoff_preparation(target)
                    _touch(hub, meeting)
            if body.action in DEPUTY_ACTIONS:
                lobby._version(body.expected_revision)
                if body.action in {"deputy_propose", "deputy_clear"}:
                    require(participant == space.sender and organizer)
                if body.action == "deputy_propose":
                    require(body.target in handoff_eligible, 422, "INVALID_ROSTER")
                    space.deputy_offer = {
                        "target": body.target,
                        "expires": hub.clock() + OFFER_SECONDS,
                    }
                elif body.action == "deputy_accept":
                    offer = space.deputy_offer or {}
                    require(
                        offer.get("target") == participant
                        and offer.get("expires", 0) > hub.clock()
                        and sender_authorized
                        and space.sender in space.joined
                        and participant in handoff_eligible,
                        409,
                        "TRANSFER_UNAVAILABLE",
                    )
                    space.deputy, space.deputy_offer = participant, None
                elif body.action == "deputy_clear":
                    space.deputy, space.deputy_offer = None, None
                else:
                    target = successor(
                        space.sender, departed, handoff_eligible, space.deputy, participant
                    )
                    require(target == participant, 409, "TRANSFER_UNAVAILABLE")
                    space.handoff_preparation(target)
                lobby.revision += 1
            elif body.action == "technical_ready":
                lobby.acknowledge(
                    participant,
                    body.expected_revision,
                    proof.actor_connection(actor.uid),
                    launch_revision=body.launch_revision,
                )
            elif body.action == "cancel_preparation":
                require(lobby.invitation_flow, 409, "NOT_SUPPORTED")
                lobby._version(body.expected_revision)
                lobby.cancel_preparation()
                space.declined.update(space.invited)
                space.invited.clear()
                space.watchers.clear()
                space.predeal.reset()
            elif body.action == "configure":
                require(not space.predeal.proposal, 409, "VOTE_PENDING")
                previous = lobby.published_config
                updated = lobby.propose(
                    participant, body.expected_revision, organizer=True, roster=config
                )
                if updated != body.expected_revision:
                    # Game-rule edits are not consent to change a spectator's
                    # disclosure level. Preserve explicit watch only under the same policy.
                    if (
                        not lobby.invitation_flow
                        or previous is None
                        or previous.module != config.module
                        or previous.spectator_mode != config.spectator_mode
                    ):
                        space.watchers.clear()
                    if (
                        lobby.invitation_flow
                        and previous is not None
                        and space.module.module_id == "preferans"
                        and previous.config.get("dealer") != config.config.get("dealer")
                        and space.predeal.order
                    ):
                        space.predeal.configure_dealer(config.config.get("dealer", 2))
            elif body.action == "intent":
                if body.intent == "watch":
                    require(
                        lobby.proposal
                        and lobby.proposal["roster"].spectator_mode
                        in {"public_board", "public_summary"},
                        422,
                        "NOT_SUPPORTED",
                    )
                    lobby.intent(participant, body.expected_revision, "company")
                    space.watchers.add(participant)
                else:
                    lobby.intent(participant, body.expected_revision, body.intent)
                    space.watchers.discard(participant)
            elif body.action == "select":
                lobby.select(
                    participant, body.expected_revision, body.selected, organizer=organizer
                )
            elif body.action == "promote":
                require(not space.predeal.proposal, 409, "VOTE_PENDING")
                require(not space.busy, 409, "LOBBY_PROMOTING")
                space.busy = True
            if lobby.invitation_flow and space.module.module_id == "preferans" and not bound:
                space.sync_predeal()
            snapshot = lobby.snapshot(participant)
            if body.action not in {"view", "promote"}:
                _touch(hub, meeting)
    if body.action == "promote":
        try:

            def create(command):
                with hub.lock:
                    require(
                        _capture(runtime, slug, actor, proof) is meeting
                        and hub.version() == epoch
                        and meeting.activity_space is space,
                        409,
                        "RETRY_REALTIME",
                    )
                    require(
                        set(command.participants) <= space.joined
                        and (
                            command.game_master is None
                            or (
                                command.game_master in space.joined
                                and lobby.intents.get(command.game_master) == "play"
                            )
                        ),
                        422,
                        "INVALID_ROSTER",
                    )
                launch_links = None
                if lobby.invitation_flow:
                    selected = [
                        *command.participants,
                        *([command.game_master] if command.game_master else []),
                    ]
                    links = ready_connections(selected, lobby.technical_ready, live_by_public)
                    require(links is not None, 409, "PLAYERS_NOT_READY")
                    launch_links = {
                        uid: links[pid] for pid, uid in public_to_uid.items() if pid in links
                    }
                    if space.module.module_id == "preferans":
                        require(
                            set(command.participants) == set(space.predeal.order),
                            409,
                            "INVALID_ROSTER",
                        )
                        command = command.model_copy(
                            update={
                                "participants": list(space.predeal.order),
                                "config": {**command.config, "dealer": space.predeal.dealer},
                            }
                        )
                if space.module.module_id == "preferans" and space.predeal.order:
                    try:
                        space.predeal.guard_start(
                            command.participants, command.config.get("dealer", 2)
                        )
                    except ValueError as exc:
                        require(False, 409, str(exc))
                if lobby.invitation_flow:
                    return host.create(
                        actor,
                        slug,
                        command,
                        proof,
                        start=True,
                        launch_connections=launch_links,
                        **(
                            {"deputy_uid": public_to_uid[space.deputy]}
                            if space.deputy in public_to_uid
                            else {}
                        ),
                    )
                return host.create(actor, slug, command, proof)

            result = lobby.promote(
                participant, body.expected_revision, organizer=organizer, create=create
            )
            with hub.lock:
                if hub.meetings.get(slug) is meeting and meeting.activity_space is space:
                    space.activity_id = result["activity_id"]
                    meeting.activity_session_active = True
                    sync_joined_locations(space, meeting.people.values())
                    _touch(hub, meeting)
        finally:
            with hub.lock:
                space.busy = False
        snapshot = lobby.snapshot(participant)
    if joined and visible:
        readiness = lobby.live_readiness(live_by_public) if lobby.invitation_flow else {}
        for row in snapshot["people"]:
            if lobby.invitation_flow:
                row["technical_ready"] = readiness.get(row["id"], False)
            if row["id"] in space.watchers:
                row["intent"] = "watch"
        snapshot.update(
            my_intent="watch"
            if participant in space.watchers
            else lobby.intents.get(participant, "undecided"),
            invitation_ids=sorted(space.joined),
            invited=False,
            watch_available=False,
        )
        if lobby.invitation_flow and not bound:
            offer = space.deputy_offer or {}
            offer_id = offer.get("target") if offer.get("expires", 0) > hub.clock() else None
            snapshot.update(
                deputy_id=space.deputy,
                deputy_offer_id=offer_id,
                deputy_candidates=sorted(handoff_eligible - {space.sender})
                if participant == space.sender and organizer
                else [],
                can_accept_deputy=bool(
                    offer_id == participant
                    and participant in handoff_eligible
                    and sender_authorized
                    and space.sender in space.joined
                ),
                can_claim_organizer=bool(
                    participant in handoff_eligible
                    and successor(
                        space.sender,
                        space.confirmed_departures(),
                        handoff_eligible,
                        space.deputy,
                        participant,
                    )
                    == participant
                ),
            )
    if organizer:
        for row in snapshot["people"]:
            metadata = eligible.get(row["id"])
            row.update(
                invitable=metadata is not None,
                skills=metadata["skills"] if metadata else {},
                skills_visible=bool(metadata and metadata["skills_visible"]),
            )
    return {
        "lobby": snapshot,
        "can_organize": organizer,
        "catalogue": catalogue,
        "space_open": space is not None,
        **(
            {"room_directory": room_directory, "slot_occupied": slot_occupied}
            if body.action == "view"
            else {}
        ),
    }


def start_space(runtime, host, actor, slug, proof, command):
    """One explicit organizer action; the host owns all durable game mutations."""
    hub = runtime.hub
    with hub.lock:
        meeting = _capture(runtime, slug, actor, proof)
        space = meeting.activity_space
        participant = meeting.people[actor.uid].public_id
        require(
            space and space.id == proof.scope_id and participant in space.joined,
            404,
            "LOBBY_NOT_FOUND",
        )
        require(not space.busy and not meeting.activity_space_mutating, 409, "LOBBY_PROMOTING")
        require(not space.lobby.invitation_flow, 409, "NOT_SUPPORTED")
        require(
            command.module == space.module
            and set(command.participants) <= space.joined
            and (command.game_master is None or command.game_master in space.joined),
            422,
            "INVALID_ROSTER",
        )
        require(not space.require_sender_confirmation or participant == space.sender)
        if space.module.module_id == "preferans" and space.activity_id is None:
            space.sync_predeal()
            try:
                space.predeal.guard_start(command.participants, command.config.get("dealer", 2))
            except ValueError as exc:
                require(False, 409, str(exc))
        if space.setup is not None:
            require(
                command.config == space.setup["config"]
                and len(command.participants) == space.setup["player_count"]
                and command.spectator_mode == space.setup["spectator_mode"]
                and command.game_master == space.setup["game_master"],
                409,
                "STALE_VERSION",
            )
        space.busy = True
    try:
        result = host.create(actor, slug, command, proof, start=True)
        with hub.lock:
            if hub.meetings.get(slug) is meeting and meeting.activity_space is space:
                space.activity_id = result["activity_id"]
                space.finish_choices.clear()
                meeting.activity_session_active = True
                if command.spectator_mode in {"public_summary", "public_board"}:
                    space.watchers = (
                        space.joined - set(command.participants) - {command.game_master}
                    )
                sync_joined_locations(space, meeting.people.values())
                _touch(hub, meeting)
        return result
    finally:
        with hub.lock:
            space.busy = False
