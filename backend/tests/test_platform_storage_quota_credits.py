"""Precharged read credits over the durable transaction contract."""

import copy
import os
import pickle
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid
from app.platform_storage.quota import Operation, QuotaExceeded, VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
from app.platform_storage.quota_credits import BLOCKS, ReadCreditIssuer
from app.platform_storage.quota_firestore import create_emulator_transactions
from app.platform_storage.quota_store import CONTROL, Control, TransactionalQuotaLedger

from test_platform_storage_quota_store import (
    GLOBAL_PATH,
    OTHER,
    AtomicDocuments,
    provision,
    request,
)


def fixture(tmp_path, *, global_daily=10):
    db = AtomicDocuments(provision(global_daily=global_daily))
    path = tmp_path / "admission.sqlite3"
    limits = AdmissionPolicy(uuid4(), VerifiedPeriod("day-fixture", 0, 50_000), 2000, 500, 2, 2)
    SQLiteTransactionAdmission.provision(path, limits)
    admission = SQLiteTransactionAdmission(path, limits, lambda: db.now)
    clock = [100]
    return db, admission, clock, ReadCreditIssuer(db, admission, lambda: clock[0])


def test_precharges_all_scopes_and_allocation_overhead(tmp_path):
    db, admission, _, issuer = fixture(tmp_path)
    template = request()
    block = issuer.issue(template, 4)
    assert block.epoch == (1, "bill-fixture", "day-fixture")
    assert block.remaining == 4
    global_usage = db.docs[GLOBAL_PATH]["used"]
    assert global_usage["class_b:daily"] == 4
    assert global_usage["class_b:billing"] == 4
    assert global_usage["firestore_reads:daily"] == 4 * 10 + 6
    assert global_usage["firestore_writes:daily"] == 4 * 7 + 5
    assert global_usage["storage_bytes:physical"] == 0
    assert admission.usage().reads == 6
    for _ in range(4):
        block.consume(request())
    assert block.remaining == 0
    with pytest.raises(QuotaExceeded):
        block.consume(request())
    assert db.docs[GLOBAL_PATH]["used"] == global_usage
    assert len(db.calls) == 1


def test_block_amortizes_allocation_overhead(tmp_path):
    db, _, _, issuer = fixture(tmp_path)
    template = request()
    # One read/write per attempt is a synthetic cost estimate, not a real SDK measurement.
    cost = replace(
        template.cost,
        downstream=replace(template.cost.downstream, firestore_reads=1, firestore_writes=1),
    )
    block = issuer.issue(replace(template, cost=cost), 9)
    assert block.remaining == 9
    usage = db.docs[GLOBAL_PATH]["used"]
    assert usage["firestore_reads:daily"] == 9 + 6
    assert usage["firestore_writes:daily"] == 9 + 5


def test_object_size_is_independently_bounded(tmp_path):
    _, _, _, issuer = fixture(tmp_path)
    template = request()
    block = issuer.issue(template, 2)
    bigger = request(size=101)
    # Transfer estimate still fits, but the object's independent size cap must hold.
    bigger = replace(bigger, cost=replace(bigger.cost, downstream=template.cost.downstream))
    with pytest.raises(Invalid):
        block.consume(bigger)
    assert block.remaining == 2


def test_exact_hard_stop_and_atomic_denial(tmp_path):
    db, admission, _, issuer = fixture(tmp_path)
    issuer.issue(request(), 9)
    before = copy.deepcopy(db.docs)
    with pytest.raises(QuotaExceeded):
        issuer.issue(request(), 1)
    assert db.docs == before
    assert admission.usage().reads == 12  # even a rejected transaction costs admission


def test_commit_reply_lost_never_reissues_credit(tmp_path):
    db, admission, _, issuer = fixture(tmp_path)
    template = request()
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        issuer.issue(template, 4)
    db.fail = None
    with pytest.raises(Conflict):
        issuer.issue(template, 4)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 4
    assert admission.usage().reads == 12


def test_failed_allocation_before_commit_burns_upstream_only(tmp_path):
    db, admission, _, issuer = fixture(tmp_path)
    db.fail = "before_commit"
    with pytest.raises(Disabled):
        issuer.issue(request(), 4)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 0
    assert admission.usage().reads == 6


def test_stop_latches_even_if_firestore_stop_commit_fails(tmp_path):
    db, admission, _, issuer = fixture(tmp_path)
    block = issuer.issue(request(), 4)
    db.fail = "before_commit"
    with pytest.raises(Disabled):
        TransactionalQuotaLedger(db, admission).stop()
    assert db.docs[CONTROL]["enabled"] is True
    assert admission.usage().stopped
    with pytest.raises(Disabled):
        block.consume(request())
    assert block.remaining == 0
    with pytest.raises(Disabled):
        issuer.issue(request(), 1)


def test_expiry_and_no_recovery(tmp_path):
    db, _, clock, issuer = fixture(tmp_path)
    template = request()
    block = issuer.issue(template, 4)
    clock[0] = 5100
    with pytest.raises(Disabled):
        block.consume(request())
    assert block.remaining == 0
    with pytest.raises(Conflict):
        issuer.issue(template, 4)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 4


def test_slow_transaction_does_not_refresh_ttl(tmp_path):
    db, admission, clock, _ = fixture(tmp_path)

    class Slow:
        def run(self, callback, cost):
            result = db.run(callback, cost)
            clock[0] += 5000
            return result

    with pytest.raises(Disabled):
        ReadCreditIssuer(Slow(), admission, lambda: clock[0]).issue(request(), 4)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 4


def test_scope_size_operation_and_replay(tmp_path):
    _, _, _, issuer = fixture(tmp_path)
    block = issuer.issue(request(), 4)
    for attempt in (
        request(OTHER),
        request(size=101),
        request(operation=Operation.HEAD),
        request(operation=Operation.PUT),
    ):
        with pytest.raises(Invalid):
            block.consume(attempt)
    attempt = request(size=80)
    block.consume(attempt)
    with pytest.raises(Conflict):
        block.consume(attempt)
    assert block.remaining == 3


def test_concurrent_consumption_is_bounded(tmp_path):
    _, _, _, issuer = fixture(tmp_path)
    block = issuer.issue(request(), 9)

    def consume(_):
        try:
            block.consume(request())
            return 1
        except QuotaExceeded:
            return 0

    with ThreadPoolExecutor(max_workers=12) as pool:
        assert sum(pool.map(consume, range(24))) == 9


def test_concurrent_issuers_cannot_oversubscribe(tmp_path):
    db, admission, clock, issuer = fixture(tmp_path)
    other = ReadCreditIssuer(db, admission, lambda: clock[0])

    def allocate(instance):
        try:
            instance.issue(request(), 6)
            return 1
        except QuotaExceeded:
            return 0

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sum(pool.map(allocate, (issuer, other))) == 1
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 6


def test_not_copyable_or_inheritable(tmp_path, monkeypatch):
    _, _, _, issuer = fixture(tmp_path)
    block = issuer.issue(request(), 4)
    for action in (copy.copy, copy.deepcopy, pickle.dumps):
        with pytest.raises(Disabled):
            action(block)
    monkeypatch.setattr(os, "getpid", lambda: block._pid + 1)
    with pytest.raises(Disabled):
        block.consume(request())


@pytest.mark.parametrize("count", [0, 17, True])
def test_invalid_count_before_transaction(tmp_path, count):
    db, admission, _, issuer = fixture(tmp_path)
    with pytest.raises(Invalid):
        issuer.issue(request(), count)
    assert not db.calls
    assert admission.usage().reads == 0


def test_only_read_blocks(tmp_path):
    db, _, _, issuer = fixture(tmp_path)
    for operation in (Operation.PUT, Operation.DELETE, Operation.LIST):
        with pytest.raises(Invalid):
            issuer.issue(request(operation=operation), 1)
    assert not db.calls
    block = issuer.issue(request(operation=Operation.HEAD), 1)
    block.consume(request(operation=Operation.HEAD))
    assert block.remaining == 0


def test_changed_daily_period_burns_and_denies_block(tmp_path):
    db, _, _, issuer = fixture(tmp_path)
    control = Control(
        1,
        VerifiedPeriod("bill-fixture", 0, 100_000),
        VerifiedPeriod("other-day", 0, 50_000),
        40_000,
        True,
    )
    db.docs = provision(control=control)
    with pytest.raises(Disabled):
        issuer.issue(request(), 4)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 4


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1",
    reason="Requires explicitly opted-in isolated loopback Firestore emulator",
)
def test_local_emulator_two_clients_blocks_and_stop(tmp_path):
    project = "demo-pfs-" + uuid4().hex[:12]
    first_backend = create_emulator_transactions(project)
    second_backend = create_emulator_transactions(project)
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
    limits = AdmissionPolicy(uuid4(), control.daily, 2000, 500, 2, 2)
    SQLiteTransactionAdmission.provision(path, limits)
    a = SQLiteTransactionAdmission(path, limits)
    b = SQLiteTransactionAdmission(path, limits)
    req1, req2 = request(), request()
    try:
        for doc_path, data in docs.items():
            seed.document(doc_path).set(data)
        block = ReadCreditIssuer(first_backend, a).issue(req1, 6)
        with pytest.raises(QuotaExceeded):
            ReadCreditIssuer(second_backend, b).issue(req2, 4)
        with pytest.raises(Conflict):
            ReadCreditIssuer(second_backend, b).issue(req1, 6)
        # The lease may already have expired on a slow emulator; stop must deny either way.
        TransactionalQuotaLedger(second_backend, b).stop()
        with pytest.raises(Disabled):
            block.consume(request())
        assert a.usage().stopped
        assert seed.document(GLOBAL_PATH).get().to_dict()["used"]["class_b:daily"] == 6
    finally:
        for doc_path in (
            *docs,
            f"{BLOCKS}/{req1.request_id.hex}",
            f"{BLOCKS}/{req2.request_id.hex}",
        ):
            seed.document(doc_path).delete()
