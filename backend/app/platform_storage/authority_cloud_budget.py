"""Review-only account-wide Workers Free / SQLite DO budget arithmetic.

Evidence values are bounded operator estimates, not measured provider limits
or a traffic limiter. The result cannot release a socket or enable storage.
Firestore and R2 partitions remain independently required.
"""

from dataclasses import dataclass, field
from enum import StrEnum
from re import fullmatch
from types import MappingProxyType

from .domain import Disabled, Invalid
from .pilot_preflight import MAX_EVIDENCE_AGE_MS
from .remote_admission import MAX_SAFE_INT, AuthorityPolicy

DAY_MS = 86_400_000
# Review floor only; actual SQLite/WAL and provider overhead must be bounded separately.
MIN_STORAGE_BYTES_PER_DELIVERY = 4096
MIN_STORAGE_BASE_BYTES = 65536


class CloudMetric(StrEnum):
    WORKER_REQUESTS = "worker_requests"
    DO_REQUESTS = "do_requests"
    DO_DURATION_GB_SECONDS = "do_duration_gb_seconds"
    DO_ROWS_READ = "do_rows_read"
    DO_ROWS_WRITTEN = "do_rows_written"
    DO_STORAGE_BYTES = "do_storage_bytes"


# Reviewed conservative ceilings; account-specific evidence may be lower.
# Storage is a total occupied-bytes ceiling, NOT a daily increment.
FREE_CEILINGS = MappingProxyType(
    {
        CloudMetric.WORKER_REQUESTS: 100_000,
        CloudMetric.DO_REQUESTS: 100_000,
        CloudMetric.DO_DURATION_GB_SECONDS: 13_000,
        CloudMetric.DO_ROWS_READ: 5_000_000,
        CloudMetric.DO_ROWS_WRITTEN: 100_000,
        CloudMetric.DO_STORAGE_BYTES: 5_000_000_000,
    }
)


@dataclass(frozen=True, slots=True)
class CloudEvidence:
    metric: CloudMetric
    allowance: int
    competing_upper: int
    unmetered_upper: int
    project_charged: int


@dataclass(frozen=True, slots=True)
class TrafficBound:
    # All inbound attempts, even invalid ones; all forwarded attempts even
    # replays and denials. Delivery amplification is separate.
    ingress: int
    forwarded: int
    bootstrap: int
    worker_request_multiplier: int
    do_request_multiplier: int
    row_read_multiplier: int
    row_write_multiplier: int
    duration_upper_gb_seconds_per_delivery: int
    storage_growth_upper_bytes: int


@dataclass(frozen=True, slots=True)
class CloudPartition:
    metric: CloudMetric
    allocation: int
    hard_stop: int
    charged: int
    proposed: int


@dataclass(frozen=True, slots=True)
class CloudBudgetReview:
    account_scope: str
    policy_fingerprint: str
    day_start_ms: int
    valid_until_ms: int
    partitions: tuple[CloudPartition, ...]
    # Fixed review-only facts, not runtime configuration.
    provider_io_enabled: bool = field(default=False, init=False)
    activation_permitted: bool = field(default=False, init=False)


def _amount(value: int, minimum: int = 0) -> bool:
    return type(value) is int and minimum <= value <= MAX_SAFE_INT


def review_cloud_authority(
    policy: AuthorityPolicy,
    rows: tuple[CloudEvidence, ...],
    traffic: TrafficBound,
    *,
    account_scope: str,
    day_start_ms: int,
    observed_at_ms: int,
    valid_until_ms: int,
    now_ms: int,
    workers_free_confirmed: bool,
    exclusive_namespace_confirmed: bool,
) -> CloudBudgetReview:
    """Calculate the proposed account partition, never certify the evidence.

    All inputs refer to the same account, day and namespace. Competing and
    unmetered upper bounds cover previous and future account usage not in
    project_charged, with no double counting. Missing evidence fails closed.
    The caller must separately prove and enforce the ingress, timing, storage
    and amplification bounds; no such proof is provided by this function.
    """
    if (
        type(policy) is not AuthorityPolicy
        or policy.environment != "dev"
        or type(rows) is not tuple
        or type(traffic) is not TrafficBound
        or type(account_scope) is not str
        or not fullmatch(r"[0-9a-f]{32}", account_scope)
        or any(
            not _amount(value) for value in (day_start_ms, observed_at_ms, valid_until_ms, now_ms)
        )
        or day_start_ms % DAY_MS
    ):
        raise Invalid("Invalid cloud authority review inputs")
    day_end = day_start_ms + DAY_MS
    period = policy.admission.period
    if (
        workers_free_confirmed is not True
        or exclusive_namespace_confirmed is not True
        or not day_start_ms <= period.starts_ms < period.ends_ms <= day_end
        or not period.contains(now_ms)
        or not day_start_ms
        <= observed_at_ms
        <= now_ms
        < valid_until_ms
        <= min(day_end, period.ends_ms, observed_at_ms + MAX_EVIDENCE_AGE_MS)
    ):
        raise Disabled("Account, namespace or UTC-day evidence not established")
    if (
        not _amount(traffic.ingress, 1)
        or not _amount(traffic.forwarded, 1)
        or type(traffic.bootstrap) is not int
        or traffic.bootstrap not in (0, 1)
        or not policy.call_stop + traffic.bootstrap <= traffic.forwarded <= traffic.ingress
        or any(
            not _amount(value, 1)
            for value in (
                traffic.worker_request_multiplier,
                traffic.do_request_multiplier,
                traffic.row_read_multiplier,
                traffic.row_write_multiplier,
                traffic.duration_upper_gb_seconds_per_delivery,
                traffic.storage_growth_upper_bytes,
            )
        )
    ):
        raise Invalid("Incomplete authority traffic or cost bounds")

    deliveries = traffic.forwarded * traffic.do_request_multiplier
    if traffic.storage_growth_upper_bytes < (
        MIN_STORAGE_BASE_BYTES + deliveries * MIN_STORAGE_BYTES_PER_DELIVERY
    ):
        raise Invalid("Storage growth estimate below conservative review floor")
    proposed = {
        CloudMetric.WORKER_REQUESTS: traffic.ingress * traffic.worker_request_multiplier,
        CloudMetric.DO_REQUESTS: deliveries,
        CloudMetric.DO_DURATION_GB_SECONDS: (
            deliveries * traffic.duration_upper_gb_seconds_per_delivery
        ),
        # Each attempted DO transaction can read state, provision marker and
        # nonce; write state and nonce. Bootstrap is also covered.
        CloudMetric.DO_ROWS_READ: deliveries * 3 * traffic.row_read_multiplier,
        CloudMetric.DO_ROWS_WRITTEN: deliveries * 2 * traffic.row_write_multiplier,
        CloudMetric.DO_STORAGE_BYTES: traffic.storage_growth_upper_bytes,
    }
    indexed = {}
    for row in rows:
        if (
            type(row) is not CloudEvidence
            or type(row.metric) is not CloudMetric
            or row.metric in indexed
            or not _amount(row.allowance, 1)
            or row.allowance > FREE_CEILINGS[row.metric]
            or any(
                not _amount(value)
                for value in (row.competing_upper, row.unmetered_upper, row.project_charged)
            )
        ):
            raise Invalid("Invalid or duplicate cloud evidence")
        indexed[row.metric] = row
    if set(indexed) != set(CloudMetric):
        raise Invalid("Missing cloud quota dimension")

    partitions = []
    for metric in CloudMetric:
        row = indexed[metric]
        residual = row.allowance - row.competing_upper - row.unmetered_upper
        allocation = residual * 7 // 10
        hard_stop = allocation * 9 // 10
        amount = proposed[metric]
        if residual <= 0 or not _amount(amount, 1) or row.project_charged + amount > hard_stop:
            raise Disabled(f"Cloud authority partition exhausted: {metric.value}")
        partitions.append(
            CloudPartition(metric, allocation, hard_stop, row.project_charged, amount)
        )
    return CloudBudgetReview(
        account_scope, policy.fingerprint, day_start_ms, valid_until_ms, tuple(partitions)
    )
