"""Opt-in isolated Firestore emulator acceptance, including spawned processes."""

import os
from dataclasses import replace
from datetime import UTC, datetime
from multiprocessing import get_context
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, ObjectKey, Purpose
from app.platform_storage.providers.sdk import R2Connection, build_offline_client
from app.platform_storage.quota import Operation, QuotaExceeded, VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
from app.platform_storage.quota_credits import BLOCKS, ReadCreditIssuer
from app.platform_storage.quota_firestore import create_emulator_transactions
from app.platform_storage.quota_store import (
    CONTROL,
    Control,
    TransactionalQuotaLedger,
    reservation_path,
)
from app.platform_storage.wire_fence import OfflineReadWireFence, read_fingerprint

from test_platform_storage_quota_store import GLOBAL_PATH, provision, request

pytestmark = pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1",
    reason="Requires explicitly opted-in isolated loopback Firestore emulator",
)


@pytest.fixture
def isolated_store(tmp_path):
    project = "demo-pfs-" + uuid4().hex[:12]
    backend = create_emulator_transactions(project)  # checks opt-in, loopback and project
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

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
    path = tmp_path / "admission.sqlite3"
    policy = AdmissionPolicy(uuid4(), control.daily, 2000, 500, 2, 2)
    SQLiteTransactionAdmission.provision(path, policy)
    admission = SQLiteTransactionAdmission(path, policy)
    cleanup = set(docs)
    try:
        for doc_path, data in docs.items():
            seed.document(doc_path).set(data)
        yield project, backend, seed, path, policy, admission, cleanup
    finally:
        for doc_path in cleanup:
            seed.document(doc_path).delete()
        seed.close()


def _reserve_process(project, path, policy, req, start, results):
    """Spawn target: each process constructs its own emulator SDK client."""
    try:
        ledger = TransactionalQuotaLedger(
            create_emulator_transactions(project), SQLiteTransactionAdmission(path, policy)
        )
        if not start.wait(15):
            results.put("start-timeout")
            return
        ledger.reserve(req)
        results.put("reserved")
    except (Disabled, QuotaExceeded):
        results.put("denied")
    except Exception as exc:
        results.put(type(exc).__name__)


def test_separate_processes_compete_for_last_read(isolated_store):
    project, backend, seed, path, policy, admission, cleanup = isolated_store
    ref = seed.document(GLOBAL_PATH)
    data = ref.get().to_dict()
    data["used"]["class_b:daily"] = 8
    ref.set(data)
    attempts = (request(), request())
    cleanup.update(reservation_path(req.request_id) for req in attempts)
    ctx = get_context("spawn")
    start, results = ctx.Event(), ctx.Queue()
    children = [
        ctx.Process(target=_reserve_process, args=(project, path, policy, req, start, results))
        for req in attempts
    ]
    started = []
    try:
        for child in children:
            child.start()
            started.append(child)
        start.set()
        outcomes = sorted(results.get(timeout=45) for _ in children)
        assert outcomes == ["denied", "reserved"]
        for child in children:
            child.join(15)
            assert child.exitcode == 0
        assert ref.get().to_dict()["used"]["class_b:daily"] == 9
        assert admission.usage().reads == 12
        # A fresh process/client cannot reclaim the consumed budget.
        extra = request()
        cleanup.add(reservation_path(extra.request_id))
        ledger = TransactionalQuotaLedger(backend, SQLiteTransactionAdmission(path, policy))
        with pytest.raises(QuotaExceeded):
            ledger.reserve(extra)
        ledger.stop()
        assert admission.usage().stopped
    finally:
        for child in started:
            if child.is_alive():
                child.terminate()
            child.join(5)
        results.close()
        results.join_thread()


def test_confirmed_commit_lost_reply_and_real_sdk_fence(isolated_store, monkeypatch):
    _, backend, seed, _, _, admission, cleanup = isolated_store
    template = request()
    cleanup.add(f"{BLOCKS}/{template.request_id.hex}")

    class LostReply:
        def run(self, callback, cost):
            backend.run(callback, cost)
            raise TimeoutError("Synthetic response loss after confirmed commit")

    with pytest.raises(Disabled):
        ReadCreditIssuer(LostReply(), admission).issue(template, 2)
    with pytest.raises(Conflict):
        ReadCreditIssuer(backend, admission).issue(template, 2)
    assert seed.document(GLOBAL_PATH).get().to_dict()["used"]["class_b:daily"] == 2
    connection = R2Connection("0" * 32, "fixture-private", "default", "x" * 32, "y" * 64)
    key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
    req = request()
    req = replace(
        req, fingerprint=read_fingerprint(connection, key, Operation.GET, req.cost.object_bytes)
    )
    cleanup.add(f"{BLOCKS}/{req.request_id.hex}")
    block = ReadCreditIssuer(backend, admission).issue(req, 2)
    fence = OfflineReadWireFence(connection, key, req, block, backend, admission)
    client = build_offline_client(connection)
    transport_calls = []
    monkeypatch.setattr(client._endpoint.http_session, "send", lambda p: transport_calls.append(p))
    client.meta.events.register_first("before-send.s3.GetObject", fence.before_send)
    with pytest.raises(Disabled, match="network dispatch remains disabled"):
        client.get_object(Bucket=connection.bucket, Key=key.value)
    assert fence.accepted and block.remaining == 1
    assert not transport_calls
    assert seed.document(GLOBAL_PATH).get().to_dict()["used"]["class_b:daily"] == 4
    # Remote epoch change without local stop: a fresh control read must deny.
    control_ref = seed.document(CONTROL)
    data = control_ref.get().to_dict()
    data["generation"] += 1
    control_ref.set(data)
    other = replace(req, request_id=uuid4())
    rejected = OfflineReadWireFence(connection, key, other, block, backend, admission)
    client.meta.events.unregister("before-send.s3.GetObject", fence.before_send)
    client.meta.events.register_first("before-send.s3.GetObject", rejected.before_send)
    with pytest.raises(Disabled):
        client.get_object(Bucket=connection.bucket, Key=key.value)
    assert not rejected.accepted and not transport_calls


def test_offline_group_reservation_competes_with_normal_ledger(isolated_store):
    from app.platform_storage.offline_pilot_group import (
        GroupState,
        OfflinePilotGroupLedger,
        group_path,
    )
    from test_platform_storage_offline_pilot_group import KEY, plan

    project, backend, seed, path, policy, admission, cleanup = isolated_store
    ref = seed.document(GLOBAL_PATH)
    data = ref.get().to_dict()
    data["used"]["class_b:daily"] = 5
    ref.set(data)
    first, second = plan(), plan()
    cleanup.update((group_path(first.group_id), group_path(second.group_id)))
    group = OfflinePilotGroupLedger(backend, admission, fixture_proof_key=KEY)
    initial = group.reserve(first)
    fresh = OfflinePilotGroupLedger(
        create_emulator_transactions(project),
        SQLiteTransactionAdmission(path, policy),
        fixture_proof_key=KEY,
    )
    assert fresh.reserve(first) == initial
    assert ref.get().to_dict()["used"]["class_b:daily"] == 8
    with pytest.raises(QuotaExceeded):
        fresh.reserve(second)
    assert not seed.document(group_path(second.group_id)).get().exists
    assert fresh.claim(first, 0).state == GroupState.CLAIMED
    with pytest.raises(Conflict):
        group.claim(first, 0)
    assert fresh.quarantine(first).state == GroupState.QUARANTINED
    normal = TransactionalQuotaLedger(backend, admission)
    req = request()
    cleanup.add(reservation_path(req.request_id))
    normal.reserve(req)
    assert ref.get().to_dict()["used"]["class_b:daily"] == 9
    with pytest.raises(QuotaExceeded):
        normal.reserve(request())


def test_signed_pilot_group_with_emulator_transactions(isolated_store):
    import httpx

    from app.platform_storage.offline_pilot_group import GroupState, group_path
    from app.platform_storage.pilot_r2_runner import SyntheticR2Pilot
    from app.platform_storage.pilot_r2_wire import FIXTURE_CONNECTION
    from test_platform_storage_r2_pilot import DATA, evidence_inputs, handlers, plan

    _, backend, seed, path, existing, _, cleanup = isolated_store
    policy = AdmissionPolicy(uuid4(), existing.period, 800, 250, 4, 4)
    isolated_path = path.with_name("group-pilot-admission.sqlite3")
    SQLiteTransactionAdmission.provision(isolated_path, policy)
    admission = SQLiteTransactionAdmission(isolated_path, policy)
    p, calls = plan(), []
    cleanup.add(group_path(p.group_id))
    transports = tuple(httpx.MockTransport(h) for h in handlers(p, calls))
    pilot = SyntheticR2Pilot(backend, admission, FIXTURE_CONNECTION, p, DATA, transports)
    now = int(datetime.now(UTC).timestamp() * 1000)
    result = pilot.run(*evidence_inputs(policy.period, now, policy), now_ms=now)
    assert calls == list(range(6))
    assert result.group.state == GroupState.AWAITING_PROOF
    assert seed.document(group_path(p.group_id)).get().to_dict()["state"] == "awaiting_proof"
    used = seed.document(GLOBAL_PATH).get().to_dict()["used"]
    assert used["storage_bytes:physical"] == p.size
    assert used["class_a:daily"] == 2
    assert used["class_b:daily"] == 3
