"""Unmounted HTTP contract for isolated account-file acceptance only.

No module-global router, Firebase verifier, host registration or production
configuration. Do not mount this factory in the deployed FastAPI application.
"""

import asyncio
from collections.abc import Callable
from uuid import UUID

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response

from .domain import Conflict, Disabled, Forbidden, Invalid, NotFound
from .offline_file_service import IdentityDenied, OfflineAccountFileService
from .offline_upload_service import OfflineAccountUploadService, UploadReceipt
from .quota import QuotaExceeded

_HEADERS = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}
_MEDIA_TYPES = {"image/jpeg", "image/png", "image/webp"}
_MAX_CHUNKS = 1024
_BODY_TIMEOUT_SECONDS = 5


class BodyTooLarge(Invalid):
    pass


class UnsupportedBody(Invalid):
    pass


def _credential(request: Request) -> str:
    values = request.headers.getlist("authorization")
    if len(values) != 1:
        raise IdentityDenied("Verified identity required")
    raw = values[0]
    scheme, sep, token = raw.partition(" ")
    if (
        not sep
        or scheme.lower() not in {"bearer", "firebasesession"}
        or not 1 <= len(token) <= 8192
        or any(ord(c) <= 32 or ord(c) >= 127 for c in token)
    ):
        raise IdentityDenied("Verified identity required")
    return raw


def _asset_id(raw: str) -> UUID:
    try:
        value = UUID(raw)
    except ValueError:
        raise NotFound("Asset not found") from None
    if value.version != 4 or raw not in (str(value), value.hex):
        raise NotFound("Asset not found")
    return value


def _upload_id(request: Request) -> UUID:
    values = request.headers.getlist("idempotency-key")
    if len(values) != 1:
        raise Invalid("One idempotency key required")
    try:
        return _asset_id(values[0])
    except NotFound:
        raise Invalid("Invalid idempotency key") from None


def _media_type(request: Request) -> str:
    values = request.headers.getlist("content-type")
    encodings = request.headers.getlist("content-encoding")
    if (
        len(values) != 1
        or values[0].lower() not in _MEDIA_TYPES
        or (encodings and encodings != ["identity"])
    ):
        raise UnsupportedBody("Unsupported image media type")
    return values[0].lower()


async def _bounded_body(request: Request, maximum: int, media: str) -> bytes:
    """Read on the ASGI loop only after service admission and identity checks.

    Never call request.body(), accept multipart, or trust Content-Length as a
    substitute for the actual byte limit. Server/proxy buffer limits and native
    decoder isolation are still required before production exposure.
    """
    lengths = request.headers.getlist("content-length")
    declared = None
    if lengths:
        if len(lengths) != 1 or not 1 <= len(lengths[0]) <= 10 or not lengths[0].isascii():
            raise Invalid("Invalid content length")
        if not lengths[0].isdigit():
            raise Invalid("Invalid content length")
        declared = int(lengths[0])
        if declared > maximum:
            raise BodyTooLarge("Image body exceeds limit")
    buffer = bytearray()
    chunks = 0
    async with asyncio.timeout(_BODY_TIMEOUT_SECONDS):
        async for chunk in request.stream():
            if not chunk:
                continue
            chunks += 1
            if len(chunk) > maximum - len(buffer) or chunks > _MAX_CHUNKS:
                raise BodyTooLarge("Image body exceeds limit")
            buffer.extend(chunk)
    if not buffer or (declared is not None and declared != len(buffer)):
        raise Invalid("Invalid image body length")
    valid = {
        "image/jpeg": buffer[:3] == b"\xff\xd8\xff",
        "image/png": buffer[:8] == b"\x89PNG\r\n\x1a\n",
        "image/webp": buffer[:4] == b"RIFF" and buffer[8:12] == b"WEBP",
    }
    if not valid[media]:
        raise UnsupportedBody("Image media type differs from body")
    return bytes(buffer)


def _error(status: int, detail: str) -> JSONResponse:
    return JSONResponse({"detail": detail}, status_code=status, headers=_HEADERS)


def _execute(action: Callable[[], UploadReceipt | bytes]) -> Response:
    try:
        result = action()
        if isinstance(result, bytes):
            return Response(content=result, media_type="image/webp", headers=_HEADERS)
        return JSONResponse(
            {
                "asset_id": str(result.asset_id),
                "operation_id": str(result.operation_id),
                "state": result.state.value,
                "revision": result.revision,
            },
            headers=_HEADERS,
        )
    except IdentityDenied:
        return _error(401, "Verified identity required")
    except (Forbidden, NotFound):
        return _error(404, "Asset not found")
    except Conflict:
        return _error(409, "File state conflict")
    except QuotaExceeded:
        return _error(429, "File budget exhausted")
    except BodyTooLarge:
        return _error(413, "Image body exceeds limit")
    except UnsupportedBody:
        return _error(415, "Unsupported image media type")
    except Invalid:
        return _error(422, "Invalid file operation")
    except Exception:
        # Includes unavailable admission, ambiguous outcomes and unexpected
        # provider/SDK failures. Never serialize the original exception.
        return _error(503, "File service unavailable")


def build_offline_account_router(
    service: OfflineAccountFileService,
    upload_service: OfflineAccountUploadService | None = None,
) -> APIRouter:
    if type(service) is not OfflineAccountFileService or (
        upload_service is not None and type(upload_service) is not OfflineAccountUploadService
    ):
        raise Disabled("Only isolated offline file services are supported")
    router = APIRouter(prefix="/api/platform/files/v1")

    @router.get("/assets/{asset_id}")
    def status(request: Request, asset_id: str) -> Response:
        return _execute(lambda: service.status(_credential(request), _asset_id(asset_id)))

    @router.get("/assets/{asset_id}/variants/{variant}")
    def read(request: Request, asset_id: str, variant: str) -> Response:
        return _execute(lambda: service.read(_credential(request), _asset_id(asset_id), variant))

    @router.delete("/assets/{asset_id}")
    def delete(request: Request, asset_id: str) -> Response:
        return _execute(lambda: service.delete(_credential(request), _asset_id(asset_id)))

    if upload_service is not None:

        @router.post("/uploads")
        async def upload(request: Request) -> Response:
            loop = asyncio.get_running_loop()

            def action() -> UploadReceipt:
                credential = _credential(request)
                request_id = _upload_id(request)
                media = _media_type(request)

                def read_body(maximum: int) -> bytes:
                    # The sync service is in FastAPI's thread pool; bridge
                    # exactly one bounded body read to the ASGI event loop.
                    future = asyncio.run_coroutine_threadsafe(
                        _bounded_body(request, maximum, media), loop
                    )
                    try:
                        return future.result(timeout=_BODY_TIMEOUT_SECONDS + 1)
                    finally:
                        if not future.done():
                            future.cancel()

                try:
                    return upload_service.upload(credential, request_id, read_body)
                except Forbidden:
                    # The upload service has no cross-account input; Forbidden
                    # here means identity failure, not an asset lookup result.
                    raise IdentityDenied("Verified identity required") from None

            return await run_in_threadpool(_execute, action)

    return router
