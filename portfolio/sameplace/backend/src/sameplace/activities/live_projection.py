"""Build a connection-specific projection using one authorized host read.

Never broadcast an engine snapshot. No DB access on idle ticks. The websocket
adapter checks the same scope and room fence immediately before delivery.
"""

from ..rooms.service import RoomError, require
from .ports import ActivityError
from . import defense_hints
from .social_locations import joined_space


def projection_key(snapshot):
    activity = snapshot.get("activity_runtime") or {}
    space = activity.get("space") or {}
    if (
        not activity.get("live_views")
        or space.get("state") != "joined"
        or not space.get("activity_id")
    ):
        return None
    return (
        snapshot["room_id"],
        snapshot["meeting_id"],
        activity["connection_id"],
        space["id"],
        space["activity_id"],
        activity["revision"],
        snapshot["room_revision"],
    )


def envelope(key, packet=None, code=None):
    room_id, meeting_id, connection, space_id, activity_id, revision, room_revision = key
    return {
        "type": "activity.update",
        "protocol_version": 1,
        "room_id": room_id,
        "meeting_id": meeting_id,
        "connection_id": connection,
        "space_id": space_id,
        "activity_id": activity_id,
        "runtime_revision": revision,
        "room_revision": room_revision,
        "session": packet["session"] if packet else None,
        "view": packet["view"] if packet else None,
        "events": packet["events"] if packet else [],
        "code": code,
        **(
            {"presentations": packet["presentations"]}
            if packet and "presentations" in packet
            else {}
        ),
    }


def current(runtime, slug, actor, key):
    """Cheap live lease check. Never perform I/O while holding Hub.lock."""
    hub = runtime.hub
    with hub.lock:
        if not hub.alive(slug, actor.uid, key[2]):
            return False
        meeting = hub.meetings.get(slug)
        if not meeting or meeting.id != key[1] or meeting.room_id != key[0]:
            return False
        space = joined_space(meeting, meeting.people[actor.uid].public_id)
        return bool(
            space
            and space.id == key[3]
            and space.activity_id == key[4]
            and meeting.people[actor.uid].public_id in space.joined
            and meeting.activity_revision == key[5]
            and meeting.room_revision == key[6]
            and not meeting.activity_space_mutating
        )


def project(runtime, host_factory, actor, slug, key):
    if not current(runtime, slug, actor, key):
        return None
    epoch = runtime.hub.version()
    try:
        proof = runtime.presence.capture(slug, actor.uid, key[2])
        proof.require_activity(actor.uid, key[4])
        require(proof.scope_id == key[3], 409, "RETRY_REALTIME")
        # The connection id is excluded only from the batch key, never from proof.
        batch_key = (slug, epoch, key[0], key[1], *key[3:])
        packet = runtime.projection_batcher.submit(
            batch_key,
            (actor, slug, key[4], proof),
            lambda requests: host_factory().live_views(requests, runtime.state_cache),
        )
        latest = runtime.presence.verify(slug, actor.uid, proof)
        if latest != proof or epoch != runtime.hub.version():
            return None
    except (RoomError, ActivityError) as error:
        # No old private projection on errors. Keep transport and public room alive.
        code = getattr(error, "code", "ACTIVITY_UNAVAILABLE")
        return envelope(
            key,
            code=code
            if code
            in {
                "ACTIVITY_NOT_FOUND",
                "ACTIVITY_RECOVERY_REQUIRED",
                "RETRY_REALTIME",
                "CONTROLLER_STALE",
                "STALE_VERSION",
                "ACCESS_DENIED",
                "REALTIME_REVOKED",
            }
            else "ACTIVITY_UNAVAILABLE",
        )
    hub = runtime.hub
    with hub.lock:
        if not current(runtime, slug, actor, key) or epoch != hub.version():
            return None
        meeting = hub.meetings[slug]
        focus = meeting.activity_space
        cache = defense_hints.store(meeting, epoch) if focus and focus.id == key[3] else None
        if cache is not None and cache.remember(actor.uid, packet["view"]):
            defense_hints.notify(hub, meeting)
        return envelope(key, packet)
