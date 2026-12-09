"""Project-owned composition; the website continues mounting one public factory."""

import os
from urllib.parse import urlsplit
from fastapi import APIRouter
from ..rooms.api import make_room_router as make_core_router
from ..rooms.quota import QuotaCircuit
from ..rooms.rate_limit import RequestLimiter
from ..decor.api import make_decor_router
from ..media.signaling import configured_media, configured_stun, configured_media_capacity
from .api import make_social_router
from .hub import Hub
from ..experience.capacity import capacity_guard
from ..experience.creation import prepare_invitations
from ..experience.places import attach_place
from ..activities.runtime import ActivityRuntime
from ..activities.registry import PRODUCTION_REGISTRY
from ..activities.realtime.policy_guard import policy_change_guard


def configured_realtime():
    return (
        os.getenv("SAMEPLACE_REALTIME_ENABLED") == "true"
        and os.getenv("SAMEPLACE_REALTIME_SINGLE_WORKER") == "true"
        and os.getenv("WEB_CONCURRENCY") == "1"
    )


def configured_origin(origin):
    configured = {
        item.strip()
        for item in os.getenv("SAMEPLACE_REALTIME_ORIGINS", "").split(",")
        if item.strip()
    }
    if origin not in configured:
        return False
    try:
        parsed = urlsplit(origin)
        return bool(
            parsed.netloc
            and not parsed.username
            and not parsed.password
            and not parsed.path
            and not parsed.query
            and not parsed.fragment
            and (
                parsed.scheme == "https"
                or (
                    not os.getenv("RENDER")
                    and parsed.scheme == "http"
                    and parsed.hostname in {"127.0.0.1", "localhost"}
                )
            )
        )
    except ValueError:
        return False


def make_room_router(
    identify,
    database_provider,
    enabled=lambda: True,
    realtime_enabled=configured_realtime,
    allowed_origin=configured_origin,
    media_enabled=configured_media,
    ice_servers=configured_stun,
    media_capacity=configured_media_capacity,
    directory_access=lambda uid: False,
    directory_roster=None,
    assistant=None,
    creator_mail=None,
    assistant_rules=None,
    activity_registry=None,
    activity_access=None,
):
    hub = Hub()
    production_activities = activity_registry is None and activity_access is None
    if production_activities:
        from ..games.registration import production_configuration

        activity_registry, activity_access = production_configuration()
    activity_runtime = ActivityRuntime(
        hub,
        activity_registry if activity_registry is not None else PRODUCTION_REGISTRY,
        activity_access,
        targeted=production_activities,
        spaces=production_activities,
    )
    circuit = QuotaCircuit()
    limiter = RequestLimiter()

    def changed(action, result, command):
        slug = result.get("slug")
        if action == "catalogue":
            with hub.lock:
                hub.fence()
                for meeting in hub.meetings.values():
                    if hasattr(meeting.activity_lobby, "clear"):
                        meeting.activity_lobby.clear()
                    meeting.room_revision += 1
                    meeting.activity_revision += 1
                    hub._touch(meeting)
            return
        if slug and action in {
            "update",
            "activity_licence",
            "roles",
            "block",
            "remove",
            "accept_transfer",
        }:
            with hub.lock:
                meeting = hub.meetings.get(slug)
                if meeting and hasattr(meeting.activity_lobby, "clear"):
                    meeting.activity_lobby.clear()
                    meeting.activity_revision += 1
                    hub._touch(meeting)
        if action == "archive" and slug:
            hub.invalidate(slug)
        elif action in {"block", "remove"} and slug:
            hub.invalidate(slug, command.uid)
        else:
            hub.fence(slug)

    def prepare_create(unit, actor, room, command, now):
        attach_place(unit, actor, room, command.place_id, command.new_place_name)
        prepare_invitations(unit, actor, room, command, now, directory_access)

    router = APIRouter()
    router.include_router(
        make_core_router(
            identify,
            database_provider,
            enabled,
            on_change=changed,
            circuit=circuit,
            limiter=limiter,
            prepare_create=prepare_create,
            activity_fence=activity_runtime.fence_room_change if activity_runtime.enabled else None,
            activity_policy_guard=lambda: policy_change_guard(hub),
            capacity_guard=lambda slug, capacity: capacity_guard(hub, slug, capacity),
        )
    )
    router.include_router(
        make_social_router(
            identify,
            database_provider,
            enabled,
            realtime_enabled,
            allowed_origin,
            hub,
            circuit,
            limiter,
            media_enabled,
            ice_servers,
            media_capacity,
            directory_access=directory_access,
            directory_roster=directory_roster,
            assistant=assistant,
            creator_mail=creator_mail,
            assistant_rules=assistant_rules,
            activity_runtime=activity_runtime if activity_runtime.enabled else None,
        )
    )
    router.include_router(
        make_decor_router(identify, database_provider, enabled, hub, circuit, limiter)
    )
    return router
