"""PFS07C4 dev claim and socket-candidate contracts; no real provider calls."""

import asyncio
import os
from copy import deepcopy
from dataclasses import replace
from time import monotonic, time_ns
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest

from app.platform_storage.domain import Conflict, Disabled
from app.platform_storage.offline_pilot_group import (
    GroupState,
    OfflinePilotGroupLedger,
    ReviewedGroupBudget,
    group_path,
)
from app.platform_storage.pilot_live_dispatch import (
    REHEARSAL_CONNECTION,
    DevPilotExecution,
    DevPilotInterrupted,
    _exchange_dev_step,
)
from app.platform_storage.pilot_live_preflight import (
    DevCredentialWindow,
    EvidenceState,
    GateEvidence,
    LiveGate,
)
from app.platform_storage.pilot_live_r2 import DEV_DATA
from app.platform_storage.pilot_r2_wire import METHODS, _prepare_signed_step
from app.platform_storage.quota import BudgetKey, BudgetLimit, VerifiedPeriod
from app.platform_storage.quota_admission import SQLiteTransactionAdmission
from app.platform_storage.quota_store import (
    CONTROL,
    Control,
    StopConfirmation,
    decode_control,
    encode_control,
    encode_scope,
    scope_path,
)
from test_platform_storage_live_preflight import inputs
from test_platform_storage_quota_store import GLOBAL_PATH, AtomicDocuments
from test_platform_storage_r2_pilot import Stream, evidence_inputs, inventory, response

BILLING = VerifiedPeriod("bill-fixture", 0, 100_000)


def setup(tmp_path):
    snap, p, rows, authority, policy = inputs()
    control = Control(policy.generation, BILLING, policy.admission.period, 40_000, True)
    docs = {CONTROL: encode_control(control)}
    for scope in p.scope.scopes():
        limits = {
            key: BudgetLimit(key, r.internal_allocation)
            for r in rows
            for key in (BudgetKey(scope, r.metric, r.window),)
        }
        docs[scope_path(scope)] = encode_scope(scope, control, limits, dict.fromkeys(limits, 0))
    db = AtomicDocuments(docs)
    path = tmp_path / "authority.sqlite"
    SQLiteTransactionAdmission.provision(path, policy.admission)
    admission = SQLiteTransactionAdmission(path, policy.admission, lambda: db.now)
    return db, admission, (snap, p, rows, authority, policy)


def reviewed(args):
    snap, p, rows, _, policy = args
    return ReviewedGroupBudget(
        p.binding,
        policy.generation,
        BILLING,
        policy.admission.period,
        snap.observed_at_ms,
        snap.valid_until_ms,
        rows,
    )


def dev_response(p, index):
    if index != 3:
        return response(p, index)
    body = inventory(p).replace(b"fixture-private", REHEARSAL_CONNECTION.bucket.encode())
    return httpx.Response(
        200,
        headers={"content-type": "application/xml", "content-length": str(len(body))},
        stream=Stream(body),
    )


def transports(p, db, calls, *, fail_at=None, after=None):
    def handler(index):
        def send(request):
            group = db.docs[group_path(p.group_id)]
            assert group["state"] == "claimed" and group["next"] == index
            assert request.method == METHODS[index]
            assert request.url.host == REHEARSAL_CONNECTION.endpoint.removeprefix("https://")
            assert request.url.path.startswith("/" + REHEARSAL_CONNECTION.bucket)
            assert request.content == (DEV_DATA if index == 0 else b"")
            calls.append(index)
            if after:
                after(index)
            if fail_at == index:
                return httpx.Response(403, stream=Stream(b""))
            return dev_response(p, index)

        return send

    return tuple(httpx.MockTransport(handler(i)) for i in range(6))


def run(db, admission, args, calls, **kwargs):
    snap, p, rows, authority, policy = args
    execution = DevPilotExecution(db, admission, REHEARSAL_CONNECTION, p)
    result = execution.rehearse(
        snap,
        rows,
        authority,
        policy,
        BILLING,
        transports(p, db, calls, **kwargs),
        clock_ms=lambda: db.now,
    )
    return execution, result


def test_reviewed_budget_rejects_counter_or_limit_drift_without_group_charge(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    group = OfflinePilotGroupLedger(db, admission, fixture_proof_key=bytes(32))
    for key in ("used", "limits"):
        original = deepcopy(db.docs)
        value = db.docs[GLOBAL_PATH][key]["class_b:daily"]
        db.docs[GLOBAL_PATH][key]["class_b:daily"] = value + (1 if key == "used" else -1)
        before = deepcopy(db.docs)
        with pytest.raises(Disabled, match="global budget differs"):
            group.reserve(p, fresh_only=True, reviewed_budget=reviewed(args))
        assert db.docs == before and group_path(p.group_id) not in db.docs
        db.docs = original
    assert admission.usage().reads > 0  # independent attempted transactions still charge


def test_reviewed_budget_rejects_wrong_epoch_and_group_replay(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    group = OfflinePilotGroupLedger(db, admission, fixture_proof_key=bytes(32))
    for budget in (
        replace(reviewed(args), generation=2),
        replace(reviewed(args), billing=VerifiedPeriod("other", 0, 100_000)),
        replace(reviewed(args), plan_binding="d" * 64),
    ):
        before = deepcopy(db.docs)
        with pytest.raises(Disabled, match="control differs"):
            group.reserve(p, fresh_only=True, reviewed_budget=budget)
        assert db.docs == before
    record = group.reserve(p, fresh_only=True, reviewed_budget=reviewed(args))
    assert record.expires_at_ms == args[0].valid_until_ms
    before = deepcopy(db.docs)
    with pytest.raises(Conflict):
        group.reserve(p, fresh_only=True, reviewed_budget=reviewed(args))
    assert db.docs == before


def test_real_socket_and_live_entry_deny_before_transport_or_quota(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    before = deepcopy(db.docs)
    execution = DevPilotExecution(db, admission, REHEARSAL_CONNECTION, p)
    with patch("httpx.AsyncHTTPTransport", side_effect=AssertionError("no real client")):
        with pytest.raises(Disabled, match="not approved"):
            execution.run_live()
        with pytest.raises(Disabled, match="not approved"):
            asyncio.run(
                _exchange_dev_step(REHEARSAL_CONNECTION, p, None, monotonic() + 1, fixture=None)
            )
    assert db.docs == before and admission.usage().reads == 0


def test_rehearsal_never_accepts_another_credential_or_transport(tmp_path):
    db, admission, args = setup(tmp_path)
    snap, p, rows, authority, policy = args
    mocks = transports(p, db, [])
    for connection, selected in (
        (replace(REHEARSAL_CONNECTION, secret_access_key="d" * 64), mocks),
        (REHEARSAL_CONNECTION, (mocks[0],) * 6),
        (REHEARSAL_CONNECTION, (*mocks[:5], object())),
    ):
        execution = DevPilotExecution(db, admission, connection, p)
        with pytest.raises(Disabled):
            execution.rehearse(
                snap, rows, authority, policy, BILLING, selected, clock_ms=lambda: db.now
            )
    assert admission.usage().reads == 0


def test_all_six_fresh_signatures_follow_durable_claim_and_stop(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, policy = args
    calls, signed = [], []

    def sign(connection, plan, data, index):
        record = db.docs[group_path(p.group_id)]
        assert record["state"] == "claimed" and record["next"] == index
        signed.append(index)
        return _prepare_signed_step(connection, plan, data, index)

    with patch("app.platform_storage.pilot_live_dispatch._prepare_signed_step", side_effect=sign):
        execution, result = run(db, admission, args, calls)
    assert calls == signed == list(range(6))
    assert result.group.state is GroupState.AWAITING_PROOF
    assert result.stop_confirmation is StopConfirmation.BOTH_ACKNOWLEDGED
    assert not result.closure_proven and not result.provider_io_enabled
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size
    assert not decode_control(db.docs[CONTROL]).enabled
    # Reopen actual SQLite authority from disk, not a process-local flag.
    reopened = SQLiteTransactionAdmission(
        tmp_path / "authority.sqlite", policy.admission, lambda: db.now
    )
    assert reopened.usage().stopped
    with pytest.raises(Disabled):
        reopened.require_active(policy.admission.period)
    with pytest.raises(Disabled):
        execution.rehearse(
            args[0],
            args[2],
            args[3],
            args[4],
            BILLING,
            transports(p, db, calls),
            clock_ms=lambda: db.now,
        )
    assert calls == list(range(6))


@pytest.mark.parametrize("failed", range(6))
def test_any_wire_failure_quarantines_and_latches_stop(tmp_path, failed):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    calls = []
    with pytest.raises(DevPilotInterrupted) as error:
        run(db, admission, args, calls, fail_at=failed)
    assert error.value.stop_confirmation is StopConfirmation.BOTH_ACKNOWLEDGED
    assert calls == list(range(failed + 1))
    assert db.docs[group_path(p.group_id)]["state"] == "quarantined"
    assert admission.usage().stopped
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size


def test_lost_reserve_reply_no_sign_no_quarantine_other_record(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    db.fail = "after_commit"
    calls = []
    with patch(
        "app.platform_storage.pilot_live_dispatch._prepare_signed_step",
        side_effect=AssertionError("must not sign"),
    ):
        with pytest.raises(DevPilotInterrupted) as error:
            run(db, admission, args, calls)
    assert not calls
    assert db.docs[group_path(p.group_id)]["state"] == "ready"
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size
    assert admission.usage().stopped
    assert error.value.stop_confirmation is StopConfirmation.CONTROL_UNKNOWN


def test_expired_claim_or_evidence_during_signature_never_sends(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    calls = []

    def sign(connection, plan, data, index):
        result = _prepare_signed_step(connection, plan, data, index)
        db.now = db.docs[group_path(p.group_id)]["claimed_until"]
        return result

    with patch("app.platform_storage.pilot_live_dispatch._prepare_signed_step", side_effect=sign):
        with pytest.raises(DevPilotInterrupted):
            run(db, admission, args, calls)
    assert not calls and admission.usage().stopped


def test_socket_candidate_strict_target_and_one_attempt_with_intercepted_factory():
    _, p, _, _, _ = inputs()
    step = _prepare_signed_step(REHEARSAL_CONNECTION, p, DEV_DATA, 0)
    calls = []

    def handle(request):
        calls.append(request.method)
        return httpx.Response(
            307, headers={"location": "https://example.invalid"}, stream=Stream(b"")
        )

    with (
        patch("app.platform_storage.pilot_live_dispatch._LIVE_DEV_SOCKET_RELEASED", True),
        patch("httpx.AsyncHTTPTransport", return_value=httpx.MockTransport(handle)) as factory,
    ):
        for bad in (
            replace(step, url="https://example.invalid/object"),
            replace(step, method="DELETE"),
            replace(step, body=b"other"),
            replace(step, transfer_bound=step.transfer_bound * 2),
        ):
            with pytest.raises(Disabled):
                asyncio.run(
                    _exchange_dev_step(REHEARSAL_CONNECTION, p, bad, monotonic() + 1, fixture=None)
                )
        factory.assert_not_called()
        with pytest.raises(Disabled):
            asyncio.run(
                _exchange_dev_step(REHEARSAL_CONNECTION, p, step, monotonic() + 1, fixture=None)
            )
        factory.assert_called_once()
        options = factory.call_args.kwargs
        assert options["retries"] == 0 and not options["trust_env"]
        assert options["verify"].check_hostname
    assert calls == ["PUT"]


def test_lost_finish_reply_stops_before_next_wire(tmp_path):
    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    calls = []

    def lose(_):
        db.fail = "after_commit"

    with pytest.raises(DevPilotInterrupted) as error:
        run(db, admission, args, calls, after=lose)
    assert calls == [0]
    assert db.docs[group_path(p.group_id)]["state"] == "quarantined"
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size
    assert admission.usage().stopped
    assert error.value.stop_confirmation is StopConfirmation.CONTROL_UNKNOWN


def test_stop_while_request_in_flight_never_sends_next(tmp_path):
    from app.platform_storage.quota_store import TransactionalQuotaLedger

    db, admission, args = setup(tmp_path)
    _, p, _, _, _ = args
    calls = []
    with pytest.raises(DevPilotInterrupted):
        run(
            db,
            admission,
            args,
            calls,
            after=lambda _: TransactionalQuotaLedger(db, admission).stop(),
        )
    assert calls == [0]
    assert admission.usage().stopped
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size


@pytest.mark.skipif(
    os.getenv("PFS_RUN_FIRESTORE_EMULATOR") != "1",
    reason="Requires explicitly opted-in isolated loopback Firestore emulator",
)
@pytest.mark.parametrize("fail_at", [None, 3], ids=["complete", "wire-denial"])
def test_dev_rehearsal_with_emulator_transactions(tmp_path, fail_at):
    # Like the existing opt-in acceptance, this is a fresh demo namespace,
    # localhost only. Never provision or contact a live Firebase account.
    from app.platform_storage.quota_firestore import create_emulator_transactions

    project = "demo-pfs-" + uuid4().hex[:12]
    backend = create_emulator_transactions(project)
    from google.auth.credentials import AnonymousCredentials
    from google.cloud import firestore

    seed = firestore.Client(project=project, credentials=AnonymousCredentials())
    snap, p, _, _, _ = inputs()
    now = time_ns() // 1_000_000
    daily = VerifiedPeriod("dev-day", now - 60_000, now + 600_000)
    billing = VerifiedPeriod("dev-billing", now - 60_000, now + 600_000)
    control = Control(1, billing, daily, now + 600_000, True)
    rows, _, policy = evidence_inputs(daily, now)
    docs = {CONTROL: encode_control(control)}
    for scope in p.scope.scopes():
        limits = {
            key: BudgetLimit(key, row.internal_allocation)
            for row in rows
            for key in (BudgetKey(scope, row.metric, row.window),)
        }
        docs[scope_path(scope)] = encode_scope(scope, control, limits, dict.fromkeys(limits, 0))
    path = tmp_path / "dev-authority.sqlite"
    SQLiteTransactionAdmission.provision(path, policy.admission)
    admission = SQLiteTransactionAdmission(path, policy.admission)
    cleanup = set(docs) | {group_path(p.group_id)}
    calls = []

    def handler(index):
        def send(request):
            assert request.method == METHODS[index]
            calls.append(index)
            if index == fail_at:
                return httpx.Response(403, stream=Stream(b""))
            return dev_response(p, index)

        return send

    try:
        for document, data in docs.items():
            seed.document(document).set(data)
        now = time_ns() // 1_000_000
        rows, authority, policy = evidence_inputs(daily, now, policy.admission)
        snap = replace(
            snap,
            authority_fingerprint=policy.fingerprint,
            observed_at_ms=now,
            valid_until_ms=authority.valid_until_ms,
            checks=tuple(GateEvidence(gate, EvidenceState.OBSERVED, now) for gate in LiveGate),
            credential_window=DevCredentialWindow(p.target_binding, now, now + 600_000),
        )
        execution = DevPilotExecution(backend, admission, REHEARSAL_CONNECTION, p)

        def rehearse(candidate):
            return candidate.rehearse(
                snap,
                rows,
                authority,
                policy,
                billing,
                tuple(httpx.MockTransport(handler(i)) for i in range(6)),
            )

        if fail_at is None:
            result = rehearse(execution)
            assert result.stop_confirmation is StopConfirmation.BOTH_ACKNOWLEDGED
            assert not result.closure_proven and not result.provider_io_enabled
            expected_steps = list(range(6))
            expected_state = "awaiting_proof"
        else:
            with pytest.raises(DevPilotInterrupted) as error:
                rehearse(execution)
            assert error.value.stop_confirmation is StopConfirmation.BOTH_ACKNOWLEDGED
            expected_steps = list(range(fail_at + 1))
            expected_state = "quarantined"
        assert calls == expected_steps
        assert seed.document(group_path(p.group_id)).get().to_dict()["state"] == expected_state
        assert not seed.document(CONTROL).get().to_dict()["enabled"]
        used = seed.document(GLOBAL_PATH).get().to_dict()["used"]
        assert used["storage_bytes:physical"] == p.size
        assert used["class_a:daily"] == 2
        assert used["class_b:daily"] == 3
        # Recreate both ports, not merely another process-local execution flag.
        reopened = SQLiteTransactionAdmission(path, policy.admission)
        assert reopened.usage().stopped
        with pytest.raises(Disabled):
            rehearse(
                DevPilotExecution(
                    create_emulator_transactions(project), reopened, REHEARSAL_CONNECTION, p
                )
            )
        assert calls == expected_steps
    finally:
        for document in cleanup:
            seed.document(document).delete()
        seed.close()
