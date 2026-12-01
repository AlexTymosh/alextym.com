"""Coordinate space admission and the existing authoritative Activity Host.

No provider IO under Hub.lock. Space admission is process-local; saved sessions
remain durable and use the unchanged Activity Host transaction/receipt model.
"""

from ..rooms.service import can, member, require
from ..social.service import blocked, profile, public_id
from . import persistence as p
from .catalogue import project
from .invitations import invitation_people
from .lobby import Guest
from .spaces import ActivitySpace
from ..contracts.activity_runtime import ModuleRef


def _touch(hub, meeting):
    meeting.activity_revision += 1
    hub._touch(meeting)


def reconcile(hub, meeting):
    space = meeting.activity_space
    if space is None:
        return
    before = (set(space.joined), set(space.invited))
    space.reconcile({person.public_id for person in meeting.people.values()})
    if not space.busy and not space.joined and not space.invited:
        meeting.activity_space = None
    if before != (space.joined, space.invited) or meeting.activity_space is None:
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


def space_action(runtime, host, actor, slug, proof, body):
    hub = runtime.hub
    with hub.lock:
        meeting = _capture(runtime, slug, actor, proof)
        space = meeting.activity_space
        participant = meeting.people[actor.uid].public_id
        epoch = hub.version()
        revision = meeting.activity_revision
        joined = bool(space and participant in space.joined)
        if body.action != "invite":
            require(space and space.id == body.space_id, 404, "LOBBY_NOT_FOUND")
        ref = body.module if body.action == "invite" else space.module
        activity_id = body.resume_id if body.action == "invite" else space.activity_id

    def read(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
        host._epoch(unit)
        host._present(room, actor, proof)
        organizer = can(room, actor.uid, "organizer")
        access = runtime.access_for(unit, room, actor.uid, ref)
        # Leaving never depends on continuing a licence or a publication.
        if body.action not in {"leave", "close"} and not (
            body.action == "answer" and not body.accept
        ):
            require(
                access.permits() if activity_id else access.allows_new(), 404, "ACTIVITY_NOT_FOUND"
            )
        if body.action == "invite":
            require(organizer)
            idx = p.index(unit, room["id"])
            require(idx["active"] in {None, body.resume_id}, 409, "ACTIVITY_SLOT_OCCUPIED")
            if activity_id:
                record = p.activity(unit, room["id"], activity_id)
                require(
                    record["lifecycle"] in {"paused", "configuring", "ready"}
                    and host._organizer(room, record, actor.uid)
                    and ModuleRef.model_validate(record["module"]) == ref,
                    409,
                    "INVALID_ACTIVITY_PHASE",
                )
                runtime.registry.resolve_saved(ref)
            else:
                runtime.registry.activate(ref, access)
            eligible = invitation_people(
                unit, actor.uid, [u for u, _ in proof.connections if member(room, u)]
            )
            require(set(body.recipients) <= set(eligible), 422, "INVALID_ROSTER")
            for person in body.recipients:
                target_access = runtime.access_for(unit, room, eligible[person]["uid"], ref)
                require(
                    target_access.permits() if activity_id else target_access.allows_new(),
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
        elif body.action == "answer" and body.accept:
            sender = next((u for u, _ in proof.connections if public_id(u) == space.sender), None)
            require(
                sender
                and member(room, sender)
                and can(room, sender, "organizer")
                and not blocked(profile(unit, actor.uid), profile(unit, sender)),
                404,
                "LOBBY_NOT_FOUND",
            )
        elif body.action == "close":
            require(organizer and joined)
        elif body.action == "watch":
            require(joined and activity_id, 404, "ACTIVITY_NOT_FOUND")
            record = p.activity(unit, room["id"], activity_id)
            require(
                record["spectator_mode"] in {"public_summary", "public_board"}
                and not host._controller(record, actor.uid),
                404,
                "ACTIVITY_NOT_FOUND",
            )
        return organizer

    host.store.run(read)
    with hub.lock:
        require(
            _capture(runtime, slug, actor, proof) is meeting
            and hub.version() == epoch
            and meeting.activity_space is space
            and meeting.activity_revision == revision,
            409,
            "RETRY_REALTIME",
        )
        if body.action == "invite":
            require(space is None, 409, "ACTIVITY_SLOT_OCCUPIED")
            space = ActivitySpace(
                meeting.id,
                ref,
                participant,
                body.recipients,
                body.isolate,
                clock=hub.clock,
                activity_id=activity_id,
            )
            meeting.activity_space = space
        elif body.action == "answer":
            space.answer(participant, body.accept)
        elif body.action == "leave":
            space.leave(participant)
        elif body.action == "watch":
            require(not space.busy, 409, "LOBBY_PROMOTING")
            space.watchers.add(participant)
        elif body.action == "close":
            require(not space.busy, 409, "LOBBY_PROMOTING")
            space.joined.clear()
            space.invited.clear()
            space.watchers.clear()
        # The legacy visual marker is not the authorization source. Keep it in
        # sync for existing music, assistant context and room decoration.
        for person in meeting.people.values():
            if person.public_id in space.joined:
                person.location = "table"
                person.role = "watch" if person.public_id in space.watchers else "visit"
            elif person.public_id == participant or body.action == "close":
                person.location, person.role = "lounge", "visit"
        if not space.joined and not space.invited:
            meeting.activity_space = None
        _touch(hub, meeting)
        result = {"space": projection(meeting, actor.uid)}
    # Explicit departure, unlike closing a drawer, triggers a technical pause
    # when a required controller/organizer actually leaves the space.
    if body.action in {"leave", "close"}:
        runtime.departure(host, slug, proof.room_id, proof.meeting_id)
    return result


def lobby_action(runtime, host, actor, slug, proof, body):
    hub = runtime.hub
    with hub.lock:
        meeting = _capture(runtime, slug, actor, proof)
        space = meeting.activity_space
        participant = meeting.people[actor.uid].public_id
        joined = bool(space and participant in space.joined)
        revision = meeting.activity_revision
        epoch = hub.version()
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
        if body.action != "view":
            require(joined and space.activity_id is None, 409, "LOBBY_NOT_CONFIGURED")
            require(
                body.action in {"configure", "intent", "select", "promote"}, 422, "INVALID_REQUEST"
            )
            require(body.action == "intent" or organizer)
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
        return organizer, eligible, config, project(unit, room), visible

    organizer, eligible, config, catalogue, visible = host.store.run(read)
    with hub.lock:
        require(
            _capture(runtime, slug, actor, proof) is meeting
            and hub.version() == epoch
            and meeting.activity_space is space
            and meeting.activity_revision == revision,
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
            lobby = space.lobby
            lobby.reconcile(guests, active_game=False)
            if body.action != "view":
                require(not space.busy, 409, "LOBBY_PROMOTING")
            if body.action == "configure":
                lobby.propose(participant, body.expected_revision, organizer=True, roster=config)
                space.watchers.clear()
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
                require(not space.busy, 409, "LOBBY_PROMOTING")
                space.busy = True
            snapshot = lobby.snapshot(participant)
            if body.action not in {"view", "promote"}:
                _touch(hub, meeting)
    if body.action == "promote":
        try:

            def create(command):
                with hub.lock:
                    require(
                        _capture(runtime, slug, actor, proof) is meeting and hub.version() == epoch,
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
                return host.create(actor, slug, command, proof)

            result = lobby.promote(
                participant, body.expected_revision, organizer=organizer, create=create
            )
            with hub.lock:
                if hub.meetings.get(slug) is meeting and meeting.activity_space is space:
                    space.activity_id = result["activity_id"]
                    meeting.activity_session_active = True
                    _touch(hub, meeting)
        finally:
            with hub.lock:
                space.busy = False
        snapshot = lobby.snapshot(participant)
    if joined and visible:
        for row in snapshot["people"]:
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
    }
