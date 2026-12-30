"""PFS04A: diagnostic-only reconciliation, including actual transactional ports."""

from dataclasses import asdict, replace
from hashlib import sha256
from uuid import uuid4

import pytest

from app.platform_storage.domain import (
    Disabled,
    Forbidden,
    Invalid,
    InventoryItem,
    InventoryPage,
    ObjectKey,
    Purpose,
    Uncertain,
)
from app.platform_storage.metadata_journal import ImagePlan
from app.platform_storage.offline_reconciliation import (
    MAX_PAGES,
    MAX_SELECTED,
    PAGE_SIZE,
    BudgetUsage,
    OfflineStorageAudit,
    _asset_from_key,
)
from app.platform_storage.providers.memory import MemoryStorage
from app.platform_storage.quota import (
    GLOBAL,
    Metric,
    Operation,
    QuotaExceeded,
    ReservationState,
    Window,
)
from app.platform_storage.quota_store import CLAIM_COST, CLOSE_COST, scope_path


@pytest.fixture
def f():
    from test_platform_storage_offline_upload_service import Fixture

    return Fixture()


def service(f, **kwargs):
    return OfflineStorageAudit(
        **(
            dict(
                journal=f.journal,
                ledger=f.ledger,
                storage=f.storage,
                ingress=f.ingress,
                transactions=f.db,
                usage_admission=f.metadata_gate,
                verify_operator=f.verify,
                clock_ms=lambda: 100,
            )
            | kwargs
        )
    )


def reservations(f):
    from test_platform_storage_offline_file_service import records

    return records(f)


def key():
    return ObjectKey(Purpose.ACCOUNT, uuid4(), uuid4(), "avatar")


def test_unit_canonical_key():
    k = key()
    assert _asset_from_key(k.value) == k.asset_id


@pytest.mark.parametrize("change", ["uppercase", "purpose", "suffix", "extra", "long"])
def test_unit_noncanonical_key(change):
    value = key().value
    bad = {
        "uppercase": value.upper(),
        "purpose": value.replace("account/", "gallery/"),
        "suffix": value.replace(".webp", ".png"),
        "extra": value + "/extra",
        "long": "a" * 161,
    }[change]
    with pytest.raises(Invalid):
        _asset_from_key(bad)


def test_unit_valid_memory_page_and_terminal_cursor():
    storage = MemoryStorage()
    for _ in range(PAGE_SIZE + 1):
        storage.put_new(key(), b"fixture")
    first = storage.list_page(Purpose.ACCOUNT, PAGE_SIZE)
    OfflineStorageAudit._validate_page(first, None)
    second = storage.list_page(Purpose.ACCOUNT, PAGE_SIZE, first.cursor)
    OfflineStorageAudit._validate_page(second, first.cursor)
    assert len(first.items) == PAGE_SIZE and len(second.items) == 1
    assert second.cursor is None


@pytest.mark.parametrize("kind", ["repeated", "negative", "cursor", "oversize", "reverse"])
def test_unit_invalid_page(kind):
    keys = sorted([key().value, key().value])
    a, b = [InventoryItem(k, 1) for k in keys]
    page = {
        "repeated": InventoryPage((a, a)),
        "negative": InventoryPage((replace(a, size=-1),)),
        "cursor": InventoryPage((a,), a.key),
        "oversize": InventoryPage((a,) * (PAGE_SIZE + 1)),
        "reverse": InventoryPage((b, a)),
    }[kind]
    with pytest.raises(Invalid):
        OfflineStorageAudit._validate_page(page, None)


@pytest.mark.parametrize("charged,blocked", [(89, False), (90, True), (91, True)])
def test_unit_hard_stop_projection(charged, blocked):
    assert BudgetUsage("storage_bytes", "physical", 100, 90, charged).blocked is blocked


def test_matching_upload_and_single_accounted_list(f):
    asset = f.upload().asset_id
    entry = f.journal.get(asset)
    before = len(reservations(f))
    report = service(f).audit(f.token, (asset,))
    assert report.inventory_complete and report.pages == 1
    assert report.matching_sizes == report.observed_objects == 2
    assert report.expected_bytes == report.observed_bytes == report.usage.storage_charged
    assert not report.needs_review
    new = reservations(f)[before:]
    assert len(new) == 1
    assert new[0].request.cost.operation == Operation.LIST
    assert new[0].request.cost.maintenance
    assert new[0].state == ReservationState.FINISHED
    assert f.journal.get(asset) == entry
    assert "fixture-owner" not in str(asdict(report))
    assert all(v.key.value not in str(asdict(report)) for v in entry.record.variants)


def test_missing_confirmed_variant_and_orphan_candidate_never_recredit(f):
    asset = f.upload().asset_id
    entry = f.journal.get(asset)
    charged = service(f).usage(f.token).storage_charged
    f.storage.delete(entry.record.variants[0].key)  # simulated external discrepancy
    f.storage.put_new(key(), b"orphan fixture")
    report = service(f).audit(f.token, (asset,))
    assert report.missing_confirmed_variants == 1
    assert report.unexpected_objects == report.unknown_assets == 1
    assert report.needs_review and report.usage.storage_charged == charged
    assert f.journal.get(asset) == entry
    assert len(f.objects()) == 2


def test_matching_size_is_not_digest_evidence(f):
    asset = f.upload().asset_id
    variant = f.journal.get(asset).record.variants[0]
    f.storage.delete(variant.key)
    f.storage.put_new(variant.key, b"x" * variant.info.size)
    report = service(f).audit(f.token, (asset,))
    assert report.matching_sizes == 2  # LIST cannot prove integrity
    assert report.mismatched_sizes == 0


def test_size_mismatch(f):
    asset = f.upload().asset_id
    variant = f.journal.get(asset).record.variants[0]
    f.storage.delete(variant.key)
    f.storage.put_new(variant.key, b"x" * (variant.info.size + 1))
    report = service(f).audit(f.token)
    assert report.mismatched_sizes == 1 and report.needs_review


def test_pending_absence_not_confirmed_missing(f):
    rid = uuid4()
    entry = f.journal.begin(
        actor_id=f.uid,
        project_id="host",
        purpose=Purpose.ACCOUNT,
        scope_type="account",
        scope_id=f.uid,
        request_id=rid,
        reservation_id=rid,
        plans=(ImagePlan("avatar", 1, sha256(b"x").hexdigest(), 1, 1),),
        provider="memory",
        bucket_alias="offline",
        now_ms=100,
    )
    report = service(f).audit(f.token, (entry.record.asset.asset_id,))
    assert report.pending_assets == 1
    assert report.unobserved_pending_variants == 1
    assert report.missing_confirmed_variants == 0
    assert report.needs_review


def test_bounded_partial_inventory_never_infers_absence(f):
    asset = f.upload().asset_id
    entry = f.journal.get(asset)
    for variant in entry.record.variants:
        f.storage.delete(variant.key)
    for _ in range(PAGE_SIZE * MAX_PAGES + 1):
        f.storage.put_new(key(), b"x")
    before = len(reservations(f))
    report = service(f).audit(f.token, (asset,))
    assert report.pages == MAX_PAGES and not report.inventory_complete
    assert report.observed_objects == PAGE_SIZE * MAX_PAGES
    assert report.missing_confirmed_variants == 0 and report.needs_review
    assert len(reservations(f)) == before + MAX_PAGES
    assert len(f.objects()) == PAGE_SIZE * MAX_PAGES + 1


def test_no_implicit_access_for_operator_or_demo(f, monkeypatch):
    monkeypatch.setattr(MemoryStorage, "list_page", lambda *_: pytest.fail("Unexpected LIST"))
    with pytest.raises(Forbidden):
        service(f).audit(object())
    with pytest.raises(Forbidden):
        service(f, verify_operator=lambda _: "demo-member").usage(f.token)
    assert not f.db.calls


def test_selected_batch_validation(f):
    with pytest.raises(Invalid):
        service(f).audit(f.token, tuple(uuid4() for _ in range(MAX_SELECTED + 1)))
    aid = uuid4()
    with pytest.raises(Invalid):
        service(f).audit(f.token, (aid, aid))
    assert not f.db.calls


def test_usage_read_only_when_control_stopped(f, monkeypatch):
    f.ledger.stop()
    monkeypatch.setattr(MemoryStorage, "list_page", lambda *_: pytest.fail("Unexpected LIST"))
    snapshot = service(f).usage(f.token)
    assert not snapshot.active
    assert snapshot.storage_charged == 0
    with pytest.raises(Disabled):
        service(f).audit(f.token)


def test_usage_missing_counter_fails_closed(f):
    counters = f.db.docs[scope_path(GLOBAL)]
    del counters["limits"]["storage_bytes:physical"]
    del counters["used"]["storage_bytes:physical"]
    with pytest.raises(Disabled):
        service(f).usage(f.token)


def test_quota_stop_before_list(f, monkeypatch):
    for scope in f.scope.scopes():
        f.db.docs[scope_path(scope)]["limits"][f"{Metric.CLASS_A.value}:{Window.DAILY.value}"] = 1
    monkeypatch.setattr(MemoryStorage, "list_page", lambda *_: pytest.fail("Unexpected LIST"))
    with pytest.raises(QuotaExceeded):
        service(f).audit(f.token)


def test_lost_claim_never_dispatches(f, monkeypatch):
    f.db.lose = lambda cost: cost == CLAIM_COST
    monkeypatch.setattr(MemoryStorage, "list_page", lambda *_: pytest.fail("Unexpected LIST"))
    with pytest.raises(Disabled):
        service(f).audit(f.token)
    assert reservations(f)[-1].state == ReservationState.CLAIMED


def test_lost_close_never_dispatches_next_page(f, monkeypatch):
    original = MemoryStorage.list_page
    calls = []

    def counted(self, *args):
        calls.append(args)
        return original(self, *args)

    monkeypatch.setattr(MemoryStorage, "list_page", counted)
    f.db.lose = lambda cost: cost == CLOSE_COST
    with pytest.raises(Disabled):
        service(f).audit(f.token)
    assert len(calls) == 1
    assert reservations(f)[-1].state == ReservationState.FINISHED


def test_corrupt_page_burns_claim(f, monkeypatch):
    monkeypatch.setattr(
        MemoryStorage, "list_page", lambda *_: InventoryPage((InventoryItem("bad/key", 1),))
    )
    with pytest.raises(Uncertain):
        service(f).audit(f.token)
    assert reservations(f)[-1].state == ReservationState.UNCERTAIN


def test_operator_revoked_during_list_no_report(f, monkeypatch):
    original = MemoryStorage.list_page
    active = True

    def verify(token):
        if not active:
            raise Forbidden("Revoked")
        return f.verify(token)

    def revoked(self, *args):
        nonlocal active
        result = original(self, *args)
        active = False
        return result

    monkeypatch.setattr(MemoryStorage, "list_page", revoked)
    with pytest.raises(Forbidden):
        service(f, verify_operator=verify).audit(f.token)
    assert reservations(f)[-1].state == ReservationState.FINISHED
