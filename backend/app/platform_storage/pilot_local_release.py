"""PFS07C5: operator-only local synthetic R2 release candidate.

Not imported by the application. No account discovery, environment
credential lookup, automatic retries, refund or cleanup. The code release
generic release latch stays closed. PFS07C5B permits only the separately
approved, operator-estimated synthetic microtest.
"""

import argparse
import json
import logging
import sys
import warnings
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from getpass import GetPassWarning, getpass
from hashlib import sha256
from pathlib import Path
from re import fullmatch
from time import time_ns
from uuid import uuid4

from .domain import Disabled, ObjectKey, StorageError
from .offline_pilot_group import PilotGroupPlan, ReviewedGroupBudget
from .pilot_authority_budget import AuthorityEvidence
from .pilot_budget_plan import FREE_CEILINGS, pilot_steps
from .pilot_live_dispatch import (
    REHEARSAL_CONNECTION,
    DevPilotExecution,
    DevPilotInterrupted,
    DevRehearsalResult,
    require_local_socket_release,
    require_microtest_release,
)
from .pilot_live_preflight import (
    DEV_BUCKET,
    DEV_JURISDICTION,
    DEV_SCOPE,
    DevCredentialWindow,
    DevPilotEvidence,
    EvidenceState,
    GateEvidence,
    LiveGate,
)
from .pilot_live_r2 import DEV_DATA, require_dev_review
from .pilot_local_authority import LocalPilotSpec, acquire_local_pilot, provision_local_pilot
from .pilot_local_headroom import LOCAL_CAPS, R2UsageBound, review_local_r2_headroom
from .pilot_preflight import BudgetEvidence
from .pilot_r2_wire import target_binding
from .providers.sdk import R2Connection
from .quota import INTERNAL_CEILINGS, MAX_COUNTER, Metric, VerifiedPeriod
from .quota_admission import AdmissionPolicy
from .remote_admission import AuthorityPolicy

LOCAL_ONLY_GATES = {LiveGate.AUTHORITY_HEADROOM, LiveGate.DOWNSTREAM_HEADROOM}
ACCOUNT_GATES = set(LiveGate) - LOCAL_ONLY_GATES - {LiveGate.SCOPED_CREDENTIAL}
CONFIRMATION = "RUN ONE SYNTHETIC R2 CYCLE"
SCOPE_CONFIRMATION = "VERIFIED BUCKET ONLY TOKEN"
MAX_EVIDENCE_BYTES = 8192
ESTIMATED_GATES = {LiveGate.ACCOUNT_HEADROOM, LiveGate.METERING}
MICROTEST_CONFIRMATION = "APPROVE ESTIMATED HEADROOM AND RUN ONCE"
ACCOUNT_CONFIRMATION = "VERIFIED PRIVATE EMPTY STANDARD EU AND EXCLUSIVE"


def _wall_ms() -> int:
    return time_ns() // 1_000_000


def _number(value: object) -> int:
    if type(value) is not int or not 0 <= value <= MAX_COUNTER:
        raise Disabled("Missing or invalid numeric evidence")
    return value


@dataclass(frozen=True, slots=True, repr=False)
class LocalAccountReview:
    account_binding: str
    billing: VerifiedPeriod
    daily: VerifiedPeriod
    observed_at_ms: int
    valid_until_ms: int
    bounds: tuple[R2UsageBound, ...]
    checks: tuple[GateEvidence, ...]

    @classmethod
    def from_mapping(cls, data: dict) -> "LocalAccountReview":
        """Strict owner-supplied evidence; no absent values or automatic dates."""
        try:
            if type(data) is not dict or set(data) != {
                "account_binding",
                "billing",
                "daily",
                "observed_at_ms",
                "valid_until_ms",
                "usage",
                "checks",
            }:
                raise Disabled("Incomplete account review")
            binding = data["account_binding"]
            if type(binding) is not str or not fullmatch(r"[0-9a-f]{64}", binding):
                raise Disabled("Missing account evidence binding")
            for name in ("billing", "daily"):
                if type(data[name]) is not dict or set(data[name]) != {
                    "identity",
                    "starts_ms",
                    "ends_ms",
                }:
                    raise Disabled("Invalid review period")
            observed = _number(data["observed_at_ms"])
            expires = _number(data["valid_until_ms"])
            usage = data["usage"]
            if type(usage) is not dict or set(usage) != {m.value for m in LOCAL_CAPS}:
                raise Disabled("Missing account metrics")
            bounds = []
            for metric in LOCAL_CAPS:
                row = usage[metric.value]
                if type(row) is not dict or set(row) != {
                    "recorded",
                    "unmetered_upper",
                    "competing_upper",
                }:
                    raise Disabled("Missing account metric bound")
                bounds.append(
                    R2UsageBound(
                        metric,
                        _number(row["recorded"]),
                        _number(row["unmetered_upper"]),
                        _number(row["competing_upper"]),
                    )
                )
            raw_checks = data["checks"]
            if type(raw_checks) is not dict or set(raw_checks) != {g.value for g in ACCOUNT_GATES}:
                raise Disabled("Incomplete account and operator review")
            if any(raw_checks[g.value] is not True for g in ACCOUNT_GATES):
                raise Disabled("Unconfirmed account or operator evidence")
            checks = tuple(
                GateEvidence(g, EvidenceState.OBSERVED, observed)
                for g in LiveGate
                if g in ACCOUNT_GATES
            )
            return cls(
                binding,
                VerifiedPeriod(**data["billing"]),
                VerifiedPeriod(**data["daily"]),
                observed,
                expires,
                tuple(bounds),
                checks,
            )
        except StorageError:
            raise
        except Exception:
            raise Disabled("Malformed account review") from None

    @property
    def operator_estimate(self) -> bool:
        return any(check.state is EvidenceState.OPERATOR_ESTIMATE for check in self.checks)

    def require_fresh(self, now_ms: int) -> None:
        if not (
            self.billing.contains(now_ms)
            and self.daily.contains(now_ms)
            and max(self.billing.starts_ms, self.daily.starts_ms)
            <= self.observed_at_ms
            <= now_ms
            < self.valid_until_ms
            <= min(self.observed_at_ms + 60_000, self.billing.ends_ms, self.daily.ends_ms)
        ):
            raise Disabled("Local account review is stale or outside its verified periods")
        if (
            len(self.checks) != len(ACCOUNT_GATES)
            or {check.gate for check in self.checks} != ACCOUNT_GATES
            or any(
                check.state
                is not (
                    EvidenceState.OPERATOR_ESTIMATE
                    if self.operator_estimate and check.gate in ESTIMATED_GATES
                    else EvidenceState.OBSERVED
                )
                or check.observed_at_ms != self.observed_at_ms
                for check in self.checks
            )
        ):
            raise Disabled("Missing local account review gates")
        if len(self.bounds) != len(LOCAL_CAPS) or {bound.metric for bound in self.bounds} != set(
            LOCAL_CAPS
        ):
            raise Disabled("Missing account metric bounds")
        if self.operator_estimate and any(
            bound.unmetered_upper != FREE_CEILINGS[bound.metric] // 2
            or bound.competing_upper != 0
            or (bound.metric is Metric.STORAGE and bound.recorded != 0)
            for bound in self.bounds
        ):
            raise Disabled("Approved microtest reserve or empty-account assumption differs")


def _utc_day(value: str) -> datetime:
    return datetime.combine(date.fromisoformat(value), time.min, UTC)


def _epoch_ms(value: datetime) -> int:
    if value.tzinfo is None or value.utcoffset() != timedelta(0):
        raise Disabled("Explicit UTC date/time required")
    return int(value.timestamp() * 1000)


def _operator_microtest_review(
    account_id: str,
    billing_start: str,
    billing_end: str,
    class_a: int,
    class_b: int,
    observed_at_ms: int,
    *,
    account_confirmation: str,
    confirmation: str,
    now_ms: int,
) -> LocalAccountReview:
    """Owner-approved estimate, NOT an authenticated historical peak/lag bound.

    Current account storage must be zero. Half of each full free allowance
    is held against unobserved use; competing use is explicitly frozen.
    Conservative date interiors are local no-rollover windows, not claims
    of precise provider billing boundaries.
    """
    if (
        not fullmatch(r"[0-9a-f]{32}", account_id)
        or account_confirmation != ACCOUNT_CONFIRMATION
        or confirmation != MICROTEST_CONFIRMATION
    ):
        raise Disabled("Microtest account and risk confirmation required")
    first, last = _utc_day(billing_start), _utc_day(billing_end)
    if not 28 <= (last - first).days <= 32:
        raise Disabled("Expected displayed monthly billing dates")
    billing = VerifiedPeriod(
        "microtest-billing-" + first.strftime("%Y%m%d"),
        _epoch_ms(first + timedelta(days=1)),
        _epoch_ms(last - timedelta(days=1)),
    )
    day = datetime.fromtimestamp(now_ms / 1000, UTC).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    daily = VerifiedPeriod(
        "microtest-utc-" + day.strftime("%Y%m%d"),
        _epoch_ms(day),
        _epoch_ms(day + timedelta(days=1)),
    )
    values = {Metric.STORAGE: 0, Metric.CLASS_A: _number(class_a), Metric.CLASS_B: _number(class_b)}
    review = LocalAccountReview(
        sha256(account_id.encode("ascii")).hexdigest(),
        billing,
        daily,
        observed_at_ms,
        min(observed_at_ms + 60_000, billing.ends_ms, daily.ends_ms),
        tuple(
            R2UsageBound(metric, values[metric], FREE_CEILINGS[metric] // 2, 0)
            for metric in LOCAL_CAPS
        ),
        tuple(
            GateEvidence(
                gate,
                EvidenceState.OPERATOR_ESTIMATE
                if gate in ESTIMATED_GATES
                else EvidenceState.OBSERVED,
                observed_at_ms,
            )
            for gate in LiveGate
            if gate in ACCOUNT_GATES
        ),
    )
    _budget_rows(review, now_ms=now_ms)
    return review


def _budget_rows(review: LocalAccountReview, *, now_ms: int) -> tuple[BudgetEvidence, ...]:
    review.require_fresh(now_ms)
    totals = {bound.metric: bound.total() for bound in review.bounds}
    rows = []
    for (metric, window), ceiling in INTERNAL_CEILINGS.items():
        if metric in LOCAL_CAPS:
            allowance = FREE_CEILINGS[metric]
            other = totals[metric]
            allocation = min(LOCAL_CAPS[metric], (allowance - other) * 7 // 10)
        else:
            # These are finite accounting units for a LOCAL process only, not
            # reported free usage or allocation of any cloud account quota.
            allocation = min(
                ceiling,
                {
                    Metric.FIRESTORE_READS: 1000,
                    Metric.FIRESTORE_WRITES: 300,
                    Metric.FIRESTORE_DELETES: 10,
                    Metric.MAINTENANCE: 10,
                }.get(metric, 1_000_000),
            )
            allowance = (allocation * 10 + 6) // 7
            other = 0
        row = BudgetEvidence(metric, window, allowance, other, allocation, 0)
        row.validate()
        rows.append(row)
    for row in rows:
        if row.metric in LOCAL_CAPS:
            required = sum(step.cost.amounts()[row.metric] for step in pilot_steps(len(DEV_DATA)))
            if required > row.hard_stop:
                raise Disabled("Local R2 cycle does not fit reviewed hard stop")
    return tuple(rows)


def _prepare(
    review: LocalAccountReview,
    connection: R2Connection,
    issued_at_ms: int,
    expires_at_ms: int,
    *,
    now_ms: int,
    scope_verified: bool,
) -> tuple[LocalPilotSpec, DevPilotEvidence, AuthorityEvidence]:
    rows = _budget_rows(review, now_ms=now_ms)
    if (
        scope_verified is not True
        or connection.account_id == REHEARSAL_CONNECTION.account_id
        or sha256(connection.account_id.encode("ascii")).hexdigest() != review.account_binding
    ):
        raise Disabled("Unverified token scope or account evidence binding differs")
    policy = AuthorityPolicy(
        AdmissionPolicy(uuid4(), review.daily, 800, 250, 4, 4),
        "dev",
        1,
        internal_calls=100,
        emergency_calls=4,
    )
    authority = AuthorityEvidence(
        0, 0, 0, 0, 0, 0, 143, 0, review.observed_at_ms, review.valid_until_ms, False
    )
    plan = PilotGroupPlan(
        uuid4(),
        uuid4(),
        DEV_SCOPE,
        ObjectKey(DEV_SCOPE.purpose, uuid4(), uuid4(), "display"),
        len(DEV_DATA),
        sha256(DEV_DATA).hexdigest(),
        target_binding(connection),
    )
    checks = (
        review.checks
        + tuple(
            GateEvidence(g, EvidenceState.LOCAL_ONLY, review.observed_at_ms)
            for g in LiveGate
            if g in LOCAL_ONLY_GATES
        )
        + (GateEvidence(LiveGate.SCOPED_CREDENTIAL, EvidenceState.OBSERVED, review.observed_at_ms),)
    )
    snapshot = DevPilotEvidence(
        connection.account_id,
        DEV_BUCKET,
        DEV_JURISDICTION,
        plan.target_binding,
        plan.binding,
        policy.fingerprint,
        checks,
        review.observed_at_ms,
        review.valid_until_ms,
        DevCredentialWindow(plan.target_binding, _number(issued_at_ms), _number(expires_at_ms)),
    )
    budget = ReviewedGroupBudget(
        plan.binding,
        policy.generation,
        review.billing,
        review.daily,
        review.observed_at_ms,
        review.valid_until_ms,
        tuple(rows),
    )
    review_local_r2_headroom(
        budget, review.billing, review.bounds, observed_at_ms=review.observed_at_ms, now_ms=now_ms
    )
    require_dev_review(
        connection, snapshot, plan, budget.rows, authority, policy, now_ms=now_ms, local_only=True
    )
    return LocalPilotSpec(plan, budget, policy), snapshot, authority


def _execute_once(
    directory: Path,
    review: LocalAccountReview,
    connection: R2Connection,
    issued_at_ms: int,
    expires_at_ms: int,
    confirmation: str,
    *,
    scope_verified: bool,
) -> DevRehearsalResult:
    microtest = review.operator_estimate
    if microtest:
        require_microtest_release()
    else:
        require_local_socket_release()
    if (
        confirmation != (MICROTEST_CONFIRMATION if microtest else CONFIRMATION)
        or logging.root.manager.disable < logging.CRITICAL
    ):
        raise Disabled("Explicit local operator release and disabled logging required")
    spec, snapshot, authority = _prepare(
        review,
        connection,
        issued_at_ms,
        expires_at_ms,
        now_ms=_wall_ms(),
        scope_verified=scope_verified,
    )
    # No reuse, recovery or overwrite even if the first attempt fails.
    provision_local_pilot(directory, spec)
    transactions, admission = acquire_local_pilot(directory, spec)
    return DevPilotExecution(transactions, admission, connection, spec.plan)._run_local_reviewed(
        snapshot, spec.budget.rows, authority, spec.policy, spec.budget.billing, microtest=microtest
    )


def _unique_pairs(pairs: list[tuple[str, object]]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise Disabled("Duplicate evidence field")
        result[key] = value
    return result


def _read_evidence(path: Path) -> LocalAccountReview:
    with path.open("rb") as source:
        raw = source.read(MAX_EVIDENCE_BYTES + 1)
    if len(raw) > MAX_EVIDENCE_BYTES:
        raise Disabled("Evidence file too large")
    return LocalAccountReview.from_mapping(json.loads(raw, object_pairs_hook=_unique_pairs))


def main() -> int:
    parser = argparse.ArgumentParser(description="Single-use local synthetic R2 candidate")
    parser.add_argument("evidence", type=Path, nargs="?")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--execute", action="store_true")
    modes.add_argument("--microtest", action="store_true")
    args = parser.parse_args()
    try:
        if args.microtest and args.evidence is not None:
            raise Disabled("Microtest requires fresh interactive review, not an evidence file")
        if not args.microtest and args.evidence is None:
            raise Disabled("Evidence file required")
        if not args.execute and not args.microtest:
            review = _read_evidence(args.evidence)
            _budget_rows(review, now_ms=_wall_ms())
            print("Supplied account values structurally valid. No provider verification or send.")
            return 0
        if args.microtest:
            require_microtest_release()
        else:
            require_local_socket_release()  # generic release remains denied
        if not sys.stdin.isatty() or not sys.stderr.isatty():
            raise Disabled("Live dev candidate requires an interactive terminal")
        directory = Path.home() / ".pfs07c5-single-use"
        if directory.exists() or directory.is_symlink():
            raise Disabled("Local one-shot directory already exists; do not reset")
        logging.disable(logging.CRITICAL)
        warnings.simplefilter("error", GetPassWarning)
        account_id = input("Cloudflare account ID: ").strip()
        access = getpass("Bucket-only access key ID: ").strip()
        secret = getpass("Secret access key: ").strip()
        if args.microtest:
            issued = _epoch_ms(
                datetime.fromisoformat(input("Verified issuance lower bound (UTC ISO): ").strip())
            )
            expires = _epoch_ms(
                datetime.fromisoformat(input("Verified expiry lower bound (UTC ISO): ").strip())
            )
        else:
            issued = int(input("Verified issuance time (UTC epoch milliseconds): "))
            expires = int(input("Verified expiry time (UTC epoch milliseconds): "))
        scope = input(
            f"After checking the provider token target, rights and expiry, type {SCOPE_CONFIRMATION}: "
        )
        if scope != SCOPE_CONFIRMATION:
            raise Disabled("Token scope not confirmed")
        if args.microtest:
            first = input("Displayed billing start (YYYY-MM-DD): ").strip()
            last = input("Displayed billing end (YYYY-MM-DD): ").strip()
            print("Recheck account: one private empty Standard EU pilot bucket; zero storage;")
            print("zero billable usage; only this token; no other writers, imports, or bindings.")
            print(
                "Stop all other access; use private unsynced disk; revoke token after any outcome."
            )
            print(
                "Half free allowance reserved against lag/prior peaks (estimate, NOT provider guarantee)."
            )
            observed = _wall_ms()
            a = int(input("Fresh account Class A count: "))
            b = int(input("Fresh account Class B count: "))
            account_confirmation = input(f"Type {ACCOUNT_CONFIRMATION}: ")
            confirmation = input(f"Type {MICROTEST_CONFIRMATION}: ")
            review = _operator_microtest_review(
                account_id,
                first,
                last,
                a,
                b,
                observed,
                account_confirmation=account_confirmation,
                confirmation=confirmation,
                now_ms=_wall_ms(),
            )
        else:
            confirmation = input(f"Type {CONFIRMATION} to authorize one cycle: ")
            review = _read_evidence(args.evidence)
        result = _execute_once(
            directory,
            review,
            R2Connection(account_id, DEV_BUCKET, DEV_JURISDICTION, access, secret),
            issued,
            expires,
            confirmation,
            scope_verified=(scope == SCOPE_CONFIRMATION),
        )
        print(
            json.dumps(
                {
                    "steps": [o.status for o in result.observations],
                    "operator_estimated_headroom": args.microtest,
                    "stop": result.stop_confirmation.value,
                    "closure_proven": False,
                    "revoke_credential": True,
                }
            )
        )
        return 0
    except DevPilotInterrupted:
        print(
            "Pilot stopped. Outcome may be uncertain. Revoke token; do not retry.", file=sys.stderr
        )
    except StorageError as error:
        print(str(error), file=sys.stderr)
        print(
            "No automatic retry; inspect private journal and revoke any issued token.",
            file=sys.stderr,
        )
    except (Exception, KeyboardInterrupt):
        print(
            "Pilot denied or interrupted. No automatic retry; inspect private journal and revoke issued token.",
            file=sys.stderr,
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
