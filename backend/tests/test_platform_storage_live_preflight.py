from dataclasses import replace
from hashlib import sha256

import pytest

from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.pilot_live_preflight import (
    CREDENTIAL_EXPIRY_MARGIN_MS,
    DEV_BUCKET,
    DEV_JURISDICTION,
    DEV_SCOPE,
    MAX_CREDENTIAL_TTL_MS,
    CredentialWindowStatus,
    DevCredentialWindow,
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
CONNECTION = R2Connection("a" * 32, DEV_BUCKET, DEV_JURISDICTION, "b" * 32, "c" * 64)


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
        DevCredentialWindow(p.target_binding, 0, MAX_CREDENTIAL_TTL_MS),
    )
    assert p.digest == sha256(DATA).hexdigest()
    return snap, p, rows, authority, policy


def review(snap, p, rows, authority, policy, *, now=100):
    return review_dev_pilot(snap, p, rows, authority, policy, now_ms=now)


def test_complete_assertions_are_not_activation():
    result = review(*inputs())
    assert result.evidence_consistent
    assert result.credential_window_status is CredentialWindowStatus.VALID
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


def test_dev_credential_window_blocks_missing_expired_and_wrong_target():
    snap, *args = inputs()
    window = snap.credential_window
    assert window is not None
    cases = (
        (None, CredentialWindowStatus.MISSING),
        (object(), CredentialWindowStatus.INVALID),
        (replace(window, issued_at_ms=False), CredentialWindowStatus.INVALID),
        (replace(window, expires_at_ms=0), CredentialWindowStatus.INVALID),
        (
            replace(window, expires_at_ms=MAX_CREDENTIAL_TTL_MS + 1),
            CredentialWindowStatus.INVALID,
        ),
        (replace(window, target_binding="0" * 64), CredentialWindowStatus.WRONG_TARGET),
        (replace(window, issued_at_ms=101), CredentialWindowStatus.NOT_YET_VALID),
        (replace(window, expires_at_ms=100), CredentialWindowStatus.EXPIRED),
        (
            replace(window, expires_at_ms=snap.valid_until_ms + CREDENTIAL_EXPIRY_MARGIN_MS - 1),
            CredentialWindowStatus.EXPIRES_TOO_SOON,
        ),
    )
    for changed, expected in cases:
        outcome = review(replace(snap, credential_window=changed), *args)
        assert outcome.credential_window_status is expected
        assert outcome.blockers == (LiveGate.SCOPED_CREDENTIAL,)
        assert outcome.budget is None
        assert not outcome.provider_io_enabled
        assert not outcome.activation_permitted


def test_dev_credential_window_boundary_never_overrides_scope_evidence():
    snap, *args = inputs()
    window = snap.credential_window
    assert window is not None
    bound = replace(window, expires_at_ms=snap.valid_until_ms + CREDENTIAL_EXPIRY_MARGIN_MS)
    valid = replace(snap, credential_window=bound)
    assert review(valid, *args).evidence_consistent
    checks = tuple(
        replace(c, state=EvidenceState.UNKNOWN) if c.gate is LiveGate.SCOPED_CREDENTIAL else c
        for c in snap.checks
    )
    outcome = review(replace(valid, checks=checks), *args)
    assert outcome.credential_window_status is CredentialWindowStatus.VALID
    assert outcome.blockers == (LiveGate.SCOPED_CREDENTIAL,)
    assert outcome.budget is None


def test_non_eu_target_rejected_even_with_consistent_bindings():
    snap, p, rows, authority, policy = inputs()
    window = snap.credential_window
    assert window is not None
    for jurisdiction in ("default", "us"):
        binding = target_binding(replace(CONNECTION, jurisdiction=jurisdiction))
        changed = replace(p, target_binding=binding)
        wrong_region = replace(
            snap,
            jurisdiction=jurisdiction,
            target_binding=binding,
            plan_binding=changed.binding,
            credential_window=replace(window, target_binding=binding),
        )
        with pytest.raises(Disabled):
            review(wrong_region, changed, rows, authority, policy)
