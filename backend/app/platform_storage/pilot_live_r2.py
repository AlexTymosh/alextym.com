"""PFS07C2: offline real-endpoint envelope and TLS policy review.

Nothing here opens a connection, constructs an HTTP client, obtains a quota
permit, reads credentials from environment, or mounts an application route.
The existing transport fence stays unchanged until PFS07C3.
"""

import ssl
from dataclasses import dataclass
from hashlib import sha256
from re import fullmatch

import certifi
import httpx

from .domain import Disabled
from .offline_pilot_group import STEP_COUNT, PilotGroupPlan
from .pilot_authority_budget import AuthorityEvidence
from .pilot_live_preflight import (
    DEV_BUCKET,
    CredentialWindowStatus,
    DevPilotEvidence,
    review_dev_pilot,
)
from .pilot_preflight import BudgetEvidence
from .pilot_r2_wire import PreparedStep, _prepare_signed_step, target_binding
from .providers.sdk import R2Connection
from .remote_admission import AuthorityPolicy
from .wire_exchange import MAX_TIMEOUT_SECONDS

# Only this known synthetic 2x2 WebP, never actual user media.
DEV_DATA = bytes.fromhex(
    "524946461e000000574542505650384c110000002f014000000750da9a17afff8188e87f0000"
)


@dataclass(frozen=True, slots=True)
class DevR2WirePolicy:
    """Options to be independently reviewed at live transport implementation."""

    endpoint: str
    bucket: str

    def new_tls_context(self) -> ssl.SSLContext:
        # Explicit bundled public roots. Avoid SSL_CERT_FILE/SSL_CERT_DIR,
        # SSLKEYLOGFILE, and system proxy environment overrides.
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.verify_mode = ssl.CERT_REQUIRED
        context.check_hostname = True
        context.load_verify_locations(cafile=certifi.where())
        return context

    @property
    def transport_options(self) -> dict:
        """Return fresh constructor arguments, not an executable transport."""
        return {
            "verify": self.new_tls_context(),
            "trust_env": False,
            "retries": 0,
            "http1": True,
            "http2": False,
            "limits": httpx.Limits(max_connections=1, max_keepalive_connections=0),
        }

    @property
    def client_options(self) -> dict:
        return {
            "trust_env": False,
            "follow_redirects": False,
            "timeout": httpx.Timeout(MAX_TIMEOUT_SECONDS),
        }


@dataclass(frozen=True, slots=True, repr=False)
class DevR2Candidate:
    wire_policy: DevR2WirePolicy
    steps: tuple[PreparedStep, ...]

    @property
    def provider_io_enabled(self) -> bool:
        return False

    @property
    def activation_permitted(self) -> bool:
        return False

    async def send(self, *_args, **_kwargs) -> None:
        """An intentional fail-closed seam, even with a complete proposal."""
        raise Disabled("Live dev R2 dispatch requires separate release approval")


def require_dev_review(
    connection: R2Connection,
    snapshot: DevPilotEvidence,
    plan: PilotGroupPlan,
    rows: tuple[BudgetEvidence, ...],
    authority: AuthorityEvidence,
    policy: AuthorityPolicy,
    *,
    now_ms: int,
    local_only: bool = False,
) -> None:
    """Validate exact dev inputs without signing or granting a permit."""
    if (
        type(connection) is not R2Connection
        or type(snapshot) is not DevPilotEvidence
        or type(plan) is not PilotGroupPlan
        or connection.account_id != snapshot.account_id
        or connection.bucket != DEV_BUCKET
        or connection.bucket != snapshot.bucket
        or connection.jurisdiction != snapshot.jurisdiction
        or not fullmatch(r"[0-9a-f]{32}", connection.access_key_id)
        or not fullmatch(r"[0-9a-f]{64}", connection.secret_access_key)
        or target_binding(connection) != snapshot.target_binding
        or plan.size != len(DEV_DATA)
        or plan.digest != sha256(DEV_DATA).hexdigest()
    ):
        raise Disabled("Dev-only candidate identity or synthetic payload differs")
    review = review_dev_pilot(
        snapshot, plan, rows, authority, policy, now_ms=now_ms, local_only=local_only
    )
    if not review.evidence_consistent:
        if review.credential_window_status is not CredentialWindowStatus.VALID:
            raise Disabled(f"Dev R2 credential window: {review.credential_window_status.value}")
        raise Disabled("Dev R2 provider evidence is incomplete")


def prepare_dev_candidate(
    connection: R2Connection,
    snapshot: DevPilotEvidence,
    plan: PilotGroupPlan,
    rows: tuple[BudgetEvidence, ...],
    authority: AuthorityEvidence,
    policy: AuthorityPolicy,
    *,
    now_ms: int,
) -> DevR2Candidate:
    """Prepare six exact envelopes for review, never a network permit."""
    require_dev_review(connection, snapshot, plan, rows, authority, policy, now_ms=now_ms)
    steps = tuple(
        _prepare_signed_step(connection, plan, DEV_DATA, index) for index in range(STEP_COUNT)
    )
    return DevR2Candidate(DevR2WirePolicy(connection.endpoint, connection.bucket), steps)
