"""Wire-level admission contract; even the valid path cannot send to R2."""

import copy
import pickle
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid, ObjectKey, Purpose
from app.platform_storage.providers.sdk import R2Connection, build_offline_client
from app.platform_storage.quota import Operation
from app.platform_storage.wire_fence import (
    WIRE_CONTROL_COST,
    OfflineReadWireFence,
    read_fingerprint,
)

from test_platform_storage_quota_credits import fixture
from test_platform_storage_quota_store import CONTROL, GLOBAL_PATH, request


def setup_read(tmp_path, operation=Operation.GET):
    db, admission, clock, issuer = fixture(tmp_path)
    connection = R2Connection("0" * 32, "fixture-private", "default", "x" * 32, "y" * 64)
    key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
    req = request(operation=operation)
    req = replace(
        req, fingerprint=read_fingerprint(connection, key, operation, req.cost.object_bytes)
    )
    block = issuer.issue(req, 2)
    fence = OfflineReadWireFence(connection, key, req, block, db, admission)
    event = (
        "before-send.s3.GetObject" if operation == Operation.GET else "before-send.s3.HeadObject"
    )
    wire = SimpleNamespace(
        method="GET" if operation == Operation.GET else "HEAD",
        url=f"{connection.endpoint}/{connection.bucket}/{key.value}",
        body=None,
        headers={},
    )
    return db, admission, clock, block, fence, wire, event, connection, key, req


@pytest.mark.parametrize("operation", [Operation.GET, Operation.HEAD])
def test_real_locked_sdk_before_send_is_offline(tmp_path, monkeypatch, operation):
    db, admission, _, block, fence, _, event, connection, key, _ = setup_read(tmp_path, operation)
    client = build_offline_client(connection)
    transport_calls = []

    def fake_transport(prepared):
        transport_calls.append(prepared)
        raise AssertionError("No socket transport is permitted")

    # Independent transport tripwire: even an unexpected SDK hook ordering
    # must never cause a real request in this test.
    monkeypatch.setattr(client._endpoint.http_session, "send", fake_transport)
    client.meta.events.register_first(event, fence.before_send)
    call = client.get_object if operation == Operation.GET else client.head_object
    with pytest.raises(Disabled, match="network dispatch remains disabled"):
        call(Bucket=connection.bucket, Key=key.value)
    assert fence.accepted and block.remaining == 1
    assert admission.usage().reads == 7
    assert db.calls[-1] == WIRE_CONTROL_COST
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 2
    with pytest.raises(Conflict):
        call(Bucket=connection.bucket, Key=key.value)
    assert not transport_calls
    assert admission.usage().reads == 7


def test_no_credit_hook_does_not_enable_sdk(tmp_path, monkeypatch):
    *_, connection, key, _ = setup_read(tmp_path)
    client = build_offline_client(connection)
    calls = []
    monkeypatch.setattr(client._endpoint.http_session, "send", lambda req: calls.append(req))
    with pytest.raises(Disabled, match="pending quota governance"):
        client.get_object(Bucket=connection.bucket, Key=key.value)
    assert not calls


@pytest.mark.parametrize(
    "change",
    [
        "method",
        "event",
        "bucket",
        "key",
        "authority",
        "query",
        "body",
        "range",
        "host",
        "length",
        "request-payer",
    ],
)
def test_mismatched_wire_is_denied_without_control_io(tmp_path, change):
    db, admission, _, block, fence, wire, event, *_ = setup_read(tmp_path)
    if change == "method":
        wire.method = "PUT"
    elif change == "event":
        event = "before-send.s3.DeleteObject"
    elif change == "bucket":
        wire.url = wire.url.replace("fixture-private", "other-bucket")
    elif change == "key":
        wire.url = wire.url.replace("display.webp", "thumb.webp")
    elif change == "authority":
        wire.url = wire.url.replace("r2.cloudflarestorage.com", "example.invalid")
    elif change == "query":
        wire.url += "?versionId=other"
    elif change == "body":
        wire.body = b"not allowed"
    elif change == "range":
        wire.headers = {"Range": "bytes=0-4"}
    elif change == "host":
        wire.headers = {"Host": "example.invalid"}
    elif change == "request-payer":
        wire.headers = {"x-amz-request-payer": "requester"}
    else:
        wire.headers = {"Content-Length": "1"}
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert not fence.accepted and block.remaining == 2
    assert admission.usage().reads == 6 and len(db.calls) == 1
    with pytest.raises(Conflict):
        fence.before_send(wire, event)


@pytest.mark.parametrize(
    "field,value", [("enabled", False), ("generation", 2), ("verified_until_ms", 100)]
)
def test_refresh_rejects_remote_control_change(tmp_path, field, value):
    db, admission, _, block, fence, wire, event, *_ = setup_read(tmp_path)
    db.docs[CONTROL][field] = value
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert not fence.accepted and block.remaining == 2
    assert admission.usage().reads == 7


def test_lost_refresh_reply_burns_upstream_allowance(tmp_path):
    db, admission, _, block, fence, wire, event, *_ = setup_read(tmp_path)
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert admission.usage().reads == 7
    assert not fence.accepted and block.remaining == 2
    db.fail = None
    with pytest.raises(Conflict):
        fence.before_send(wire, event)


def test_expiry_during_control_read(tmp_path):
    db, admission, clock, block, _, wire, event, connection, key, req = setup_read(tmp_path)

    class Slow:
        def run(self, callback, cost):
            result = db.run(callback, cost)
            clock[0] += 5000
            return result

    fence = OfflineReadWireFence(connection, key, req, block, Slow(), admission)
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert not fence.accepted and block.remaining == 0


def test_local_emergency_stop_blocks_refresh(tmp_path):
    db, admission, _, _, fence, wire, event, *_ = setup_read(tmp_path)
    from app.platform_storage.quota_store import STOP_COST

    admission.consume(STOP_COST)
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert not fence.accepted and len(db.calls) == 1


def test_concurrent_hook_and_no_copy(tmp_path):
    db, admission, _, block, fence, wire, event, *_ = setup_read(tmp_path)
    for copy_action in (copy.copy, copy.deepcopy, pickle.dumps):
        with pytest.raises(Disabled):
            copy_action(fence)

    def send(_):
        try:
            fence.before_send(wire, event)
        except (Conflict, Disabled):
            return

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(send, range(24)))
    assert fence.accepted and block.remaining == 1
    assert admission.usage().reads == 7 and len(db.calls) == 2


def test_constructor_requires_exact_fingerprint_and_scope(tmp_path):
    db, admission, _, block, _, _, _, connection, key, req = setup_read(tmp_path)
    for candidate, target in (
        (replace(req, fingerprint="a" * 64), key),
        (req, ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")),
        (req, ObjectKey(Purpose.ACCOUNT, uuid4(), uuid4(), "display")),
    ):
        with pytest.raises(Invalid):
            OfflineReadWireFence(connection, target, candidate, block, db, admission)
    assert len(db.calls) == 1


def test_constructor_rejects_underestimated_refresh(tmp_path):
    db, admission, _, block, _, _, _, connection, key, req = setup_read(tmp_path)
    cheap = replace(req.cost, downstream=replace(req.cost.downstream, firestore_reads=1))
    with pytest.raises(Invalid):
        OfflineReadWireFence(connection, key, replace(req, cost=cheap), block, db, admission)
    assert len(db.calls) == 1
