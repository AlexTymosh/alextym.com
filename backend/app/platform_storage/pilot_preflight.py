"""PFS06A: arithmetic validation of a proposed offline pilot budget.

Supplied evidence is not verified provider telemetry. Passing this validation
never authorizes SDK construction, network dispatch, billing, or activation.
"""

from dataclasses import dataclass

from .config import StorageSettings
from .domain import Disabled, Invalid
from .quota import INTERNAL_CEILINGS, MAX_COUNTER, Metric, Window

MAX_EVIDENCE_AGE_MS = 15 * 60 * 1000


@dataclass(frozen=True, slots=True)
class BudgetEvidence:
    metric: Metric
    window: Window
    # Same units/period as the ledger. For internal metrics (e.g. maintenance)
    # allowance means an explicitly approved bound, not a provider free tier.
    verified_allowance: int
    other_work_upper_bound: int
    internal_allocation: int
    already_charged: int

    @property
    def hard_stop(self) -> int:
        return self.internal_allocation * 9 // 10

    def validate(self) -> None:
        if (
            not isinstance(self.metric, Metric)
            or not isinstance(self.window, Window)
            or (self.metric, self.window) not in INTERNAL_CEILINGS
        ):
            raise Invalid("Unknown pilot metric or window")
        for value in (
            self.verified_allowance,
            self.other_work_upper_bound,
            self.internal_allocation,
            self.already_charged,
        ):
            if type(value) is not int or not 0 <= value <= MAX_COUNTER:
                raise Invalid("Invalid pilot budget amount")
        remaining = self.verified_allowance - self.other_work_upper_bound
        if (
            remaining <= 0
            or self.internal_allocation
            > min(remaining * 7 // 10, INTERNAL_CEILINGS[self.metric, self.window])
            or self.hard_stop <= 0
            or self.already_charged >= self.hard_stop
        ):
            raise Disabled("Pilot amount or remaining headroom insufficient")


@dataclass(frozen=True, slots=True)
class PilotPreflight:
    proposed_budget_consistent: bool
    provider_io_enabled: bool = False
    activation_permitted: bool = False


def validate_offline_pilot(
    settings: StorageSettings,
    evidence: tuple[BudgetEvidence, ...],
    *,
    observed_at_ms: int,
    valid_until_ms: int,
    now_ms: int,
) -> PilotPreflight:
    """Accept only complete, fresh, conservative dev budget proposals.

    This is a check on supplied numbers, not an evidence issuer. Nothing is
    persisted or enabled. All mandatory cloud/authority gates remain external.
    """
    if type(settings) is not StorageSettings or (
        settings.provider != "r2" or settings.environment != "dev"
    ):
        raise Disabled("Only disabled isolated R2 development pilot is supported")
    if any(
        type(value) is not int or not 0 <= value <= MAX_COUNTER
        for value in (observed_at_ms, valid_until_ms, now_ms)
    ) or not (observed_at_ms <= now_ms < valid_until_ms <= observed_at_ms + MAX_EVIDENCE_AGE_MS):
        raise Disabled("Pilot proposal evidence is stale or invalid")
    if not isinstance(evidence, tuple) or len(evidence) != len(INTERNAL_CEILINGS):
        raise Disabled("Complete pilot budget evidence required")
    keys = set()
    for row in evidence:
        if type(row) is not BudgetEvidence:
            raise Invalid("Invalid pilot budget evidence")
        row.validate()
        key = (row.metric, row.window)
        if key in keys:
            raise Invalid("Duplicate pilot budget metric")
        keys.add(key)
    if keys != set(INTERNAL_CEILINGS):
        raise Disabled("Incomplete pilot budget evidence")
    return PilotPreflight(proposed_budget_consistent=True)
