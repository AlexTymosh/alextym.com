"""Check a complete proposed pilot against the independent authority partition.

No fetch, activation, refill, stop transaction or reservation occurs here.
Reported counters and account allowance are supplied evidence, not verified
provider metrics. Denied/unauthenticated ingress still needs its own bound.
"""

from dataclasses import dataclass

from .config import StorageSettings
from .domain import Disabled, Invalid
from .pilot_budget_plan import PilotBudgetReview, review_pilot_budget
from .pilot_preflight import MAX_EVIDENCE_AGE_MS, BudgetEvidence
from .quota import MAX_COUNTER, Metric, Operation, Window
from .quota_store import STOP_COST
from .remote_admission import AuthorityPolicy


@dataclass(frozen=True, slots=True)
class AuthorityEvidence:
    ordinary_calls: int
    ordinary_reads: int
    ordinary_writes: int
    emergency_calls: int
    emergency_reads: int
    emergency_writes: int
    account_call_allowance: int
    competing_call_upper_bound: int
    observed_at_ms: int
    valid_until_ms: int
    stopped: bool


@dataclass(frozen=True, slots=True)
class AuthorityBudgetReview:
    ordinary_calls: int
    ordinary_reads: int
    ordinary_writes: int
    emergency_calls: int
    emergency_reads: int
    emergency_writes: int
    provider_io_enabled: bool = False
    activation_permitted: bool = False


def review_authority_budget(
    pilot: PilotBudgetReview,
    evidence: AuthorityEvidence,
    policy: AuthorityPolicy,
    global_rows: tuple[BudgetEvidence, ...],
    *,
    now_ms: int,
) -> AuthorityBudgetReview:
    """Validate the lower-bound scenario against both independent hard stops.

    Per ordinary reserved op: reserve, active, claim, refresh, active, close.
    Per ordinary read: block issue, refresh, active. Cleanup absence is
    intentionally budgeted as a full reserved op until its protocol exists.
    Count every attempt without refund and reserve one stop independently.
    """
    if (
        type(pilot) is not PilotBudgetReview
        or type(evidence) is not AuthorityEvidence
        or type(policy) is not AuthorityPolicy
        or policy.environment != "dev"
        or type(evidence.stopped) is not bool
    ):
        raise Invalid("Invalid authority review inputs")
    numbers = (
        evidence.ordinary_calls,
        evidence.ordinary_reads,
        evidence.ordinary_writes,
        evidence.emergency_calls,
        evidence.emergency_reads,
        evidence.emergency_writes,
        evidence.account_call_allowance,
        evidence.competing_call_upper_bound,
        evidence.observed_at_ms,
        evidence.valid_until_ms,
        now_ms,
    )
    if any(type(v) is not int or not 0 <= v <= MAX_COUNTER for v in numbers):
        raise Invalid("Invalid authority review amount")
    a = policy.admission
    if (
        evidence.stopped
        or not a.period.contains(now_ms)
        or not a.period.starts_ms
        <= evidence.observed_at_ms
        <= now_ms
        < evidence.valid_until_ms
        <= min(a.period.ends_ms, evidence.observed_at_ms + MAX_EVIDENCE_AGE_MS)
        or policy.internal_calls
        > (evidence.account_call_allowance - evidence.competing_call_upper_bound) * 7 // 10
    ):
        raise Disabled("Authority evidence stale, stopped or insufficient")
    # The independent transaction counter cannot grant a second Firestore
    # allocation above the same reviewed global resource.
    if (
        not isinstance(pilot.steps, tuple)
        or len(pilot.steps) != 6
        or tuple(s.cost.operation for s in pilot.steps)
        != (
            Operation.PUT,
            Operation.HEAD,
            Operation.GET,
            Operation.LIST,
            Operation.DELETE,
            Operation.HEAD,
        )
    ):
        raise Invalid("Unexpected pilot schedule")
    # Recompute the fixed schedule against these same fresh global rows.
    # Do not trust a caller-constructed review with a cheaper cost vector.
    fresh = review_pilot_budget(
        StorageSettings(provider="r2"),
        global_rows,
        object_bytes=pilot.steps[0].cost.object_bytes,
        observed_at_ms=evidence.observed_at_ms,
        valid_until_ms=evidence.valid_until_ms,
        now_ms=now_ms,
    )
    if pilot != fresh:
        raise Invalid("Pilot cost review differs from fixed schedule")
    rows = {(row.metric, row.window): row for row in global_rows}
    for metric, allocation in (
        (Metric.FIRESTORE_READS, a.internal_reads),
        (Metric.FIRESTORE_WRITES, a.internal_writes),
    ):
        row = rows[metric, Window.DAILY]
        if allocation > row.internal_allocation:
            raise Disabled("Independent authority exceeds global Firestore partition")
    calls = 30
    reads = sum(step.cost.downstream.firestore_reads for step in pilot.steps) * a.read_multiplier
    writes = sum(step.cost.downstream.firestore_writes for step in pilot.steps) * a.write_multiplier
    stop_reads = STOP_COST.reads * a.read_multiplier
    stop_writes = STOP_COST.writes * a.write_multiplier
    if (
        evidence.ordinary_calls + calls > policy.call_stop - policy.emergency_calls
        or evidence.ordinary_reads + reads > a.read_stop - a.emergency_reads
        or evidence.ordinary_writes + writes > a.write_stop - a.emergency_writes
        or evidence.emergency_calls + 1 > policy.emergency_calls
        or evidence.emergency_reads + stop_reads > a.emergency_reads
        or evidence.emergency_writes + stop_writes > a.emergency_writes
    ):
        raise Disabled("Authority partition cannot cover complete pilot and emergency stop")
    # Compare to already-charged account proposal as well; a stricter
    # provider/RPC multiplier must not bypass the global bound.
    for metric, amount in (
        (Metric.FIRESTORE_READS, reads + stop_reads),
        (Metric.FIRESTORE_WRITES, writes + stop_writes),
    ):
        row = rows[metric, Window.DAILY]
        if row.already_charged + amount > row.hard_stop:
            raise Disabled("Multiplied authority costs exceed global Firestore headroom")
    return AuthorityBudgetReview(calls, reads, writes, 1, stop_reads, stop_writes)
