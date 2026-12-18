"""PFS02B1 offline transaction and failure contracts; no paid services."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from threading import Barrier, Lock
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid, NotFound
from app.platform_storage.quota import (
    GLOBAL,
    INTERNAL_CEILINGS,
    AdmissionRequest,
    BudgetKey,
    BudgetLimit,
    DownstreamCost,
    Metric,
    Operation,
    Purpose,
    QuotaExceeded,
    RequestCost,
    RequestScope,
    ReservationState,
    VerifiedPeriod,
    Window,
)
from app.platform_storage.quota_store import (
    CLAIM_COST,
    CLOSE_COST,
    CONTROL,
    RESERVE_COST,
    STOP_COST,
    Control,
    Document,
    TransactionCost,
    TransactionalQuotaLedger,
    decode_scope,
    encode_control,
    encode_scope,
    reservation_path,
    scope_path,
)

SCOPE = RequestScope("sameplace", "fixture-user", Purpose.GALLERY)
OTHER = RequestScope("fleet_hub", "other-user", Purpose.DOCUMENT)
GLOBAL_PATH = scope_path(GLOBAL)


class Allowance:
    """Finite independent allowance for tests, shared by all test instances."""

    def __init__(self, reads=10_000, writes=10_000):
        self.reads, self.writes = reads, writes
        self.charges = []
        self.lock = Lock()

    def consume(self, cost):
        with self.lock:
            if self.reads < cost.reads or self.writes < cost.writes:
                raise Disabled("Upstream allowance exhausted")
            self.reads -= cost.reads
            self.writes -= cost.writes
            self.charges.append(cost)


class AtomicDocuments:
    """Serializable reference transaction fixture, not Firestore emulator."""

    def __init__(self, docs, now=100):
        self.docs = deepcopy(docs)
        self.now = now
        self.lock = Lock()
        self.fail = None
        self.calls = []

    def run(self, callback, cost):
        with self.lock:
            self.calls.append(cost)
            working = deepcopy(self.docs)
            read_paths, write_paths = set(), set()
            owner = self

            class Tx:
                def read(self, path):
                    assert not write_paths and path not in read_paths
                    read_paths.add(path)
                    assert len(read_paths) <= cost.reads
                    value = working.get(path)
                    return None if value is None else Document(deepcopy(value), owner.now)

                def write(self, path, data):
                    assert path in read_paths and path not in write_paths
                    write_paths.add(path)
                    assert len(write_paths) <= cost.writes
                    working[path] = deepcopy(data)

            if self.fail == "before_read":
                raise TimeoutError("test transport unavailable")
            result = callback(Tx())
            if self.fail == "before_commit":
                raise TimeoutError("test transaction aborted")
            self.docs = working
            if self.fail == "after_commit":
                raise TimeoutError("test reply lost")
            return result


def provision(*, global_daily=10, control=None):
    control = control or Control(
        1,
        VerifiedPeriod("bill-fixture", 0, 100_000),
        VerifiedPeriod("day-fixture", 0, 50_000),
        40_000,
        True,
    )
    docs = {CONTROL: encode_control(control)}
    for scope in set(SCOPE.scopes() + OTHER.scopes()):
        limits = {
            key: BudgetLimit(
                key,
                global_daily if key == BudgetKey(GLOBAL, Metric.CLASS_B, Window.DAILY) else n,
            )
            for (metric, window), n in INTERNAL_CEILINGS.items()
            for key in (BudgetKey(scope, metric, window),)
        }
        docs[scope_path(scope)] = encode_scope(scope, control, limits, dict.fromkeys(limits, 0))
    return docs


def request(scope=SCOPE, operation=Operation.GET, size=100):
    size = size if operation in (Operation.GET, Operation.PUT) else 0
    return AdmissionRequest(
        uuid4(),
        scope,
        RequestCost(
            operation,
            size,
            DownstreamCost(size + 10, size + 10, 10, 7),
            operation in (Operation.DELETE, Operation.LIST),
        ),
        "a" * 64,
    )


def fixture(**kwargs):
    backend = AtomicDocuments(provision(**kwargs))
    allowance = Allowance()
    return TransactionalQuotaLedger(backend, allowance), backend, allowance


def test_durable_replay_and_claim_after_new_instance():
    one, db, allowance = fixture()
    req = request()
    first = one.reserve(req)
    two = TransactionalQuotaLedger(db, allowance)
    assert two.reserve(req) == first
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 1
    claimed = two.claim(req.request_id)
    assert claimed.state == ReservationState.CLAIMED
    with pytest.raises(Conflict):
        one.claim(req.request_id)
    assert one.finish(req.request_id, uncertain=False).state == ReservationState.FINISHED
    assert two.finish(req.request_id, uncertain=False).state == ReservationState.FINISHED
    assert allowance.charges == [
        RESERVE_COST,
        RESERVE_COST,
        CLAIM_COST,
        CLAIM_COST,
        CLOSE_COST,
        CLOSE_COST,
    ]


def test_concurrent_two_instances_hard_stop():
    one, db, allowance = fixture()
    two = TransactionalQuotaLedger(db, allowance)
    barrier = Barrier(24)

    def worker(i):
        barrier.wait()
        try:
            (one if i % 2 else two).reserve(request(SCOPE if i % 2 else OTHER))
            return True
        except QuotaExceeded:
            return False

    with ThreadPoolExecutor(max_workers=24) as executor:
        result = list(executor.map(worker, range(24)))
    assert sum(result) == 9
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 9
    assert len(allowance.charges) == 24  # rejected transactions consume allowance too


def test_concurrent_single_claim():
    one, db, allowance = fixture()
    two = TransactionalQuotaLedger(db, allowance)
    req = request()
    one.reserve(req)
    barrier = Barrier(2)

    def claim(ledger):
        barrier.wait()
        try:
            return ledger.claim(req.request_id).state == ReservationState.CLAIMED
        except Conflict:
            return False

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sum(executor.map(claim, (one, two))) == 1


def test_atomic_rejection_no_partial_charges():
    one, db, allowance = fixture(global_daily=1)
    before = deepcopy(db.docs)
    with pytest.raises(QuotaExceeded):
        one.reserve(request())
    assert db.docs == before
    assert allowance.charges == [RESERVE_COST]


@pytest.mark.parametrize("failure", ["before_read", "before_commit", "after_commit"])
def test_uncertain_reserve_never_refunds(failure):
    one, db, allowance = fixture()
    req = request()
    db.fail = failure
    with pytest.raises(Disabled):
        one.reserve(req)
    db.fail = None
    restarted = TransactionalQuotaLedger(db, allowance)
    record = restarted.reserve(req)
    assert record.state == ReservationState.RESERVED
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 1
    assert allowance.charges == [RESERVE_COST, RESERVE_COST]


def test_lost_claim_reply_is_not_reusable():
    one, db, allowance = fixture()
    req = request()
    one.reserve(req)
    db.fail = "after_commit"
    with pytest.raises(Disabled):
        one.claim(req.request_id)
    db.fail = None
    two = TransactionalQuotaLedger(db, allowance)
    with pytest.raises(Conflict):
        two.claim(req.request_id)
    assert two.reserve(req).state == ReservationState.CLAIMED
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 1


def test_stop_visible_to_other_instance_without_reset():
    one, db, allowance = fixture()
    req = request()
    one.reserve(req)
    two = TransactionalQuotaLedger(db, allowance)
    two.stop()
    assert not db.docs[CONTROL]["enabled"]
    with pytest.raises(Disabled):
        one.claim(req.request_id)
    with pytest.raises(Disabled):
        one.reserve(request())
    assert one.abandon(req.request_id).state == ReservationState.ABANDONED
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 1
    assert STOP_COST in allowance.charges


@pytest.mark.parametrize("time", [5_100, 40_000, 50_000, 100_000])
def test_expiry_uses_transaction_read_time(time):
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    db.now = time
    with pytest.raises(Disabled):
        one.claim(req.request_id)
    assert db.docs[GLOBAL_PATH]["used"]["class_b:daily"] == 1


@pytest.mark.parametrize("field", ["generation", "billing_id", "daily_id"])
def test_stale_scope_epoch_denied(field):
    one, db, _ = fixture()
    db.docs[GLOBAL_PATH][field] = 2 if field == "generation" else "different"
    before = deepcopy(db.docs)
    with pytest.raises(Disabled):
        one.reserve(request())
    assert db.docs == before


def test_old_reservation_cannot_claim_after_control_generation_change():
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    db.docs[CONTROL]["generation"] += 1
    with pytest.raises(Disabled):
        one.claim(req.request_id)


@pytest.mark.parametrize("path", [CONTROL, GLOBAL_PATH, scope_path(SCOPE.scopes()[2])])
def test_missing_document_never_initializes_zero(path):
    one, db, _ = fixture()
    del db.docs[path]
    before = deepcopy(db.docs)
    with pytest.raises(Disabled):
        one.reserve(request())
    assert db.docs == before


@pytest.mark.parametrize("value", [-1, True, "0", 2**63])
def test_corrupt_counter_denied(value):
    one, db, _ = fixture()
    db.docs[GLOBAL_PATH]["used"]["class_b:daily"] = value
    with pytest.raises(Disabled):
        one.reserve(request())


def test_limit_above_ceiling_denied():
    one, db, _ = fixture()
    db.docs[GLOBAL_PATH]["limits"]["class_b:daily"] = 1001
    with pytest.raises(Disabled):
        one.reserve(request())


def test_missing_counter_denied():
    one, db, _ = fixture()
    del db.docs[GLOBAL_PATH]["used"]["class_b:daily"]
    with pytest.raises(Disabled):
        one.reserve(request())


def test_upstream_allowance_denial_precedes_any_transaction():
    _, db, _ = fixture()
    one = TransactionalQuotaLedger(db, Allowance(reads=5))
    before = deepcopy(db.docs)
    with pytest.raises(Disabled):
        one.reserve(request())
    assert not db.calls
    assert db.docs == before


def test_changed_idempotent_request_conflicts():
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    before = deepcopy(db.docs)
    with pytest.raises(Conflict):
        one.reserve(replace(req, fingerprint="b" * 64))
    assert db.docs == before


def test_abandon_and_uncertain_finish_keep_all_charges():
    one, db, _ = fixture()
    first, second = request(operation=Operation.PUT), request(operation=Operation.PUT)
    one.reserve(first)
    one.abandon(first.request_id)
    one.reserve(second)
    one.claim(second.request_id)
    assert one.finish(second.request_id, uncertain=True).state == ReservationState.UNCERTAIN
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == 200
    with pytest.raises(Conflict):
        one.finish(second.request_id, uncertain=False)


def test_unknown_reservation():
    one, _, _ = fixture()
    with pytest.raises(NotFound):
        one.claim(uuid4())


def test_reservation_record_identity_checked():
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    db.docs[reservation_path(req.request_id)]["id"] = uuid4().hex
    with pytest.raises(Disabled):
        one.claim(req.request_id)


def test_scope_codec_roundtrip():
    control = Control(
        1,
        VerifiedPeriod("bill-fixture", 0, 100_000),
        VerifiedPeriod("day-fixture", 0, 50_000),
        40_000,
        True,
    )
    doc = provision(control=control)[GLOBAL_PATH]
    limits, usage = decode_scope(doc, GLOBAL, control)
    assert encode_scope(GLOBAL, control, limits, usage) == doc
    assert all(value == 0 for value in usage.values())


def test_document_costs_are_bounded():
    assert RESERVE_COST == TransactionCost(6, 5)
    assert CLAIM_COST == TransactionCost(2, 1)


@pytest.mark.parametrize("reads,writes", [(8, 7), (9, 6)])
def test_underestimated_lifecycle_cost_is_rejected_before_transaction(reads, writes):
    one, db, allowance = fixture()
    req = request()
    cost = replace(
        req.cost,
        downstream=replace(req.cost.downstream, firestore_reads=reads, firestore_writes=writes),
    )
    with pytest.raises(Invalid):
        one.reserve(replace(req, cost=cost))
    assert not allowance.charges and not db.calls


def test_claim_rejects_impossible_future_expiry():
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    db.docs[reservation_path(req.request_id)]["expires_at_ms"] = 20_000
    with pytest.raises(Disabled):
        one.claim(req.request_id)


def test_backward_snapshot_clock_does_not_extend_permit():
    one, db, _ = fixture()
    req = request()
    one.reserve(req)
    db.now = 99
    with pytest.raises(Disabled):
        one.claim(req.request_id)
