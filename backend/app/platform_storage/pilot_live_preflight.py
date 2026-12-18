"""Owner-supplied PFS07C evidence review; never an activation or dispatch grant."""

from dataclasses import dataclass
from enum import StrEnum
from re import fullmatch

from .domain import Disabled, Invalid, Purpose
from .offline_pilot_group import PilotGroupPlan
from .pilot_authority_budget import AuthorityBudgetReview, AuthorityEvidence
from .pilot_preflight import BudgetEvidence
from .pilot_r2_runner import review_grouped_pilot
from .quota import MAX_COUNTER, RequestScope
from .remote_admission import AuthorityPolicy

DEV_BUCKET = "platform-storage-dev-pilot"
DEV_SCOPE = RequestScope("platform_storage", "pfs-dev-pilot", Purpose.GALLERY)


class EvidenceState(StrEnum):
    UNKNOWN = "unknown"
    DENIED = "denied"
    OBSERVED = "observed"


class LiveGate(StrEnum):
    SUBSCRIPTION = "r2_subscription_active"
    STANDARD_PRIVATE_BUCKET = "standard_private_empty_dev_bucket"
    SCOPED_CREDENTIAL = "bucket_only_object_read_write"
    ACCOUNT_HEADROOM = "account_wide_r2_headroom_and_prior_peaks"
    AUTHORITY_HEADROOM = "worker_do_ingress_cpu_storage_rpc_headroom"
    DOWNSTREAM_HEADROOM = "firestore_render_vercel_gateway_headroom"
    EXCLUSIVE_WRITER = "exclusive_writer_and_external_access_fenced"
    DURABLE_AUTHORITY = "exclusive_real_authority_and_transaction_path"
    RECOVERY = "independent_emergency_stop_and_uncertain_cleanup_review"
    METERING = "provider_amplification_rounding_and_metering_lag_review"


@dataclass(frozen=True, slots=True)
class GateEvidence:
    gate: LiveGate
    state: EvidenceState
    observed_at_ms: int


@dataclass(frozen=True, slots=True, repr=False)
class DevPilotEvidence:
    account_id: str
    bucket: str
    jurisdiction: str
    target_binding: str
    plan_binding: str
    authority_fingerprint: str
    checks: tuple[GateEvidence, ...]
    observed_at_ms: int
    valid_until_ms: int


@dataclass(frozen=True, slots=True)
class DevPilotReview:
    blockers: tuple[LiveGate, ...]
    budget: AuthorityBudgetReview | None

    @property
    def evidence_consistent(self) -> bool:
        return not self.blockers and self.budget is not None

    @property
    def activation_permitted(self) -> bool:
        return False

    @property
    def provider_io_enabled(self) -> bool:
        return False


def review_dev_pilot(
    snapshot: DevPilotEvidence,
    plan: PilotGroupPlan,
    rows: tuple[BudgetEvidence, ...],
    authority: AuthorityEvidence,
    policy: AuthorityPolicy,
    *,
    now_ms: int,
) -> DevPilotReview:
    """Validate supplied facts and budgets for exactly one dev plan.

    OBSERVED is an operator assertion, not a provider attestation. This function
    cannot verify its truth, reserve a group, or issue a network capability.
    Missing, unknown and denied gates cannot be interpreted as headroom.
    """
    if (
        type(snapshot) is not DevPilotEvidence
        or type(plan) is not PilotGroupPlan
        or type(authority) is not AuthorityEvidence
        or type(policy) is not AuthorityPolicy
        or type(snapshot.account_id) is not str
        or not fullmatch(r"[0-9a-f]{32}", snapshot.account_id)
        or snapshot.account_id == "0" * 32
        or snapshot.bucket != DEV_BUCKET
        or snapshot.jurisdiction not in ("default", "eu", "us")
        or policy.environment != "dev"
        or plan.scope != DEV_SCOPE
        or plan.key.variant != "display"
        or not isinstance(snapshot.target_binding, str)
        or not fullmatch(r"[0-9a-f]{64}", snapshot.target_binding)
        or snapshot.target_binding != plan.target_binding
        or snapshot.plan_binding != plan.binding
        or snapshot.authority_fingerprint != policy.fingerprint
    ):
        raise Disabled("Dev pilot evidence does not bind the isolated target and authority")
    if any(
        type(value) is not int or not 0 <= value <= MAX_COUNTER
        for value in (snapshot.observed_at_ms, now_ms, snapshot.valid_until_ms)
    ) or not (
        authority.observed_at_ms
        == snapshot.observed_at_ms
        <= now_ms
        < snapshot.valid_until_ms
        == authority.valid_until_ms
        <= min(snapshot.observed_at_ms + 60_000, policy.admission.period.ends_ms)
    ):
        raise Disabled("Dev pilot evidence must share one fresh authority window")
    if type(snapshot.checks) is not tuple or len(snapshot.checks) > len(LiveGate):
        raise Invalid("Invalid dev pilot evidence checks")
    seen = {}
    for check in snapshot.checks:
        if (
            type(check) is not GateEvidence
            or type(check.gate) is not LiveGate
            or type(check.state) is not EvidenceState
            or check.gate in seen
            or type(check.observed_at_ms) is not int
            or not snapshot.observed_at_ms <= check.observed_at_ms <= now_ms
        ):
            raise Invalid("Invalid, duplicate or stale dev pilot gate")
        seen[check.gate] = check.state
    blockers = tuple(gate for gate in LiveGate if seen.get(gate) is not EvidenceState.OBSERVED)
    if blockers:
        return DevPilotReview(blockers, None)
    budget = review_grouped_pilot(plan, rows, authority, policy, now_ms=now_ms)
    return DevPilotReview((), budget)
