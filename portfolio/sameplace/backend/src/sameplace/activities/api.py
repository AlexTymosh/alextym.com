"""Injectable ASGI transport for SP06 integration tests; not production-mounted.

Reuse existing PrivateRoute bounds and errors. Authentication, per-request rate
limiting and proof capture are injected by the existing project composition.
No alternate cookie, database client or websocket is introduced here.
"""

import logging
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from ..contracts.activity import Contract
from ..contracts.activity_runtime import ActivityCommand, OpaqueId, Revision
from ..rooms.api import PrivateRoute, SlugPath
from ..rooms.service import RoomError
from ..rooms.transition_metrics import transition_metrics
from .ports import ActivityError
from ..social.company import RosterLimiter
from .session_models import CreateSession, SessionIntent
from .templates import TemplateDraft, TemplateLibrary, TemplateRevision


class ConnectionRequest(Contract):
    connection_id: OpaqueId


class CreateRequest(ConnectionRequest):
    command: CreateSession


class IntentRequest(ConnectionRequest):
    command: SessionIntent


class MoveRequest(ConnectionRequest):
    command: ActivityCommand


class ViewRequest(ConnectionRequest):
    activity_id: OpaqueId
    notebook_offset: Annotated[int, Field(ge=0, le=9007199254740991)] | None = None
    notebook_revision: Revision | None = None
    table_rankings: bool = False


class ListRequest(ConnectionRequest):
    offset: Annotated[int, Field(ge=0, le=200)] = 0
    limit: Annotated[int, Field(ge=1, le=20)] = 20


class UnfinishedRequest(Contract):
    offset: Annotated[int, Field(ge=0, le=100)] = 0


class TemplateCreateRequest(ConnectionRequest):
    command: TemplateDraft


class TemplateReviseRequest(ConnectionRequest):
    command: TemplateRevision


class TemplateReadRequest(ConnectionRequest):
    template_id: OpaqueId
    revision: Annotated[int, Field(ge=1, le=20)]


def make_activity_router(
    actor_dependency,
    host_dependency,
    presence,
    *,
    enabled,
    after_commit,
    prefix="/sameplace",
    runtime=None,
):
    class EnabledRoute(PrivateRoute):
        feature_enabled = staticmethod(enabled)

    router = APIRouter(prefix=prefix, route_class=EnabledRoute, include_in_schema=False)

    def execute(actor, host, slug, body, operation, *, mutation=False, activity_id=None):
        stage = "presence_capture"
        try:
            proof = presence.capture(slug, actor.uid, body.connection_id)
            stage = "recovery"
            if runtime is not None:
                runtime.recover(host, actor, slug, proof)
            stage = "operation"
            if activity_id is not None:
                proof.require_activity(actor.uid, activity_id)
            result = operation(proof)
            stage = "response_authorization"
            if isinstance(result, dict) and "session_page" in result:
                host.authorize_response(actor, slug, result["session_page"])
            if mutation:
                # A notification failure does not undo a committed receipt. Reconnect
                # or same-ID retry recovers it. Composition supplies bounded fanout.
                try:
                    after_commit(slug, proof, result)
                except Exception:
                    pass
            if runtime is not None and mutation:
                stage = "departure"
                runtime.departure(host, slug, proof.room_id, proof.meeting_id)
            stage = "response_authorization"
            # Fresh room ACL after commit/read; never return a prior projection to a
            # removed member. The production composition must also invalidate leases.
            host.authorize_response(actor, slug, result)
            stage = "presence_verify"
            latest = presence.verify(slug, actor.uid, proof)
            if activity_id is not None and proof.scope_members is not None:
                latest.require_activity(actor.uid, activity_id)
                if latest.scope_id != proof.scope_id:
                    raise RoomError(409, "RETRY_REALTIME")
            return result
        except RoomError as error:
            if error.status in {409, 503}:
                code = error.code if re.fullmatch(r"[A-Z_]{3,50}", error.code) else "UNKNOWN"
                logging.getLogger(__name__).info(
                    "Activity request rejected at %s (%s)", stage, code
                )
            raise
        except ActivityError as error:
            code = (
                error.code if re.fullmatch(r"[A-Z_]{3,50}", error.code) else "ACTIVITY_UNAVAILABLE"
            )
            status = (
                404
                if code == "ACTIVITY_NOT_FOUND"
                else 409
                if code in {"MODULE_VERSION_UNAVAILABLE", "NOT_SUPPORTED"}
                else 422
            )
            raise RoomError(status, code) from None
        except HTTPException:
            raise
        except Exception as error:
            # Exception text, traceback locals and command data may contain private state.
            logging.getLogger(__name__).warning(
                "Activity adapter failed at %s (%s)", stage, type(error).__name__
            )
            raise RoomError(503, "ACTIVITY_UNAVAILABLE") from None

    unfinished_limiter = RosterLimiter()

    @router.post("/activity/unfinished")
    def unfinished(
        body: UnfinishedRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        # Account read: no live proof is needed to inspect the actor's own metadata.
        # Never expose a lifecycle mutation on this path.
        if runtime is None or not runtime.spaces:
            raise RoomError(404, "ACTIVITY_NOT_FOUND")
        if not unfinished_limiter.allow(actor.uid):
            raise RoomError(429, "RATE_LIMIT")
        from .unfinished import unfinished_page

        try:
            return unfinished_page(host, actor, body.offset)
        except RoomError:
            raise
        except Exception as error:
            logging.getLogger(__name__).warning(
                "Unfinished directory failed (%s)", type(error).__name__
            )
            raise RoomError(503, "ACTIVITY_UNAVAILABLE") from None

    @router.post("/rooms/{slug}/activity/create")
    def create(
        slug: SlugPath,
        body: CreateRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        if runtime is not None and runtime.spaces:
            from .space_runtime import start_space

            return execute(
                actor,
                host,
                slug,
                body,
                lambda proof: start_space(runtime, host, actor, slug, proof, body.command),
                mutation=True,
            )
        if runtime is not None and runtime.targeted:
            raise RoomError(403, "ACCESS_DENIED")
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.create(actor, slug, body.command, proof),
            mutation=True,
        )

    @router.post("/rooms/{slug}/activity/intent")
    def intent(
        slug: SlugPath,
        body: IntentRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        if runtime is not None and runtime.targeted and body.command.action == "configure":
            raise RoomError(403, "ACCESS_DENIED")
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.lifecycle(actor, slug, body.command, proof),
            mutation=True,
            activity_id=body.command.activity_id,
        )

    @router.post("/rooms/{slug}/activity/command")
    def command(
        slug: SlugPath,
        body: MoveRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.command(actor, slug, body.command, proof),
            mutation=True,
            activity_id=body.command.activity_id,
        )

    @router.post("/rooms/{slug}/activity/view")
    def view(
        slug: SlugPath,
        body: ViewRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        if (body.notebook_offset is None) != (body.notebook_revision is None) or (
            body.table_rankings and body.notebook_offset is not None
        ):
            raise RoomError(422, "INVALID_REQUEST")

        def read(proof):
            if body.table_rankings:
                return host.view(actor, slug, body.activity_id, proof, table_rankings=True)
            if body.notebook_offset is not None:
                return host.view(
                    actor,
                    slug,
                    body.activity_id,
                    proof,
                    notebook_offset=body.notebook_offset,
                    notebook_revision=body.notebook_revision,
                )
            return host.view(actor, slug, body.activity_id, proof)

        return execute(actor, host, slug, body, read, activity_id=body.activity_id)

    @router.post("/rooms/{slug}/activity/list")
    def list_sessions(
        slug: SlugPath,
        body: ListRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.list_sessions(
                actor,
                slug,
                offset=body.offset,
                limit=body.limit,
                scoped=bool(runtime and runtime.spaces),
                proof=proof,
            ),
        )

    @router.post("/rooms/{slug}/activity/result")
    def result(
        slug: SlugPath,
        body: ViewRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.result_view(actor, slug, body.activity_id, proof),
        )

    @router.post("/rooms/{slug}/activity/presentations")
    def presentations(
        slug: SlugPath,
        body: ViewRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: host.presentation_options(actor, slug, body.activity_id, proof),
            activity_id=body.activity_id,
        )

    def library(host):
        return TemplateLibrary(host.store, host.registry, host.access_for, epoch=host._epoch)

    @router.post("/rooms/{slug}/activity/template_list")
    def template_list(
        slug: SlugPath,
        body: ConnectionRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(actor, host, slug, body, lambda proof: library(host).list(actor, slug))

    @router.post("/rooms/{slug}/activity/template_create")
    def template_create(
        slug: SlugPath,
        body: TemplateCreateRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor, host, slug, body, lambda proof: library(host).create(actor, slug, body.command)
        )

    @router.post("/rooms/{slug}/activity/template_revise")
    def template_revise(
        slug: SlugPath,
        body: TemplateReviseRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor, host, slug, body, lambda proof: library(host).revise(actor, slug, body.command)
        )

    @router.post("/rooms/{slug}/activity/template_read")
    def template_read(
        slug: SlugPath,
        body: TemplateReadRequest,
        actor=Depends(actor_dependency),
        host=Depends(host_dependency),
    ):
        return execute(
            actor,
            host,
            slug,
            body,
            lambda proof: library(host).read(actor, slug, body.template_id, body.revision),
        )

    if runtime is not None:
        from .runtime import LobbyRequest
        from .spaces import SpaceRequest

        @router.post("/rooms/{slug}/activity/space")
        def space(
            slug: SlugPath,
            body: SpaceRequest,
            actor=Depends(actor_dependency),
            host=Depends(host_dependency),
        ):
            with transition_metrics.measure("activity", body.action):
                return execute(
                    actor,
                    host,
                    slug,
                    body,
                    lambda proof: runtime.space_action(host, actor, slug, proof, body),
                )

        @router.post("/rooms/{slug}/activity/lobby")
        def lobby(
            slug: SlugPath,
            body: LobbyRequest,
            actor=Depends(actor_dependency),
            host=Depends(host_dependency),
        ):
            return execute(
                actor,
                host,
                slug,
                body,
                lambda proof: runtime.lobby_action(host, actor, slug, proof, body),
                mutation=False,
            )

        @router.post("/rooms/{slug}/activity/catalogue")
        def catalogue(
            slug: SlugPath,
            body: ConnectionRequest,
            actor=Depends(actor_dependency),
            host=Depends(host_dependency),
        ):
            return execute(
                actor, host, slug, body, lambda proof: runtime.catalogue(host, actor, slug, proof)
            )

        @router.post("/rooms/{slug}/activity/status")
        def status(
            slug: SlugPath,
            body: ConnectionRequest,
            actor=Depends(actor_dependency),
            host=Depends(host_dependency),
        ):
            def project(proof):
                lobby = runtime.lobby_action(
                    host,
                    actor,
                    slug,
                    proof,
                    LobbyRequest(connection_id=body.connection_id, action="view"),
                )
                sessions = host.list_sessions(
                    actor, slug, include_id=proof.scope_activity, scoped=runtime.spaces, proof=proof
                )
                host.authorize_response(actor, slug, sessions)
                return {
                    **lobby,
                    "session_page": sessions,
                    **runtime.catalogue(host, actor, slug, proof),
                }

            return execute(actor, host, slug, body, project)

    return router
