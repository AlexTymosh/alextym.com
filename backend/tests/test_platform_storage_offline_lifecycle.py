"""Offline lifecycle reference tests. All payloads and identities are synthetic."""

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Invalid, NotFound, Purpose, State, Uncertain
from app.platform_storage.metadata import FileReference, OperationState
from app.platform_storage.offline_lifecycle import OfflineFileLifecycle, PreparedVariant

OWNER = "fixture-owner"
PROJECT = "sameplace"
PAYLOADS = (
    PreparedVariant("thumb", b"synthetic thumbnail"),
    PreparedVariant("display", b"synthetic display"),
)


def start(service, **overrides):
    args = dict(
        actor_id=OWNER,
        project_id=PROJECT,
        purpose=Purpose.GALLERY,
        scope_type="profile",
        scope_id="fixture-profile",
        request_id=uuid4(),
        variants=PAYLOADS,
        now_ms=100,
    )
    args.update(overrides)
    return service.begin(**args)


def asset_id(snapshot):
    return snapshot.record.asset.asset_id


def inspect(service, snapshot):
    return service.inspect(asset_id(snapshot), OWNER, PROJECT)


def store(service, snapshot, **overrides):
    args = dict(
        operation_id=snapshot.operation.operation_id,
        expected_revision=0,
        variants=PAYLOADS,
        now_ms=110,
    )
    args.update(overrides)
    return service.store(asset_id(snapshot), OWNER, PROJECT, **args)


def reference(snapshot, **overrides):
    args = dict(
        asset_id=asset_id(snapshot),
        project_id=PROJECT,
        resource_type="profile",
        resource_id="fixture-profile",
        slot="main",
        revision=1,
        created_at_ms=120,
    )
    args.update(overrides)
    return FileReference(**args)


def publish(service, snapshot, **overrides):
    args = dict(
        reference=reference(snapshot), expected_revision=snapshot.record.asset.revision, now_ms=120
    )
    args.update(overrides)
    return service.publish(asset_id(snapshot), OWNER, PROJECT, **args)


def read(service, snapshot, now=130):
    return service.read_for_test(asset_id(snapshot), OWNER, PROJECT, variant="thumb", now_ms=now)


def delete(service, snapshot, now=140, revision=None):
    return service.delete(
        asset_id(snapshot),
        OWNER,
        PROJECT,
        expected_revision=snapshot.record.asset.revision if revision is None else revision,
        now_ms=now,
    )


def recover(service, snapshot, now=115):
    return service.recover(
        asset_id(snapshot),
        OWNER,
        PROJECT,
        expected_revision=snapshot.record.asset.revision,
        now_ms=now,
    )


def assert_state(snapshot, state, operation):
    assert snapshot.record.asset.state == state
    assert snapshot.operation.state == operation
    assert snapshot.record.asset.revision == snapshot.operation.fence


def test_full_lifecycle_and_idempotent_delete():
    service = OfflineFileLifecycle()
    reserved = start(service)
    assert_state(reserved, State.RESERVED, OperationState.RESERVED)
    assert len(reserved.record.variants) == 2
    assert not reserved.record.references
    assert not service._objects.list_page(Purpose.GALLERY, 10).items
    with pytest.raises(NotFound):
        read(service, reserved)
    stored = store(service, reserved)
    assert_state(stored, State.STORED, OperationState.SUCCEEDED)
    assert stored.record.asset.revision == 2
    assert stored.record.variants == reserved.record.variants
    with pytest.raises(NotFound):
        read(service, stored)
    ready = publish(service, stored)
    assert_state(ready, State.READY, OperationState.SUCCEEDED)
    assert read(service, ready) == b"synthetic thumbnail"
    assert publish(service, stored) == ready
    deleted = delete(service, ready)
    assert_state(deleted, State.DELETED, OperationState.SUCCEEDED)
    assert not deleted.record.variants and not deleted.record.references
    assert not service._objects.list_page(Purpose.GALLERY, 10).items
    assert delete(service, ready, now=141) == deleted
    with pytest.raises(NotFound):
        read(service, deleted, now=141)


def test_begin_replay_reuses_plan_and_does_not_store_bytes():
    service = OfflineFileLifecycle()
    request = uuid4()
    one = start(service, request_id=request)
    two = start(service, request_id=request, variants=tuple(reversed(PAYLOADS)), now_ms=101)
    assert one == two
    assert len(service._records) == 1
    assert not service._objects.list_page(Purpose.GALLERY, 10).items
    stored = store(service, one)
    assert start(service, request_id=request, now_ms=111) == stored


@pytest.mark.parametrize("change", ["scope", "purpose", "content", "expiry"])
def test_begin_conflicting_replay(change):
    service = OfflineFileLifecycle()
    request = uuid4()
    one = start(service, request_id=request)
    overrides = {
        "scope": {"scope_id": "other"},
        "purpose": {"purpose": Purpose.MEMORIES},
        "content": {"variants": (PreparedVariant("thumb", b"changed"),)},
        "expiry": {"expires_at_ms": 999},
    }[change]
    with pytest.raises(Conflict):
        start(service, request_id=request, **overrides)
    assert inspect(service, one) == one


def test_idempotency_namespaced_by_actor_and_project():
    service = OfflineFileLifecycle()
    request = uuid4()
    first = start(service, request_id=request)
    other = start(service, request_id=request, actor_id="other-owner")
    third = start(service, request_id=request, project_id="fleet_hub")
    assert len({asset_id(first), asset_id(other), asset_id(third)}) == 3


def test_concurrent_reservation_and_store(monkeypatch):
    service = OfflineFileLifecycle()
    request = uuid4()
    with ThreadPoolExecutor(max_workers=8) as pool:
        result = list(pool.map(lambda _: start(service, request_id=request), range(16)))
    assert all(item == result[0] for item in result)
    original = service._objects.put_new
    calls = []

    def track(key, data):
        calls.append(key)
        return original(key, data)

    monkeypatch.setattr(service._objects, "put_new", track)
    with ThreadPoolExecutor(max_workers=8) as pool:
        stored = list(pool.map(lambda _: store(service, result[0]), range(16)))
    assert all(item == stored[0] for item in stored)
    assert len(calls) == 2


@pytest.mark.parametrize("change", ["revision", "operation", "name", "bytes", "missing", "time"])
def test_bad_store_before_mutation(change):
    service = OfflineFileLifecycle()
    reserved = start(service)
    overrides = {
        "revision": {"expected_revision": 1},
        "operation": {"operation_id": uuid4()},
        "name": {"variants": (PreparedVariant("other", b"synthetic thumbnail"), PAYLOADS[1])},
        "bytes": {"variants": (PreparedVariant("thumb", b"synthetic thumbnaim"), PAYLOADS[1])},
        "missing": {"variants": (PAYLOADS[0],)},
        "time": {"now_ms": 99},
    }[change]
    with pytest.raises((Conflict, Invalid)):
        store(service, reserved, **overrides)
    assert inspect(service, reserved) == reserved
    assert not service._objects.list_page(Purpose.GALLERY, 10).items


@pytest.mark.parametrize("stage", ["before_first", "after_first", "after_second"])
def test_partial_and_ambiguous_put_preserve_plan(monkeypatch, stage):
    service = OfflineFileLifecycle()
    reserved = start(service)
    original = service._objects.put_new
    calls = []

    def fail(key, data):
        calls.append(key)
        if stage == "before_first":
            raise TimeoutError("synthetic failure")
        result = original(key, data)
        if (stage == "after_first" and len(calls) == 1) or (
            stage == "after_second" and len(calls) == 2
        ):
            raise TimeoutError("synthetic response lost")
        return result

    monkeypatch.setattr(service._objects, "put_new", fail)
    with pytest.raises(Uncertain):
        store(service, reserved)
    uncertain = inspect(service, reserved)
    assert_state(uncertain, State.UNCERTAIN, OperationState.UNCERTAIN)
    assert uncertain.record.variants == reserved.record.variants
    with pytest.raises(NotFound):
        read(service, uncertain)
    count = len(calls)
    with pytest.raises(Conflict):
        store(service, reserved)
    assert len(calls) == count
    if stage == "after_second":
        stored = recover(service, uncertain)
        assert_state(stored, State.STORED, OperationState.SUCCEEDED)
        assert read(service, publish(service, stored)) == PAYLOADS[0].data
    else:
        with pytest.raises(Uncertain):
            recover(service, uncertain)
        assert inspect(service, reserved) == uncertain
        deleted = delete(service, uncertain)
        assert_state(deleted, State.DELETED, OperationState.FAILED)
        assert not service._objects.list_page(Purpose.GALLERY, 10).items


@pytest.mark.parametrize("after_commit", [False, True])
def test_metadata_commit_failure_recovery(monkeypatch, after_commit):
    service = OfflineFileLifecycle()
    reserved = start(service)
    original = service._commit

    def fail(old, state, now_ms, **kwargs):
        if state == State.STORED:
            if after_commit:
                original(old, state, now_ms, **kwargs)
            raise TimeoutError("synthetic metadata response failure")
        return original(old, state, now_ms, **kwargs)

    monkeypatch.setattr(service, "_commit", fail)
    with pytest.raises(Uncertain):
        store(service, reserved)
    current = inspect(service, reserved)
    assert current.record.asset.state == (State.STORED if after_commit else State.UNCERTAIN)
    assert len(current.record.variants) == 2
    with pytest.raises(NotFound):
        read(service, current)
    monkeypatch.setattr(service, "_commit", original)
    stored = store(service, reserved, now_ms=115) if after_commit else recover(service, current)
    assert stored.record.asset.state == State.STORED


def test_interrupted_processing_can_be_recovered_after_expiry(monkeypatch):
    service = OfflineFileLifecycle()
    reserved = start(service, expires_at_ms=112)
    original = service._commit

    def fail(old, state, now_ms, **kwargs):
        if state in (State.STORED, State.UNCERTAIN):
            raise TimeoutError("synthetic journal unavailable")
        return original(old, state, now_ms, **kwargs)

    monkeypatch.setattr(service, "_commit", fail)
    with pytest.raises(Uncertain):
        store(service, reserved)
    processing = inspect(service, reserved)
    assert processing.record.asset.state == State.PROCESSING
    with pytest.raises(Conflict):
        delete(service, processing)
    monkeypatch.setattr(service, "_commit", original)
    stored = recover(service, processing, now=115)
    with pytest.raises(Conflict):
        publish(service, stored)
    assert delete(service, stored).record.asset.state == State.DELETED


@pytest.mark.parametrize(
    "field,value",
    [
        ("project_id", "other"),
        ("resource_type", "room"),
        ("resource_id", "other"),
        ("created_at_ms", 121),
    ],
)
def test_publish_rejects_reference_mismatch(field, value):
    service = OfflineFileLifecycle()
    stored = store(service, start(service))
    with pytest.raises(Invalid):
        publish(service, stored, reference=reference(stored, **{field: value}))
    assert inspect(service, stored) == stored


def test_publish_requires_all_stored_and_current_revision():
    service = OfflineFileLifecycle()
    reserved = start(service)
    with pytest.raises(Conflict):
        publish(service, reserved)
    stored = store(service, reserved)
    with pytest.raises(Conflict):
        publish(service, stored, expected_revision=0)
    ready = publish(service, stored)
    with pytest.raises(Conflict):
        publish(service, stored, reference=reference(stored, slot="other"))
    assert inspect(service, ready) == ready


@pytest.mark.parametrize("actor,project", [("other-owner", PROJECT), (OWNER, "other_project")])
def test_wrong_scope_cannot_inspect_read_publish_delete(actor, project):
    service = OfflineFileLifecycle()
    ready = publish(service, store(service, start(service)))
    aid = asset_id(ready)
    with pytest.raises(NotFound):
        service.inspect(aid, actor, project)
    with pytest.raises(NotFound):
        service.read_for_test(aid, actor, project, variant="thumb", now_ms=130)
    with pytest.raises(NotFound):
        service.publish(
            aid, actor, project, reference=reference(ready), expected_revision=3, now_ms=130
        )
    with pytest.raises(NotFound):
        service.delete(aid, actor, project, expected_revision=3, now_ms=130)
    assert read(service, ready) == PAYLOADS[0].data


def test_delete_revokes_before_io_and_retries_original_revision(monkeypatch):
    service = OfflineFileLifecycle()
    ready = publish(service, store(service, start(service)))
    original = service._objects.delete
    calls = []

    def fail(key):
        current = inspect(service, ready)
        assert current.record.asset.state == State.DELETING
        assert not current.record.references
        calls.append(key)
        original(key)
        raise TimeoutError("synthetic deletion reply lost")

    monkeypatch.setattr(service._objects, "delete", fail)
    with pytest.raises(Uncertain):
        delete(service, ready)
    deleting = inspect(service, ready)
    assert deleting.record.asset.state == State.DELETING
    assert deleting.record.variants == ready.record.variants
    with pytest.raises(NotFound):
        read(service, deleting, now=141)
    monkeypatch.setattr(service._objects, "delete", original)
    deleted = delete(service, ready, now=141)
    assert deleted.record.asset.state == State.DELETED
    assert len(calls) == 1
    assert not service._objects.list_page(Purpose.GALLERY, 10).items


def test_unknown_object_is_not_deleted(monkeypatch):
    service = OfflineFileLifecycle()
    ready = publish(service, store(service, start(service)))
    original = service._objects.head
    monkeypatch.setattr(
        service._objects, "head", lambda key: replace(original(key), sha256="f" * 64)
    )
    with pytest.raises(Uncertain):
        delete(service, ready)
    assert len(service._objects.list_page(Purpose.GALLERY, 10).items) == 2
    assert inspect(service, ready).record.asset.state == State.DELETING


def test_read_checks_actual_content():
    service = OfflineFileLifecycle()
    ready = publish(service, store(service, start(service)))
    variant = next(v for v in ready.record.variants if v.key.variant == "thumb")
    service._objects._objects[variant.key.value] = (b"z" * variant.info.size, variant.info)
    with pytest.raises(Uncertain):
        read(service, ready)


def test_expiry_blocks_read_and_allows_deletion():
    service = OfflineFileLifecycle()
    ready = publish(service, store(service, start(service, expires_at_ms=131)))
    assert read(service, ready)
    with pytest.raises(Conflict):
        read(service, ready, now=131)
    assert delete(service, ready).record.asset.state == State.DELETED


def test_cancel_reserved_asset_keeps_idempotent_tombstone():
    service = OfflineFileLifecycle()
    request = uuid4()
    reserved = start(service, request_id=request)
    deleted = delete(service, reserved)
    assert_state(deleted, State.DELETED, OperationState.FAILED)
    assert start(service, request_id=request, now_ms=150) == deleted
    with pytest.raises(Conflict):
        store(service, reserved, now_ms=151)


@pytest.mark.parametrize(
    "name,data",
    [
        ("../bad", b"x"),
        ("bad", b""),
        ("bad", "string"),
        pytest.param("bad", b"x" * (4 * 1024 * 1024 + 1), id="oversized"),
    ],
)
def test_invalid_prepared_variant(name, data):
    with pytest.raises(Invalid):
        PreparedVariant(name, data)


@pytest.mark.parametrize(
    "variants",
    [
        (),
        (PAYLOADS[0], PAYLOADS[0]),
        tuple(PreparedVariant(f"v{i}", b"x") for i in range(9)),
        (
            PreparedVariant("one", b"x" * (3 * 1024 * 1024)),
            PreparedVariant("two", b"x" * (2 * 1024 * 1024)),
        ),
    ],
)
def test_variant_collection_bounds(variants):
    service = OfflineFileLifecycle()
    with pytest.raises(Invalid):
        start(service, variants=variants)
    assert not service._records


def test_documents_excluded_from_offline_image_lifecycle():
    with pytest.raises(Invalid):
        start(OfflineFileLifecycle(), purpose=Purpose.DOCUMENT)
