"""Real local TLS socket acceptance; no DNS, real credentials or R2 calls."""

import asyncio
import importlib.util
import ipaddress
import socket
import ssl
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from unittest.mock import patch

import httpx
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

from app.platform_storage.domain import Conflict, Disabled
from app.platform_storage.loopback_wire import LoopbackWireTransport
from app.platform_storage.quota import Operation
from app.platform_storage.providers.sdk import build_offline_client
from test_platform_storage_reserved_wire import sdk_call

import test_platform_storage_wire_exchange as fixtures


def certificate():
    """Ephemeral self-signed fixture, never saved in a Git-tracked location."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "local-test")])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(hours=1))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    return (
        cert.public_bytes(serialization.Encoding.PEM),
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        ),
    )


class LoopbackWireTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        cert, key = certificate()
        self.cert = cert.decode("ascii")
        self.cert_path = Path(directory.name) / "test-cert.pem"
        self.key_path = Path(directory.name) / "test-key.pem"
        self.cert_path.write_bytes(cert)
        self.key_path.write_bytes(key)
        self.connections = []

    def factory(self, handler, *, trust=None):
        connections = self.connections

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *_args):
                pass

            def serve(self):
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if not 0 <= length <= 4 * 1024 * 1024:
                        self.send_error(400)
                        return
                    content = self.rfile.read(length)
                    url = "https://" + self.headers["Host"] + self.path
                    request = httpx.Request(
                        self.command, url, headers=list(self.headers.items()), content=content
                    )
                    connections.append((self.command, self.path))
                    response = handler(request)

                    async def read():
                        try:
                            return b"".join([c async for c in response.aiter_raw()])
                        finally:
                            await response.aclose()

                    body = asyncio.run(read())
                    self.send_response(response.status_code)
                    for name, value in response.headers.multi_items():
                        self.send_header(name, value)
                    if "content-length" not in response.headers and response.status_code != 204:
                        self.send_header("Content-Length", str(len(body)))
                    self.send_header("Connection", "close")
                    self.end_headers()
                    if self.command != "HEAD":
                        self.wfile.write(body)
                except (OSError, ssl.SSLError):
                    pass
                finally:
                    self.close_connection = True

            do_GET = do_HEAD = do_PUT = do_DELETE = serve

        # Configure the minimum protocol on the same local context that wraps
        # the socket; never expose an unconfigured TLS context to the server.
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(self.cert_path, self.key_path)
        self.assertEqual(context.minimum_version, ssl.TLSVersion.TLSv1_2)
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        server.socket = context.wrap_socket(server.socket, server_side=True)
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()

        def close():
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

        self.addCleanup(close)
        return LoopbackWireTransport(server.server_port, self.cert if trust is None else trust)

    def test_fixture_accepts_tls_1_2_with_pinned_certificate(self):
        transport = self.factory(lambda _: self.fail("Unexpected HTTP request"))
        try:
            client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            client.minimum_version = ssl.TLSVersion.TLSv1_2
            client.maximum_version = ssl.TLSVersion.TLSv1_2
            client.load_verify_locations(cadata=self.cert)
            with socket.create_connection(("127.0.0.1", transport._port), timeout=3) as raw:
                with client.wrap_socket(raw, server_hostname="127.0.0.1") as connection:
                    self.assertEqual(connection.version(), "TLSv1.2")
            self.assertFalse(self.connections)
        finally:
            asyncio.run(transport.aclose())

    def test_all_five_real_tls_operations_still_deny_sdk_socket(self):
        for operation in Operation:
            with self.subTest(operation=operation):
                before = len(self.connections)
                s = fixtures.WireExchangeTests.setup_wire(
                    self, operation, transport_factory=self.factory
                )
                with self.assertRaisesRegex(Disabled, "network dispatch remains disabled"):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(len(self.connections), before + 1)
                self.assertEqual(len(s.calls), 1)
                self.assertIsNotNone(s.simulation.observation)
                with self.assertRaises(Conflict):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(len(self.connections), before + 1)

    @unittest.skipUnless(importlib.util.find_spec("boto3"), "Locked SDK unavailable")
    def test_locked_sdk_envelope_over_loopback(self):
        for operation in Operation:
            with self.subTest(operation=operation):
                before = len(self.connections)
                s = fixtures.WireExchangeTests.setup_wire(
                    self, operation, transport_factory=self.factory
                )
                client = build_offline_client(s.connection)
                self.addCleanup(client.close)
                client.meta.events.register_first(s.event, s.fence.before_send)
                with patch.object(
                    client._endpoint.http_session,
                    "send",
                    side_effect=AssertionError("Provider I/O forbidden"),
                ) as send:
                    with self.assertRaisesRegex(Disabled, "network dispatch remains disabled"):
                        if s.target is not None:
                            sdk_call(client, s.target)
                        else:
                            call = (
                                client.get_object
                                if operation == Operation.GET
                                else client.head_object
                            )
                            call(Bucket=s.connection.bucket, Key=s.key.value)
                    send.assert_not_called()
                self.assertEqual(len(self.connections), before + 1)
                self.assertIsNotNone(s.simulation.observation)

    def test_untrusted_certificate_fails_closed_without_http(self):
        wrong, _ = certificate()
        s = fixtures.WireExchangeTests.setup_wire(
            self,
            Operation.GET,
            transport_factory=lambda handler: self.factory(handler, trust=wrong.decode("ascii")),
        )
        with self.assertRaises(Disabled):
            s.fence.before_send(s.wire, s.event)
        self.assertEqual(s.block.remaining, 0)
        self.assertIsNone(s.simulation.observation)
        self.assertFalse(self.connections)

    def test_redirect_and_oversize_no_second_socket_request(self):
        for fault in ("redirect", "oversize"):
            with self.subTest(fault=fault):
                before = len(self.connections)
                s = fixtures.WireExchangeTests.setup_wire(
                    self, Operation.LIST, fault=fault, transport_factory=self.factory
                )
                with self.assertRaises(Disabled):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(len(self.connections), before + 1)
                self.assertIsNone(s.simulation.observation)
                with self.assertRaises(Conflict):
                    s.fence.before_send(s.wire, s.event)

    def test_other_destination_cannot_reach_loopback_or_provider(self):
        transport = self.factory(lambda _: self.fail("Unexpected request"))

        async def reject():
            try:
                with self.assertRaises(Disabled):
                    await transport.handle_async_request(
                        httpx.Request("GET", "https://example.invalid/fixture-private/test")
                    )
            finally:
                await transport.aclose()

        asyncio.run(reject())
        self.assertFalse(self.connections)
