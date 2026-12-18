"""Offline integration of the real image, journal, quota and memory components."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import asdict
from io import BytesIO
from threading import Lock
from uuid import uuid4

import pytest
from PIL import Image

from app.platform_storage.domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    Forbidden,
    Invalid,
    Purpose,
    State,
    Uncertain,
)
from app.platform_storage.metadata_journal import UPDATE_COST, MetadataJournal
from app.platform_storage.offline_upload_service import (
    PROJECT,
    OfflineAccountUploadService,
    OfflineIngressBudget,
)
from app.platform_storage.providers.memory import MemoryStorage
from app.platform_storage.quota import (
    INTERNAL_CEILINGS,
    REQUIRED_WINDOWS,
    BudgetKey,
    BudgetLimit,
    Metric,
    RequestScope,
    ReservationState,
    VerifiedPeriod,
    Window,
)
from app.platform_storage.quota_store import (
    CLAIM_COST,
    CLOSE_COST,
    CONTROL,
    Control,
    Document,
    TransactionalQuotaLedger,
    decode_reservation,
    encode_control,
    encode_scope,
    reservation_path,
    scope_path,
)


class Allowance:
    def __init__(self, count=100):
        self.count = count
        self.lock = Lock()

    def consume(self, cost):
        with self.lock:
            if self.count <= 0:
                raise Disabled("Test partition exhausted")
            self.count -= 1


class AtomicStore:
    """Serializable document test double, with controllable lost commit replies."""

    def __init__(self):
        self.docs = {}
        self.calls = []
        self.lock = Lock()
        self.lose = None

    def run(self, callback, cost):
        with self.lock:
            self.calls.append(cost)
            docs = deepcopy(self.docs)
            reads, writes = set(), set()

            class Tx:
                def read(self, path):
                    assert not writes and path not in reads
                    reads.add(path)
                    assert len(reads) <= cost.reads
                    return Document(deepcopy(docs[path]), 100) if path in docs else None

                def write(self, path, data):
                    assert path in reads and path not in writes
                    writes.add(path)
                    assert len(writes) <= cost.writes
                    docs[path] = deepcopy(data)

            result = callback(Tx())
            self.docs = docs
            if self.lose is not None and self.lose(cost):
                self.lose = None
                raise TimeoutError("Synthetic lost response")
            return result


def png(color="red"):
    with BytesIO() as output, Image.new("RGB", (320, 240), color) as image:
        image.save(output, format="PNG")
        return output.getvalue()


class Fixture:
    def __init__(self, *, daily_puts=100, requests=16):
        self.db = AtomicStore()
        self.metadata_gate = Allowance()
        self.quota_gate = Allowance()
        self.journal = MetadataJournal(self.db, self.metadata_gate)
        self.ledger = TransactionalQuotaLedger(self.db, self.quota_gate)
        self.storage = MemoryStorage()
        self.ingress = OfflineIngressBudget(
            requests=requests, input_bytes=requests * MAX_OBJECT_BYTES
        )
        self.token = object()
        self.uid = "fixture-owner"
        self.scope = RequestScope(PROJECT, self.uid, Purpose.ACCOUNT)
        period = VerifiedPeriod("synthetic", 1, 10000)
        control = Control(1, period, period, 9000, True)
        self.db.docs[CONTROL] = encode_control(control)
        for scope in self.scope.scopes():
            limits = {}
            for metric, windows in REQUIRED_WINDOWS.items():
                for window in windows:
                    key = BudgetKey(scope, metric, window)
                    value = INTERNAL_CEILINGS[metric, window]
                    if (metric, window) == (Metric.CLASS_A, Window.DAILY):
                        value = daily_puts
                    limits[key] = BudgetLimit(key, value)
            self.db.docs[scope_path(scope)] = encode_scope(
                scope, control, limits, dict.fromkeys(limits, 0)
            )
        self.service = self.make_service()

    def verify(self, token):
        if token is not self.token:
            raise Forbidden("Invalid token")
        return self.uid

    def make_service(self, **kwargs):
        return OfflineAccountUploadService(
            **(
                dict(
                    journal=self.journal,
                    ledger=self.ledger,
                    storage=self.storage,
                    ingress=self.ingress,
                    verify_actor=self.verify,
                    clock_ms=lambda: 100,
                )
                | kwargs
            )
        )

    def upload(self, request_id=None, color="red"):
        return self.service.upload(self.token, request_id or uuid4(), lambda _: png(color))

    def objects(self):
        return self.storage.list_page(Purpose.ACCOUNT, 100).items

    def entries(self):
        from app.platform_storage.metadata_journal import ASSETS

        return [value for path, value in self.db.docs.items() if path.startswith(ASSETS + "/")]


def test_upload_integrates_actual_components_and_stays_unpublished():
    f = Fixture()
    receipt = f.upload()
    assert receipt.state == State.STORED and receipt.revision == 2
    assert set(asdict(receipt)) == {"asset_id", "operation_id", "state", "revision"}
    entry = f.journal.get(receipt.asset_id)
    assert not entry.record.references
    assert {v.key.variant for v in entry.record.variants} == {"avatar", "portrait"}
    assert len(f.objects()) == 2
    for variant in entry.record.variants:
        reservation = decode_reservation(
            f.db.docs[reservation_path(variant.key.attempt_id)], variant.key.attempt_id
        )
        assert reservation.state == ReservationState.FINISHED
        assert reservation.request.scope == f.scope
        assert reservation.request.cost.object_bytes == variant.info.size
        assert f.storage.head(variant.key) == variant.info


def test_idempotency_across_service_instances_no_extra_put():
    f = Fixture()
    request = uuid4()
    first = f.upload(request)
    before = deepcopy(f.db.docs)
    f.service = f.make_service()
    assert f.upload(request) == first
    assert f.db.docs == before
    assert len(f.objects()) == 2
    with pytest.raises(Conflict):
        f.upload(request, color="blue")
    assert f.db.docs == before


def test_denied_identity_cannot_read_body_or_touch_db():
    f = Fixture()
    before = deepcopy(f.db.docs)

    def read(_):
        pytest.fail("Body must not be read")

    with pytest.raises(Forbidden):
        f.service.upload(object(), uuid4(), read)
    f.uid = "demo-member"
    with pytest.raises(Forbidden):
        f.service.upload(f.token, uuid4(), read)
    assert f.db.docs == before and not f.objects()


def test_ingress_exhausted_before_auth_or_body():
    f = Fixture(requests=0)
    service = f.make_service(verify_actor=lambda _: pytest.fail("No auth permitted"))
    with pytest.raises(Disabled):
        service.upload(f.token, uuid4(), lambda _: pytest.fail("No body permitted"))
    assert not f.db.calls


def test_denied_request_burns_ingress_allowance():
    f = Fixture(requests=1)
    with pytest.raises(Forbidden):
        f.service.upload(object(), uuid4(), lambda _: pytest.fail("No body permitted"))
    with pytest.raises(Disabled):
        f.upload()
    assert not f.db.calls


@pytest.mark.parametrize("kind", ["empty", "invalid", "oversized", "nonbytes"])
def test_bad_body_never_creates_metadata(kind):
    f = Fixture()
    body = {"empty": b"", "invalid": b"not-image", "nonbytes": None}.get(kind)
    if kind == "oversized":
        body = b"x" * (MAX_OBJECT_BYTES + 1)
    with pytest.raises(Invalid):
        f.service.upload(f.token, uuid4(), lambda maximum: body)
    assert not f.db.calls and not f.objects()


def test_quota_hard_stop_on_second_variant_no_unreserved_put():
    f = Fixture(daily_puts=2)  # 90% floor = one attempt
    request = uuid4()
    with pytest.raises(Uncertain):
        f.upload(request)
    assert len(f.objects()) == 1
    assert f.entries()[0]["state"] == State.UNCERTAIN.value
    with pytest.raises(Conflict):
        f.upload(request)
    assert len(f.objects()) == 1


def test_lost_metadata_claim_reply_never_dispatches():
    f = Fixture()
    f.db.lose = lambda cost: cost == UPDATE_COST
    request = uuid4()
    with pytest.raises(Disabled):
        f.upload(request)
    assert not f.objects()
    with pytest.raises(Conflict):
        f.upload(request)
    assert not f.objects()


def test_lost_quota_claim_reply_never_dispatches():
    f = Fixture()
    f.db.lose = lambda cost: cost == CLAIM_COST
    with pytest.raises(Uncertain):
        f.upload()
    assert not f.objects()


def test_lost_quota_close_reply_does_not_retry_put():
    f = Fixture()
    f.db.lose = lambda cost: cost == CLOSE_COST
    request = uuid4()
    with pytest.raises(Uncertain):
        f.upload(request)
    assert len(f.objects()) == 1
    with pytest.raises(Conflict):
        f.upload(request)
    assert len(f.objects()) == 1


def test_lost_final_metadata_reply_replay_recovers_stored_receipt():
    f = Fixture()
    seen = 0

    def lose(cost):
        nonlocal seen
        if cost == UPDATE_COST:
            seen += 1
        return seen == 2

    f.db.lose = lose
    request = uuid4()
    with pytest.raises(Uncertain):
        f.upload(request)
    assert len(f.objects()) == 2
    assert f.upload(request).state == State.STORED
    assert len(f.objects()) == 2


def test_provider_error_retains_charged_attempt(monkeypatch):
    f = Fixture()
    original = MemoryStorage.put_new

    def lost(self, key, data):
        original(self, key, data)
        raise TimeoutError("Synthetic lost PUT result")

    monkeypatch.setattr(MemoryStorage, "put_new", lost)
    request = uuid4()
    with pytest.raises(Uncertain):
        f.upload(request)
    assert len(f.objects()) == 1
    with pytest.raises(Conflict):
        f.upload(request)
    assert len(f.objects()) == 1


def test_auth_revoked_between_variants(monkeypatch):
    f = Fixture()
    original = MemoryStorage.put_new

    def revoke(self, key, data):
        result = original(self, key, data)
        f.uid = "demo-member"
        return result

    monkeypatch.setattr(MemoryStorage, "put_new", revoke)
    with pytest.raises(Uncertain):
        f.upload()
    assert len(f.objects()) == 1


def test_no_live_provider_injection():
    f = Fixture()
    with pytest.raises(Disabled):
        f.make_service(storage=object())


def test_concurrent_same_request_across_instances_only_one_write_per_variant():
    f = Fixture()
    request = uuid4()

    def upload(_):
        service = f.make_service()
        try:
            return service.upload(f.token, request, lambda _: png())
        except (Conflict, Disabled):
            return None

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(upload, range(4)))
    assert any(result is not None for result in results)
    assert len(f.objects()) == 2
    assert len(f.entries()) == 1


def test_metadata_allowance_exhausted_no_provider_or_transaction():
    f = Fixture()
    f.metadata_gate.count = 0
    with pytest.raises(Disabled):
        f.upload()
    assert not f.db.calls and not f.objects()


def test_stopped_quota_never_dispatches():
    f = Fixture()
    f.ledger.stop()
    with pytest.raises(Uncertain):
        f.upload()
    assert not f.objects()
