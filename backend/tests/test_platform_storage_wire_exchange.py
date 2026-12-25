"""Synthetic SDK exchange acceptance. No real R2 request is permitted."""

import asyncio
import importlib.util
import tempfile
import unittest
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import httpx

from app.platform_storage.domain import Conflict, Disabled, Invalid, ObjectInfo, ObjectKey, Purpose
from app.platform_storage.providers.sdk import R2Connection, build_offline_client
from app.platform_storage.quota import Operation, VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.quota_credits import ReadCreditIssuer
from app.platform_storage.quota_store import TransactionalQuotaLedger, reservation_path
from app.platform_storage.remote_admission import (
    AuthorityPolicy,
    RemoteTransactionAdmission,
    sign_message,
    verify_message,
)
from app.platform_storage.reserved_wire import OfflineReservedWireFence, ReservedWireTarget
from app.platform_storage.wire_exchange import MAX_CHUNKS, OfflineWireExchange
from app.platform_storage.wire_fence import OfflineReadWireFence, read_fingerprint

from test_platform_storage_quota_credits import fixture
from test_platform_storage_quota_store import AtomicDocuments, provision, request
from test_platform_storage_reserved_wire import DATA, sdk_call


class Stream(httpx.AsyncByteStream):
    def __init__(self, chunks):
        self.chunks = chunks
        self.closed = False

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk

    async def aclose(self):
        self.closed = True


class WireExchangeTests(unittest.TestCase):
    def setup_wire(
        self, operation, *, fault=None, budget=65_536, context=None, transport_factory=None
    ):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db, admission, clock, issuer = context or fixture(Path(temp.name))
        connection = R2Connection("0" * 32, "fixture-private", "default", "x" * 32, "y" * 64)
        key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
        req = request(operation=operation, size=len(DATA))
        req = replace(
            req,
            cost=replace(req.cost, downstream=replace(req.cost.downstream, render_bytes=budget)),
        )
        digest = sha256(DATA).hexdigest()
        headers = {
            "authorization": "AWS4-HMAC-SHA256 fixture",
            "x-amz-date": "20261218T000000Z",
            "x-amz-content-sha256": sha256(b"").hexdigest(),
            "amz-sdk-request": "attempt=1",
        }
        calls = []
        expected = None
        if operation in (Operation.GET, Operation.HEAD):
            expected = ObjectInfo(len(DATA), "image/webp", '"fixture"', digest, key.attempt_id.hex)
            req = replace(
                req, fingerprint=read_fingerprint(connection, key, operation, req.cost.object_bytes)
            )
            block = issuer.issue(req, 1)
            method = operation.value.upper()
            url = f"{connection.endpoint}/{connection.bucket}/{key.value}"
            event = f"before-send.s3.{'GetObject' if operation == Operation.GET else 'HeadObject'}"
            target = None
            reservation = None
        else:
            target = ReservedWireTarget(
                connection,
                operation,
                Purpose.GALLERY,
                key=key if operation != Operation.LIST else None,
                object_bytes=len(DATA) if operation == Operation.PUT else 0,
                digest=digest if operation == Operation.PUT else None,
                limit=7 if operation == Operation.LIST else 0,
            )
            req = replace(req, fingerprint=target.fingerprint)
            reservation = TransactionalQuotaLedger(db, admission).reserve(req)
            block = None
            method = "GET" if operation == Operation.LIST else operation.value.upper()
            url, event = target.url, target.event
            if operation == Operation.PUT:
                headers.update(
                    {
                        "content-length": str(len(DATA)),
                        "content-type": "image/webp",
                        "if-none-match": "*",
                        "x-amz-storage-class": "STANDARD",
                        "x-amz-meta-sha256": digest,
                        "x-amz-meta-write-id": key.attempt_id.hex,
                        "x-amz-content-sha256": digest,
                    }
                )
        response_headers = {}
        chunks = []
        status = 204 if operation == Operation.DELETE else 200
        if expected:
            response_headers = {
                "content-length": str(expected.size),
                "content-type": expected.content_type,
                "etag": expected.etag,
                "x-amz-meta-sha256": digest,
                "x-amz-meta-write-id": key.attempt_id.hex,
            }
            if operation == Operation.GET:
                chunks = [DATA[:5], DATA[5:]]
        elif operation == Operation.LIST:
            response_headers = {"content-type": "application/xml"}
            chunks = [
                (
                    '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
                    "<Name>fixture-private</Name><Prefix>gallery%2F</Prefix>"
                    "<MaxKeys>7</MaxKeys><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated>"
                    "<EncodingType>url</EncodingType></ListBucketResult>"
                ).encode()
            ]
        stream = Stream(chunks)

        def handler(outgoing):
            calls.append(outgoing)
            result_status = status
            if fault == "redirect":
                result_status = 307
                response_headers["location"] = "https://example.invalid"
            elif fault == "duplicate":
                return httpx.Response(
                    status,
                    headers=[("Content-Length", "1"), ("content-length", "2")],
                    stream=stream,
                )
            elif fault == "compressed":
                response_headers["content-encoding"] = "gzip"
            elif fault == "digest":
                stream.chunks = [b"x" * len(DATA)]
            elif fault == "truncated":
                stream.chunks = [DATA[:-1]]
            elif fault == "length":
                response_headers["content-length"] = "999999"
            elif fault == "framing":
                response_headers["transfer-encoding"] = "chunked"
            elif fault == "metadata":
                response_headers["x-amz-meta-write-id"] = uuid4().hex
            elif fault == "too-many":
                stream.chunks = [b"x"] * (MAX_CHUNKS + 1)
            elif fault == "oversize":
                stream.chunks = [b"x" * 24_000]
            elif fault == "inventory-invalid":
                stream.chunks = [b"<ListBucketResult/>"]
            elif fault == "body":
                stream.chunks = [b"x"]
            elif fault == "prebuffer":
                return httpx.Response(status, headers=response_headers, content=DATA)
            elif fault == "lost":
                raise httpx.ReadError("synthetic lost reply")
            elif fault == "late":
                clock[0] += 5000
            elif fault == "timeout":

                class Slow(Stream):
                    async def __aiter__(self):
                        await asyncio.sleep(1)
                        yield DATA

                return httpx.Response(result_status, headers=response_headers, stream=Slow([]))
            return httpx.Response(result_status, headers=response_headers, stream=stream)

        transport = (
            httpx.MockTransport(handler)
            if transport_factory is None
            else transport_factory(handler)
        )
        simulation = OfflineWireExchange(transport, expected=expected)
        if block is not None:
            fence = OfflineReadWireFence(
                connection, key, req, block, db, admission, simulation=simulation
            )
        else:
            fence = OfflineReservedWireFence(
                target, reservation, db, admission, lambda: clock[0], simulation=simulation
            )
        wire = SimpleNamespace(
            method=method,
            url=url,
            headers=headers,
            body=DATA if operation == Operation.PUT else None,
        )
        return SimpleNamespace(
            db=db,
            admission=admission,
            clock=clock,
            connection=connection,
            key=key,
            target=target,
            reservation=reservation,
            block=block,
            fence=fence,
            wire=wire,
            event=event,
            simulation=simulation,
            calls=calls,
            stream=stream,
        )

    def test_all_five_single_attempts_are_bounded_and_still_offline(self):
        for operation in Operation:
            if operation not in (
                Operation.GET,
                Operation.HEAD,
                Operation.PUT,
                Operation.DELETE,
                Operation.LIST,
            ):
                continue
            with self.subTest(operation=operation):
                s = self.setup_wire(operation)
                with self.assertRaisesRegex(Disabled, "network dispatch remains disabled"):
                    s.fence.before_send(s.wire, s.event)
                self.assertTrue(s.fence.accepted)
                self.assertEqual(len(s.calls), 1)
                self.assertTrue(s.stream.closed)
                observation = s.simulation.observation
                self.assertIsNotNone(observation)
                self.assertLessEqual(observation.request_bytes + observation.response_bytes, 65_536)
                if operation == Operation.LIST:
                    self.assertEqual(observation.inventory.items, ())
                else:
                    self.assertIsNone(observation.inventory)
                if s.block is not None:
                    self.assertEqual(s.block.remaining, 0)
                else:
                    self.assertEqual(
                        s.db.docs[reservation_path(s.reservation.request.request_id)]["state"],
                        "claimed",
                    )
                with self.assertRaises(Conflict):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(len(s.calls), 1)

    def test_response_faults_are_denied_without_refund(self):
        cases = [
            (Operation.GET, fault)
            for fault in (
                "redirect",
                "duplicate",
                "compressed",
                "digest",
                "truncated",
                "length",
                "framing",
                "metadata",
                "prebuffer",
                "lost",
                "late",
            )
        ] + [
            (Operation.LIST, "too-many"),
            (Operation.LIST, "oversize"),
            (Operation.LIST, "inventory-invalid"),
            (Operation.DELETE, "body"),
        ]
        for operation, fault in cases:
            with self.subTest(operation=operation, fault=fault):
                s = self.setup_wire(operation, fault=fault)
                with self.assertRaisesRegex(Disabled, "admission denied"):
                    s.fence.before_send(s.wire, s.event)
                self.assertIsNone(s.simulation.observation)
                self.assertEqual(len(s.calls), 1)
                if fault not in ("prebuffer", "lost"):
                    self.assertTrue(s.stream.closed)
                if s.block is not None:
                    self.assertEqual(s.block.remaining, 0)
                else:
                    self.assertEqual(
                        s.db.docs[reservation_path(s.reservation.request.request_id)]["state"],
                        "claimed",
                    )
                with self.assertRaises(Conflict):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(len(s.calls), 1)

    def test_whole_stream_deadline(self):
        s = self.setup_wire(Operation.GET, fault="timeout")
        with patch("app.platform_storage.wire_exchange.MAX_TIMEOUT_SECONDS", 0.01):
            with self.assertRaises(Disabled):
                s.fence.before_send(s.wire, s.event)
        self.assertEqual(len(s.calls), 1)
        self.assertIsNone(s.simulation.observation)
        self.assertEqual(s.block.remaining, 0)

    def test_precharge_budget_checked_before_dispatch(self):
        s = self.setup_wire(Operation.GET, budget=100)
        with self.assertRaises(Disabled):
            s.fence.before_send(s.wire, s.event)
        self.assertEqual(s.block.remaining, 1)
        self.assertFalse(s.calls)

    def test_unsigned_or_changed_request_never_dispatched(self):
        for change in ("signature", "url", "payload", "retry"):
            with self.subTest(change=change):
                s = self.setup_wire(Operation.PUT)
                if change == "signature":
                    s.wire.headers.pop("authorization")
                elif change == "url":
                    s.wire.url += "?versionId=other"
                elif change == "payload":
                    s.wire.body = b"x" * len(DATA)
                else:
                    s.wire.headers["amz-sdk-request"] = "attempt=2"
                with self.assertRaises(Disabled):
                    s.fence.before_send(s.wire, s.event)
                self.assertFalse(s.calls)
                self.assertEqual(
                    s.db.docs[reservation_path(s.reservation.request.request_id)]["state"],
                    "reserved",
                )

    def test_stop_after_reserve_never_dispatches(self):
        from app.platform_storage.quota_store import STOP_COST

        s = self.setup_wire(Operation.PUT)
        s.admission.consume(STOP_COST)
        with self.assertRaises(Disabled):
            s.fence.before_send(s.wire, s.event)
        self.assertFalse(s.calls)

    def test_signed_remote_control_precedes_dispatch_and_denies_uncertain_reply(self):
        for fail in (False, True):
            with self.subTest(fail=fail):
                db = AtomicDocuments(provision())
                clock = [100]
                actions = []
                deny = [False]
                secret = b"a" * 32
                policy = AuthorityPolicy(
                    AdmissionPolicy(
                        uuid4(), VerifiedPeriod("day-fixture", 0, 50_000), 100, 30, 1, 1
                    ),
                    "dev",
                    1,
                    20,
                    2,
                )

                def exchange(message):
                    values = verify_message(secret, message)
                    actions.append(values[5])
                    if deny[0] and values[5] == "active":
                        return b"invalid signed reply"
                    return sign_message(
                        secret,
                        [*values[:4], "response", sha256(message).hexdigest(), "allow", 100, 5100],
                    )

                admission = RemoteTransactionAdmission(
                    policy, secret, exchange, clock_ms=lambda: 100, monotonic_ms=lambda: 100
                )
                issuer = ReadCreditIssuer(db, admission, lambda: clock[0])
                s = self.setup_wire(Operation.GET, context=(db, admission, clock, issuer))
                deny[0] = fail
                before = len(actions)
                with self.assertRaisesRegex(
                    Disabled, "admission denied" if fail else "network dispatch remains disabled"
                ):
                    s.fence.before_send(s.wire, s.event)
                self.assertEqual(actions[before:], ["consume", "active"])
                self.assertEqual(len(s.calls), 0 if fail else 1)
                self.assertEqual(s.block.remaining, 0)
                self.assertEqual(s.simulation.observation is None, fail)

    def test_non_mock_transport_rejected(self):
        with httpx.Client(trust_env=False) as client, self.assertRaises(Invalid):
            OfflineWireExchange(client._transport)

    @unittest.skipUnless(importlib.util.find_spec("boto3"), "Locked SDK unavailable")
    def test_actual_sdk_still_cannot_send(self):
        for operation in (
            Operation.GET,
            Operation.HEAD,
            Operation.PUT,
            Operation.DELETE,
            Operation.LIST,
        ):
            with self.subTest(operation=operation):
                s = self.setup_wire(operation)
                client = build_offline_client(s.connection)
                self.addCleanup(client.close)
                client.meta.events.register_first(s.event, s.fence.before_send)
                with patch.object(
                    client._endpoint.http_session,
                    "send",
                    side_effect=AssertionError("Network is forbidden"),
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
                self.assertIsNotNone(s.simulation.observation)
                self.assertEqual(len(s.calls), 1)
