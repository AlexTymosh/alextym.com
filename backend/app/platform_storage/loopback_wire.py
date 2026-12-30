"""One actual HTTPS socket exchange, confined to an isolated IPv4 loopback.

Synthetic SDK signatures are not valid R2 credentials. This transport is
only a test seam: the original synthetic target is mapped to 127.0.0.1,
with a supplied test trust anchor and no connection to provider DNS.
"""

import os
import ssl
from threading import Lock

import httpx

from .domain import Disabled, Invalid

_FIXTURE_HOST = "0" * 32 + ".r2.cloudflarestorage.com"
_FIXTURE_AUTH = "AWS4-HMAC-SHA256 Credential=" + "x" * 32 + "/"


class LoopbackWireTransport(httpx.AsyncBaseTransport):
    """Exact one-shot transport for an owner-run disposable TLS test server."""

    def __init__(self, port: int, certificate_pem: str) -> None:
        if (
            type(port) is not int
            or not 1 <= port <= 65535
            or type(certificate_pem) is not str
            or not 0 < len(certificate_pem) <= 16_384
            or not certificate_pem.startswith("-----BEGIN CERTIFICATE-----")
        ):
            raise Invalid("Explicit loopback TLS fixture required")
        try:
            # No platform CA store, environment CA, proxy or TLS downgrade.
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            context.minimum_version = ssl.TLSVersion.TLSv1_2
            context.load_verify_locations(cadata=certificate_pem)
            self._transport = httpx.AsyncHTTPTransport(
                verify=context,
                trust_env=False,
                http1=True,
                http2=False,
                retries=0,
                limits=httpx.Limits(max_connections=1, max_keepalive_connections=0),
            )
        except Exception:
            raise Invalid("Invalid loopback TLS trust anchor") from None
        self._port = port
        self._pid = os.getpid()
        self._used = False
        self._lock = Lock()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if os.getpid() != self._pid:
            raise Disabled("Loopback fixture belongs to another process")
        with self._lock:
            if self._used:
                raise Disabled("Loopback request already consumed")
            self._used = True
        authorization = request.headers.get("authorization", "")
        if (
            request.url.scheme != "https"
            or request.url.host != _FIXTURE_HOST
            or request.url.port not in (None, 443)
            or request.url.username
            or request.url.password
            or request.url.fragment
            or (
                not request.url.path.startswith("/fixture-private/")
                and request.url.path != "/fixture-private"
            )
            or request.method not in {"GET", "HEAD", "PUT", "DELETE"}
            or not (
                authorization == "AWS4-HMAC-SHA256 fixture"
                or authorization.startswith(_FIXTURE_AUTH)
            )
        ):
            raise Disabled("Only fixed synthetic signed requests are supported")
        # Literal loopback IP, not a hostname, path or URL from the caller.
        # Preserve the SDK envelope for the fixture; only destination changes.
        local = httpx.Request(
            request.method,
            request.url.copy_with(host="127.0.0.1", port=self._port),
            headers=request.headers.raw,
            content=request.content,
            extensions=request.extensions,
        )
        return await self._transport.handle_async_request(local)

    async def aclose(self) -> None:
        await self._transport.aclose()
