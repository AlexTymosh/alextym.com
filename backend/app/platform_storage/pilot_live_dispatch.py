"""PFS07C4: one-shot dev wire and reviewed durable-claim rehearsal.

The generic real socket candidate remains code-disabled. The approved local
microtest has a separate scoped, single-use dispatch path. Only exact MockTransport
instances can run the rehearsal; no fixture grants a provider permit. No
host route, automatic credential lookup, cleanup, refund or restart exists.
"""

import asyncio
import logging
import os
from collections.abc import Callable
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock
from time import monotonic, time_ns

import httpx

from .domain import Disabled
from .offline_pilot_group import (
    STEP_COUNT,
    GroupSnapshot,
    GroupState,
    OfflinePilotGroupLedger,
    PilotGroupPlan,
    ReviewedGroupBudget,
)
from .pilot_authority_budget import AuthorityEvidence
from .pilot_budget_plan import FREE_CEILINGS
from .pilot_live_preflight import (
    DEV_BUCKET,
    DEV_JURISDICTION,
    DEV_SCOPE,
    DevPilotEvidence,
    EvidenceState,
    LiveGate,
)
from .pilot_live_r2 import DEV_DATA, DevR2WirePolicy, require_dev_review
from .pilot_preflight import BudgetEvidence
from .pilot_r2_wire import (
    METHODS,
    PilotObservation,
    PreparedStep,
    _exchange_step,
    _prepare_signed_step,
    _step_bounds,
    _step_url,
    target_binding,
)
from .providers.sdk import R2Connection
from .quota import MAX_COUNTER, VerifiedPeriod
from .quota_credits import BlockAdmission
from .quota_store import StopConfirmation, TransactionalQuotaLedger, Transactions
from .remote_admission import AuthorityPolicy
from .wire_exchange import MAX_HEADER_BYTES, MAX_TIMEOUT_SECONDS, _header_bytes

# A code review and separately approved real authority are required to change
# this gate. No environment variable or caller "enabled" switch can open it.
_LIVE_DEV_SOCKET_RELEASED = False
# PFS07C5B was consumed and its temporary credential revoked. The historical
# one-shot path remains testable with intercepted transports only.
_LOCAL_MICROTEST_RELEASED = False


def require_microtest_release() -> None:
    if not _LOCAL_MICROTEST_RELEASED:
        raise Disabled("Local microtest release is not approved")


class _MicrotestPermit:
    """Process/target/sequence bound; constructed after local review and claim."""

    def __init__(self, plan: PilotGroupPlan) -> None:
        self.binding = plan.binding
        self.pid = os.getpid()
        self.next_index = 0

    def consume(self, plan: PilotGroupPlan, step: PreparedStep) -> None:
        require_microtest_release()
        if (
            self.pid != os.getpid()
            or self.binding != plan.binding
            or self.next_index >= STEP_COUNT
            or self.next_index != step.index
        ):
            raise Disabled("Microtest permit cannot be reused")
        self.next_index += 1


def require_local_socket_release() -> None:
    if not _LIVE_DEV_SOCKET_RELEASED:
        raise Disabled("Real dev socket release is not approved")


REHEARSAL_CONNECTION = R2Connection("a" * 32, DEV_BUCKET, DEV_JURISDICTION, "b" * 32, "c" * 64)


def _wall_ms() -> int:
    return time_ns() // 1_000_000


def _validate_step(connection: R2Connection, plan: PilotGroupPlan, step: PreparedStep) -> None:
    if (
        type(connection) is not R2Connection
        or connection.account_id == "0" * 32
        or connection.bucket != DEV_BUCKET
        or connection.jurisdiction != DEV_JURISDICTION
        or type(plan) is not PilotGroupPlan
        or plan.scope != DEV_SCOPE
        or plan.key.variant != "display"
        or plan.size != len(DEV_DATA)
        or plan.digest != sha256(DEV_DATA).hexdigest()
        or plan.target_binding != target_binding(connection)
        or type(step) is not PreparedStep
        or type(step.index) is not int
        or not 0 <= step.index < STEP_COUNT
    ):
        raise Disabled("Dev wire target differs")
    index = step.index
    url = _step_url(connection, plan, index)
    headers = httpx.Headers(step.headers)
    response_bound, transfer = _step_bounds(plan, index)
    if (
        step.method != METHODS[index]
        or step.url != url
        or step.key != plan.key
        or step.digest != plan.digest
        or step.size != plan.size
        or step.bucket != DEV_BUCKET
        or step.body != (DEV_DATA if index == 0 else b"")
        or headers.get("host") != connection.endpoint.removeprefix("https://")
        or headers.get("content-length") != str(len(step.body))
        or headers.get("accept-encoding") != "identity"
        or headers.get("connection") != "close"
        or headers.get("x-amz-content-sha256") != sha256(step.body).hexdigest()
        or (
            index == 0
            and (
                headers.get("if-none-match") != "*"
                or headers.get("content-type") != "image/webp"
                or headers.get("x-amz-storage-class") != "STANDARD"
                or headers.get("x-amz-meta-sha256") != plan.digest
                or headers.get("x-amz-meta-write-id") != plan.key.attempt_id.hex
            )
        )
        or not headers.get("authorization", "").startswith(
            "AWS4-HMAC-SHA256 Credential=" + connection.access_key_id + "/"
        )
        or not headers.get("x-amz-date")
        or step.response_bound != response_bound
        or step.transfer_bound != transfer
        or step.request_bytes + MAX_HEADER_BYTES + 32 + step.response_bound > transfer
        or step.request_bytes
        != len(step.method) + len(url) + 32 + _header_bytes(list(step.headers)) + len(step.body)
    ):
        raise Disabled("Dev wire envelope differs")


async def _exchange_dev_step(
    connection: R2Connection,
    plan: PilotGroupPlan,
    step: PreparedStep,
    deadline: float,
    *,
    fixture: httpx.MockTransport | None,
    microtest_permit: _MicrotestPermit | None = None,
) -> PilotObservation:
    """Internal one-attempt transport candidate, never a public send capability."""
    if fixture is None and not _LIVE_DEV_SOCKET_RELEASED:
        if type(microtest_permit) is not _MicrotestPermit:
            raise Disabled("Real dev socket release is not approved")
    elif microtest_permit is not None:
        raise Disabled("Microtest permit cannot be used with another transport")
    if fixture is not None and (
        type(fixture) is not httpx.MockTransport or connection != REHEARSAL_CONNECTION
    ):
        raise Disabled("Exact isolated mock connection and transport required")
    if not 0 < deadline - monotonic() <= MAX_TIMEOUT_SECONDS:
        raise Disabled("Dev claim expired")
    _validate_step(connection, plan, step)
    if microtest_permit is not None:
        microtest_permit.consume(plan, step)
    transport = fixture
    if transport is None:
        # No arbitrary URL, proxy, CA override, retry, redirect or pool reuse.
        policy = DevR2WirePolicy(connection.endpoint, DEV_BUCKET)
        transport = httpx.AsyncHTTPTransport(**policy.transport_options)
    timeout = deadline - monotonic()
    if timeout <= 0:
        await transport.aclose()
        raise Disabled("Dev claim expired before opening exchange")
    return await _exchange_step(step, transport, timeout)


class DevPilotInterrupted(Disabled):
    """Sanitized failure; a stop acknowledgement is not proof of quiescence."""

    def __init__(self, stop: StopConfirmation):
        super().__init__("Dev pilot stopped; all reservations retained")
        self.stop_confirmation = stop


@dataclass(frozen=True, slots=True)
class DevRehearsalResult:
    observations: tuple[PilotObservation, ...]
    group: GroupSnapshot
    stop_confirmation: StopConfirmation
    closure_proven: bool = False
    provider_io_enabled: bool = False
    activation_permitted: bool = False
    used_live_socket_path: bool = False


class DevPilotExecution:
    """Durable-claim rehearsal with the exact dev target and real signer.

    The generic repository/admission ports are still acceptance ports.
    The historical local microtest path is now closed to real sockets.
    """

    def __init__(
        self,
        transactions: Transactions,
        admission: BlockAdmission,
        connection: R2Connection,
        plan: PilotGroupPlan,
    ) -> None:
        self._transactions = transactions
        self._group = OfflinePilotGroupLedger(transactions, admission, fixture_proof_key=bytes(32))
        self._control = TransactionalQuotaLedger(transactions, admission)
        self._admission = admission
        self._connection = connection
        self._plan = plan
        self._lock = Lock()
        self._used = False
        self._pid = os.getpid()

    def run_live(self) -> None:
        """Intentionally unmounted until actual authority and live approval exist."""
        raise Disabled("Real dev authority and dispatch release are not approved")

    def rehearse(
        self,
        snapshot: DevPilotEvidence,
        rows: tuple[BudgetEvidence, ...],
        authority: AuthorityEvidence,
        policy: AuthorityPolicy,
        billing: VerifiedPeriod,
        transports: tuple[httpx.MockTransport, ...],
        *,
        clock_ms: Callable[[], int] = _wall_ms,
    ) -> DevRehearsalResult:
        if (
            self._connection != REHEARSAL_CONNECTION
            or type(transports) is not tuple
            or len(transports) != STEP_COUNT
            or any(type(transport) is not httpx.MockTransport for transport in transports)
            or len({id(transport) for transport in transports}) != STEP_COUNT
        ):
            raise Disabled("Exactly six distinct isolated mock transports required")
        return self._execute(
            snapshot, rows, authority, policy, billing, transports, clock_ms=clock_ms
        )

    def _run_local_reviewed(
        self,
        snapshot: DevPilotEvidence,
        rows: tuple[BudgetEvidence, ...],
        authority: AuthorityEvidence,
        policy: AuthorityPolicy,
        billing: VerifiedPeriod,
        *,
        microtest: bool = False,
    ) -> DevRehearsalResult:
        """Private socket candidate; the local entry must burn its journal first."""
        self._require_local_context(snapshot, rows, policy, billing, microtest=microtest)
        return self._execute(
            snapshot,
            rows,
            authority,
            policy,
            billing,
            (None,) * STEP_COUNT,
            clock_ms=_wall_ms,
            local_only=True,
            microtest=microtest,
        )

    def _require_local_context(
        self,
        snapshot: DevPilotEvidence,
        rows: tuple[BudgetEvidence, ...],
        policy: AuthorityPolicy,
        billing: VerifiedPeriod,
        *,
        microtest: bool,
    ) -> None:
        from .pilot_local_authority import _LocalPilotTransactions
        from .quota_admission import SQLiteTransactionAdmission

        if microtest:
            require_microtest_release()
            if {
                check.gate
                for check in snapshot.checks
                if check.state is EvidenceState.OPERATOR_ESTIMATE
            } != {LiveGate.ACCOUNT_HEADROOM, LiveGate.METERING}:
                raise Disabled("Explicit microtest estimates required")
        else:
            require_local_socket_release()
        if (
            type(self._transactions) is not _LocalPilotTransactions
            or type(self._admission) is not SQLiteTransactionAdmission
            or self._transactions._spec.plan != self._plan
            or self._transactions._spec.policy != policy
            or self._transactions._spec.budget.rows != rows
            or self._transactions._spec.budget.billing != billing
        ):
            raise Disabled("Live candidate requires the exact local transaction ports")
        if self._connection.account_id == REHEARSAL_CONNECTION.account_id:
            raise Disabled("Real dev credential cannot be the rehearsal credential")
        # Called only by the dedicated single-process command; suppress all
        # Python library logging to avoid emitting signed URLs or headers.
        if logging.root.manager.disable < logging.CRITICAL:
            raise Disabled("Live dev process logging must be disabled")
        if microtest:
            from .pilot_local_headroom import LOCAL_CAPS

            if any(
                row.verified_allowance != FREE_CEILINGS[row.metric]
                or row.other_work_upper_bound < FREE_CEILINGS[row.metric] // 2
                or row.internal_allocation > LOCAL_CAPS[row.metric]
                or row.already_charged != 0
                for row in rows
                if row.metric in LOCAL_CAPS
            ):
                raise Disabled("Microtest reserve or allocation differs")

    def _execute(
        self,
        snapshot: DevPilotEvidence,
        rows: tuple[BudgetEvidence, ...],
        authority: AuthorityEvidence,
        policy: AuthorityPolicy,
        billing: VerifiedPeriod,
        transports: tuple[httpx.MockTransport | None, ...],
        *,
        clock_ms: Callable[[], int],
        local_only: bool = False,
        microtest: bool = False,
    ) -> DevRehearsalResult:
        if microtest and not local_only:
            raise Disabled("Microtest is local only")
        if local_only:
            self._require_local_context(snapshot, rows, policy, billing, microtest=microtest)
            if transports != (None,) * STEP_COUNT:
                raise Disabled("Real transport injection is forbidden")
        elif (
            len(transports) != STEP_COUNT
            or any(type(t) is not httpx.MockTransport for t in transports)
            or self._connection != REHEARSAL_CONNECTION
        ):
            raise Disabled("Only the isolated mock path is permitted")
        if os.getpid() != self._pid:
            raise Disabled("Dev execution belongs to another process")
        with self._lock:
            if self._used:
                raise Disabled("Dev rehearsal already consumed")
            self._used = True
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise Disabled("Use a synchronous dev rehearsal")
        started = monotonic()
        now = clock_ms()
        require_dev_review(
            self._connection,
            snapshot,
            self._plan,
            rows,
            authority,
            policy,
            now_ms=now,
            local_only=local_only,
        )
        period = policy.admission.period
        budget = ReviewedGroupBudget(
            self._plan.binding,
            policy.generation,
            billing,
            period,
            snapshot.observed_at_ms,
            snapshot.valid_until_ms,
            rows,
        )
        deadline = started + (snapshot.valid_until_ms - now) / 1000
        last = now

        def check_time() -> None:
            nonlocal last
            current = clock_ms()
            if (
                type(current) is not int
                or not 0 <= last <= current <= MAX_COUNTER
                or current >= snapshot.valid_until_ms
                or monotonic() >= deadline
            ):
                raise Disabled("Dev evidence expired or clock reversed")
            last = current

        def require_record(record: GroupSnapshot, state: GroupState, cursor: int) -> None:
            if (
                record.binding != self._plan.binding
                or record.generation != policy.generation
                or record.billing_id != billing.identity
                or record.daily_id != period.identity
                or record.state != state
                or record.next_step != cursor
                or not snapshot.observed_at_ms <= record.last_event_ms < record.expires_at_ms
                or record.expires_at_ms > snapshot.valid_until_ms
            ):
                raise Disabled("Dev group state or epoch differs")

        check_time()
        self._admission.require_active(period)
        check_time()
        reserved = False
        observations = []
        try:
            # Reservation reply may be lost. Do not quarantine/reuse a group
            # until its reservation is known to belong to this execution.
            record = self._group.reserve(self._plan, fresh_only=True, reviewed_budget=budget)
            reserved = True
            require_record(record, GroupState.READY, 0)
            permit = _MicrotestPermit(self._plan) if microtest else None
            for index, transport in enumerate(transports):
                check_time()
                self._admission.require_active(period)
                check_time()
                claim_started = monotonic()
                claim = self._group.claim(self._plan, index)
                require_record(claim, GroupState.CLAIMED, index)
                claim_deadline = (
                    claim_started + (claim.claimed_until_ms - claim.last_event_ms) / 1000
                )
                check_time()
                if monotonic() >= claim_deadline:
                    raise Disabled("Dev claim expired before signing")
                # Never send the offline candidate's stale signatures.
                # Sign only after acquiring the exact durable one-time claim.
                step = _prepare_signed_step(self._connection, self._plan, DEV_DATA, index)
                refresh_started = monotonic()
                remaining, refreshed_period = self._group.refresh_claim(self._plan, claim)
                if refreshed_period != period:
                    raise Disabled("Dev group daily period differs")
                self._admission.require_active(period)
                check_time()
                step_deadline = min(deadline, claim_deadline, refresh_started + remaining / 1000)
                timeout = min(MAX_TIMEOUT_SECONDS, step_deadline - monotonic())
                if timeout <= 0:
                    raise Disabled("Dev claim expired before exchange")
                wire_deadline = min(step_deadline, monotonic() + MAX_TIMEOUT_SECONDS)
                observation = asyncio.run(
                    _exchange_dev_step(
                        self._connection,
                        self._plan,
                        step,
                        wire_deadline,
                        fixture=transport,
                        microtest_permit=permit,
                    )
                )
                check_time()
                if monotonic() >= step_deadline:
                    raise Disabled("Dev response arrived after claim")
                self._admission.require_active(period)
                check_time()
                if monotonic() >= step_deadline:
                    raise Disabled("Dev confirmation expired")
                record = self._group.finish(self._plan, index, confirmed=True)
                require_record(
                    record,
                    GroupState.AWAITING_PROOF if index == STEP_COUNT - 1 else GroupState.READY,
                    index + 1,
                )
                check_time()
                observations.append(observation)
        except (Exception, KeyboardInterrupt):
            if reserved:
                try:
                    self._group.quarantine(self._plan)
                except Exception:
                    pass
            # Independent emergency allowance; one attempt even if the
            # ordinary authority or durable group is unavailable.
            stop = self._control.stop_with_confirmation()
            raise DevPilotInterrupted(stop) from None
        # The reviewed scenario is one-shot even after a successful negative
        # HEAD. Stop the authority, retain all counters, do not seal/refund.
        stop = self._control.stop_with_confirmation()
        if stop is not StopConfirmation.BOTH_ACKNOWLEDGED:
            raise DevPilotInterrupted(stop)
        return DevRehearsalResult(
            tuple(observations), record, stop, used_live_socket_path=local_only
        )
