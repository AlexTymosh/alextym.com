"""Conservative, non-executable R2 pilot scenario review (PFS06B2B1).

This is arithmetic on supplied evidence, not telemetry or a grant. No
network, credentials, quota mutation, cleanup or calendar reset is allowed.
"""

from dataclasses import dataclass
from types import MappingProxyType

from .config import StorageSettings
from .domain import Disabled, Invalid
from .pilot_preflight import BudgetEvidence, validate_offline_pilot
from .quota import INTERNAL_CEILINGS, DownstreamCost, Metric, Operation, RequestCost, Window
from .quota_store import CLAIM_COST, CLOSE_COST, RESERVE_COST, STOP_COST
from .wire_exchange import MAX_HEADER_BYTES, MAX_URL_BYTES

# Published R2 Standard monthly limits reviewed on 2026-12-18.
# Physical usage is modelled as a simultaneous peak, not a refundable
# GB-month meter. The supplied competing-work bound must cover the whole
# evidence period, including prior peaks and uncertain/in-flight objects.
FREE_CEILINGS = MappingProxyType(
    {
        Metric.STORAGE: 10_000_000_000,
        Metric.CLASS_A: 1_000_000,
        Metric.CLASS_B: 10_000_000,
    }
)
MAX_PILOT_OBJECT_BYTES = 64 * 1024
LIST_BODY_BOUND = 16_384 + 1024  # one page, one key
WIRE_ENVELOPE = MAX_URL_BYTES + 2 * MAX_HEADER_BYTES + 128


@dataclass(frozen=True, slots=True)
class PilotStep:
    name: str
    cost: RequestCost


@dataclass(frozen=True, slots=True)
class PilotBudgetReview:
    steps: tuple[PilotStep, ...]
    totals: tuple[tuple[Metric, Window, int], ...]
    cleanup_totals: tuple[tuple[Metric, Window, int], ...]
    provider_io_enabled: bool = False
    activation_permitted: bool = False


def pilot_steps(object_bytes: int) -> tuple[PilotStep, ...]:
    """One object, one bounded page, no retry, one admitted cleanup pair.

    A missing HEAD after deletion still counts as Class B. A DELETE itself
    is not a Class A/B operation but always consumes maintenance and
    downstream resources. The scenario does not credit deleted bytes.
    """
    if type(object_bytes) is not int or not 0 < object_bytes <= MAX_PILOT_OBJECT_BYTES:
        raise Invalid("Invalid isolated pilot object size")

    def step(name: str, op: Operation, *, cleanup: bool = False) -> PilotStep:
        reading = op in (Operation.GET, Operation.HEAD) and not cleanup
        size = object_bytes if op in (Operation.PUT, Operation.GET) else 0
        response = LIST_BODY_BOUND if op == Operation.LIST else 0
        # Current read-block allocation is charged in addition to per-call
        # costs. Use one separate block per read for this proposed pilot.
        reads = (
            2 + RESERVE_COST.reads
            if reading
            else (RESERVE_COST.reads + CLAIM_COST.reads + CLOSE_COST.reads + 1)
        )
        writes = (
            1 + RESERVE_COST.writes
            if reading
            else (RESERVE_COST.writes + CLAIM_COST.writes + CLOSE_COST.writes)
        )
        # Charge the full synthetic application envelope in both downstream
        # proxies; never count a response error or partial byte as a refund.
        transfer = WIRE_ENVELOPE + size + response
        return PilotStep(
            name,
            RequestCost(
                op,
                size,
                DownstreamCost(transfer, transfer, reads, writes),
                maintenance=cleanup or op in (Operation.DELETE, Operation.LIST),
            ),
        )

    return (
        step("create_once", Operation.PUT),
        step("verify_metadata", Operation.HEAD),
        step("verify_bytes", Operation.GET),
        step("inventory_one_page", Operation.LIST),
        step("cleanup_delete_once", Operation.DELETE, cleanup=True),
        # This is a *budget* for an independently admitted absence check,
        # not evidence of absence or a permitted maintenance read block.
        step("cleanup_absence_check", Operation.HEAD, cleanup=True),
    )


def _totals(steps: tuple[PilotStep, ...], *, stop: bool) -> dict[tuple[Metric, Window], int]:
    result = dict.fromkeys(INTERNAL_CEILINGS, 0)
    for step in steps:
        for key in result:
            result[key] += step.cost.amounts()[key[0]]
    if stop:
        result[Metric.FIRESTORE_READS, Window.DAILY] += STOP_COST.reads
        result[Metric.FIRESTORE_WRITES, Window.DAILY] += STOP_COST.writes
    return result


def review_pilot_budget(
    settings: StorageSettings,
    evidence: tuple[BudgetEvidence, ...],
    *,
    object_bytes: int,
    observed_at_ms: int,
    valid_until_ms: int,
    now_ms: int,
) -> PilotBudgetReview:
    """Require headroom for the whole proposed scenario, including cleanup.

    Only global proposal arithmetic is reviewed. Durable per-scope admission,
    the separate authority partition, actual RPC/transport overhead, identity,
    epoch, live absence and other provider costs are still independent gates.
    """
    validate_offline_pilot(
        settings,
        evidence,
        observed_at_ms=observed_at_ms,
        valid_until_ms=valid_until_ms,
        now_ms=now_ms,
    )
    steps = pilot_steps(object_bytes)
    totals = _totals(steps, stop=True)
    cleanup = _totals(steps[-2:], stop=True)
    for row in evidence:
        free = FREE_CEILINGS.get(row.metric)
        if free is not None and row.verified_allowance > free:
            raise Disabled("R2 proposal exceeds reviewed Standard free allowance")
        if row.already_charged + totals[row.metric, row.window] > row.hard_stop:
            raise Disabled("Entire pilot including cleanup does not fit hard stop")
    return PilotBudgetReview(
        steps,
        tuple((m, w, amount) for (m, w), amount in totals.items()),
        tuple((m, w, amount) for (m, w), amount in cleanup.items()),
    )
