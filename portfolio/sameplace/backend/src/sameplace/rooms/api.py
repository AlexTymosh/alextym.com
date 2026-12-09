"""HTTP adapter for room core; all object authorization lives in RoomService."""

from contextlib import nullcontext
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from fastapi.responses import JSONResponse
from . import models as m
from .service import RoomError, RoomService
from .quota import QuotaCircuit
from .rate_limit import RequestLimiter
from .store import FirestoreStore
from ..activities.catalogue import CatalogueService
from ..activities.catalogue_models import CatalogueChange, LicenceChange

SlugPath = Annotated[
    str, Path(min_length=3, max_length=48, pattern=r"^[a-z0-9][a-z0-9-]*[a-z0-9]$")
]


class PrivateRoute(APIRoute):
    max_body_bytes = 16384
    feature_enabled = staticmethod(lambda: True)

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            # Never echo invalid request bodies, bearer credentials, or invitation tokens.
            try:
                if not self.feature_enabled():
                    raise HTTPException(404, "Not found")
                if request.method == "POST":
                    if (
                        request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                        != "application/json"
                    ):
                        raise HTTPException(415, "INVALID_CONTENT_TYPE")
                    size = 0
                    chunks = []
                    async for chunk in request.stream():
                        size += len(chunk)
                        if size > self.max_body_bytes:
                            raise HTTPException(413, "REQUEST_TOO_LARGE")
                        chunks.append(chunk)
                    body = b"".join(chunks)

                    async def receive():
                        return {"type": "http.request", "body": body, "more_body": False}

                    request = Request(request.scope, receive=receive)
                result = await handler(request)
            except RequestValidationError:
                result = JSONResponse({"detail": "INVALID_REQUEST"}, status_code=422)
            except RoomError as error:
                result = JSONResponse({"detail": error.code}, status_code=error.status)
            except HTTPException as error:
                result = JSONResponse(
                    {"detail": error.detail}, status_code=error.status_code, headers=error.headers
                )
            result.headers["Cache-Control"] = "no-store"
            result.headers["Referrer-Policy"] = "no-referrer"
            return result

        return handle


def make_room_router(
    identify,
    database_provider,
    enabled=lambda: True,
    *,
    on_change=None,
    circuit=None,
    limiter=None,
    prepare_create=None,
    capacity_guard=None,
    activity_fence=None,
    activity_policy_guard=None,
    edition_workshop_enabled=False,
):
    class EnabledRoute(PrivateRoute):
        feature_enabled = staticmethod(enabled)

    router = APIRouter(
        prefix="/sameplace",
        tags=["sameplace-room-core"],
        route_class=EnabledRoute,
        include_in_schema=False,
    )

    circuit = circuit if circuit is not None else QuotaCircuit()
    limiter = limiter if limiter is not None else RequestLimiter()

    def available():
        remaining = circuit.remaining()
        if remaining:
            raise HTTPException(503, "STORAGE_UNAVAILABLE", headers={"Retry-After": str(remaining)})

    def actor(request: Request, _available=Depends(available)):
        try:
            current = m.Actor.model_validate(identify(request))
            if request.method == "POST" and not limiter.allow(current.uid):
                raise HTTPException(429, "RATE_LIMIT", headers={"Retry-After": "60"})
            return current
        except Exception as exc:
            circuit.observe(exc)
            raise

    def service():
        try:
            database, transactional = database_provider()
            return RoomService(
                FirestoreStore(database, transactional),
                prepare_create=prepare_create,
                activity_fence=activity_fence,
            )
        except Exception as exc:
            circuit.observe(exc)
            raise HTTPException(503, "STORAGE_UNAVAILABLE") from exc

    def run(callback):
        try:
            return callback()
        except RoomError:
            raise
        except Exception as exc:
            circuit.observe(exc)
            # No provider details, request payload or credentials returned.
            raise HTTPException(503, "STORAGE_UNAVAILABLE", headers={"Retry-After": "60"}) from exc

    def policy_change(callback, notify=None):
        guard = activity_policy_guard() if activity_policy_guard is not None else nullcontext()
        with guard:
            result = run(callback)
            if notify is not None:
                notify(result)
            return result

    @router.get("/activities/catalogue")
    def activity_catalogue(current=Depends(actor), rooms=Depends(service)):
        return run(lambda: CatalogueService(rooms.store).read(current))

    @router.post("/admin/activity_catalogue")
    def update_activity_catalogue(
        command: CatalogueChange, current=Depends(actor), rooms=Depends(service)
    ):
        def notify(result):
            if on_change is not None:
                on_change("catalogue", result, command)

        return policy_change(lambda: CatalogueService(rooms.store).change(current, command), notify)

    @router.post("/admin/activity_licence")
    def update_activity_licence(
        command: LicenceChange, current=Depends(actor), rooms=Depends(service)
    ):
        def notify(result):
            if on_change is not None:
                on_change(
                    "catalogue" if command.uid is not None else "activity_licence", result, command
                )

        return policy_change(
            lambda: CatalogueService(rooms.store, activity_fence).licence(current, command), notify
        )

    # Private Alpha: no hosted authoring endpoints in production composition.
    # Explicit injection is reserved for isolated tests; no request/env override.
    if edition_workshop_enabled:
        from ..activities.edition_api import register_edition_routes
        from ..activities.edition_library import MAX_WIRE_BYTES

        class EditionWriteRoute(EnabledRoute):
            max_body_bytes = MAX_WIRE_BYTES

        register_edition_routes(router, actor, service, run, EditionWriteRoute)

    @router.get("/identity")
    def identity(current=Depends(actor), rooms=Depends(service)):
        return run(lambda: rooms.identity(current))

    @router.get("/rooms")
    def list_rooms(current=Depends(actor), rooms=Depends(service)):
        return run(lambda: rooms.list_rooms(current))

    @router.post("/rooms")
    def create(command: m.CreateRoom, current=Depends(actor), rooms=Depends(service)):
        return run(lambda: rooms.create(current, command))

    @router.get("/rooms/{slug}")
    def get(slug: SlugPath, current=Depends(actor), rooms=Depends(service)):
        return run(lambda: rooms.get(current, slug))

    @router.post("/rooms/{slug}/video_preferences")
    def save_video_preferences(
        slug: SlugPath, command: m.VideoPreferences, current=Depends(actor), rooms=Depends(service)
    ):
        return run(lambda: rooms.save_video_preferences(current, slug, command))

    @router.post("/redeem")
    def redeem(command: m.Redeem, current=Depends(actor), rooms=Depends(service)):
        def notify(result):
            if on_change is not None:
                on_change("redeem", result, command)

        return policy_change(lambda: rooms.redeem(current, command), notify)

    @router.post("/admin/approval")
    def approval(command: m.Approval, current=Depends(actor), rooms=Depends(service)):
        return policy_change(lambda: rooms.approve(current, command))

    @router.post("/admin/limits")
    def limits(command: m.Limits, current=Depends(actor), rooms=Depends(service)):
        def notify(result):
            if on_change is not None:
                on_change("limits", result, command)

        return policy_change(lambda: rooms.limits(current, command), notify)

    def register(action, model):
        # Register typed commands once; no arbitrary action names from the client.
        def endpoint(slug: SlugPath, command, current=Depends(actor), rooms=Depends(service)):
            guard = nullcontext()
            if action == "update" and capacity_guard is not None:
                current_view = run(lambda: rooms.get(current, slug))
                if not current_view["is_owner"]:
                    raise RoomError(403, "ACCESS_DENIED")
                guard = capacity_guard(slug, command.capacity)

            def notify(result):
                if on_change is not None:
                    on_change(action, result, command)

            with guard:
                return policy_change(lambda: rooms.change(current, slug, action, command), notify)

        endpoint.__annotations__["command"] = model
        endpoint.__name__ = "room_" + action
        router.add_api_route("/rooms/{slug}/" + action, endpoint, methods=["POST"])

    for action, model in {
        "update": m.UpdateRoom,
        "design": m.DesignRoom,
        "archive": m.Versioned,
        "restore": m.Versioned,
        "roles": m.SetRoles,
        "block": m.MemberCommand,
        "remove": m.MemberCommand,
        "unblock": m.MemberCommand,
        "invite": m.Invite,
        "revoke_invite": m.RevokeInvite,
        "propose_transfer": m.MemberCommand,
        "cancel_transfer": m.Versioned,
        "accept_transfer": m.TransferAccept,
    }.items():
        register(action, model)
    return router
