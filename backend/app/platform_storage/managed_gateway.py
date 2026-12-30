"""Narrow, disabled-by-default managed account file gateway.

No automatic profile attachment, public URL, generic S3 client or new Firebase
collection. A durable admission ticket is consumed before host identity work.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections.abc import Callable
from threading import BoundedSemaphore

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from .domain import MAX_OBJECT_BYTES, Disabled, Invalid
from .managed_client import UUID4, ManagedClient, ManagedReply, ManagedSettings
from .offline_file_service import IdentityDenied
from .offline_gateway import (
    BodyTooLarge,
    UnsupportedBody,
    _bounded_body,
    _credential,
    _media_type,
)
from .prepared_smoke import PREPARE, PreparedSmoke
from .synthetic_smoke import SMOKE_PNG

HEADERS = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


def isolated_images(raw: bytes) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if name.upper()
        in {
            "PATH",
            "SYSTEMROOT",
            "WINDIR",
            "TEMP",
            "TMP",
            "TMPDIR",
            "PYTHONPATH",
        }
    }
    try:
        out = subprocess.run(
            [sys.executable, "-m", "app.platform_storage.managed_images"],
            input=raw,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=env,
            timeout=10,
            check=True,
        )
        if len(out.stdout) > 500_000:
            raise Invalid("Image result too large")
        result = json.loads(out.stdout)
        if set(result) != {"avatar", "portrait"} or not all(
            isinstance(v, str) for v in result.values()
        ):
            raise Invalid("Invalid image result")
        return result
    except (OSError, ValueError, subprocess.SubprocessError):
        raise Invalid("Image processing failed") from None


def _uuid(raw: str) -> str:
    # Same opaque v4 identity in its compact or canonical representation.
    compact = raw.replace("-", "")
    if not UUID4.fullmatch(compact) or raw not in (
        compact,
        f"{compact[:8]}-{compact[8:12]}-{compact[12:16]}-{compact[16:20]}-{compact[20:]}",
    ):
        raise Invalid("Invalid asset identity")
    return compact


def _reply(reply: ManagedReply) -> Response:
    if reply.status not in (200, 201):
        return JSONResponse(
            {"detail": "Storage request denied or unavailable"},
            status_code=reply.status,
            headers=HEADERS,
        )
    if reply.media != "application/json":
        raise Invalid("Host response must not contain media")
    # The worker never returns locators or provider credentials.
    return Response(
        reply.body, media_type="application/json", headers=HEADERS, status_code=reply.status
    )


def build_managed_router(
    client: ManagedClient,
    verify_identity: Callable[[Request], str],
    image_processor: Callable[[bytes], dict[str, str]] = isolated_images,
    *,
    smoke: bool = False,
    prepared: PreparedSmoke | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/platform/files/v1")
    slots = BoundedSemaphore(1)

    if prepared:
        if not smoke:
            raise Disabled("Preparation requires synthetic mode")
        prepared.register(router)

        @router.post("/owner-ready", include_in_schema=False)
        async def owner_ready(request: Request):
            try:
                active = prepared.active()
                uid = await run_in_threadpool(verify_identity, request)
                if client.actor_allowed(uid, admin=True):
                    return JSONResponse(
                        {"expires_ms": active.expires_ms, "grant": prepared.claim()},
                        headers=HEADERS,
                    )
            except Exception:
                pass
            return JSONResponse({}, status_code=404, headers=HEADERS)

    async def perform(
        request: Request, action: str, asset: str | None = None, variant: str | None = None
    ):
        if not slots.acquire(blocking=False):
            return JSONResponse({"detail": "Storage busy"}, status_code=429, headers=HEADERS)
        try:
            # Only syntactically valid credential requests can spend a ticket.
            _credential(request)
            fields = {}
            if asset is not None:
                fields["asset"] = _uuid(asset)
            if variant is not None:
                if variant not in ("avatar", "portrait") or (smoke and variant != "portrait"):
                    raise Invalid("Invalid variant")
                fields["variant"] = variant
            if action == "upload":
                keys = request.headers.getlist("idempotency-key")
                if len(keys) != 1:
                    raise Invalid("One idempotency key required")
                fields["asset"] = _uuid(keys[0])
                media = _media_type(request)
            current = ManagedClient(prepared.admitted(request)) if prepared else client
            ticket = await run_in_threadpool(current.admit, action)
            uid = await run_in_threadpool(verify_identity, request)
            if not current.actor_allowed(uid, admin=action in {"usage", "stop"}):
                raise HTTPException(404, "Not found")
            if action == "upload":
                raw = await _bounded_body(
                    request, len(SMOKE_PNG) if smoke else MAX_OBJECT_BYTES, media
                )
                if smoke and (media != "image/png" or raw != SMOKE_PNG):
                    raise Invalid("Synthetic image required")
                fields["variants"] = await run_in_threadpool(image_processor, raw)
            if action == "read":
                permit = current.delivery(ticket=ticket, owner=current.owner(uid), **fields)
                return JSONResponse(permit, headers=HEADERS)
            result = await run_in_threadpool(
                current.request, action, ticket=ticket, owner=current.owner(uid), **fields
            )
            return _reply(result)
        except IdentityDenied:
            return JSONResponse(
                {"detail": "Verified identity required"}, status_code=401, headers=HEADERS
            )
        except HTTPException as error:
            return JSONResponse(
                {"detail": "Storage access denied"}, status_code=error.status_code, headers=HEADERS
            )
        except BodyTooLarge:
            return JSONResponse({"detail": "Image too large"}, status_code=413, headers=HEADERS)
        except UnsupportedBody:
            return JSONResponse({"detail": "Unsupported image"}, status_code=415, headers=HEADERS)
        except Invalid:
            return JSONResponse(
                {"detail": "Invalid storage request"}, status_code=422, headers=HEADERS
            )
        except Exception:
            return JSONResponse({"detail": "Storage unavailable"}, status_code=503, headers=HEADERS)
        finally:
            slots.release()

    @router.post("/uploads")
    async def upload(request: Request):
        return await perform(request, "upload")

    @router.get("/assets/{asset_id}")
    async def status(request: Request, asset_id: str):
        return await perform(request, "status", asset=asset_id)

    @router.post("/assets/{asset_id}/variants/{variant}/delivery")
    async def read(request: Request, asset_id: str, variant: str):
        return await perform(request, "read", asset=asset_id, variant=variant)

    @router.delete("/assets/{asset_id}")
    async def delete(request: Request, asset_id: str):
        return await perform(request, "delete", asset=asset_id)

    @router.get("/admin/usage")
    async def usage(request: Request):
        return await perform(request, "usage")

    @router.post("/admin/stop")
    async def stop(request: Request):
        return await perform(request, "stop")

    return router


def managed_router_from_env() -> APIRouter | None:
    try:
        prepared = None
        if os.environ.get(PREPARE, "false") != "false":
            prepared = PreparedSmoke(os.environ)
        config = prepared.config if prepared else ManagedSettings.from_env(os.environ)
        if config is None:
            return None
        from app.security.platform_storage_access import require_storage_account_identity

        return build_managed_router(
            ManagedClient(config),
            require_storage_account_identity,
            smoke=config.smoke,
            prepared=prepared,
        )
    except (Disabled, Invalid):
        # Never take the rest of the host down due to invalid storage configuration.
        return None
