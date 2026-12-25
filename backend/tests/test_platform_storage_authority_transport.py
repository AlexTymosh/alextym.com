"""Dev control-plane HTTP contract. All HTTP in this suite is mocked."""

import asyncio
import unittest
from dataclasses import replace
from hashlib import sha256
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx

from app.platform_storage.authority_transport import DevAuthorityHTTPSExchange
from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.quota_store import STOP_COST, TransactionCost
from app.platform_storage.remote_admission import (
    PROTOCOL,
    AuthorityPolicy,
    RemoteTransactionAdmission,
    sign_message,
    verify_message,
)

MODULE = "app.platform_storage.authority_transport"
HOST = "platform-storage-admission-dev.synthetic-account.workers.dev"
KEY = bytes.fromhex("ab" * 32)
NOW = 2000
HEADERS = {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"}


class Body(httpx.AsyncByteStream):
    def __init__(self, chunks):
        self.chunks = chunks
        self.closed = False

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk

    async def aclose(self):
        self.closed = True


def policy():
    return AuthorityPolicy(
        AdmissionPolicy(
            UUID("12345678-1234-4234-9234-123456789abc"),
            VerifiedPeriod("day-fixture", 1000, 20_000),
            20,
            10,
            2,
            2,
        ),
        "dev",
        1,
        10,
        2,
    )


def message(p, *, emergency=False, action="consume"):
    return sign_message(
        KEY,
        [
            PROTOCOL,
            p.admission.authority_id.hex,
            p.fingerprint,
            uuid4().hex,
            "request",
            action,
            1 if action == "consume" else 0,
            1 if action == "consume" else 0,
            emergency,
            NOW,
        ],
    )


def reply(request):
    r = verify_message(KEY, request.content)
    prefix = [
        *r[:4],
        "initialized" if r[0] == "pfs-bootstrap-v1" else "response",
        sha256(request.content).hexdigest(),
    ]
    if r[0] == PROTOCOL:
        prefix.append("allow")
    return sign_message(KEY, [*prefix, NOW, NOW + 5000])


class TestDevAuthorityHTTPSExchange(unittest.TestCase):
    def setUp(self):
        release = patch(MODULE + "._LIVE_AUTHORITY_SOCKET_RELEASED", True)
        release.start()
        self.addCleanup(release.stop)
        self.p = policy()
        self.requests = []
        self.options = []
        self.bodies = []
        self.handler = self.ok
        self.wall = patch(MODULE + "._wall", return_value=NOW)
        self.wall.start()
        self.addCleanup(self.wall.stop)
        self.transport = patch(MODULE + ".httpx.AsyncHTTPTransport", side_effect=self.fake)
        self.transport.start()
        self.addCleanup(self.transport.stop)

    def fake(self, **options):
        self.options.append(options)

        async def handle(request):
            self.requests.append(request)
            return await self.handler(request)

        return httpx.MockTransport(handle)

    def response(self, chunks, *, status=200, headers=HEADERS):
        stream = Body(chunks)
        self.bodies.append(stream)
        return httpx.Response(status, headers=headers, stream=stream)

    async def ok(self, request):
        return self.response([reply(request)])

    def client(self, **kwargs):
        return DevAuthorityHTTPSExchange(self.p, KEY, HOST, enabled=True, **kwargs)

    def test_release_latch_blocks_configured_admission_and_bootstrap(self):
        with patch(MODULE + "._LIVE_AUTHORITY_SOCKET_RELEASED", False):
            a = self.client()
            b = self.client(bootstrap=True)
            with self.assertRaises(Disabled):
                a(message(self.p))
            with self.assertRaises(Disabled):
                b.initialize()
            with self.assertRaises(Disabled):
                asyncio.run(a._post(message(self.p)))
            self.assertEqual(a._ordinary_remaining, 7)
            self.assertEqual(b._bootstrap_remaining, 1)
            self.assertEqual(self.options, [])
            self.assertEqual(self.requests, [])

    def test_remote_admission_end_to_end_and_transport_options(self):
        transport = self.client()
        authority = RemoteTransactionAdmission(
            self.p, KEY, transport, clock_ms=lambda: NOW, monotonic_ms=lambda: 100
        )
        authority.consume(TransactionCost(1, 1))
        authority.require_active()
        authority.consume(STOP_COST)
        self.assertEqual(len(self.requests), 3)
        self.assertEqual(len({r.content for r in self.requests}), 3)
        for request, options in zip(self.requests, self.options, strict=True):
            self.assertEqual(request.method, "POST")
            self.assertEqual(str(request.url), "https://" + HOST + "/v1/admit")
            self.assertEqual(request.headers["accept-encoding"], "identity")
            self.assertNotIn("authorization", request.headers)
            self.assertTrue(options["verify"])
            self.assertFalse(options["trust_env"])
            self.assertEqual(options["retries"], 0)
            self.assertFalse(options["http2"])
        self.assertTrue(all(body.closed for body in self.bodies))
        with self.assertRaises(Disabled):
            authority.require_active()
        self.assertEqual(len(self.requests), 3)

    def test_disabled_wrong_origin_prod_and_wrong_message_before_network(self):
        with self.assertRaises(Disabled):
            DevAuthorityHTTPSExchange(self.p, KEY, HOST)(message(self.p))
        for host in (
            "https://" + HOST,
            HOST + ".evil.invalid",
            HOST + ":443",
            HOST + "/v1/admit",
            HOST + "@evil.invalid",
            "127.0.0.1",
            "other.synthetic-account.workers.dev",
            HOST.upper(),
        ):
            with self.subTest(host=host), self.assertRaises(Invalid):
                DevAuthorityHTTPSExchange(self.p, KEY, host, enabled=True)
        with self.assertRaises(Invalid):
            DevAuthorityHTTPSExchange(replace(self.p, environment="prod"), KEY, HOST, enabled=True)
        with self.assertRaises(Disabled):
            self.client()(b"x" * 1025)
        r = verify_message(KEY, message(self.p))
        for index, value in [(1, "wrong"), (2, "wrong"), (5, "reset"), (6, True), (9, 999)]:
            invalid = r.copy()
            invalid[index] = value
            with self.subTest(index=index), self.assertRaises(Disabled):
                self.client()(sign_message(KEY, invalid))
        self.assertEqual(self.requests, [])

    def test_non_success_redirect_and_response_headers_never_retried(self):
        cases = [
            (302, {"Location": "https://other.invalid", **HEADERS}),
            (403, HEADERS),
            (500, HEADERS),
            (200, {**HEADERS, "Content-Encoding": "gzip"}),
            (200, {**HEADERS, "Content-Type": "application/json"}),
            (200, {**HEADERS, "Cache-Control": "public"}),
            (200, {**HEADERS, "Content-Length": "1025"}),
            (200, {**HEADERS, "Content-Length": "3", "Transfer-Encoding": "chunked"}),
            (200, [*HEADERS.items(), ("Content-Length", "3"), ("Content-Length", "3")]),
        ]
        for status, headers in cases:

            async def handler(request):
                return self.response([reply(request)], status=status, headers=headers)

            self.handler = handler
            before = len(self.requests)
            with self.subTest(status=status, headers=headers), self.assertRaises(Disabled):
                self.client()(message(self.p))
            self.assertEqual(len(self.requests), before + 1)
            self.assertTrue(self.bodies[-1].closed)

    def test_bounded_stream_wrong_signature_and_length(self):
        for body, headers in [
            ([b"x" * 700, b"x" * 325], HEADERS),
            ([b""], HEADERS),
            ([b"not signed"], HEADERS),
            ([b"abc"], {**HEADERS, "Content-Length": "4"}),
        ]:

            async def handler(_):
                return self.response(body, headers=headers)

            self.handler = handler
            with self.subTest(body=len(body)), self.assertRaises(Disabled):
                self.client()(message(self.p))
            self.assertTrue(self.bodies[-1].closed)

    def test_reply_binding_and_expiry(self):
        for index, value in [(3, uuid4().hex), (5, "0" * 64), (6, "deny"), (8, 7001)]:

            async def handler(request):
                r = verify_message(KEY, reply(request))
                r[index] = value
                return self.response([sign_message(KEY, r)])

            self.handler = handler
            with self.subTest(index=index), self.assertRaises(Disabled):
                self.client()(message(self.p))

    def test_timeout_including_body_is_denial_and_attempt_is_spent(self):
        class SlowBody(Body):
            async def __aiter__(self):
                yield b"x"
                await asyncio.sleep(60)

        async def handler(_):
            stream = SlowBody([])
            self.bodies.append(stream)
            return httpx.Response(200, headers=HEADERS, stream=stream)

        a = self.client()
        self.handler = handler
        with patch(MODULE + "._TIMEOUT", 0.01), self.assertRaises(Disabled):
            a(message(self.p))
        self.assertTrue(self.bodies[-1].closed)
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(a._ordinary_remaining, 6)

    def test_connection_failure_consumes_finite_local_limit_and_emergency_is_separate(self):
        async def handler(request):
            raise httpx.ConnectError("synthetic failure", request=request)

        self.handler = handler
        a = self.client()
        for _ in range(8):
            with self.assertRaises(Disabled):
                a(message(self.p))
        self.assertEqual(len(self.requests), 7)
        self.handler = self.ok
        a(message(self.p, emergency=True))
        a(message(self.p, emergency=True))
        with self.assertRaises(Disabled):
            a(message(self.p, emergency=True))
        self.assertEqual(len(self.requests), 9)

    def test_lost_emergency_reply_latches_transport(self):
        async def handler(request):
            raise httpx.ReadError("synthetic lost stop response", request=request)

        self.handler = handler
        a = self.client()
        with self.assertRaises(Disabled):
            a(message(self.p, emergency=True))
        self.handler = self.ok
        with self.assertRaises(Disabled):
            a(message(self.p))
        self.assertEqual(len(self.requests), 1)
        # The finite emergency path remains available for explicit coordination.
        a(message(self.p, emergency=True))
        self.assertEqual(len(self.requests), 2)

    def test_fork_async_and_concurrent_local_use_denied(self):
        a = self.client()
        with patch(MODULE + ".os.getpid", return_value=a._pid + 1), self.assertRaises(Disabled):
            a(message(self.p))

        async def running():
            with self.assertRaises(Disabled):
                a(message(self.p))

        asyncio.run(running())
        with a._lock, self.assertRaises(Disabled):
            a(message(self.p))
        self.assertFalse(self.requests)

    def test_bootstrap_attempt_once_and_separate_path(self):
        with self.assertRaises(Disabled):
            self.client().initialize()
        a = self.client(bootstrap=True)
        with self.assertRaises(Disabled):
            a(message(self.p))
        a.initialize()
        self.assertEqual(str(self.requests[0].url), "https://" + HOST + "/v1/bootstrap")
        with self.assertRaises(Disabled):
            a.initialize()
        self.assertEqual(len(self.requests), 1)

    def test_lost_bootstrap_reply_never_retried(self):
        async def handler(request):
            raise httpx.ReadError("synthetic lost response", request=request)

        self.handler = handler
        a = self.client(bootstrap=True)
        for _ in range(2):
            with self.assertRaises(Disabled):
                a.initialize()
        self.assertEqual(len(self.requests), 1)
