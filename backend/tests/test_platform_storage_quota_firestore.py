"""Offline SDK boundary checks plus explicit, opt-in local emulator acceptance."""

import os
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.platform_storage.domain import Conflict, Disabled
from app.platform_storage.quota import ReservationState
from app.platform_storage.quota_firestore import EmulatorTransactions, create_emulator_transactions
from app.platform_storage.quota_store import (
    CONTROL,
    RESERVE_COST,
    Control,
    TransactionCost,
    TransactionalQuotaLedger,
)
from app.platform_storage.quota import VerifiedPeriod

from test_platform_storage_quota_store import Allowance, provision, request

PROJECT = "demo-pfs-0123456789ab"
HOST = "127.0.0.1:8080"


def enable(monkeypatch):
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", HOST)
    monkeypatch.setenv("PFS_RUN_FIRESTORE_EMULATOR", "1")


@pytest.mark.parametrize(
    "host", ["", "firestore.googleapis.com:443", "localhost:8080", "127.0.0.1:0", "127.0.0.1:65536"]
)
def test_refuses_nonisolated_host(monkeypatch, host):
    monkeypatch.setenv("PFS_RUN_FIRESTORE_EMULATOR", "1")
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", host)
    with pytest.raises(Disabled):
        create_emulator_transactions(PROJECT)


def test_opt_in_and_synthetic_project_required(monkeypatch):
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", HOST)
    monkeypatch.delenv("PFS_RUN_FIRESTORE_EMULATOR", raising=False)
    with pytest.raises(Disabled):
        create_emulator_transactions(PROJECT)
    enable(monkeypatch)
    with pytest.raises(Disabled):
        create_emulator_transactions("production-project")


class SDKFixture:
    project = PROJECT
    _emulator_host = HOST

    def __init__(self):
        self.events = []
        self.data = provision()

    def transaction(self, **kwargs):
        self.events.append(("transaction", kwargs))
        return self

    def document(self, path):
        def get(**kwargs):
            self.events.append(("get", path, kwargs))
            value = self.data.get(path)
            return SimpleNamespace(
                exists=value is not None,
                to_dict=lambda: value,
                read_time=datetime(1970, 1, 1, 0, 0, 0, 100_000, tzinfo=UTC),
            )

        return SimpleNamespace(path=path, get=get)

    def set(self, ref, data):
        self.events.append(("set", ref.path))
        self.data[ref.path] = data


def test_sdk_transaction_bounds_and_no_callback_retry(monkeypatch):
    enable(monkeypatch)
    sdk = SDKFixture()
    backend = EmulatorTransactions(sdk, lambda callback: callback)
    ledger = TransactionalQuotaLedger(backend, Allowance())
    record = ledger.reserve(request())
    assert record.expires_at_ms == 5_100
    assert sdk.events[0] == ("transaction", {"max_attempts": 1})
    reads = [row for row in sdk.events if row[0] == "get"]
    writes = [row for row in sdk.events if row[0] == "set"]
    assert len(reads) == RESERVE_COST.reads == 6
    assert len(writes) == RESERVE_COST.writes == 5
    assert all(row[2]["retry"] is None and row[2]["timeout"] == 3.0 for row in reads)
    assert [row[0] for row in sdk.events] == ["transaction"] + ["get"] * 6 + ["set"] * 5


def test_adapter_rejects_changed_emulator_host(monkeypatch):
    enable(monkeypatch)
    sdk = SDKFixture()
    backend = EmulatorTransactions(sdk, lambda callback: callback)
    monkeypatch.setenv("FIRESTORE_EMULATOR_HOST", "127.0.0.1:9090")
    with pytest.raises(Disabled):
        backend.run(lambda tx: tx.read(CONTROL), RESERVE_COST)
    assert not sdk.events


def test_adapter_rejects_nonemulator_client(monkeypatch):
    enable(monkeypatch)
    sdk = SDKFixture()
    sdk._emulator_host = None
    with pytest.raises(Disabled):
        EmulatorTransactions(sdk, lambda callback: callback)


def test_adapter_does_not_exceed_declared_document_reads(monkeypatch):
    enable(monkeypatch)
    sdk = SDKFixture()
    backend = EmulatorTransactions(sdk, lambda callback: callback)

    def callback(tx):
        tx.read(CONTROL)
        tx.read("fixture/second")

    with pytest.raises(Disabled):
        backend.run(callback, TransactionCost(1, 0))
    assert len([row for row in sdk.events if row[0] == "get"]) == 1


def test_adapter_forbids_blind_write(monkeypatch):
    enable(monkeypatch)
    sdk = SDKFixture()
    backend = EmulatorTransactions(sdk, lambda callback: callback)
    with pytest.raises(Disabled):
        backend.run(lambda tx: tx.write(CONTROL, {}), TransactionCost(1, 1))
    assert not [row for row in sdk.events if row[0] == "set"]


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1",
    reason="Requires explicitly enabled local Firestore emulator; no cloud credentials",
)
def test_real_local_emulator_restart_and_single_claim():
    # Never select the real Firebase project or use default credentials.
    project = "demo-pfs-" + uuid4().hex[:12]
    backend = create_emulator_transactions(project)
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    seed = firestore.Client(project=project, credentials=AnonymousCredentials())
    # Use a verified synthetic interval containing the emulator's server time.
    now = int(datetime.now(UTC).timestamp() * 1000)
    control = Control(
        1,
        VerifiedPeriod("bill-fixture", now - 60_000, now + 600_000),
        VerifiedPeriod("day-fixture", now - 60_000, now + 600_000),
        now + 600_000,
        True,
    )
    documents = provision(control=control)
    req = request()
    from app.platform_storage.quota_store import reservation_path

    try:
        for path, data in documents.items():
            seed.document(path).set(data)
        allowance = Allowance()
        first = TransactionalQuotaLedger(backend, allowance)
        first.reserve(req)
        second = TransactionalQuotaLedger(create_emulator_transactions(project), allowance)
        assert second.reserve(req).state == ReservationState.RESERVED
        assert second.claim(req.request_id).state == ReservationState.CLAIMED
        with pytest.raises(Conflict):
            first.claim(req.request_id)
        first.finish(req.request_id, uncertain=False)
        assert second.reserve(req).state == ReservationState.FINISHED
    finally:
        for path in (*documents, reservation_path(req.request_id)):
            seed.document(path).delete()
