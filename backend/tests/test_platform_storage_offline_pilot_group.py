"""Offline group accounting and closure; no provider dispatch."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from hmac import digest
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, NotFound, ObjectKey
from app.platform_storage.offline_pilot_group import (
    GroupState,
    OfflineAbsenceProof,
    OfflinePilotGroupLedger,
    PilotGroupPlan,
    STEP_COUNT,
    closure_message,
    group_path,
)
from app.platform_storage.quota import QuotaExceeded
from app.platform_storage.quota_store import scope_path
from test_platform_storage_quota_store import GLOBAL_PATH, SCOPE, fixture, request

KEY = b"offline-test-only-key".ljust(32, b"!")


def plan():
    return PilotGroupPlan(
        uuid4(),
        uuid4(),
        SCOPE,
        ObjectKey(SCOPE.purpose, uuid4(), uuid4(), "display"),
        1024,
        "a" * 64,
    )


def ledger(db, admission):
    return OfflinePilotGroupLedger(db, admission, fixture_proof_key=KEY)


def test_atomic_full_scope_charge_and_no_normal_permit():
    normal, db, admission = fixture()
    group = ledger(db, admission)
    p = plan()
    first = group.reserve(p)
    assert first.state == GroupState.READY
    for scope in p.scope.scopes():
        used = db.docs[scope_path(scope)]["used"]
        assert used["class_a:daily"] == 2
        assert used["class_b:daily"] == 3
    charged = deepcopy(db.docs)
    assert ledger(db, admission).reserve(p) == first
    assert db.docs == charged
    with pytest.raises(NotFound):
        normal.claim(p.group_id)
    with pytest.raises(Conflict):
        group.reserve(replace(p, namespace=uuid4()))


def test_insufficient_cleanup_budget_never_partially_charges():
    _, db, admission = fixture(global_daily=3)
    before = deepcopy(db.docs)
    with pytest.raises(QuotaExceeded):
        ledger(db, admission).reserve(plan())
    assert db.docs == before


def test_competing_groups_and_individual_requests_share_counters():
    normal, db, admission = fixture()
    db.docs[GLOBAL_PATH]["used"]["class_b:daily"] = 5

    def reserve(p):
        try:
            ledger(db, admission).reserve(p)
            return True
        except QuotaExceeded:
            return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(reserve, (plan(), plan()))) == [False, True]
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 8
    normal.reserve(request())
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 9
    with pytest.raises(QuotaExceeded):
        normal.reserve(request())


def test_lost_reserve_response_has_idempotent_recovery_only():
    _, db, admission = fixture()
    p = plan()
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        ledger(db, admission).reserve(p)
    db.fail = None
    charged = deepcopy(db.docs)
    recovered = ledger(db, admission).reserve(p)
    assert recovered.state == GroupState.READY
    assert db.docs == charged
    db.now += 60_000
    with pytest.raises(Disabled):
        ledger(db, admission).claim(p, 0)


def test_claim_only_once_lost_response_quarantined_no_refund():
    _, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    with pytest.raises(Conflict):
        group.claim(p, 1)
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        group.claim(p, 0)
    db.fail = None
    with pytest.raises(Conflict):
        ledger(db, admission).claim(p, 0)
    assert group.quarantine(p).state == GroupState.QUARANTINED
    with pytest.raises(Conflict):
        group.finish(p, 0, confirmed=True)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 3


def test_late_result_quarantines_and_stop_blocks_all_steps():
    normal, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    claim = group.claim(p, 0)
    db.now = claim.claimed_until_ms
    assert group.finish(p, 0, confirmed=True).state == GroupState.QUARANTINED
    with pytest.raises(Conflict):
        group.claim(p, 1)
    normal.stop()
    with pytest.raises(Disabled):
        group.reserve(plan())
    with pytest.raises(Disabled):
        group.quarantine(p)


def test_all_steps_and_authenticated_fixture_closure_remain_charged():
    _, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    charged = deepcopy(db.docs[GLOBAL_PATH])
    for step in range(STEP_COUNT):
        group.claim(p, step)
        db.now += 1
        record = group.finish(p, step, confirmed=True)
    assert record.state == GroupState.AWAITING_PROOF
    proof = OfflineAbsenceProof(uuid4(), db.now, bytes(32))
    with pytest.raises(Disabled):
        group.seal(p, proof)
    signed = replace(proof, mac=digest(KEY, closure_message(p, record, proof), "sha256"))
    other_key = OfflinePilotGroupLedger(db, admission, fixture_proof_key=b"x" * 32)
    with pytest.raises(Disabled):
        other_key.seal(p, signed)
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        group.seal(p, signed)
    db.fail = None
    sealed = ledger(db, admission).seal(p, signed)
    assert sealed.state == GroupState.CLOSED
    assert sealed == group.seal(p, signed)
    assert db.docs[GLOBAL_PATH] == charged
    with pytest.raises(Conflict):
        group.claim(p, 0)


def test_corrupt_document_fails_closed():
    _, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    db.docs[group_path(p.group_id)]["next"] = -1
    charged = deepcopy(db.docs[GLOBAL_PATH])
    with pytest.raises(Disabled):
        group.claim(p, 0)
    assert db.docs[GLOBAL_PATH] == charged


def test_proof_must_be_fresh_and_bound_to_exact_group():
    _, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    for step in range(STEP_COUNT):
        group.claim(p, step)
        db.now += 1
        record = group.finish(p, step, confirmed=True)
    before = deepcopy(db.docs)
    stale = OfflineAbsenceProof(uuid4(), db.now - 1, bytes(32))
    stale = replace(stale, mac=digest(KEY, closure_message(p, record, stale), "sha256"))
    with pytest.raises(Disabled):
        group.seal(p, stale)
    other = OfflineAbsenceProof(uuid4(), db.now, bytes(32))
    other = replace(other, mac=digest(KEY, closure_message(plan(), record, other), "sha256"))
    with pytest.raises(Disabled):
        group.seal(p, other)
    assert db.docs == before


def test_independent_admission_exhaustion_blocks_group_even_when_quota_fits():
    _, db, admission = fixture()
    p = plan()
    group = ledger(db, admission)
    group.reserve(p)
    before = deepcopy(db.docs)
    admission.reads = 0
    with pytest.raises(Disabled):
        group.claim(p, 0)
    assert db.docs == before
