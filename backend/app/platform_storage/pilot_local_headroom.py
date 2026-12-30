"""Arithmetic only: conservative R2 account-wide evidence for the local pilot.

An empty bucket or zero current bytes is not historical peak evidence.
Unknown prior usage, metering lag or competing work must not be zero-filled.
This module cannot attest an account, change a live gate or issue a permit.
"""

from dataclasses import dataclass
from types import MappingProxyType

from .domain import Disabled, Invalid
from .offline_pilot_group import ReviewedGroupBudget
from .pilot_budget_plan import FREE_CEILINGS, pilot_steps
from .pilot_live_r2 import DEV_DATA
from .quota import MAX_COUNTER, Metric, VerifiedPeriod

LOCAL_CAPS = MappingProxyType(
    {
        Metric.STORAGE: 64 * 1024,
        Metric.CLASS_A: 16,
        Metric.CLASS_B: 32,
    }
)


@dataclass(frozen=True, slots=True)
class R2UsageBound:
    metric: Metric
    # Storage: upper bound on the maximum historical daily peak across the
    # account in the billing period, NOT the current bucket size or average.
    # Operations: observed full-account count for the billing period.
    recorded: int | None
    unmetered_upper: int | None
    competing_upper: int | None

    def total(self) -> int:
        numbers = (self.recorded, self.unmetered_upper, self.competing_upper)
        if any(type(n) is not int or not 0 <= n <= MAX_COUNTER for n in numbers):
            raise Disabled("Unknown or invalid R2 account usage bound")
        total = sum(numbers)
        if total > MAX_COUNTER:
            raise Disabled("R2 account usage bound too large")
        return total


def review_local_r2_headroom(
    budget: ReviewedGroupBudget,
    billing: VerifiedPeriod,
    bounds: tuple[R2UsageBound, ...],
    *,
    observed_at_ms: int,
    now_ms: int,
) -> None:
    """Check supplied R2 evidence against the exact reviewed budget.

    Use full billing-period bounds also for daily operation rows (stricter
    than a daily-only estimate). Already charged amounts remain separate.
    Provider-level exclusivity, actual billing and stop are external gates.
    """
    if (
        type(budget) is not ReviewedGroupBudget
        or type(billing) is not VerifiedPeriod
        or type(observed_at_ms) is not int
        or type(now_ms) is not int
        or billing != budget.billing
        or observed_at_ms != budget.observed_at_ms
        or not observed_at_ms <= now_ms < budget.valid_until_ms
        or type(bounds) is not tuple
        or len(bounds) != len(LOCAL_CAPS)
    ):
        raise Disabled("R2 account evidence is missing, stale or for another period")
    if any(type(bound) is not R2UsageBound or type(bound.metric) is not Metric for bound in bounds):
        raise Invalid("Invalid R2 usage bound")
    totals = {bound.metric: bound.total() for bound in bounds}
    if set(totals) != set(LOCAL_CAPS):
        raise Invalid("Incomplete R2 account usage bounds")
    required = {
        metric: sum(step.cost.amounts()[metric] for step in pilot_steps(len(DEV_DATA)))
        for metric in LOCAL_CAPS
    }
    for row in budget.rows:
        if row.metric not in LOCAL_CAPS:
            continue
        if (
            row.verified_allowance > FREE_CEILINGS[row.metric]
            or row.other_work_upper_bound < totals[row.metric]
            or row.internal_allocation > LOCAL_CAPS[row.metric]
            or row.already_charged + required[row.metric] > row.hard_stop
        ):
            raise Disabled("R2 local pilot exceeds independently reviewed headroom")
