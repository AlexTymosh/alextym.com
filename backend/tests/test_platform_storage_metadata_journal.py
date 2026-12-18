"""Transactional metadata acceptance. No provider object I/O in any test."""

import os
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
from threading import Lock
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid, NotFound, Purpose, State
from app.platform_storage.metadata import FileReference, OperationState
from app.platform_storage.metadata_journal import (
    BEGIN_COST,
    DELETE_COST,
    DELETE_RECEIPT_READ_COST,
    READ_COST,
    UPDATE_COST,
    ImagePlan,
    MetadataJournal,
    asset_path,
    deletion_path,
    operation_path,
    request_path,
)
from app.platform_storage.quota_store import Document


class Allowance:
    """A finite separate test allowance, not production billing evidence."""

    def __init__(self, count=100):
        self.count = count
        self.calls = []
        self.lock = Lock()

    def consume(self, cost):
        with self.lock:
            if self.count <= 0:
                raise Disabled("Test admission exhausted")
            self.count -= 1
            self.calls.append(cost)


class AtomicStore:
    """Transactional document fixture, not Firestore or durable persistence."""

    def __init__(self):
        self.docs = {}
        self.lock = Lock()
        self.calls = []
        self.failure = None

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

            if self.failure == "before":
                raise TimeoutError("synthetic failure")
            result = callback(Tx())
            if self.failure == "commit":
                raise TimeoutError("synthetic aborted commit")
            self.docs = docs
            if self.failure == "reply":
                raise TimeoutError("synthetic lost reply")
            return result


def inputs(**changes):
    params = dict(
        actor_id="fixture-owner",
        project_id="sameplace",
        purpose=Purpose.GALLERY,
        scope_type="profile",
        scope_id="fixture-profile",
        request_id=uuid4(),
        reservation_id=uuid4(),
        plans=(
            ImagePlan("thumb", 3, sha256(b"abc").hexdigest(), 10, 8),
            ImagePlan("display", 4, sha256(b"abcd").hexdigest(), 20, 16),
        ),
        provider="memory",
        bucket_alias="offline",
        now_ms=100,
    )
    return params | changes


def setup():
    db, allowance = AtomicStore(), Allowance()
    return MetadataJournal(db, allowance), db, allowance


def aid(entry):
    return entry.record.asset.asset_id


def ref(entry, **changes):
    a = entry.record.asset
    values = dict(
        asset_id=a.asset_id,
        project_id=a.project_id,
        resource_type=a.scope_type,
        resource_id=a.scope_id,
        slot="portrait",
        revision=0,
        created_at_ms=130,
    )
    return FileReference(**(values | changes))


def stored(journal, params=None):
    started = journal.begin(**(params or inputs()))
    claimed = journal.claim_upload(started, 110)
    verified = tuple(
        replace(v, info=replace(v.info, etag='"synthetic"')) for v in claimed.record.variants
    )
    return journal.record_verified_store(claimed, 120, verified)


def test_complete_lifecycle_and_tombstone_replay():
    journal, db, gate = setup()
    args = inputs()
    reserved = journal.begin(**args)
    assert reserved.record.asset.state == State.RESERVED
    assert len(db.docs) == 3
    assert [p.name for p in reserved.plans] == ["display", "thumb"]
    other = MetadataJournal(db, gate)
    assert other.begin(**args) == reserved
    assert other.get(aid(reserved)) == reserved
    assert other.get_by_operation(reserved.operation.operation_id) == reserved
    assert gate.calls == [BEGIN_COST, BEGIN_COST, READ_COST, READ_COST]
    claimed = other.claim_upload(reserved, 110)
    done = journal.record_verified_store(claimed, 120, claimed.record.variants)
    ready = journal.publish(done, 130, ref(done))
    deleting = other.revoke(ready, 140)
    assert not deleting.record.references and deleting.record.variants == ready.record.variants
    assert deleting.deletion_revision == ready.record.asset.revision
    deleted = journal.record_verified_delete(
        deleting, 150, tuple(v.key for v in deleting.record.variants)
    )
    assert deleted.record.asset.state == State.DELETED
    assert deleted.operation.state == OperationState.SUCCEEDED
    assert not deleted.plans and not deleted.record.variants
    assert other.begin(**args) == deleted
    assert len(db.docs) == 4
    assert journal.get(aid(deleted)) == deleted
    assert other.get_deletion_plan(aid(deleted)) == deleting
    assert gate.calls == [
        BEGIN_COST,
        BEGIN_COST,
        READ_COST,
        READ_COST,
        UPDATE_COST,
        UPDATE_COST,
        UPDATE_COST,
        UPDATE_COST,
        DELETE_COST,
        BEGIN_COST,
        READ_COST,
        DELETE_RECEIPT_READ_COST,
    ]
    assert [
        reserved.operation.fence,
        claimed.operation.fence,
        done.operation.fence,
        ready.operation.fence,
        deleting.operation.fence,
        deleted.operation.fence,
    ] == list(range(6))


def test_deletion_receipt_is_atomic_after_lost_reply():
    journal, db, gate = setup()
    deleting = journal.revoke(stored(journal), 140)
    keys = tuple(v.key for v in deleting.record.variants)
    db.failure = "reply"
    with pytest.raises(Disabled):
        journal.record_verified_delete(deleting, 150, keys)
    db.failure = None
    restarted = MetadataJournal(db, gate)
    assert restarted.get(aid(deleting)).record.asset.state == State.DELETED
    assert restarted.get_deletion_plan(aid(deleting)) == deleting
    before = deepcopy(db.docs)
    with pytest.raises(Conflict):
        restarted.record_verified_delete(deleting, 150, keys)
    assert db.docs == before


def test_deletion_receipt_aborted_commit_keeps_deleting():
    journal, db, _ = setup()
    deleting = journal.revoke(stored(journal), 140)
    before = deepcopy(db.docs)
    db.failure = "commit"
    with pytest.raises(Disabled):
        journal.record_verified_delete(
            deleting, 150, tuple(v.key for v in deleting.record.variants)
        )
    db.failure = None
    assert db.docs == before
    assert deletion_path(aid(deleting)) not in db.docs
    with pytest.raises(Conflict):
        journal.get_deletion_plan(aid(deleting))


def test_deletion_receipt_collision_never_overwrites():
    journal, db, _ = setup()
    deleting = journal.revoke(stored(journal), 140)
    db.docs[deletion_path(aid(deleting))] = {"unexpected": True}
    before = deepcopy(db.docs)
    with pytest.raises(Conflict):
        journal.record_verified_delete(
            deleting, 150, tuple(v.key for v in deleting.record.variants)
        )
    assert db.docs == before


@pytest.mark.parametrize("damage", ["missing", "digest", "foreign", "revision"])
def test_deletion_receipt_missing_or_corrupt_is_not_evidence(damage):
    journal, db, _ = setup()
    deleting = journal.revoke(stored(journal), 140)
    journal.record_verified_delete(deleting, 150, tuple(v.key for v in deleting.record.variants))
    path = deletion_path(aid(deleting))
    if damage == "missing":
        del db.docs[path]
    elif damage == "digest":
        db.docs[path]["asset"]["variants"][0]["sha256"] = "0" * 64
    elif damage == "foreign":
        db.docs[path]["operation"]["id"] = uuid4().hex
    else:
        db.docs[path]["asset"]["revision"] += 1
    with pytest.raises(NotFound if damage == "missing" else Disabled):
        journal.get_deletion_plan(aid(deleting))


def test_deletion_receipt_concurrent_finalization_has_one_winner():
    journal, db, gate = setup()
    deleting = journal.revoke(stored(journal), 140)
    keys = tuple(v.key for v in deleting.record.variants)

    def finalize(_):
        try:
            MetadataJournal(db, gate).record_verified_delete(deleting, 150, keys)
            return True
        except Conflict:
            return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(finalize, range(2))) == [False, True]
    assert journal.get_deletion_plan(aid(deleting)) == deleting


@pytest.mark.parametrize(
    "change", ["scope", "size", "digest", "dimensions", "alias", "reservation", "expiry", "policy"]
)
def test_conflicting_idempotency(change):
    journal, db, _ = setup()
    args = inputs()
    journal.begin(**args)
    before = deepcopy(db.docs)
    changed = dict(args)
    if change in {"size", "digest", "dimensions"}:
        key, value = {
            "size": ("size", 7),
            "digest": ("sha256", "b" * 64),
            "dimensions": ("width", 11),
        }[change]
        changed["plans"] = (replace(args["plans"][0], **{key: value}), args["plans"][1])
    else:
        key, value = {
            "scope": ("scope_id", "other"),
            "alias": ("bucket_alias", "other"),
            "reservation": ("reservation_id", uuid4()),
            "expiry": ("expires_at_ms", 999),
            "policy": ("policy_version", 2),
        }[change]
        changed[key] = value
    with pytest.raises(Conflict):
        journal.begin(**changed)
    assert db.docs == before


def test_same_request_key_different_actor_or_project_is_separate():
    journal, _, _ = setup()
    args = inputs()
    one = journal.begin(**args)
    two = journal.begin(**(args | {"actor_id": "other"}))
    three = journal.begin(**(args | {"project_id": "other"}))
    assert len({aid(one), aid(two), aid(three)}) == 3


def test_concurrent_begin_single_pair():
    journal, db, gate = setup()
    args = inputs()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: MetadataJournal(db, gate).begin(**args), range(16)))
    assert all(item == results[0] for item in results)
    assert len(db.docs) == 3 and gate.calls == [BEGIN_COST] * 16


def test_concurrent_claim_one_winner():
    journal, db, gate = setup()
    reserved = journal.begin(**inputs())

    def claim(_):
        try:
            MetadataJournal(db, gate).claim_upload(reserved, 110)
            return 1
        except Conflict:
            return 0

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(claim, range(16))) == 1
    assert journal.get(aid(reserved)).record.asset.state == State.PROCESSING


@pytest.mark.parametrize("failure", ["before", "commit", "reply"])
def test_begin_unknown_outcome_replay(failure):
    journal, db, gate = setup()
    args = inputs()
    db.failure = failure
    with pytest.raises(Disabled):
        journal.begin(**args)
    assert len(db.docs) == (3 if failure == "reply" else 0)
    db.failure = None
    result = MetadataJournal(db, gate).begin(**args)
    assert len(db.docs) == 3
    assert journal.get(aid(result)) == result
    assert gate.calls[:2] == [BEGIN_COST, BEGIN_COST]


def test_lost_claim_reply_never_creates_second_claim():
    journal, db, gate = setup()
    reserved = journal.begin(**inputs())
    db.failure = "reply"
    with pytest.raises(Disabled):
        journal.claim_upload(reserved, 110)
    db.failure = None
    other = MetadataJournal(db, gate)
    with pytest.raises(Conflict):
        other.claim_upload(reserved, 110)
    actual = other.get(aid(reserved))
    assert actual.record.asset.state == State.PROCESSING
    with pytest.raises(Conflict):
        other.revoke(actual, 120)


def test_lost_store_commit_read_back_not_another_claim():
    journal, db, gate = setup()
    args = inputs()
    old = journal.begin(**args)
    claim = journal.claim_upload(old, 110)
    db.failure = "reply"
    with pytest.raises(Disabled):
        journal.record_verified_store(claim, 120, claim.record.variants)
    db.failure = None
    other = MetadataJournal(db, gate)
    assert other.begin(**args).record.asset.state == State.STORED
    with pytest.raises(Conflict):
        other.claim_upload(old, 130)
    with pytest.raises(Conflict):
        other.mark_uncertain(claim, 130)


@pytest.mark.parametrize("failure", ["before", "commit"])
def test_failed_transition_is_atomic(failure):
    journal, db, _ = setup()
    old = journal.begin(**inputs())
    before = deepcopy(db.docs)
    db.failure = failure
    with pytest.raises(Disabled):
        journal.claim_upload(old, 110)
    assert db.docs == before


def test_uncertain_keeps_all_plans_and_blocks_deletion():
    journal, _, _ = setup()
    old = journal.begin(**inputs())
    claim = journal.claim_upload(old, 110)
    unknown = journal.mark_uncertain(claim, 120)
    assert unknown.record.asset.state == State.UNCERTAIN
    assert unknown.record.variants == old.record.variants and unknown.plans == old.plans
    for fn in (journal.claim_upload, journal.revoke):
        with pytest.raises(Conflict):
            fn(unknown, 130)
    with pytest.raises(Conflict):
        journal.record_verified_store(unknown, 130, unknown.record.variants)


@pytest.mark.parametrize("change", ["partial", "order", "digest", "alias", "attempt", "etag"])
def test_store_requires_exact_complete_plan(change):
    journal, db, _ = setup()
    claimed = journal.claim_upload(journal.begin(**inputs()), 110)
    variants = claimed.record.variants
    v = variants[0]
    if change == "partial":
        variants = variants[:1]
    elif change == "order":
        variants = tuple(reversed(variants))
    else:
        if change == "digest":
            v = replace(v, info=replace(v.info, sha256="e" * 64))
        elif change == "alias":
            v = replace(v, bucket_alias="other")
        elif change == "attempt":
            k = replace(v.key, attempt_id=uuid4())
            v = replace(v, key=k, info=replace(v.info, write_id=k.attempt_id.hex))
        else:
            v = replace(v, info=replace(v.info, etag="x" * 257))
        variants = (v, variants[1])
    before = deepcopy(db.docs)
    with pytest.raises(Invalid):
        journal.record_verified_store(claimed, 120, variants)
    assert db.docs == before


@pytest.mark.parametrize(
    "changes", [{"resource_id": "other"}, {"created_at_ms": 999}, {"project_id": "other"}]
)
def test_publish_requires_matching_reference(changes):
    journal, _, _ = setup()
    done = stored(journal)
    with pytest.raises(Invalid):
        journal.publish(done, 130, ref(done, **changes))
    assert journal.get(aid(done)) == done


def test_expiry_allows_confirming_old_write_but_not_publish():
    journal, _, _ = setup()
    old = journal.begin(**inputs(expires_at_ms=115))
    with pytest.raises(Conflict):
        journal.claim_upload(old, 115)
    claimed = journal.claim_upload(old, 110)
    done = journal.record_verified_store(claimed, 120, claimed.record.variants)
    with pytest.raises(Conflict):
        journal.publish(done, 130, ref(done))
    assert journal.revoke(done, 140).record.asset.state == State.DELETING


def test_cancel_reserved_and_exact_absence_only():
    journal, _, _ = setup()
    old = journal.begin(**inputs())
    revoked = journal.revoke(old, 110)
    with pytest.raises(Conflict):
        journal.claim_upload(old, 120)
    with pytest.raises(Invalid):
        journal.record_verified_delete(revoked, 120, ())
    keys = tuple(v.key for v in revoked.record.variants)
    done = journal.record_verified_delete(revoked, 120, keys)
    assert (
        done.record.asset.state == State.DELETED and done.operation.state == OperationState.FAILED
    )


@pytest.mark.parametrize(
    "kind",
    [
        "asset_schema",
        "operation_schema",
        "fence",
        "scope",
        "plan",
        "missing_operation",
        "index",
        "locator",
    ],
)
def test_invalid_persisted_state_fails_closed(kind):
    journal, db, _ = setup()
    args = inputs()
    old = journal.begin(**args)
    a, o = asset_path(aid(old)), operation_path(old.operation.operation_id)
    if kind == "asset_schema":
        db.docs[a]["schema"] = True
    elif kind == "operation_schema":
        db.docs[o]["unexpected"] = "bad"
    elif kind == "fence":
        db.docs[o]["fence"] = 5
    elif kind == "scope":
        db.docs[a]["scope_id"] = "tampered"
    elif kind == "plan":
        db.docs[a]["plans"][0]["width"] = 12
    elif kind == "missing_operation":
        del db.docs[o]
    elif kind == "locator":
        new = uuid4().hex
        db.docs[a]["variants"][0]["attempt_id"] = new
        db.docs[a]["variants"][0]["write_id"] = new
    else:
        index = request_path(args["actor_id"], args["project_id"], old.operation.request_key_hash)
        db.docs[index]["operation_id"] = uuid4().hex
    with pytest.raises(Disabled):
        journal.begin(**args)


def test_independent_allowance_even_for_denial_and_replay():
    db, gate = AtomicStore(), Allowance(2)
    journal = MetadataJournal(db, gate)
    args = inputs()
    journal.begin(**args)
    with pytest.raises(Conflict):
        journal.begin(**(args | {"scope_id": "other"}))
    with pytest.raises(Disabled):
        journal.begin(**args)
    assert db.calls == [BEGIN_COST, BEGIN_COST]


@pytest.mark.parametrize(
    "changes",
    [
        {"width": 8193},
        {"height": 0},
        {"size": 0},
        {"size": 4194305},
        {"sha256": "no"},
        {"name": "../x"},
        {"width": 8192, "height": 8192},
    ],
)
def test_bad_image_plan(changes):
    base = inputs()["plans"][0]
    with pytest.raises(Invalid):
        replace(base, **changes)


def test_not_found():
    journal, _, _ = setup()
    with pytest.raises(NotFound):
        journal.get(uuid4())
    with pytest.raises(NotFound):
        journal.get_by_operation(uuid4())


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1", reason="Explicit local emulator only"
)
def test_local_emulator_metadata_journal():
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    from app.platform_storage.quota_firestore import create_emulator_transactions

    project = "demo-pfs-" + uuid4().hex[:12]
    tx1 = create_emulator_transactions(project)
    tx2 = create_emulator_transactions(project)
    gate = Allowance()
    first, second = MetadataJournal(tx1, gate), MetadataJournal(tx2, gate)
    client = firestore.Client(project=project, credentials=AnonymousCredentials())
    args = inputs()
    reserved = first.begin(**args)
    paths = (
        asset_path(aid(reserved)),
        operation_path(reserved.operation.operation_id),
        request_path(args["actor_id"], args["project_id"], reserved.operation.request_key_hash),
    )
    try:
        assert second.begin(**args) == reserved
        assert second.get_by_operation(reserved.operation.operation_id) == reserved
        claimed = second.claim_upload(reserved, 110)
        with pytest.raises(Conflict):
            first.claim_upload(reserved, 110)
        done = first.record_verified_store(claimed, 120, claimed.record.variants)
        ready = second.publish(done, 130, ref(done))
        deleting = first.revoke(ready, 140)
        deleted = second.record_verified_delete(
            deleting, 150, tuple(v.key for v in deleting.record.variants)
        )
        assert first.get(aid(deleted)) == deleted
        assert first.begin(**args) == deleted
        assert first.get_deletion_plan(aid(deleted)) == deleting
    finally:
        for path in (*paths, deletion_path(aid(reserved))):
            client.document(path).delete()


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1", reason="Explicit local emulator only"
)
def test_local_emulator_lost_claim_reply():
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    from app.platform_storage.quota_firestore import create_emulator_transactions

    project = "demo-pfs-" + uuid4().hex[:12]
    tx = create_emulator_transactions(project)
    gate = Allowance()
    journal = MetadataJournal(tx, gate)
    client = firestore.Client(project=project, credentials=AnonymousCredentials())
    args = inputs()
    reserved = journal.begin(**args)
    paths = (
        asset_path(aid(reserved)),
        operation_path(reserved.operation.operation_id),
        request_path(args["actor_id"], args["project_id"], reserved.operation.request_key_hash),
    )

    class LostReply:
        def run(self, callback, cost):
            tx.run(callback, cost)
            raise TimeoutError("synthetic reply lost after real commit")

    try:
        with pytest.raises(Disabled):
            MetadataJournal(LostReply(), gate).claim_upload(reserved, 110)
        restarted = MetadataJournal(create_emulator_transactions(project), gate)
        with pytest.raises(Conflict):
            restarted.claim_upload(reserved, 110)
        current = restarted.get(aid(reserved))
        assert current.record.asset.state == State.PROCESSING
        assert current.operation.fence == 1
        with pytest.raises(Conflict):
            restarted.revoke(current, 120)
    finally:
        for path in paths:
            client.document(path).delete()
