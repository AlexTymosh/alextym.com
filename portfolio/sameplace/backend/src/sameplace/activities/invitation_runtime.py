"""Targeted lobby orchestration using current ACL, entitlement and the existing SDK."""

from . import persistence as p
from .catalogue import project
from .invitations import InvitationLobby, invitation_people
from .lobby import Guest
from ..contracts.activity_runtime import ModuleRef
from ..social.service import blocked, profile, public_id
from ..rooms.service import can, member, require


def runtime_ref(record):
    return ModuleRef.model_validate(record["module"])


def targeted_action(runtime, host, actor, slug, proof, body):
    hub = runtime.hub
    # Capture existing proposal without holding a Hub lock across database IO.
    with hub.lock:
        meeting = hub.meetings[slug]
        epoch = hub.version()
        if meeting.activity_lobby is None:
            meeting.activity_lobby = InvitationLobby(meeting.id, clock=hub.clock)
        lobby = meeting.activity_lobby
        participant = meeting.people[actor.uid].public_id
        with lobby.lock:
            lobby._expire()
            old_config = lobby.proposal["roster"] if lobby.proposal else None
            old_revision = lobby.revision
            sender = lobby.sender

    def read(unit):
        room = host.rooms.authorized_room(unit, slug, actor)
        host._epoch(unit)
        host._present(room, actor, proof)
        organizer = can(room, actor.uid, "organizer")
        require(body.action in {"view", "intent", "watch_active"} or organizer)
        index = p.index(unit, room["id"])
        active = index["active"] is not None
        active_record = p.activity(unit, room["id"], index["active"]) if active else None
        watch_available = bool(
            active_record
            and active_record["spectator_mode"] in {"public_summary", "public_board"}
            and runtime.access_for(unit, room, actor.uid, runtime_ref(active_record)).permits()
        )
        if body.action == "watch_active":
            require(watch_available, 404, "ACTIVITY_NOT_FOUND")
            require(
                all(seat["uid"] != actor.uid for seat in p.controllers(active_record)),
                409,
                "INVALID_ROSTER",
            )
        live_uids = [uid for uid, _ in proof.connections if member(room, uid)]
        eligible = invitation_people(unit, actor.uid, live_uids) if organizer else {}
        config = body.configuration if body.action == "invite" else old_config
        if body.action == "invite":
            require(not active, 409, "ACTIVITY_SLOT_OCCUPIED")
            config = host.validate_lobby_config(unit, room, actor, config)
            require(set(body.recipients) <= set(eligible), 422, "INVALID_ROSTER")
            for target in body.recipients:
                require(
                    runtime.access_for(
                        unit, room, eligible[target]["uid"], config.module
                    ).allows_new(),
                    404,
                    "ACTIVITY_NOT_FOUND",
                )
        elif body.action in {"intent", "select", "promote"}:
            if body.action == "intent":
                sender_uid = next((uid for uid in live_uids if public_id(uid) == sender), None)
                require(
                    sender_uid is not None
                    and not blocked(profile(unit, actor.uid), profile(unit, sender_uid)),
                    404,
                    "LOBBY_NOT_FOUND",
                )
            require(config is not None, 409, "LOBBY_NOT_CONFIGURED")
            require(
                runtime.access_for(unit, room, actor.uid, config.module).allows_new(),
                404,
                "ACTIVITY_NOT_FOUND",
            )
        visible = bool(
            config and runtime.access_for(unit, room, actor.uid, config.module).allows_new()
        )
        rules_label = "catalogue.rules_custom"
        if body.action == "invite" and config.module.module_id == "preferans":
            module = runtime.registry.resolve_saved(config.module)
            defaults = module.validate_config(
                {}, tuple(f"seat_{i + 1}" for i in range(config.player_count))
            )
            if {k: v for k, v in config.config.items() if k != "dealer"} == {
                k: v for k, v in defaults.items() if k != "dealer"
            }:
                rules_label = "activities.preferans.name"
        return (
            organizer,
            set(live_uids),
            eligible,
            active,
            config,
            visible,
            rules_label,
            project(unit, room),
            watch_available,
        )

    organizer, live, eligible, active, config, visible, rules_label, catalogue, watch_available = (
        host.store.run(read)
    )
    with hub.lock:
        require(
            hub.version() == epoch
            and runtime.presence.verify(slug, actor.uid, proof) == proof
            and hub.meetings[slug] is meeting,
            409,
            "RETRY_REALTIME",
        )
        with lobby.lock:
            # A concurrent proposal may have changed the rule snapshot read above.
            require(lobby.revision == old_revision, 409, "STALE_VERSION")
            lobby.reconcile(
                tuple(
                    Guest(person.public_id, person.nickname)
                    for uid, person in meeting.people.items()
                    if uid in live
                ),
                active_game=active,
            )
            expected = body.expected_revision
            if body.action == "invite":
                lobby.invite(
                    participant, expected, config, body.recipients, body.isolate, rules_label
                )
            elif body.action == "intent":
                lobby.intent(participant, expected, body.intent)
                person = meeting.people[actor.uid]
                if body.intent == "company":
                    person.location, person.role = "lounge", "visit"
                else:
                    person.location, person.role = (
                        "table",
                        "watch" if body.intent == "watch" else "visit",
                    )
                    meeting.activity_isolated = lobby.isolate
                hub._touch(meeting)
            elif body.action == "watch_active":
                lobby._version(expected)
                person = meeting.people[actor.uid]
                person.location, person.role = "table", "watch"
                hub._touch(meeting)
            elif body.action == "select":
                lobby.select(participant, expected, body.selected, organizer=organizer)
            elif body.action == "cancel":
                lobby.cancel(participant, expected, organizer)
                if not active:
                    meeting.activity_isolated = False
                    hub._touch(meeting)
            elif body.action not in {"view", "promote"}:
                require(False, 422, "INVALID_REQUEST")
    if body.action == "promote":

        def create(command):
            current = runtime.presence.verify(slug, actor.uid, proof)
            require(current == proof and hub.version() == epoch, 409, "RETRY_REALTIME")
            return host.create(actor, slug, command, current)

        lobby.promote(participant, body.expected_revision, organizer=organizer, create=create)
        with hub.lock:
            if hub.meetings.get(slug) is meeting:
                meeting.activity_session_active = True
    if body.action != "view":
        runtime.changed(slug, proof)
    snapshot = lobby.snapshot(participant, organizer=organizer)
    if not visible and body.action != "invite":
        snapshot.update(configuration=None, configured=False, invited=False, proposal_id=None)
    snapshot["watch_available"] = watch_available
    if organizer:
        for row in snapshot["people"]:
            metadata = eligible.get(row["id"])
            row["invitable"] = metadata is not None
            row["skills"] = metadata["skills"] if metadata else {}
            row["skills_visible"] = bool(metadata and metadata["skills_visible"])
    return {"lobby": snapshot, "can_organize": organizer, "catalogue": catalogue}
