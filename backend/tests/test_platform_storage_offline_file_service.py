"""Offline read/delete acceptance with the published upload/journal/quota fixture."""

from contextlib import contextmanager
from dataclasses import asdict, replace
from hashlib import sha256
from io import BytesIO
from uuid import uuid4

import pytest
from test_platform_storage_offline_upload_service import Fixture

from app.platform_storage.domain import Conflict, Disabled, NotFound, Purpose, State, Uncertain
from app.platform_storage.image_processing import process_image
from app.platform_storage.metadata import FileReference
from app.platform_storage.metadata_journal import UPDATE_COST, ImagePlan
from app.platform_storage.offline_file_service import IdentityDenied, OfflineAccountFileService
from app.platform_storage.providers.memory import MemoryStorage
from app.platform_storage.quota import Metric, Operation, QuotaExceeded, ReservationState, Window
from app.platform_storage.quota_store import (
    CLAIM_COST,
    CLOSE_COST,
    RESERVATIONS,
    decode_reservation,
    scope_path,
)


def make_service(f, **kwargs):
    return OfflineAccountFileService(
        **(
            dict(
                journal=f.journal,
                ledger=f.ledger,
                storage=f.storage,
                ingress=f.ingress,
                verify_actor=f.verify,
                allow_reference=lambda uid, ref: uid == f.uid and ref.resource_id == uid,
                clock_ms=lambda: 100,
            )
            | kwargs
        )
    )


def publish(f, asset_id):
    """Synthetic attachment; the production profile CAS is deliberately absent."""
    entry = f.journal.get(asset_id)
    a = entry.record.asset
    ref = FileReference(a.asset_id, a.project_id, a.scope_type, a.scope_id, "portrait", 0, 100)
    return f.journal.publish(entry, 100, ref)


def ready(f):
    return publish(f, f.upload().asset_id)


def records(f):
    from uuid import UUID

    return [
        decode_reservation(value, UUID(path.split("/")[-1]))
        for path, value in f.db.docs.items()
        if path.startswith(RESERVATIONS + "/")
    ]


def set_limit(f, metric, window, value):
    for scope in f.scope.scopes():
        f.db.docs[scope_path(scope)]["limits"][f"{metric.value}:{window.value}"] = value


def assert_no_storage(monkeypatch):
    def denied(*args, **kwargs):
        pytest.fail("Unexpected provider call")

    for name in ("head", "open_read", "delete", "put_new", "list_page"):
        monkeypatch.setattr(MemoryStorage, name, denied)


def test_ready_read_is_one_get_with_verified_bytes_and_no_extra_head(monkeypatch):
    f = Fixture()
    entry = ready(f)
    aid = entry.record.asset.asset_id
    service = make_service(f)
    variant = next(v for v in entry.record.variants if v.key.variant == "avatar")
    before = len(records(f))
    monkeypatch.setattr(MemoryStorage, "head", lambda *_: pytest.fail("Hidden HEAD"))
    result = service.read(f.token, aid, "avatar")
    assert sha256(result).hexdigest() == variant.info.sha256
    assert len(result) == variant.info.size
    new = records(f)[before:]
    assert len(new) == 1 and new[0].request.cost.operation == Operation.GET
    assert new[0].request.cost.object_bytes == len(result)
    assert new[0].state == ReservationState.FINISHED
    assert new[0].request.scope == f.scope


def test_status_projection_and_stored_not_readable(monkeypatch):
    f = Fixture()
    receipt = f.upload()
    service = make_service(f)
    assert_no_storage(monkeypatch)
    assert service.status(f.token, receipt.asset_id) == receipt
    assert set(asdict(receipt)) == {"asset_id", "operation_id", "state", "revision"}
    with pytest.raises(NotFound):
        service.read(f.token, receipt.asset_id, "avatar")


@pytest.mark.parametrize("method", ["status", "read", "delete"])
def test_wrong_actor_cannot_access_asset(monkeypatch, method):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    f.uid = "another-owner"
    service = make_service(f)
    assert_no_storage(monkeypatch)
    args = (f.token, aid, "avatar") if method == "read" else (f.token, aid)
    with pytest.raises(NotFound):
        getattr(service, method)(*args)


def test_denied_identity_and_ingress_before_db(monkeypatch):
    f = Fixture(requests=1)
    service = make_service(f)
    assert_no_storage(monkeypatch)
    with pytest.raises(IdentityDenied):
        service.status(object(), uuid4())
    with pytest.raises(Disabled):
        service.status(f.token, uuid4())
    assert not f.db.calls


def test_shared_demo_identity_is_not_personal(monkeypatch):
    f = Fixture()
    f.uid = "demo-member"
    assert_no_storage(monkeypatch)
    with pytest.raises(IdentityDenied):
        make_service(f).status(f.token, uuid4())
    assert not f.db.calls


def test_invalid_variant_and_denied_reference_no_provider(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    assert_no_storage(monkeypatch)
    service = make_service(f, allow_reference=lambda *_: False)
    with pytest.raises(NotFound):
        service.read(f.token, aid, "avatar")
    with pytest.raises(NotFound):
        service.read(f.token, aid, "../portrait")


def test_policy_failure_fails_closed(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    assert_no_storage(monkeypatch)

    def unavailable(*_):
        raise RuntimeError("private policy details")

    with pytest.raises(Disabled, match="Reference policy unavailable"):
        make_service(f, allow_reference=unavailable).read(f.token, aid, "avatar")


def test_reference_revoked_after_read_no_bytes_returned(monkeypatch):
    f = Fixture()
    entry = ready(f)
    original = MemoryStorage.open_read

    @contextmanager
    def revoke_during_read(self, key, expected):
        with original(self, key, expected) as stream:
            yield stream
        f.journal.revoke(entry, 100)

    monkeypatch.setattr(MemoryStorage, "open_read", revoke_during_read)
    with pytest.raises(NotFound):
        make_service(f).read(f.token, entry.record.asset.asset_id, "avatar")
    assert f.journal.get(entry.record.asset.asset_id).record.asset.state == State.DELETING
    assert records(f)[-1].state == ReservationState.FINISHED


def test_policy_changed_after_read_no_bytes_returned(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    active = True
    original = MemoryStorage.open_read

    @contextmanager
    def read_then_revoke(self, key, expected):
        nonlocal active
        with original(self, key, expected) as stream:
            yield stream
        active = False

    monkeypatch.setattr(MemoryStorage, "open_read", read_then_revoke)
    with pytest.raises(NotFound):
        make_service(f, allow_reference=lambda *_: active).read(f.token, aid, "avatar")


def test_corrupt_read_never_returns_bytes(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id

    @contextmanager
    def bad_read(self, key, expected):
        with BytesIO(b"x" * expected.size) as stream:
            yield stream

    monkeypatch.setattr(MemoryStorage, "open_read", bad_read)
    with pytest.raises(Uncertain):
        make_service(f).read(f.token, aid, "avatar")
    assert records(f)[-1].state == ReservationState.UNCERTAIN


def test_get_hard_stop_and_lost_claim_never_dispatch(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    service = make_service(f)
    assert_no_storage(monkeypatch)
    set_limit(f, Metric.CLASS_B, Window.DAILY, 1)  # hard stop floor zero
    with pytest.raises(QuotaExceeded):
        service.read(f.token, aid, "avatar")
    set_limit(f, Metric.CLASS_B, Window.DAILY, 1000)
    f.db.lose = lambda cost: cost == CLAIM_COST
    with pytest.raises(Disabled):
        service.read(f.token, aid, "avatar")


def test_lost_get_close_does_not_return_bytes(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    calls = 0
    original = MemoryStorage.open_read

    @contextmanager
    def counted(self, key, expected):
        nonlocal calls
        calls += 1
        with original(self, key, expected) as stream:
            yield stream

    monkeypatch.setattr(MemoryStorage, "open_read", counted)
    f.db.lose = lambda cost: cost == CLOSE_COST
    with pytest.raises(Disabled):
        make_service(f).read(f.token, aid, "avatar")
    assert calls == 1


def test_delete_revokes_before_any_io_and_charges_exact_operations(monkeypatch):
    f = Fixture()
    entry = ready(f)
    aid = entry.record.asset.asset_id
    service = make_service(f)
    original_head, original_delete = MemoryStorage.head, MemoryStorage.delete
    calls = []

    def head(self, key):
        current = f.journal.get(aid)
        assert current.record.asset.state == State.DELETING and not current.record.references
        calls.append(Operation.HEAD)
        return original_head(self, key)

    def delete(self, key):
        assert f.journal.get(aid).record.asset.state == State.DELETING
        calls.append(Operation.DELETE)
        return original_delete(self, key)

    monkeypatch.setattr(MemoryStorage, "head", head)
    monkeypatch.setattr(MemoryStorage, "delete", delete)
    before = len(records(f))
    storage_before = f.db.docs[scope_path(f.scope.scopes()[0])]["used"]["storage_bytes:physical"]
    receipt = service.delete(f.token, aid)
    assert receipt.state == State.DELETED
    assert calls == [Operation.HEAD, Operation.DELETE, Operation.HEAD] * 2
    new = records(f)[before:]
    assert [r.request.cost.operation for r in new] == calls
    assert all(r.request.cost.maintenance and r.state == ReservationState.FINISHED for r in new)
    assert (
        f.db.docs[scope_path(f.scope.scopes()[0])]["used"]["storage_bytes:physical"]
        == storage_before
    )
    assert not f.objects()
    assert service.delete(f.token, aid) == receipt
    assert len(records(f)) == before + 6
    with pytest.raises(NotFound):
        service.read(f.token, aid, "avatar")


def test_quota_stop_leaves_revoked_asset_retriable(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    service = make_service(f)
    set_limit(f, Metric.CLASS_B, Window.DAILY, 1)
    with monkeypatch.context() as m:
        assert_no_storage(m)
        with pytest.raises(QuotaExceeded):
            service.delete(f.token, aid)
        assert service.status(f.token, aid).state == State.DELETING
        with pytest.raises(NotFound):
            service.read(f.token, aid, "avatar")
    assert len(f.objects()) == 2
    set_limit(f, Metric.CLASS_B, Window.DAILY, 1000)
    assert service.delete(f.token, aid).state == State.DELETED


def test_lost_revoke_response_never_dispatches(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    service = make_service(f)
    f.db.lose = lambda cost: cost == UPDATE_COST
    with monkeypatch.context() as m:
        assert_no_storage(m)
        with pytest.raises(Disabled):
            service.delete(f.token, aid)
    assert service.status(f.token, aid).state == State.DELETING
    assert service.delete(f.token, aid).state == State.DELETED


def test_ambiguous_delete_explicit_retry_no_automatic_retry(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    service = make_service(f)
    original = MemoryStorage.delete
    calls = 0

    def lost(self, key):
        nonlocal calls
        calls += 1
        original(self, key)
        raise TimeoutError("lost delete")

    with monkeypatch.context() as m:
        m.setattr(MemoryStorage, "delete", lost)
        with pytest.raises(Uncertain):
            service.delete(f.token, aid)
    assert calls == 1 and len(f.objects()) == 1
    assert service.status(f.token, aid).state == State.DELETING
    assert service.delete(f.token, aid).state == State.DELETED
    assert not f.objects()


def test_mismatched_head_cannot_delete(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    original = MemoryStorage.head
    monkeypatch.setattr(
        MemoryStorage, "head", lambda self, key: replace(original(self, key), sha256="a" * 64)
    )
    monkeypatch.setattr(MemoryStorage, "delete", lambda *_: pytest.fail("Wrong object deletion"))
    with pytest.raises(Uncertain):
        make_service(f).delete(f.token, aid)
    assert len(f.objects()) == 2
    assert f.journal.get(aid).record.asset.state == State.DELETING


def test_uncertain_writer_cannot_be_deleted(monkeypatch):
    f = Fixture(daily_puts=2)
    with pytest.raises(Uncertain):
        f.upload()
    from uuid import UUID

    aid = UUID(f.entries()[0]["id"])
    assert_no_storage(monkeypatch)
    with pytest.raises(Conflict):
        make_service(f).delete(f.token, aid)
    assert f.journal.get(aid).record.asset.state == State.UNCERTAIN


def test_expired_ready_is_not_readable_but_can_be_revoked(monkeypatch):
    f = Fixture()
    from test_platform_storage_offline_upload_service import png

    images = process_image(png(), Purpose.ACCOUNT)
    entry = f.journal.begin(
        actor_id=f.uid,
        project_id=f.scope.project_id,
        purpose=Purpose.ACCOUNT,
        scope_type="account",
        scope_id=f.uid,
        request_id=uuid4(),
        reservation_id=uuid4(),
        plans=tuple(ImagePlan(i.name, len(i.data), i.digest, i.width, i.height) for i in images),
        provider="memory",
        bucket_alias="offline",
        now_ms=100,
        expires_at_ms=101,
    )
    # Synthetic fixture only: construct an already verified object set.
    claimed = f.journal.claim_upload(entry, 100)
    by_name = {i.name: i.data for i in images}
    verified = tuple(
        replace(v, info=f.storage.put_new(v.key, by_name[v.key.variant]))
        for v in claimed.record.variants
    )
    stored = f.journal.record_verified_store(claimed, 100, verified)
    aid = stored.record.asset.asset_id
    publish(f, aid)
    service = make_service(f, clock_ms=lambda: 101)
    with monkeypatch.context() as m:
        assert_no_storage(m)
        with pytest.raises(NotFound):
            service.read(f.token, aid, "avatar")
    assert service.delete(f.token, aid).state == State.DELETED


def test_live_provider_rejected():
    f = Fixture()
    with pytest.raises(Disabled):
        make_service(f, storage=object())


def test_lost_head_close_does_not_authorize_deletion(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    service = make_service(f)
    f.db.lose = lambda cost: cost == CLOSE_COST
    with monkeypatch.context() as m:
        m.setattr(MemoryStorage, "delete", lambda *_: pytest.fail("Unconfirmed HEAD"))
        with pytest.raises(Disabled):
            service.delete(f.token, aid)
    assert len(f.objects()) == 2
    assert service.status(f.token, aid).state == State.DELETING
    assert service.delete(f.token, aid).state == State.DELETED


def test_concurrent_explicit_deletions_preserve_one_tombstone():
    from concurrent.futures import ThreadPoolExecutor

    f = Fixture()
    aid = ready(f).record.asset.asset_id

    def remove(_):
        try:
            return make_service(f).delete(f.token, aid)
        except Conflict:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(remove, range(2)))
    assert any(result is not None and result.state == State.DELETED for result in results)
    assert f.journal.get(aid).record.asset.state == State.DELETED
    assert not f.objects()
    assert all(r.state == ReservationState.FINISHED for r in records(f))


def test_revoked_identity_after_claim_never_dispatches(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    original = f.ledger.claim

    def claim(request_id):
        permit = original(request_id)
        f.uid = "demo-member"
        return permit

    monkeypatch.setattr(f.ledger, "claim", claim)
    assert_no_storage(monkeypatch)
    with pytest.raises(IdentityDenied):
        make_service(f).read(f.token, aid, "avatar")
    assert records(f)[-1].state == ReservationState.UNCERTAIN


def test_expired_claim_never_dispatches(monkeypatch):
    f = Fixture()
    aid = ready(f).record.asset.asset_id
    now = 100
    original = f.ledger.claim

    def claim(request_id):
        nonlocal now
        permit = original(request_id)
        now = permit.expires_at_ms
        return permit

    monkeypatch.setattr(f.ledger, "claim", claim)
    assert_no_storage(monkeypatch)
    with pytest.raises(Disabled, match="expired before dispatch"):
        make_service(f, clock_ms=lambda: now).read(f.token, aid, "avatar")
    assert records(f)[-1].state == ReservationState.UNCERTAIN
