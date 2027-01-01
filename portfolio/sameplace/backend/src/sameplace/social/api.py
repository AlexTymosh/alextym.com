"""HTTP and WebSocket adapters. Core and social share one bounded quota circuit."""

import asyncio
from hashlib import sha256
import json
import logging
import re
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool
from ..rooms.api import PrivateRoute, SlugPath
from ..rooms.models import Actor
from ..rooms.rate_limit import RequestLimiter
from ..rooms.service import RoomError, require
from ..rooms.store import FirestoreStore
from . import models as m
from .hub import AUTH_SECONDS
from .wakeup import wait_for_input
from .input_pump import InputPump, InputOverload
from ..activities import live_projection
from ..activities.singleflight import InflightReads
from ..activities.projection_retry import ProjectionRetry
from ..activities.realtime.administration import (
    MatchQuery,
    MatchTarget,
    StopMatch,
    StopResult,
    inspect_match,
)
from ..activities.realtime.socket_driver import (
    PREFIX,
    SocketCursor,
    SocketDriver,
    send_latest_snapshot,
)
from ..rooms.storage_metrics import storage_metrics
from ..media.signaling import (
    MAX_MEDIA_FRAME,
    MediaState,
    configured_media,
    configured_stun,
    configured_media_capacity,
)
from ..decor.music_lifecycle import MusicLifecycle, transient_socket_loss
from .service import SocialService, public_id
from .room_groups import GroupCommand, change_groups
from .company import RosterLimiter
from .directory import DirectoryService
from . import directory_models as d
from . import calendar as cal
from ..experience.actions import ExperienceActions, CreatorRequest
from ..assistant.memory import Memory
from ..assistant.models import Ask, NameConsent
from ..assistant.policies import Limits as AssistantLimits
from ..assistant.service import AssistantService
from ..experience.book import BookCommand, book_command
from ..experience import places as pl


async def send_frame(socket, frame):
    await asyncio.wait_for(socket.send_json(frame), 5)


async def receive_frame(socket):
    raw = await socket.receive_text()
    if len(raw.encode("utf-8")) > MAX_MEDIA_FRAME:
        raise ValueError("Oversized frame")
    frame = json.loads(raw)
    if not isinstance(frame, dict):
        raise ValueError("Invalid frame")
    if len(raw) > 1024 and frame.get("type") != "media.signal":
        raise ValueError("Oversized control frame")
    return frame


def make_social_router(
    identify,
    database_provider,
    enabled,
    realtime_enabled,
    allowed_origin,
    hub,
    circuit,
    limiter,
    media_enabled=configured_media,
    ice_servers=configured_stun,
    media_capacity=configured_media_capacity,
    directory_access=lambda uid: False,
    directory_roster=None,
    assistant=None,
    creator_mail=None,
    assistant_rules=None,
    activity_runtime=None,
):
    class EnabledRoute(PrivateRoute):
        feature_enabled = staticmethod(enabled)

    router = APIRouter(prefix="/sameplace", route_class=EnabledRoute, include_in_schema=False)

    read_limiter = RequestLimiter()
    roster_limiter = RosterLimiter()
    assistant_memory = Memory()
    try:
        assistant_limits = AssistantLimits.from_env()
    except ValueError:
        assistant_limits = AssistantLimits()
        assistant = None  # Invalid assistant-only configuration must not break the host.
    media = MediaState(hub, media_enabled, ice_servers, media_capacity)
    hub.music_lifecycle = MusicLifecycle(hub, media, public_id)
    presentation_reads = InflightReads()

    def available():
        remaining = circuit.remaining()
        if remaining:
            raise HTTPException(503, "STORAGE_UNAVAILABLE", headers={"Retry-After": str(remaining)})

    def run(callback):
        try:
            return callback()
        except (RoomError, HTTPException):
            raise
        except Exception as error:
            circuit.observe(error)
            raise HTTPException(
                503, "STORAGE_UNAVAILABLE", headers={"Retry-After": "60"}
            ) from error

    def actor(request: Request, _available=Depends(available)):
        try:
            current = Actor.model_validate(identify(request))
            selected_limiter = (
                limiter
                if request.method == "POST" and not request.url.path.endswith("/chat/local_page")
                else read_limiter
            )
            if not selected_limiter.allow(current.uid):
                raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
            return current
        except Exception as error:
            circuit.observe(error)
            raise

    def service():
        def build():
            db, transactional = database_provider()
            return SocialService(
                FirestoreStore(db, transactional),
                hub,
                directory_access=directory_access,
                directory_roster=directory_roster,
            )

        return run(build)

    def directory_service():
        def build():
            db, transactional = database_provider()
            return DirectoryService(
                FirestoreStore(db, transactional),
                hub,
                directory_access,
                roster=directory_roster,
                presentation_reads=presentation_reads,
            )

        return run(build)

    def calendar_service():
        def build():
            db, transactional = database_provider()
            return cal.CalendarService(FirestoreStore(db, transactional), directory_access)

        return run(build)

    def experience_service():
        def build():
            db, transactional = database_provider()
            return ExperienceActions(
                FirestoreStore(db, transactional),
                directory_access,
                creator_mail=creator_mail,
            )

        return run(build)

    @router.post("/social/creator_request")
    def request_creator(
        command: CreatorRequest, current=Depends(actor), experience=Depends(experience_service)
    ):
        return run(lambda: experience.request_creator(current, command))

    realtime_driver = None
    if activity_runtime is not None:
        from ..activities.api import make_activity_router

        def activity_host():
            def build():
                db, transactional = database_provider()
                return activity_runtime.host(FirestoreStore(db, transactional))

            return run(build)

        router.include_router(
            make_activity_router(
                actor,
                activity_host,
                activity_runtime.presence,
                enabled=lambda: enabled() and realtime_enabled(),
                after_commit=activity_runtime.changed,
                prefix="",
                runtime=activity_runtime,
            )
        )

        if activity_runtime.spaces and activity_runtime.registry.has_realtime_modules:
            realtime_driver = SocketDriver(
                hub, activity_host, lambda: enabled() and realtime_enabled()
            )
            router.add_event_handler("shutdown", realtime_driver.close)

            @router.post("/admin/captains_match", response_model=MatchTarget)
            def captains_match(query: MatchQuery, current=Depends(actor)):
                require(current.platform_owner)
                require(realtime_enabled(), 503, "REALTIME_DISABLED")
                return run(lambda: inspect_match(activity_host(), current, query))

            @router.post("/admin/captains_stop", response_model=StopResult)
            async def captains_stop(command: StopMatch, current=Depends(actor)):
                require(current.platform_owner)
                return await realtime_driver.stop_match(current, command, run)

    def assistant_service():
        def build():
            db, transactional = database_provider()
            return AssistantService(
                FirestoreStore(db, transactional),
                hub,
                assistant_memory,
                assistant,
                limits=assistant_limits,
                rules=assistant_rules,
                activity_context=activity_runtime.assistant_context
                if activity_runtime is not None
                else None,
                available_activities=activity_runtime.assistant_available_activities
                if activity_runtime is not None
                else None,
            )

        return run(build)

    @router.post("/rooms/{slug}/assistant")
    def ask_assistant(
        slug: SlugPath, command: Ask, current=Depends(actor), helper=Depends(assistant_service)
    ):
        return run(lambda: helper.ask(current, slug, command))

    @router.post("/rooms/{slug}/assistant_consent")
    def assistant_consent(
        slug: SlugPath,
        command: NameConsent,
        current=Depends(actor),
        helper=Depends(assistant_service),
    ):
        return run(lambda: helper.consent(current, slug, command))

    @router.post("/rooms/{slug}/book")
    def activity_book(
        slug: SlugPath, command: BookCommand, current=Depends(actor), social=Depends(service)
    ):
        if not realtime_enabled():
            raise HTTPException(503, "REALTIME_DISABLED")
        epoch = hub.version()
        run(lambda: social.access(current, slug))
        return book_command(hub, slug, current.uid, command, epoch)

    def place_service():
        def build():
            db, transactional = database_provider()
            return pl.PlaceService(FirestoreStore(db, transactional), directory_access)

        return run(build)

    @router.get("/places")
    def list_places(current=Depends(actor), places=Depends(place_service)):
        return run(lambda: places.list(current))

    @router.post("/places/create")
    def create_place(
        command: pl.PlaceCreate, current=Depends(actor), places=Depends(place_service)
    ):
        return run(lambda: places.create(current, command))

    @router.post("/places/links")
    def place_links(command: pl.PlaceLinks, current=Depends(actor), places=Depends(place_service)):
        return run(lambda: places.links(current, command))

    @router.post("/places/member")
    def place_member(
        command: pl.PlaceMember, current=Depends(actor), places=Depends(place_service)
    ):
        return run(lambda: places.membership(current, command))

    @router.post("/places/feed")
    def place_feed(command: pl.PlaceRead, current=Depends(actor), places=Depends(place_service)):
        return run(lambda: places.feed(current, command.place_id))

    @router.post("/places/post")
    def place_post(command: pl.PlacePost, current=Depends(actor), places=Depends(place_service)):
        return run(lambda: places.post(current, command))

    @router.post("/places/delete")
    def place_delete(
        command: pl.PlaceDelete, current=Depends(actor), places=Depends(place_service)
    ):
        return run(lambda: places.delete(current, command))

    @router.post("/rooms/{slug}/place")
    def place_assign(
        slug: SlugPath,
        command: pl.PlaceAssign,
        current=Depends(actor),
        places=Depends(place_service),
    ):
        result = run(lambda: places.assign(current, slug, command))
        hub.fence(slug)
        return result

    @router.get("/calendar/events")
    def calendar_events(current=Depends(actor), calendar=Depends(calendar_service)):
        return run(lambda: calendar.list(current))

    @router.post("/calendar/create")
    def calendar_create(
        command: cal.CreateEvent, current=Depends(actor), calendar=Depends(calendar_service)
    ):
        return run(lambda: calendar.create(current, command))

    @router.post("/calendar/answer")
    def calendar_answer(
        command: cal.EventAnswer, current=Depends(actor), calendar=Depends(calendar_service)
    ):
        return run(lambda: calendar.answer(current, command))

    @router.post("/calendar/cancel")
    def calendar_cancel(
        command: cal.CancelEvent, current=Depends(actor), calendar=Depends(calendar_service)
    ):
        return run(lambda: calendar.cancel(current, command))

    @router.get("/social/skills")
    def get_skills(current=Depends(actor), calendar=Depends(calendar_service)):
        return run(lambda: calendar.skills(current))

    @router.post("/social/skills")
    def set_skills(command: cal.Skills, current=Depends(actor), calendar=Depends(calendar_service)):
        return run(lambda: calendar.skills(current, command))

    @router.post("/social/contact")
    def contact(command: d.Contact, current=Depends(actor), directory=Depends(directory_service)):
        return run(lambda: directory.contact(current, command))

    @router.post("/social/contact_rooms")
    def contact_rooms(
        command: d.ContactRooms, current=Depends(actor), directory=Depends(directory_service)
    ):
        return run(lambda: directory.contact_rooms(current, command.target))

    @router.post("/social/search")
    def search(command: d.Search, current=Depends(actor), directory=Depends(directory_service)):
        if storage_metrics.optional_deferred():
            storage_metrics.add("social", "optional_deferred")
            raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
        if not roster_limiter.allow(current.uid):
            raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
        return run(
            lambda: directory.search(
                current, command.query, command.offset, include_contacts=command.include_contacts
            )
        )

    @router.get("/rooms/{slug}/people_profiles")
    def people_profiles(
        slug: SlugPath, current=Depends(actor), directory=Depends(directory_service)
    ):
        if not roster_limiter.allow(current.uid):
            raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
        return run(lambda: directory.people_profiles(current, slug))

    @router.get("/social/catalogue")
    def catalogue(current=Depends(actor), directory=Depends(directory_service)):
        return run(lambda: directory.catalogue(current))

    @router.get("/social/invitations")
    def invitations(current=Depends(actor), directory=Depends(directory_service)):
        return run(lambda: directory.inbox(current))

    @router.post("/social/invite_answer")
    def invite_answer(
        command: d.AnswerInvite, current=Depends(actor), directory=Depends(directory_service)
    ):
        return run(lambda: directory.answer(current, command))

    @router.post("/rooms/{slug}/invite_friend")
    def invite_friend(
        slug: SlugPath,
        command: d.InviteFriend,
        current=Depends(actor),
        directory=Depends(directory_service),
    ):
        return run(lambda: directory.invite(current, slug, command))

    @router.get("/social/me")
    def me(current=Depends(actor), social=Depends(service)):
        return run(lambda: social.me(current))

    @router.post("/social/room_groups")
    def room_groups(command: GroupCommand, current=Depends(actor), social=Depends(service)):
        return run(lambda: change_groups(social, current, command))

    @router.post("/social/appearance")
    def appearance(command: m.AppearanceUpdate, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.set_appearance(current, command))

    @router.post("/social/profile")
    def profile(command: m.Profile, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.set_profile(current, command))

    @router.post("/social/friend")
    def friend(command: m.Friend, current=Depends(actor), social=Depends(service)):
        if command.action == "request" and not roster_limiter.allow(current.uid):
            raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
        return run(lambda: social.friend(current, command))

    @router.post("/social/read_notice")
    def read_notice(command: m.NoticeRead, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.read_notice(current, command))

    @router.get("/rooms/{slug}/chat")
    def chat(slug: SlugPath, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.chat(current, slug))

    @router.post("/rooms/{slug}/chat/page")
    def chat_page(
        slug: SlugPath, command: m.ChatPage, current=Depends(actor), social=Depends(service)
    ):
        return run(lambda: social.chat(current, slug, command.before))

    @router.post("/rooms/{slug}/chat/send")
    def chat_send(
        slug: SlugPath, command: m.ChatSend, current=Depends(actor), social=Depends(service)
    ):
        return run(lambda: social.send(current, slug, command))

    @router.post("/rooms/{slug}/chat/hide")
    def chat_hide(
        slug: SlugPath, command: m.ChatHide, current=Depends(actor), social=Depends(service)
    ):
        return run(lambda: social.hide(current, slug, command))

    @router.post("/rooms/{slug}/chat/local_page")
    def local_chat_page(
        slug: SlugPath, command: m.LocalChatAccess, current=Depends(actor), social=Depends(service)
    ):
        if not realtime_enabled():
            raise HTTPException(503, "REALTIME_DISABLED")
        return run(lambda: social.local_chat(current, slug, "page", command))

    @router.post("/rooms/{slug}/chat/local_send")
    def local_chat_send(
        slug: SlugPath, command: m.LocalChatSend, current=Depends(actor), social=Depends(service)
    ):
        if not realtime_enabled():
            raise HTTPException(503, "REALTIME_DISABLED")
        return run(lambda: social.local_chat(current, slug, "send", command))

    @router.post("/rooms/{slug}/chat/local_hide")
    def local_chat_hide(
        slug: SlugPath, command: m.LocalChatHide, current=Depends(actor), social=Depends(service)
    ):
        if not realtime_enabled():
            raise HTTPException(503, "REALTIME_DISABLED")
        return run(lambda: social.local_chat(current, slug, "hide", command))

    @router.post("/rooms/{slug}/chat/cleanup")
    def chat_cleanup(
        slug: SlugPath, command: m.Model, current=Depends(actor), social=Depends(service)
    ):
        return run(lambda: social.cleanup_chat(current, slug))

    @router.post("/rooms/{slug}/favourite")
    def favourite(
        slug: SlugPath, command: m.Favourite, current=Depends(actor), social=Depends(service)
    ):
        return run(lambda: social.favourite(current, slug, command))

    @router.get("/rooms/{slug}/recipients")
    def recipients(slug: SlugPath, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.recipients(current, slug))

    @router.post("/rooms/{slug}/ping")
    def ping(slug: SlugPath, command: m.Ping, current=Depends(actor), social=Depends(service)):
        return run(lambda: social.ping(current, slug, command))

    def register(action, model):
        def endpoint(slug: SlugPath, command, current=Depends(actor), social=Depends(service)):
            if not realtime_enabled():
                raise HTTPException(503, "REALTIME_DISABLED")
            return run(lambda: social.location(current, slug, action, command))

        endpoint.__annotations__["command"] = model
        endpoint.__name__ = "location_" + action
        router.add_api_route("/rooms/{slug}/location/" + action, endpoint, methods=["POST"])

    for action, model in {
        "propose": m.Proposal,
        "answer": m.ProposalAnswer,
        "cancel": m.ProposalCancel,
        "move": m.Move,
        "recover_gossip": m.GossipRecover,
    }.items():
        register(action, model)

    @router.post("/rooms/{slug}/ticket")
    def ticket(
        slug: SlugPath,
        command: m.TicketRequest,
        request: Request,
        current=Depends(actor),
        social=Depends(service),
    ):
        if not realtime_enabled():
            raise HTTPException(503, "REALTIME_DISABLED")
        if not allowed_origin(command.origin):
            raise HTTPException(403, "ACCESS_DENIED")
        run(lambda: social.access(current, slug, admission=False))
        authorization = request.headers.get("authorization", "")
        return {
            "ticket": hub.issue(current.uid, slug, command.origin, authorization),
            "protocol_version": 1,
        }

    def authorize(ticket, admission=True):
        available()
        if not enabled() or not realtime_enabled() or not allowed_origin(ticket.origin):
            raise RoomError(403, "REALTIME_REVOKED")
        # The credential was independently verified at ticket issuance, but
        # current identity admission and room membership must be verified again.
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/api/sameplace/realtime",
                "headers": [(b"authorization", ticket.authorization.encode("latin-1"))],
            }
        )
        try:
            current = Actor.model_validate(identify(request))
            require(current.uid == ticket.uid)
            social = service()
            access = run(lambda: social.access(current, ticket.slug, admission=admission))
            return current, social, access
        except Exception as error:
            circuit.observe(error)
            raise

    @router.websocket("/realtime")
    async def realtime(socket: WebSocket):
        origin = socket.headers.get("origin", "")
        if (
            not enabled()
            or not realtime_enabled()
            or socket.url.query
            or not allowed_origin(origin)
        ):
            await socket.close(code=4403)
            return
        if not hub.begin_handshake():
            await socket.close(code=1013)
            return
        handshake = True
        ticket = None
        connection = None
        reader = None
        pump = None
        send_lock = asyncio.Lock()
        wake_token = None
        wake_meeting = None
        accepted = False
        connected_at = hub.clock()
        last_ping = None
        ping_count = 0
        max_ping_gap_ms = 0
        stage = "handshake"
        close_reason = "unknown"
        close_code = None
        realtime_cursor = SocketCursor() if realtime_driver is not None else None

        async def emit(frame):
            async with send_lock:
                await send_frame(socket, frame)

        async def heartbeat(frame):
            nonlocal last_ping, ping_count, max_ping_gap_ms
            if frame == {"type": "ping"} or (
                set(frame) == {"type", "network_bad"}
                and frame["type"] == "ping"
                and type(frame["network_bad"]) is bool
            ):
                if not hub.ping(ticket.slug, ticket.uid, connection, frame.get("network_bad")):
                    raise RoomError(403, "INVALID_FRAME")
                received = hub.clock()
                if last_ping is not None:
                    max_ping_gap_ms = max(max_ping_gap_ms, round((received - last_ping) * 1000))
                last_ping = received
                ping_count += 1
                await emit({"type": "pong"})
                return True
            return False

        try:
            await socket.accept()
            accepted = True
            first = await asyncio.wait_for(receive_frame(socket), 5)
            secret = first.get("ticket")
            if (
                set(first) != {"type", "ticket"}
                or first.get("type") != "auth"
                or not isinstance(secret, str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{43}", secret)
            ):
                raise RoomError(403, "TICKET_INVALID")
            ticket = hub.consume(secret, origin)
            epoch = hub.version()
            current, social, access = await run_in_threadpool(authorize, ticket)
            if media_enabled():
                # Apply the trial/verified room ceiling to admission, not only camera count.
                access = {
                    **access,
                    "limits": {
                        **access["limits"],
                        "capacity_ceiling": min(
                            access["limits"]["capacity_ceiling"], media_capacity()
                        ),
                    },
                }
            connection = hub.admit(ticket, access, epoch)
            with hub.lock:
                wake_meeting = hub.meetings[ticket.slug].id
            wake_token = hub.wakeups.subscribe(wake_meeting)
            wake = wake_token[1]
            last_activity = None
            projection_retry = ProjectionRetry()
            await run_in_threadpool(social.visit, current, ticket.slug)
            hub.end_handshake()
            handshake = False
            connected_at = hub.clock()
            last_auth = connected_at
            last = None
            last_media = None
            media_window = hub.clock()
            media_count = 0
            moderation_count = 0
            hint_window, hint_count = hub.clock(), 0

            async def maintain_activity():
                if activity_runtime is not None:
                    try:
                        await run_in_threadpool(
                            activity_runtime.maintain,
                            activity_host,
                            current,
                            ticket.slug,
                            connection,
                        )
                    except Exception as error:
                        circuit.observe(error)

            pump = InputPump(lambda: receive_frame(socket), heartbeat)
            reader = asyncio.create_task(pump.next())
            while enabled() and realtime_enabled():
                stage = "lease"
                wake.clear()
                if not hub.alive(ticket.slug, ticket.uid, connection):
                    raise RoomError(403, "REALTIME_REVOKED")
                if circuit.remaining():
                    raise RoomError(503, "STORAGE_UNAVAILABLE")
                if hub.clock() - last_auth >= AUTH_SECONDS:
                    stage = "reauthorize"
                    await run_in_threadpool(authorize, ticket, False)
                    last_auth = hub.clock()
                stage = "snapshot"
                initial_snapshot = last is None
                if initial_snapshot:
                    # Finish initial generation registration/recovery before publishing
                    # the first snapshot. Subsequent heartbeats remain memory-only
                    # unless the normal maintenance change/deadline gate is due.
                    await maintain_activity()
                snapshot = (
                    activity_runtime.snapshot(ticket.slug, ticket.uid, connection)
                    if activity_runtime is not None
                    else hub.snapshot(ticket.slug, ticket.uid, connection)
                )
                revision = (snapshot["sequence"], snapshot["inbox_revision"])
                if revision != last:
                    await emit(snapshot)
                    last = revision
                stage = "media"
                media_result = media.state(
                    ticket.slug, ticket.uid, connection, expected_sequence=snapshot["sequence"]
                )
                if media_result is not None:
                    media_view, signals = media_result
                    if media_view != last_media:
                        await emit(media_view or {"type": "media.disabled"})
                        last_media = media_view
                    for signal in signals:
                        await emit(signal)
                stage = "projection"
                if activity_runtime is not None:
                    key = live_projection.projection_key(snapshot)
                    with hub.lock:
                        meeting = hub.meetings.get(ticket.slug)
                        realtime_scope = getattr(meeting, "realtime_scope", None)
                    if realtime_scope and key is not None and key[4] == realtime_scope[0]:
                        key = None
                    if key is None:
                        last_activity = None
                        projection_retry.ready(None, last_activity, hub.clock())
                    elif projection_retry.ready(key, last_activity, hub.clock()):
                        try:
                            frame = await run_in_threadpool(
                                live_projection.project,
                                activity_runtime,
                                activity_host,
                                current,
                                ticket.slug,
                                key,
                            )
                        except Exception as error:
                            circuit.observe(error)
                            frame = live_projection.envelope(key, code="ACTIVITY_UNAVAILABLE")
                        if frame is not None and live_projection.current(
                            activity_runtime, ticket.slug, current, key
                        ):
                            if len(json.dumps(frame)) > 95000:
                                frame = live_projection.envelope(key, code="ACTIVITY_UNAVAILABLE")
                            await emit(frame)
                            last_activity = key
                            if not frame["code"]:
                                projection_retry.succeeded()
                            else:
                                projection_retry.failed(hub.clock())
                        else:
                            # Obsolete proof or an in-flight revision change: do not spin at 1 Hz.
                            projection_retry.failed(hub.clock())
                if realtime_driver is not None and realtime_cursor.fence is not None:
                    packet = await realtime_driver.latest(
                        current, ticket.slug, connection, realtime_cursor
                    )
                    notice = realtime_cursor.take_notice()
                    if notice is not None:
                        await emit(notice)
                    if packet is not None:
                        stage = "game_snapshot_send"
                        await send_latest_snapshot(
                            realtime_driver, realtime_cursor, packet, send_lock, socket.send_text
                        )
                stage = "maintenance"
                if not initial_snapshot:
                    await maintain_activity()
                stage = "wait_input"
                if await wait_for_input(reader, wake):
                    stage = "handle_input"
                    frame = reader.result()
                    if (
                        realtime_driver is not None
                        and isinstance(frame.get("type"), str)
                        and frame["type"].startswith(PREFIX)
                    ):
                        response = await realtime_driver.receive(
                            current, ticket.slug, connection, realtime_cursor, frame
                        )
                        if response is not None:
                            await emit(response)
                    elif (
                        frame.get("type") == "activity.hint"
                        and activity_runtime is not None
                        and activity_runtime.spaces
                    ):
                        from ..activities import defense_hints

                        if hub.clock() - hint_window >= 60:
                            hint_window, hint_count = hub.clock(), 0
                        hint_count += 1
                        if hint_count <= 60:
                            defense_hints.receive(hub, ticket.slug, ticket.uid, connection, frame)
                    elif isinstance(frame.get("type"), str) and frame["type"].startswith("media."):
                        # Bounded memory and provider calls even for non-joined tabs.
                        if hub.clock() - media_window >= 60:
                            media_window, media_count, moderation_count = hub.clock(), 0, 0
                        media_count += 1
                        if media_count > 280:
                            raise RoomError(429, "MEDIA_BUSY")
                        permission = None
                        epoch = hub.version()
                        if media_enabled() and frame["type"] in {"media.mode", "media.mute"}:
                            moderation_count += 1
                            if moderation_count > 6:
                                await emit({"type": "media.error", "code": "MEDIA_BUSY"})
                                reader = asyncio.create_task(pump.next())
                                continue
                            _, _, latest = await run_in_threadpool(authorize, ticket, False)
                            permission = latest.get("media_permission")
                        with hub.lock:
                            code = (
                                "MEDIA_RETRY"
                                if permission is not None and epoch != hub.version()
                                else media.command(
                                    ticket.slug, ticket.uid, connection, frame, permission
                                )
                            )
                        if code:
                            await emit({"type": "media.error", "code": code})
                        else:
                            # Signaling, track changes and moderation can affect peers
                            # without advancing the room or activity revision.
                            hub.wakeups.notify(wake_meeting)
                    else:
                        raise RoomError(403, "INVALID_FRAME")
                    reader = asyncio.create_task(pump.next())
            raise RoomError(503, "REALTIME_DISABLED")
        except WebSocketDisconnect as error:
            if pump:
                await pump.stop()
            close_reason = "peer_disconnect"
            close_code = error.code
            if close_code == 4000 and getattr(error, "reason", "") in {
                "HEARTBEAT_TIMEOUT",
                "INVALID_SERVER_FRAME",
                "WS_TRANSPORT_ERROR",
                "SNAPSHOT_TIMEOUT",
                "CLIENT_RECONNECT",
            }:
                close_reason = "client_" + error.reason.lower()
        except (RoomError, HTTPException) as error:
            if pump:
                await pump.stop()
            code = error.code if isinstance(error, RoomError) else str(error.detail)
            status = error.status if isinstance(error, RoomError) else error.status_code
            close_reason = code if re.fullmatch(r"[A-Z_]{3,50}", code) else "room_error"
            close_code = (
                4403 if status in {401, 403, 404} else 4409 if status in {409, 429} else 1013
            )
            if accepted:
                try:
                    await send_frame(
                        socket,
                        {
                            "type": "error",
                            "code": code
                            if re.fullmatch(r"[A-Z_]{3,50}", code)
                            else "REALTIME_UNAVAILABLE",
                        },
                    )
                    await socket.close(
                        code=4403
                        if status in {401, 403, 404}
                        else 4409
                        if status in {409, 429}
                        else 1013
                    )
                except (RuntimeError, WebSocketDisconnect, TimeoutError):
                    pass
        except (ValueError, RuntimeError, TimeoutError, TypeError, InputOverload) as error:
            if pump:
                await pump.stop()
            close_reason = type(error).__name__
            close_code = 4400
            if accepted:
                try:
                    await socket.close(code=4400)
                except (RuntimeError, WebSocketDisconnect):
                    pass
        except Exception as error:
            if pump:
                await pump.stop()
            close_reason = type(error).__name__
            close_code = 1013
            circuit.observe(error)
            if accepted:
                try:
                    await send_frame(socket, {"type": "error", "code": "REALTIME_UNAVAILABLE"})
                    await socket.close(code=1013)
                except (RuntimeError, WebSocketDisconnect, TimeoutError):
                    pass
        finally:
            if connection is not None:
                ended = hub.clock()
                logging.getLogger(__name__).info(
                    "sameplace.ws.closed trace=%s reason=%s code=%s stage=%s online_ms=%d ping_age_ms=%d ping_count=%d max_ping_gap_ms=%d",
                    sha256(connection.encode()).hexdigest()[:12],
                    close_reason,
                    close_code,
                    stage,
                    max(0, round((ended - connected_at) * 1000)),
                    -1 if last_ping is None else max(0, round((ended - last_ping) * 1000)),
                    ping_count,
                    max_ping_gap_ms,
                )
            if wake_token is not None:
                hub.wakeups.unsubscribe(wake_meeting, wake_token)
            if handshake:
                hub.end_handshake()
            if reader:
                reader.cancel()
                await asyncio.gather(reader, return_exceptions=True)
            if pump:
                await pump.stop()
            if ticket and connection:
                transient = transient_socket_loss(close_reason, close_code)
                media.disconnect(ticket.slug, ticket.uid, connection, transient=transient)
                before = None
                if activity_runtime is not None:
                    with hub.lock:
                        meeting = hub.meetings.get(ticket.slug)
                        if meeting is not None:
                            before = (meeting.room_id, meeting.id)
                hub.leave(ticket.slug, ticket.uid, connection, transient=transient)
                if before is not None:
                    try:
                        await run_in_threadpool(
                            lambda: activity_runtime.departure(
                                activity_host(), ticket.slug, *before
                            )
                        )
                    except Exception as error:
                        circuit.observe(error)

    return router
