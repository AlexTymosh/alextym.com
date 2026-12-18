from dataclasses import replace
from hashlib import sha256

import pytest

from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.pilot_live_preflight import (
    DEV_BUCKET,
    DEV_SCOPE,
    DevPilotEvidence,
    EvidenceState,
    GateEvidence,
    LiveGate,
    review_dev_pilot,
)
from app.platform_storage.pilot_r2_wire import target_binding
from app.platform_storage.providers.sdk import R2Connection
from test_platform_storage_r2_pilot import DATA, evidence_inputs, plan

# Non-secret, invented identifiers. Never read real account variables.
CONNECTION = R2Connection("a" * 32, DEV_BUCKET, "default", "b" * 32, "c" * 64)


def inputs():
    p = replace(plan(), scope=DEV_SCOPE, target_binding=target_binding(CONNECTION))
    rows, authority, policy = evidence_inputs()
    snap = DevPilotEvidence(
        CONNECTION.account_id,
        CONNECTION.bucket,
        CONNECTION.jurisdiction,
        p.target_binding,
        p.binding,
        policy.fingerprint,
        tuple(GateEvidence(g, EvidenceState.OBSERVED, 100) for g in LiveGate),
        100,
        authority.valid_until_ms,
    )
    assert p.digest == sha256(DATA).hexdigest()
    return snap, p, rows, authority, policy


def review(snap, p, rows, authority, policy, *, now=100):
    return review_dev_pilot(snap, p, rows, authority, policy, now_ms=now)


def test_complete_assertions_are_not_activation():
    result = review(*inputs())
    assert result.evidence_consistent
    assert not result.provider_io_enabled
    assert not result.activation_permitted


def test_subscription_and_unknown_gates_block():
    snap, *args = inputs()
    checks = tuple(
        replace(c, state=EvidenceState.DENIED) if c.gate == LiveGate.SUBSCRIPTION else c
        for c in snap.checks
        if c.gate != LiveGate.DURABLE_AUTHORITY
    )
    result = review(replace(snap, checks=checks), *args)
    assert result.blockers == (LiveGate.SUBSCRIPTION, LiveGate.DURABLE_AUTHORITY)
    assert not result.evidence_consistent
    assert result.budget is None
    for check in snap.checks:
        partial = replace(
            snap,
            checks=tuple(
                replace(c, state=EvidenceState.UNKNOWN) if c == check else c for c in snap.checks
            ),
        )
        assert review(partial, *args).blockers == (check.gate,)


def test_identity_and_authority_binding_required():
    snap, *args = inputs()
    for changed in (
        replace(snap, account_id="0" * 32),
        replace(snap, bucket="production"),
        replace(snap, target_binding="0" * 64),
        replace(snap, plan_binding="0" * 64),
        replace(snap, authority_fingerprint="0" * 64),
    ):
        with pytest.raises(Disabled):
            review(changed, *args)


def test_fresh_unique_exact_gate_evidence_required():
    snap, *args = inputs()
    with pytest.raises(Disabled):
        review(snap, *args, now=snap.valid_until_ms)
    for check in (
        replace(snap.checks[0], observed_at_ms=99),
        replace(snap.checks[0], state="observed"),
        snap.checks[1],
    ):
        with pytest.raises(Invalid):
            review(replace(snap, checks=(check, *snap.checks[1:])), *args)


def test_budget_and_emergency_review_cannot_be_bypassed():
    snap, p, rows, authority, policy = inputs()
    with pytest.raises(Disabled):
        review(snap, p, rows, replace(authority, stopped=True), policy)
    denied = (replace(rows[0], already_charged=rows[0].hard_stop), *rows[1:])
    with pytest.raises(Disabled):
        review(snap, p, denied, authority, policy)
