"""PUT, DELETE and LIST must remain offline even after valid durable claim."""

import copy
import os
import pickle
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid, ObjectKey, Purpose
from app.platform_storage.providers.sdk import R2Connection, build_offline_client
from app.platform_storage.quota import Operation, ReservationState
from app.platform_storage.quota_store import (
    CLAIM_COST,
    CONTROL,
    STOP_COST,
    TransactionalQuotaLedger,
    reservation_path,
)
from app.platform_storage.reserved_wire import OfflineReservedWireFence, ReservedWireTarget
from app.platform_storage.wire_fence import WIRE_CONTROL_COST

from test_platform_storage_quota_credits import fixture
from test_platform_storage_quota_store import GLOBAL_PATH, request

DATA = b"synthetic offline upload bytes"


def setup_operation(tmp_path, operation=Operation.PUT, cursor=None, context=None):
    db, admission, clock, _ = context if context is not None else fixture(tmp_path)
    connection = R2Connection("0" * 32, "fixture-private", "default", "x" * 32, "y" * 64)
    key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
    target = ReservedWireTarget(
        connection,
        operation,
        Purpose.GALLERY,
        key=key if operation != Operation.LIST else None,
        object_bytes=len(DATA) if operation == Operation.PUT else 0,
        digest=sha256(DATA).hexdigest() if operation == Operation.PUT else None,
        limit=7 if operation == Operation.LIST else 0,
        cursor=cursor,
    )
    req = request(operation=operation, size=len(DATA))
    req = replace(
        req,
        fingerprint=target.fingerprint,
        cost=replace(
            req.cost,
            downstream=replace(
                req.cost.downstream,
                render_bytes=max(req.cost.downstream.render_bytes, target.minimum_list_bytes),
            ),
        ),
    )
    ledger = TransactionalQuotaLedger(db, admission)
    reservation = ledger.reserve(req)
    fence = OfflineReservedWireFence(target, reservation, db, admission, lambda: clock[0])
    headers = {}
    if operation == Operation.PUT:
        headers = {
            "content-length": str(len(DATA)),
            "content-type": "image/webp",
            "if-none-match": "*",
            "x-amz-storage-class": "STANDARD",
            "x-amz-meta-sha256": target.digest,
            "x-amz-meta-write-id": key.attempt_id.hex,
            "x-amz-content-sha256": target.digest,
        }
    wire = SimpleNamespace(
        method={Operation.PUT: "PUT", Operation.DELETE: "DELETE", Operation.LIST: "GET"}[operation],
        url=target.url,
        body=DATA if operation == Operation.PUT else None,
        headers=headers,
    )
    return db, admission, clock, target, reservation, fence, wire


def sdk_call(client, target):
    if target.operation == Operation.PUT:
        assert target.key is not None
        return client.put_object(
            Bucket=target.connection.bucket,
            Key=target.key.value,
            Body=DATA,
            ContentLength=len(DATA),
            ContentType="image/webp",
            IfNoneMatch="*",
            StorageClass="STANDARD",
            Metadata={"sha256": target.digest, "write-id": target.key.attempt_id.hex},
        )
    if target.operation == Operation.DELETE:
        assert target.key is not None
        return client.delete_object(Bucket=target.connection.bucket, Key=target.key.value)
    args = {
        "Bucket": target.connection.bucket,
        "Prefix": target.purpose.value + "/",
        "MaxKeys": target.limit,
    }
    if target.cursor is not None:
        args["ContinuationToken"] = target.cursor
    return client.list_objects_v2(**args)


@pytest.mark.parametrize(
    "operation,cursor",
    [
        (Operation.PUT, None),
        (Operation.DELETE, None),
        (Operation.LIST, None),
        (Operation.LIST, "opaque+/= ?&"),
    ],
)
def test_real_sdk_validates_but_cannot_send(tmp_path, monkeypatch, operation, cursor):
    db, admission, _, target, reservation, fence, _ = setup_operation(tmp_path, operation, cursor)
    client = build_offline_client(target.connection)
    transport = []
    monkeypatch.setattr(client._endpoint.http_session, "send", lambda req: transport.append(req))
    client.meta.events.register_first(target.event, fence.before_send)
    before = copy.deepcopy(db.docs[GLOBAL_PATH])
    with pytest.raises(Disabled, match="network dispatch remains disabled"):
        sdk_call(client, target)
    assert fence.accepted and not transport
    assert db.calls[-2:] == [CLAIM_COST, WIRE_CONTROL_COST]
    assert admission.usage().reads == 9  # reserve 6 + claim 2 + refresh 1
    assert admission.usage().writes == 6
    assert db.docs[reservation_path(reservation.request.request_id)]["state"] == "claimed"
    assert db.docs[GLOBAL_PATH] == before  # no refund or second reservation
    with pytest.raises(Conflict):
        sdk_call(client, target)
    assert not transport


@pytest.mark.parametrize("operation", [Operation.PUT, Operation.DELETE, Operation.LIST])
def test_no_hook_never_sends(tmp_path, monkeypatch, operation):
    _, _, _, target, _, _, _ = setup_operation(tmp_path, operation)
    client = build_offline_client(target.connection)
    calls = []
    monkeypatch.setattr(client._endpoint.http_session, "send", lambda req: calls.append(req))
    with pytest.raises(Disabled, match="pending quota governance"):
        sdk_call(client, target)
    assert not calls


@pytest.mark.parametrize(
    "change",
    [
        "digest",
        "same-size-body",
        "oversize",
        "stream-position",
        "overwrite",
        "class",
        "write-id",
        "mime",
        "length",
        "retry",
        "range",
        "duplicate",
        "authority",
        "key",
        "method",
        "event",
    ],
)
def test_invalid_put_rejected_before_claim(tmp_path, change):
    db, admission, _, target, reservation, fence, wire = setup_operation(tmp_path)
    event = target.event
    if change == "digest":
        wire.headers["x-amz-content-sha256"] = "b" * 64
    elif change == "same-size-body":
        wire.body = b"x" * len(DATA)
    elif change == "oversize":
        wire.body = DATA + b"x"
    elif change == "stream-position":
        wire.body = BytesIO(DATA)
        wire.body.seek(1)
    elif change == "overwrite":
        wire.headers.pop("if-none-match")
    elif change == "class":
        wire.headers["x-amz-storage-class"] = "STANDARD_IA"
    elif change == "write-id":
        wire.headers["x-amz-meta-write-id"] = uuid4().hex
    elif change == "mime":
        wire.headers["content-type"] = "text/html"
    elif change == "length":
        wire.headers["content-length"] = "0"
    elif change == "retry":
        wire.headers["amz-sdk-request"] = "attempt=2; max=2"
    elif change == "range":
        wire.headers["Range"] = "bytes=0-1"
    elif change == "duplicate":
        wire.headers["Content-Length"] = str(len(DATA))
    elif change == "authority":
        wire.url = wire.url.replace("r2.cloudflarestorage.com", "example.invalid")
    elif change == "key":
        wire.url = wire.url.replace("display.webp", "thumb.webp")
    elif change == "method":
        wire.method = "GET"
    else:
        event = "before-send.s3.GetObject"
    with pytest.raises(Disabled):
        fence.before_send(wire, event)
    assert not fence.accepted and admission.usage().reads == 6
    assert db.docs[reservation_path(reservation.request.request_id)]["state"] == "reserved"
    with pytest.raises(Conflict):
        fence.before_send(wire, event)


@pytest.mark.parametrize("change", ["prefix", "max", "cursor", "extra", "duplicate"])
def test_list_is_bound_to_one_page(tmp_path, change):
    db, admission, _, target, _, fence, wire = setup_operation(tmp_path, Operation.LIST, "abc")
    if change == "prefix":
        wire.url = wire.url.replace("gallery%2F", "account%2F")
    elif change == "max":
        wire.url = wire.url.replace("max-keys=7", "max-keys=1000")
    elif change == "cursor":
        wire.url = wire.url.replace("continuation-token=abc", "continuation-token=other")
    elif change == "extra":
        wire.url += "&delimiter=%2F"
    else:
        wire.url += "&max-keys=100"
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and len(db.calls) == 1 and admission.usage().reads == 6


@pytest.mark.parametrize("change", ["version", "body", "header"])
def test_delete_cannot_change_scope_or_request_form(tmp_path, change):
    db, _, _, target, _, fence, wire = setup_operation(tmp_path, Operation.DELETE)
    if change == "version":
        wire.url += "?versionId=other"
    elif change == "body":
        wire.body = b"anything"
    else:
        wire.headers["x-amz-bypass-governance-retention"] = "true"
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and len(db.calls) == 1


def test_lost_claim_reply_cannot_be_reused(tmp_path):
    db, admission, clock, target, reservation, fence, wire = setup_operation(tmp_path)
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted
    assert db.docs[reservation_path(reservation.request.request_id)]["state"] == "claimed"
    db.fail = None
    other = OfflineReservedWireFence(target, reservation, db, admission, lambda: clock[0])
    with pytest.raises(Disabled):
        other.before_send(wire, target.event)
    assert not other.accepted and admission.usage().reads == 10


@pytest.mark.parametrize(
    "field,value", [("enabled", False), ("generation", 2), ("verified_until_ms", 100)]
)
def test_control_changes_between_claim_and_refresh(tmp_path, field, value):
    db, admission, clock, target, reservation, _, wire = setup_operation(tmp_path)

    class Changed:
        def run(self, callback, cost):
            result = db.run(callback, cost)
            if cost == CLAIM_COST:
                db.docs[CONTROL][field] = value
            return result

    fence = OfflineReservedWireFence(target, reservation, Changed(), admission, lambda: clock[0])
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and admission.usage().reads == 9


def test_slow_claim_burns_reservation_but_denies_wire(tmp_path):
    db, admission, clock, target, reservation, _, wire = setup_operation(tmp_path)

    class Slow:
        def run(self, callback, cost):
            result = db.run(callback, cost)
            if cost == CLAIM_COST:
                clock[0] += 5000
            return result

    fence = OfflineReservedWireFence(target, reservation, Slow(), admission, lambda: clock[0])
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted
    assert db.docs[reservation_path(reservation.request.request_id)]["state"] == "claimed"


def test_local_stop_after_claim_denies(tmp_path):
    db, admission, clock, target, reservation, _, wire = setup_operation(tmp_path)

    class Stopped:
        def run(self, callback, cost):
            result = db.run(callback, cost)
            if cost == CLAIM_COST:
                admission.consume(STOP_COST)
            return result

    fence = OfflineReservedWireFence(target, reservation, Stopped(), admission, lambda: clock[0])
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and admission.usage().stopped


def test_competing_fences_cannot_claim_twice(tmp_path):
    db, admission, clock, target, reservation, _, wire = setup_operation(tmp_path)
    fences = [
        OfflineReservedWireFence(target, reservation, db, admission, lambda: clock[0])
        for _ in range(6)
    ]

    def send(fence):
        with pytest.raises(Disabled):
            fence.before_send(wire, target.event)
        return fence.accepted

    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sum(pool.map(send, fences)) == 1
    assert db.calls.count(WIRE_CONTROL_COST) == 1


def test_constructor_rejects_changed_target_or_underestimate(tmp_path):
    db, admission, _, target, reservation, _, _ = setup_operation(tmp_path)
    req = reservation.request
    cheap = replace(req.cost, downstream=replace(req.cost.downstream, firestore_reads=9))
    for record, candidate in (
        (replace(reservation, request=replace(req, cost=cheap)), target),
        (reservation, replace(target, digest="b" * 64)),
        (replace(reservation, state=ReservationState.CLAIMED), target),
    ):
        with pytest.raises(Invalid):
            OfflineReservedWireFence(candidate, record, db, admission)
    assert len(db.calls) == 1


def test_list_transfer_budget_cannot_be_zeroed(tmp_path):
    db, admission, _, target, reservation, _, _ = setup_operation(tmp_path, Operation.LIST)
    req = reservation.request
    cheap = replace(req.cost, downstream=replace(req.cost.downstream, render_bytes=10))
    with pytest.raises(Invalid):
        OfflineReservedWireFence(
            target, replace(reservation, request=replace(req, cost=cheap)), db, admission
        )


def test_fence_cannot_be_copied_or_serialized(tmp_path):
    _, _, _, _, _, fence, _ = setup_operation(tmp_path)
    for action in (copy.copy, copy.deepcopy, pickle.dumps):
        with pytest.raises(Disabled):
            action(fence)


@pytest.mark.parametrize("failure", ["before_read", "before_commit"])
def test_failed_claim_never_accepts_and_no_refund(tmp_path, failure):
    db, admission, _, target, reservation, fence, wire = setup_operation(tmp_path)
    before = copy.deepcopy(db.docs[GLOBAL_PATH])
    db.fail = failure
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and admission.usage().reads == 8
    assert db.docs[reservation_path(reservation.request.request_id)]["state"] == "reserved"
    assert db.docs[GLOBAL_PATH] == before
    with pytest.raises(Conflict):
        fence.before_send(wire, target.event)


def test_forked_fence_cannot_claim(tmp_path, monkeypatch):
    db, _, _, target, _, fence, wire = setup_operation(tmp_path)
    original_pid = os.getpid()
    monkeypatch.setattr(os, "getpid", lambda: original_pid + 1)
    with pytest.raises(Disabled):
        fence.before_send(wire, target.event)
    assert not fence.accepted and len(db.calls) == 1


@pytest.mark.parametrize(
    "limit,cursor", [(0, None), (101, None), (True, None), (7, "a\nb"), (7, "a" * 4097)]
)
def test_invalid_list_target(tmp_path, limit, cursor):
    _, _, _, target, _, _, _ = setup_operation(tmp_path, Operation.LIST)
    with pytest.raises(Invalid):
        replace(target, limit=limit, cursor=cursor)


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1",
    reason="Requires explicitly opted-in isolated loopback Firestore emulator",
)
def test_local_emulator_reserved_operations(tmp_path, monkeypatch):
    from datetime import UTC, datetime
    from time import monotonic_ns

    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    from app.platform_storage.quota import VerifiedPeriod
    from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
    from app.platform_storage.quota_firestore import create_emulator_transactions
    from app.platform_storage.quota_store import Control
    from test_platform_storage_quota_store import provision

    project = "demo-pfs-" + uuid4().hex[:12]
    db = create_emulator_transactions(project)
    seed = firestore.Client(project=project, credentials=AnonymousCredentials())
    now = int(datetime.now(UTC).timestamp() * 1000)
    control = Control(
        1,
        VerifiedPeriod("bill-fixture", now - 60_000, now + 600_000),
        VerifiedPeriod("day-fixture", now - 60_000, now + 600_000),
        now + 600_000,
        True,
    )
    docs = provision(control=control)
    ids = []
    path = tmp_path / "admission.sqlite3"
    policy = AdmissionPolicy(uuid4(), control.daily, 2000, 500, 2, 2)
    SQLiteTransactionAdmission.provision(path, policy)
    admission = SQLiteTransactionAdmission(path, policy)
    try:
        for doc_path, data in docs.items():
            seed.document(doc_path).set(data)
        for operation in (Operation.PUT, Operation.DELETE, Operation.LIST):
            # Use real monotonic time rather than the unit-test clock.
            _, _, _, target, reservation, _, _ = setup_operation(
                tmp_path, operation, context=(db, admission, [0], None)
            )
            request_id = reservation.request.request_id
            ids.append(request_id)
            fence = OfflineReservedWireFence(
                target, reservation, db, admission, lambda: monotonic_ns() // 1_000_000
            )
            client = build_offline_client(target.connection)
            transport = []
            monkeypatch.setattr(
                client._endpoint.http_session, "send", lambda req: transport.append(req)
            )
            client.meta.events.register_first(target.event, fence.before_send)
            with pytest.raises(Disabled, match="network dispatch remains disabled"):
                sdk_call(client, target)
            assert fence.accepted and not transport
            state = seed.document(reservation_path(request_id)).get().to_dict()
            assert state["state"] == "claimed"
        assert admission.usage().reads == 27
    finally:
        for doc_path in (*docs, *(reservation_path(item) for item in ids)):
            seed.document(doc_path).delete()
        seed.close()
