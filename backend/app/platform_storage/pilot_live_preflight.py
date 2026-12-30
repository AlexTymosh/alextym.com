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
DEV_JURISDICTION = "eu"
DEV_SCOPE = RequestScope("platform_storage", "pfs-dev-pilot", Purpose.GALLERY)
MAX_CREDENTIAL_TTL_MS = 7 * 24 * 60 * 60 * 1000
CREDENTIAL_EXPIRY_MARGIN_MS = 60_000


class EvidenceState(StrEnum):
    UNKNOWN = "unknown"
    DENIED = "denied"
    OBSERVED = "observed"
    LOCAL_ONLY = "local_only"
    OPERATOR_ESTIMATE = "operator_estimate"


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


class CredentialWindowStatus(StrEnum):
    MISSING = "missing"
    INVALID = "invalid"
    WRONG_TARGET = "wrong_target"
    NOT_YET_VALID = "not_yet_valid"
    EXPIRED = "expired"
    EXPIRES_TOO_SOON = "expires_too_soon"
    VALID = "valid"


@dataclass(frozen=True, slots=True, repr=False)
class DevCredentialWindow:
    """Operator-verified token dates, bound to the exact dev target and key ID.

    This is not provider authentication, revocation evidence or a dispatch grant.
    Never put the secret or the raw key ID in an evidence record.
    """

    target_binding: str
    issued_at_ms: int
    expires_at_ms: int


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
    credential_window: DevCredentialWindow | None = None


@dataclass(frozen=True, slots=True)
class DevPilotReview:
    blockers: tuple[LiveGate, ...]
    budget: AuthorityBudgetReview | None
    credential_window_status: CredentialWindowStatus

    @property
    def evidence_consistent(self) -> bool:
        return not self.blockers and self.budget is not None

    @property
    def activation_permitted(self) -> bool:
        return False

    @property
    def provider_io_enabled(self) -> bool:
        return False


def _credential_window_status(snapshot: DevPilotEvidence, now_ms: int) -> CredentialWindowStatus:
    window = snapshot.credential_window
    if window is None:
        return CredentialWindowStatus.MISSING
    if type(window) is not DevCredentialWindow or any(
        type(value) is not int or not 0 <= value <= MAX_COUNTER
        for value in (window.issued_at_ms, window.expires_at_ms)
    ):
        return CredentialWindowStatus.INVALID
    if not 0 < window.expires_at_ms - window.issued_at_ms <= MAX_CREDENTIAL_TTL_MS:
        return CredentialWindowStatus.INVALID
    if type(window.target_binding) is not str or window.target_binding != snapshot.target_binding:
        return CredentialWindowStatus.WRONG_TARGET
    if window.issued_at_ms > snapshot.observed_at_ms:
        return CredentialWindowStatus.NOT_YET_VALID
    if now_ms >= window.expires_at_ms:
        return CredentialWindowStatus.EXPIRED
    if window.expires_at_ms < snapshot.valid_until_ms + CREDENTIAL_EXPIRY_MARGIN_MS:
        return CredentialWindowStatus.EXPIRES_TOO_SOON
    return CredentialWindowStatus.VALID


def review_dev_pilot(
    snapshot: DevPilotEvidence,
    plan: PilotGroupPlan,
    rows: tuple[BudgetEvidence, ...],
    authority: AuthorityEvidence,
    policy: AuthorityPolicy,
    *,
    now_ms: int,
    local_only: bool = False,
) -> DevPilotReview:
    """Validate supplied facts and budgets for exactly one dev plan.

    OBSERVED is an operator assertion, not a provider attestation. This function
    cannot verify its truth, reserve a group, or issue a network capability.
    Missing, unknown and denied gates cannot be interpreted as headroom.
    """
    if (
        type(local_only) is not bool
        or type(snapshot) is not DevPilotEvidence
        or type(plan) is not PilotGroupPlan
        or type(authority) is not AuthorityEvidence
        or type(policy) is not AuthorityPolicy
        or type(snapshot.account_id) is not str
        or not fullmatch(r"[0-9a-f]{32}", snapshot.account_id)
        or snapshot.account_id == "0" * 32
        or snapshot.bucket != DEV_BUCKET
        or snapshot.jurisdiction != DEV_JURISDICTION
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
    credential_status = _credential_window_status(snapshot, now_ms)
    # Only the isolated SQLite path may declare the two cloud-only gates
    # inapplicable. The existing distributed review never treats them as
    # observed or skips them.
    local_gates = {LiveGate.AUTHORITY_HEADROOM, LiveGate.DOWNSTREAM_HEADROOM}
    estimated_gates = {LiveGate.ACCOUNT_HEADROOM, LiveGate.METERING}
    blockers = tuple(
        gate
        for gate in LiveGate
        if seen.get(gate)
        not in (
            {EvidenceState.LOCAL_ONLY}
            if local_only and gate in local_gates
            else {EvidenceState.OBSERVED, EvidenceState.OPERATOR_ESTIMATE}
            if local_only and gate in estimated_gates
            else {EvidenceState.OBSERVED}
        )
        or (
            gate is LiveGate.SCOPED_CREDENTIAL
            and credential_status is not CredentialWindowStatus.VALID
        )
    )
    if blockers:
        return DevPilotReview(blockers, None, credential_status)
    budget = review_grouped_pilot(plan, rows, authority, policy, now_ms=now_ms)
    return DevPilotReview((), budget, credential_status)
