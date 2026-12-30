"""Authorized shared music adapter. All durable reads precede the Hub lock."""

from copy import deepcopy
from hashlib import sha256

from ..rooms.music_metrics import music_metrics
from ..rooms.service import RoomError, can, require
from .music_catalogue import CatalogueError, Scope
from .music_playback import PlaybackError
from .music_lifecycle import catalogue_stamp
from .music_radio_bridge import bind, mirror
from .radio_metadata import STREAMS, artwork_url, cache


def legacy_music(life, scope, meeting, command, seed, registry, dj, change, now):
    """Translate old radio requests into the same controller; never mix sources."""
    controller = bind(life, scope, meeting, seed, now)
    before = controller.state.revision
    controller.maintain()
    if controller.state.revision != before:
        life._notify(meeting.id)
    mirror(controller, meeting, now)
    personal = controller.state.personal is not None
    permitted = dj and not personal and scope.publisher_id not in controller.denied
    if not change:
        return meeting.local_radio.page(
            scope.location_id, scope.membership_id, seed, registry, permitted, now
        )
    require(
        permitted, 409 if personal else 403, "MUSIC_SHARED_SOURCE" if personal else "ACCESS_DENIED"
    )
    payload = {}
    if command.action == "select":
        payload = {"source": {"kind": "radio", "source_id": command.source_id}}
    elif command.action == "seek":
        payload = {"position_ms": command.position_ms}
    request_id = sha256(("legacy-radio\0" + command.request_id).encode()).hexdigest()[:32]
    revision = controller.command(scope, request_id, command.revision, command.action, payload)
    if controller.state.revision != before:
        life._notify(meeting.id)
    return {"revision": revision}


def shared_music(decor, hub, actor, slug, command):
    with music_metrics.request(command):
        return _shared_music(decor, hub, actor, slug, command)


def _radio_metadata(decor, hub, actor, slug, command, life):
    """Authorize an existing selection; do not create or maintain playback here."""
    epoch = hub.version()
    room_id = decor.store.run(lambda unit: decor.rooms.authorized_room(unit, slug, actor)["id"])

    def selected(scope):
        require(epoch == hub.version() and life._current(scope), 409, "RETRY_REALTIME")
        controller = life.controllers.get(scope.location)
        state = controller.state if controller is not None else None
        require(
            state is not None
            and state.epoch == command.playback_epoch
            and state.desired == "playing"
            and state.personal is None
            and state.radio == command.source_id,
            409,
            "MUSIC_CONFLICT",
        )
        source = life.registry().get(command.source_id, {})
        require(
            source.get("available") and source.get("mode") == "live_radio",
            409,
            "SOURCE_UNAVAILABLE",
        )
        return source.get("url")

    with hub.lock:
        require(epoch == hub.version(), 409, "RETRY_REALTIME")
        require(hub.alive(slug, actor.uid, command.connection_id), 403, "REALTIME_REVOKED")
        meeting = hub.meetings[slug]
        require(
            meeting.room_id == room_id and meeting.id == command.meeting_id, 409, "RETRY_REALTIME"
        )
        hub.sync_local_chat(meeting)
        scope = life.scope_for(slug, actor.uid, command.connection_id)
        require(scope.membership_id == command.membership_id, 409, "RETRY_REALTIME")
        url = selected(scope)
    # Public network metadata must never hold Hub.lock, touch durable storage,
    # increment the music revision, or notify the audio controller.
    supported = url in STREAMS
    title, artwork = cache.get(url) if supported else (None, None)
    with hub.lock:
        require(selected(scope) == url, 409, "MUSIC_CONFLICT")
    return {
        "membership_id": scope.membership_id,
        "playback_epoch": command.playback_epoch,
        "source_id": command.source_id,
        "supported": supported,
        "title": title,
        "artwork_url": artwork_url(artwork),
    }


def _shared_music(decor, hub, actor, slug, command):
    life = getattr(hub, "music_lifecycle", None)
    require(life is not None and life.active(), 404, "MUSIC_DISABLED")
    if command.op == "radio_metadata":
        return _radio_metadata(decor, hub, actor, slug, command, life)
    epoch = hub.version()
    registry = decor.registry()
    needs_controller = command.op in {"view", "command", "moderate", "event", "restore"} or (
        command.op == "commit" and command.enqueue
    )

    def authorize(unit):
        room = decor.rooms.authorized_room(unit, slug, actor)
        return (
            room["id"],
            room["owner_uid"],
            can(room, actor.uid, "moderator"),
            decor._state(unit, room, registry)["music"] if needs_controller else None,
        )

    room_id, owner_uid, moderator, seeds = decor.store.run(authorize)
    try:
        with hub.lock:
            require(life.active(), 404, "MUSIC_DISABLED")
            require(epoch == hub.version(), 409, "RETRY_REALTIME")
            require(hub.alive(slug, actor.uid, command.connection_id), 403, "REALTIME_REVOKED")
            meeting = hub.meetings[slug]
            require(
                meeting.room_id == room_id and meeting.id == command.meeting_id,
                409,
                "RETRY_REALTIME",
            )
            hub.sync_local_chat(meeting)
            scope = life.scope_for(slug, actor.uid, command.connection_id)
            require(scope.membership_id == command.membership_id, 409, "RETRY_REALTIME")
            # Metadata and publication operations do not read decor defaults or create a controller.
            if command.op == "catalogue_page":
                return life.catalogue.page(
                    scope, command.publisher_id, command.generation, command.kind, command.offset
                )
            controller = (
                bind(life, scope, meeting, seeds.get(scope.location_id, seeds["room"]), hub.wall())
                if needs_controller
                else None
            )
            before = controller.state.revision if controller is not None else None
            try:
                return dispatch(
                    life, controller, scope, meeting, actor, owner_uid, moderator, command
                )
            finally:
                # Maintenance can advance a revision even when a command is rejected.
                if controller is not None and controller.state.revision != before:
                    life._notify(meeting.id)
    except (CatalogueError, PlaybackError) as error:
        raise RoomError(error.status, error.code) from error


def dispatch(life, controller, scope, meeting, actor, owner_uid, moderator, command):
    cat = life.catalogue
    op = command.op
    if op == "view":
        life.activate_handoff(meeting, controller, scope)
        consent = life.consents.get(scope.key)
        if consent is not None and consent.scope != scope:
            consent = None
        publishers = cat.publishers(scope)
        result = {
            "membership_id": scope.membership_id,
            "state": controller.view(scope),
            "sources": deepcopy(life.registry()),
            "publishers": publishers,
            "catalogue_version": catalogue_stamp(publishers),
            "can_moderate": moderator,
            "can_publish": life._current(scope, endpoint=True),
            "consent": {"generation": consent.generation, "allowed": consent.allowed}
            if consent is not None
            else None,
        }
        if command.include_stop_actor:
            stopped_by = controller.state.stopped_by
            current_people = {
                meeting.people[uid].public_id
                for uid, membership in meeting.local_chat.memberships.items()
                if membership[0] == scope.location_id and uid in meeting.people
            }
            result["stopped_by"] = (
                stopped_by
                if controller.state.desired == "stopped" and stopped_by in current_people
                else None
            )
        if command.include_upcoming:
            result["playback_preview"] = controller.preview(scope)
        if command.include_queue:
            result["queue"] = controller.queue_view(
                scope,
                extended=command.include_queue_scope,
                interactions=command.include_interactions,
            )
        return result
    if op == "consent":
        return {"generation": life.set_consent(scope, command.allowed, command.expected)}
    if op == "command":
        # A moderator may remove a shared row, but not publish or decode another user's files.
        # This permission is refreshed per invocation and never retained in the controller.
        previous = controller.moderator
        controller.moderator = lambda current: current == scope and moderator
        try:
            before = controller.state
            revision = controller.command(
                scope, command.request_id, command.revision, command.action, command.payload
            )
            result = {"revision": revision}
            state = controller.state
            if (
                command.include_continuity
                and command.action
                in (
                    "repeat",
                    "shuffle",
                    "queue_move",
                    "queue_play_next",
                    "queue_add",
                    "queue_remove",
                    "queue_restore",
                    "queue_star",
                    "queue_unstar",
                )
                and before.revision == command.revision
                and revision == before.revision + 1 == state.revision
                and before.epoch == state.epoch
                and state.personal is not None
                and state.desired == "playing"
                and state.readiness == "ready"
                and not state.recovery
                and state.deadline is None
                and controller._current(state)
            ):
                result["continuity"] = {
                    "membership_id": scope.membership_id,
                    "catalogue_version": catalogue_stamp(cat.publishers(scope)),
                    "revision": revision,
                    "epoch": state.epoch,
                    "own_playlist_id": state.personal.playlist_id
                    if state.personal.scope == scope
                    else None,
                }
            return result
        finally:
            controller.moderator = previous
    if op == "moderate":
        require(moderator, 403, "ACCESS_DENIED")
        uid, person = life._person(meeting, command.target)
        require(
            person is not None
            and uid != actor.uid
            and (uid != owner_uid or actor.uid == owner_uid),
            403,
            "ACCESS_DENIED",
        )
        # Resolve a current target in the same authoritative location; never trust a
        # target connection/membership supplied by the browser.
        membership = meeting.local_chat.memberships.get(uid)
        require(membership is not None and membership[0] == scope.location_id, 403, "ACCESS_DENIED")
        connection = next(
            (c for c, expiry in person.connections.items() if expiry > life.hub.clock()), None
        )
        require(connection is not None, 403, "ACCESS_DENIED")
        target = Scope(meeting.id, membership[0], person.public_id, connection, membership[1])
        # Fresh ACL applies only to this invocation under Hub.lock, never cached.
        previous = controller.moderator
        controller.moderator = lambda current: current == scope and moderator
        try:
            revision = controller.moderate(
                scope, target, command.denied, command.request_id, command.revision
            )
        finally:
            controller.moderator = previous
        return {"revision": revision}
    life.require_consent(scope, command.consent_generation)
    if op == "begin":
        return {
            "generation": cat.begin(
                scope,
                command.expected,
                command.request_id,
                command.track_count,
                command.playlist_count,
            )
        }
    if op == "append":
        return {
            "next_index": cat.append(
                scope, command.generation, command.index, command.kind, command.items
            )
        }
    if op == "abort":
        require(command.preserve_epoch is None and not command.enqueue, 422, "INVALID_REQUEST")
        cat.abort(scope, command.generation)
        return {"ok": True}
    if op == "commit":
        replay = cat.is_current(scope, command.generation)
        predecessor = None
        if not replay and command.preserve_epoch is not None:
            predecessor = cat.extension_predecessor(scope, command.generation)
        generation = cat.commit(scope, command.generation)
        if not replay:
            current = life.controllers.get(scope.location)
            if current is not None:
                if predecessor is not None:
                    current.adopt_extension(scope, predecessor, generation, command.preserve_epoch)
                current.maintain()
                if command.enqueue or scope in current.queue.seen:
                    current.sync_queue(scope, enqueue=command.enqueue)
                life.activate_handoff(meeting, current, scope)
            life._notify(meeting.id)
        return {"generation": generation}
    if op == "restore":
        return {"revision": controller.restore(scope, command.generation, command.epoch)}
    if op == "event":
        return {
            "revision": controller.event(
                scope,
                command.request_id,
                command.revision,
                command.epoch,
                command.generation,
                command.action,
            )
        }
    raise RoomError(422, "INVALID_REQUEST")
