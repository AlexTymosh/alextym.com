"""Explicit, finite release proposal. Evidence is operator-supplied, not telemetry."""

from __future__ import annotations

import argparse
import json
import re
import time
from pathlib import Path
from typing import Any
from uuid import UUID

from .domain import Disabled, Invalid, StorageError
from .synthetic_smoke import (
    SMOKE_ALLOCATIONS,
    SMOKE_LEASE_MS,
    SMOKE_MULTIPLIER,
    SMOKE_RECOVERY_VERSION,
    SMOKE_VERSION,
)

# Conservative decimal ceilings; verify the actual account/period before use.
CEILINGS = {
    "r2_bytes": 10_000_000_000,
    "r2_a": 1_000_000,
    "r2_b": 10_000_000,
    "worker_requests": 100_000,
    "do_requests": 100_000,
    "do_duration_gb_s": 13_000,
    "do_rows_read": 5_000_000,
    "do_rows_written": 100_000,
    "do_storage_bytes": 5_000_000_000,
    "firestore_reads": 50_000,
    "firestore_writes": 20_000,
    "firestore_storage_bytes": 1024**3,
    "firestore_egress_bytes": 10 * 1024**3,
    # Conservative engineering ceilings, NOT verified host/auth entitlements.
    "firebase_auth_attempts": 10_000,
    "render_egress_bytes": 5_000_000_000,
    "vercel_transfer_bytes": 5_000_000_000,
    "vercel_function_invocations": 100_000,
}
GATES = (
    "workers_free",
    "zero_trust_free_service_only",
    "firebase_no_billing",
    "private_eu_standard_bucket",
    "exclusive_binding_no_other_writers",
    "account_history_and_lag_bounded",
    "ingress_and_delivery_cost_bounded",
    "service_only_access_policy_and_custom_domain_verified",
    "public_delivery_ingress_bound_verified",
    "finite_account_cohort_verified",
    "direct_delivery_boundary_verified",
    "host_and_auth_cost_bounded",
    "namespace_no_rollback",
    "physical_kill_switch_verified",
    "separate_residual_billing_risk_accepted",
)
# Initial pilot caps do not grow with the account's free allowance.
PILOT_ALLOCATIONS = {"r2_bytes": 16 * 1024 * 1024, "r2_a": 200, "r2_b": 500, "calls": 100}
MAX_LEASE_MS = 24 * 60 * 60 * 1000
MAX_REVIEW_AGE_MS = 15 * 60 * 1000
MAX_SAFE = 2**53 - 1
MAX_INPUT = 4 * 1024 * 1024
MAX_OUTPUT = 330 * 1024


def _int(value: Any, minimum: int = 0) -> int:
    if type(value) is not int or not minimum <= value <= MAX_SAFE:
        raise Invalid("Missing or invalid verified amount")
    return value


def valid_actors(value: Any) -> bool:
    """First hash is the pinned Owner; remaining hashes are a sorted finite cohort."""
    return (
        isinstance(value, list)
        and 1 <= len(value) <= 8
        and all(isinstance(v, str) and re.fullmatch(r"[0-9a-f]{64}", v) for v in value)
        and len(set(value)) == len(value)
        and value[1:] == sorted(value[1:])
    )


def compile_review(evidence: dict, *, now_ms: int, previous: dict | None = None) -> dict:
    """Never infer headroom from missing fields or a current empty bucket."""
    _int(now_ms, 1)
    if not isinstance(evidence, dict) or set(evidence) != {
        "epoch",
        "account_scope",
        "observed_ms",
        "expires_ms",
        "gates",
        "rows",
        "r2_a_multiplier",
        "r2_b_multiplier",
        "cost_bounds",
        "actors",
    }:
        raise Invalid("Incomplete review schema")
    try:
        epoch = UUID(evidence["epoch"])
    except (ValueError, TypeError, AttributeError):
        raise Invalid("Invalid release identity") from None
    account = evidence["account_scope"]
    if (
        epoch.version != 4
        or epoch.hex != evidence["epoch"]
        or not isinstance(account, str)
        or not re.fullmatch(r"[0-9a-f]{64}", account)
    ):
        raise Invalid("Invalid account or release identity")
    if not valid_actors(evidence["actors"]):
        raise Invalid("A finite reviewed account cohort is required")
    observed, expiry = _int(evidence["observed_ms"]), _int(evidence["expires_ms"])
    if (
        not observed <= now_ms < expiry <= observed + MAX_LEASE_MS
        or now_ms - observed > MAX_REVIEW_AGE_MS
    ):
        raise Disabled("Fresh review and finite lease required")
    gates = evidence["gates"]
    if (
        not isinstance(gates, dict)
        or set(gates) != set(GATES)
        or any(gates[g] is not True for g in GATES)
    ):
        raise Disabled("Independent cloud release requirements not established")
    rows = evidence["rows"]
    if not isinstance(rows, dict) or set(rows) != set(CEILINGS):
        raise Invalid("All independent resource rows are required")
    hard = {}
    allocations = {}
    for metric, ceiling in CEILINGS.items():
        row = rows[metric]
        if not isinstance(row, dict) or set(row) != {
            "allowance",
            "used_upper",
            "competing_upper",
            "unmetered_upper",
            "period_end_ms",
        }:
            raise Invalid("Incomplete resource evidence")
        allowance = _int(row["allowance"], 1)
        if allowance > ceiling or expiry > _int(row["period_end_ms"], 1):
            raise Disabled("Unsupported allowance or lease crosses verified period")
        residual = allowance - sum(
            _int(row[key]) for key in ("used_upper", "competing_upper", "unmetered_upper")
        )
        if residual <= 0:
            raise Disabled("No independently bounded headroom")
        allocations[metric] = residual * 70 // 100
        hard[metric] = allocations[metric] * 90 // 100
    # Each cost is a verified whole-lease upper bound, including public rejected
    # ingress and valid replays, all control-plane/auth calls and provider
    # amplification. No inferred zero or claim of provider enforcement.
    bounds = evidence["cost_bounds"]
    indirect = set(CEILINGS) - {"r2_bytes", "r2_a", "r2_b"}
    if not isinstance(bounds, dict) or set(bounds) != indirect:
        raise Invalid("Missing independent whole-lease cost bounds")
    for metric in indirect:
        if _int(bounds[metric], 1) > hard[metric]:
            raise Disabled("Independent resource partition exhausted")
    # Floor for 88 ordinary tickets, 2 emergency tickets, both control and
    # action deliveries, bootstrap and a conservative 4 MiB ingress per ticket.
    if (
        bounds["worker_requests"] < 185
        or bounds["do_requests"] < 185
        or bounds["do_rows_read"] < 2220
        or bounds["do_rows_written"] < 1480
        or bounds["do_duration_gb_s"] < 185
        or bounds["do_storage_bytes"] < 2 * 1024 * 1024
        or bounds["firestore_reads"] < 92
        or bounds["firebase_auth_attempts"] < 92
        or bounds["render_egress_bytes"] < 92 * (MAX_INPUT + MAX_OUTPUT)
        or bounds["vercel_transfer_bytes"] < 92 * (MAX_INPUT + MAX_OUTPUT)
        or bounds["vercel_function_invocations"] < 92
    ):
        raise Disabled("Proposed independent bound below conservative pilot floor")
    a_mult, b_mult = _int(evidence["r2_a_multiplier"], 1), _int(evidence["r2_b_multiplier"], 1)
    if max(a_mult, b_mult) > 100:
        raise Invalid("Unsupported amplification bound")
    allocation = {
        k: min(allocations[k], PILOT_ALLOCATIONS[k]) for k in ("r2_bytes", "r2_a", "r2_b")
    }
    allocation["calls"] = PILOT_ALLOCATIONS["calls"]
    stop = {k: n * 90 // 100 for k, n in allocation.items()}
    if stop["r2_bytes"] < MAX_OUTPUT or stop["r2_a"] < 2 * a_mult or stop["r2_b"] < b_mult:
        raise Disabled("Insufficient capacity for one bounded asset")
    result = {
        "v": 3,
        "actors": evidence["actors"],
        "epoch": epoch.hex,
        "account_scope": account,
        "observed_ms": observed,
        "expires_ms": expiry,
        "allocation": allocation,
        "stop": stop,
        "a_multiplier": a_mult,
        "b_multiplier": b_mult,
    }
    if previous is not None:
        if not isinstance(previous, dict) or set(previous) != set(result):
            raise Invalid("Invalid previous plan")
        for key in ("v", "epoch", "account_scope", "a_multiplier", "b_multiplier", "actors"):
            if previous[key] != result[key]:
                raise Disabled("Cannot change immutable release identity or cost model")
        if observed <= _int(previous["observed_ms"]) or expiry <= _int(previous["expires_ms"]):
            raise Disabled("Review must advance")
        old = previous["allocation"]
        if not isinstance(old, dict) or set(old) != set(allocation):
            raise Invalid("Invalid previous allocation")
        # No replenishment, cap expansion or new namespace. Fresh evidence must
        # still support the entire previous allocation; pessimistically count it again.
        for key, maximum in allocation.items():
            if not 1 <= _int(old[key], 1) <= maximum:
                raise Disabled("Previous cap no longer supported")
        old_stop = {k: n * 90 // 100 for k, n in old.items()}
        if previous["stop"] != old_stop or old["calls"] != PILOT_ALLOCATIONS["calls"]:
            raise Invalid("Invalid previous hard stop")
        result["allocation"] = old
        result["stop"] = old_stop
    return result


# These factual checks are distinct from the ordinary v3 verified-upper-bound
# gates. Capacity observations and the 50% lag/competition reserve below are
# estimates with residual risk; they are NOT purported provider upper bounds.
SMOKE_GATES = (
    "workers_and_do_free_enforced",
    "zero_trust_free_service_only",
    "firebase_no_billing",
    "render_and_vercel_free_entitlements_verified",
    "render_zero_pipeline_spend_and_free_instance_headroom",
    "private_empty_eu_standard_bucket",
    "exclusive_r2_binding_no_other_writers",
    "r2_usage_history_reviewed",
    "service_and_public_delivery_boundary_verified",
    "owner_only_identity_verified",
    "fixed_smoke_namespace_never_bootstrapped",
    "physical_kill_switch_verified",
    "temporary_scoped_credentials_verified",
    "no_plan_upgrade_or_intentional_paid_usage",
    "estimated_residual_risk_explicitly_accepted",
    "hard_free_service_exhaustion_risk_explicitly_accepted",
)

SMOKE_RECOVERY_PROFILE = "owner-synthetic-smoke-pristine-recovery-v1"
SMOKE_RECOVERY_GATES = (
    *(gate for gate in SMOKE_GATES if gate != "fixed_smoke_namespace_never_bootstrapped"),
    "previous_smoke_expired_closed_and_pristine_evidence_reviewed",
    "fresh_recovery_risk_explicitly_accepted",
)
SMOKE_CEILINGS = {**CEILINGS, "render_pipeline_minutes": 500}

# Conservative ordinary-use estimates for a single short trial. Rejected
# public ingress, provider lag and other account traffic are NOT hard bounded
# by these values. Free Worker/DO ceilings and separate physical stop remain
# required. Paid-risk observations and principal request counters must be
# present. A missing non-billable submetric remains unknown and cannot attest
# to service availability, even with a hard Free provider limit.
SMOKE_ESTIMATES = {
    "r2_bytes": SMOKE_ALLOCATIONS["r2_bytes"],
    "r2_a": SMOKE_ALLOCATIONS["r2_a"],
    "r2_b": SMOKE_ALLOCATIONS["r2_b"],
    "worker_requests": 1000,
    "do_requests": 1000,
    "do_duration_gb_s": 1000,
    "do_rows_read": 5000,
    "do_rows_written": 5000,
    "do_storage_bytes": 2 * 1024 * 1024,
    "firestore_reads": 1000,
    "firestore_writes": 1000,
    "firestore_storage_bytes": 1024 * 1024,
    "firestore_egress_bytes": 10 * 1024 * 1024,
    "firebase_auth_attempts": 1000,
    "render_egress_bytes": 10 * 1024 * 1024,
    "render_pipeline_minutes": 60,
    "vercel_transfer_bytes": 10 * 1024 * 1024,
    "vercel_function_invocations": 1000,
}


SMOKE_REQUIRED_OBSERVATIONS = {
    "r2_bytes",
    "r2_a",
    "r2_b",
    "render_egress_bytes",
    "render_pipeline_minutes",
    "worker_requests",
    "do_requests",
    "firestore_reads",
    "firestore_writes",
    "vercel_transfer_bytes",
}


def compile_smoke_review(evidence: dict, *, now_ms: int) -> dict:
    """Separate, non-renewable diagnostic. Never satisfies strict v3 release."""
    _int(now_ms, 1)
    profiles = ("owner-synthetic-smoke-estimated-v1", SMOKE_RECOVERY_PROFILE)
    if (
        not isinstance(evidence, dict)
        or set(evidence)
        != {
            "profile",
            "epoch",
            "account_scope",
            "actors",
            "observed_ms",
            "expires_ms",
            "gates",
            "rows",
        }
        or evidence["profile"] not in profiles
    ):
        raise Invalid("Incomplete synthetic smoke review")
    try:
        epoch = UUID(evidence["epoch"])
    except (ValueError, TypeError, AttributeError):
        raise Invalid("Invalid smoke identity") from None
    account = evidence["account_scope"]
    if (
        epoch.version != 4
        or epoch.hex != evidence["epoch"]
        or not isinstance(account, str)
        or not re.fullmatch(r"[0-9a-f]{64}", account)
        or not valid_actors(evidence["actors"])
        or len(evidence["actors"]) != 1
    ):
        raise Invalid("One verified Owner required")
    observed, expiry = _int(evidence["observed_ms"]), _int(evidence["expires_ms"])
    if (
        not observed <= now_ms < expiry <= observed + SMOKE_LEASE_MS
        or now_ms - observed > MAX_REVIEW_AGE_MS
    ):
        raise Disabled("Fresh non-renewable smoke lease required")
    recovery = evidence["profile"] == SMOKE_RECOVERY_PROFILE
    required_gates = SMOKE_RECOVERY_GATES if recovery else SMOKE_GATES
    gates = evidence["gates"]
    if (
        not isinstance(gates, dict)
        or set(gates) != set(required_gates)
        or any(gates[k] is not True for k in required_gates)
    ):
        raise Disabled("Independent smoke facts or explicit risk decision missing")
    rows = evidence["rows"]
    if not isinstance(rows, dict) or set(rows) != set(SMOKE_CEILINGS):
        raise Invalid("All smoke resource observations are required")
    for metric, ceiling in SMOKE_CEILINGS.items():
        row = rows[metric]
        if not isinstance(row, dict) or set(row) != {
            "allowance",
            "displayed_used",
            "period_end_ms",
        }:
            raise Invalid("Incomplete smoke observation")
        allowance = _int(row["allowance"], 1)
        if allowance > ceiling or expiry > _int(row["period_end_ms"], 1):
            raise Disabled("Unsupported allowance or cross-period smoke lease")
        if row["displayed_used"] is None and metric not in SMOKE_REQUIRED_OBSERVATIONS:
            # The factual hard-free-plan gates and explicit exhaustion-risk
            # decision are mandatory. Unknown is not zero or observed headroom.
            if allowance // 2 * 70 // 100 * 90 // 100 < SMOKE_ESTIMATES[metric]:
                raise Disabled("Smoke estimate exceeds conservative entitlement share")
            continue
        used = _int(row["displayed_used"])
        # Reserve at least half the allowance in addition to observed usage.
        # Preserve 70/90 allocation, without calling the reserve a proven bound.
        residual = allowance - used - (allowance + 1) // 2
        if residual <= 0 or residual * 70 // 100 * 90 // 100 < SMOKE_ESTIMATES[metric]:
            raise Disabled("Insufficient conservatively estimated headroom")
    return {
        "v": SMOKE_RECOVERY_VERSION if recovery else SMOKE_VERSION,
        "actors": evidence["actors"],
        "epoch": epoch.hex,
        "account_scope": account,
        "observed_ms": observed,
        "expires_ms": expiry,
        "allocation": dict(SMOKE_ALLOCATIONS),
        "stop": {k: n * 90 // 100 for k, n in SMOKE_ALLOCATIONS.items()},
        "a_multiplier": SMOKE_MULTIPLIER,
        "b_multiplier": SMOKE_MULTIPLIER,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("review", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    try:
        if args.review.stat().st_size > 32768:
            raise Invalid("Review too large")
        previous = (
            json.loads(args.previous.read_text(encoding="utf-8-sig")) if args.previous else None
        )
        evidence = json.loads(args.review.read_text(encoding="utf-8-sig"))
        now_ms = int(time.time() * 1000)
        if args.smoke:
            if args.previous:
                raise Disabled("Synthetic smoke cannot renew")
            plan = compile_smoke_review(evidence, now_ms=now_ms)
        else:
            plan = compile_review(evidence, now_ms=now_ms, previous=previous)
        # Exclusive create: never overwrite an existing release plan.
        with args.output.open("x", encoding="utf-8") as stream:
            json.dump(plan, stream, separators=(",", ":"), sort_keys=True)
        print("Review compiled; this is not provider telemetry or deployment authorization.")
    except (OSError, ValueError, StorageError):
        raise SystemExit("Review rejected; no release plan produced.") from None


if __name__ == "__main__":
    main()
