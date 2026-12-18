"""One-shot grouped synthetic R2 acceptance, with no live dispatch or refund."""

import asyncio
import os
from dataclasses import dataclass
from threading import Lock
from time import monotonic

import httpx

from .config import StorageSettings
from .domain import Disabled
from .loopback_wire import LoopbackWireTransport
from .offline_pilot_group import (
    STEP_COUNT,
    GroupSnapshot,
    GroupState,
    OfflinePilotGroupLedger,
    PilotGroupPlan,
)
from .pilot_authority_budget import (
    AuthorityBudgetReview,
    AuthorityEvidence,
    review_authority_budget,
)
from .pilot_budget_plan import review_pilot_budget
from .pilot_preflight import BudgetEvidence
from .pilot_r2_wire import (
    PilotObservation,
    exchange_fixture_step,
    prepare_fixture_step,
    require_fixture,
    require_transport,
)
from .providers.sdk import R2Connection
from .quota import Metric, Window
from .quota_credits import BlockAdmission
from .quota_store import STOP_COST, Transactions
from .remote_admission import AuthorityPolicy
from .wire_exchange import MAX_TIMEOUT_SECONDS


def review_grouped_pilot(
    plan: PilotGroupPlan,
    rows: tuple[BudgetEvidence, ...],
    evidence: AuthorityEvidence,
    policy: AuthorityPolicy,
    *,
    now_ms: int,
) -> AuthorityBudgetReview:
    """Recompute all costs, including group overhead and independent emergency."""
    if type(plan) is not PilotGroupPlan or plan.target_binding is None:
        raise Disabled("Wire-bound group required")
    base = review_pilot_budget(
        StorageSettings(provider="r2"),
        rows,
        object_bytes=plan.size,
        observed_at_ms=evidence.observed_at_ms,
        valid_until_ms=evidence.valid_until_ms,
        now_ms=now_ms,
    )
    old = review_authority_budget(base, evidence, policy, rows, now_ms=now_ms)
    requests = plan.requests()
    a = policy.admission
    # Keep ordinary scenario allowance and ADD the group operations. No
    # favorable assumption about shared admission or release on failure.
    calls = old.ordinary_calls + 2 + 14 + STEP_COUNT * 4
    reads = sum(r.cost.downstream.firestore_reads for r in requests) * a.read_multiplier
    writes = sum(r.cost.downstream.firestore_writes for r in requests) * a.write_multiplier
    if (
        evidence.ordinary_calls + calls > policy.call_stop - policy.emergency_calls
        or evidence.ordinary_reads + reads > a.read_stop - a.emergency_reads
        or evidence.ordinary_writes + writes > a.write_stop - a.emergency_writes
    ):
        raise Disabled("Independent authority cannot cover the group")
    for row in rows:
        total = sum(r.cost.amounts()[row.metric] for r in requests)
        if (row.metric, row.window) == (Metric.FIRESTORE_READS, Window.DAILY):
            total = reads + STOP_COST.reads * a.read_multiplier
        if (row.metric, row.window) == (Metric.FIRESTORE_WRITES, Window.DAILY):
            total = writes + STOP_COST.writes * a.write_multiplier
        if row.already_charged + total > row.hard_stop:
            raise Disabled("Complete grouped quota does not fit hard stop")
    return AuthorityBudgetReview(
        calls, reads, writes, old.emergency_calls, old.emergency_reads, old.emergency_writes
    )


@dataclass(frozen=True, slots=True)
class PilotResult:
    observations: tuple[PilotObservation, ...]
    group: GroupSnapshot
    closure_proven: bool = False
    provider_io_enabled: bool = False
    activation_permitted: bool = False


class SyntheticR2Pilot:
    """Only synthetic credentials and isolated transports; never a production grant."""

    def __init__(
        self,
        transactions: Transactions,
        admission: BlockAdmission,
        connection: R2Connection,
        plan: PilotGroupPlan,
        data: bytes,
        transports: tuple[httpx.MockTransport | LoopbackWireTransport, ...],
    ) -> None:
        require_fixture(connection, plan, data)
        if (
            type(transports) is not tuple
            or len(transports) != STEP_COUNT
            or len({id(t) for t in transports}) != STEP_COUNT
        ):
            raise Disabled("Exactly six distinct one-shot transports required")
        for transport in transports:
            require_transport(transport)
        self._group = OfflinePilotGroupLedger(transactions, admission, fixture_proof_key=bytes(32))
        self._admission = admission
        self._connection = connection
        self._plan = plan
        self._data = data
        self._transports = transports
        self._lock = Lock()
        self._used = False
        self._pid = os.getpid()

    def run(
        self,
        rows: tuple[BudgetEvidence, ...],
        evidence: AuthorityEvidence,
        policy: AuthorityPolicy,
        *,
        now_ms: int,
    ) -> PilotResult:
        with self._lock:
            if self._used or os.getpid() != self._pid:
                raise Disabled("Synthetic pilot already consumed or belongs to another process")
            self._used = True
        # Never run a nested event loop after a reservation is made.
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            pass
        else:
            raise Disabled("Synthetic pilot requires a synchronous caller")
        started = monotonic()
        review_grouped_pilot(self._plan, rows, evidence, policy, now_ms=now_ms)
        deadline = started + (evidence.valid_until_ms - now_ms) / 1000
        steps = tuple(
            prepare_fixture_step(self._connection, self._plan, self._data, index)
            for index in range(STEP_COUNT)
        )
        if monotonic() >= deadline:
            raise Disabled("Pilot evidence expired before reservation")
        period = policy.admission.period
        self._admission.require_active(period)
        # If reservation reply is lost do not guess that it committed, retry
        # or quarantine a group another runner may own. Charge remains held.
        record = self._group.reserve(self._plan, fresh_only=True)
        observations = []
        try:
            if (
                record.generation != policy.generation
                or record.daily_id != period.identity
                or record.binding != self._plan.binding
                or not evidence.observed_at_ms <= record.last_event_ms < evidence.valid_until_ms
            ):
                raise Disabled("Group authority epoch differs")
            for step, transport in zip(steps, self._transports, strict=True):
                if monotonic() >= deadline:
                    raise Disabled("Pilot evidence expired")
                self._admission.require_active(period)
                claim_start = monotonic()
                claim = self._group.claim(self._plan, step.index)
                if not evidence.observed_at_ms <= claim.last_event_ms < evidence.valid_until_ms:
                    raise Disabled("Group server time outside reviewed evidence")
                refresh_start = monotonic()
                remaining, refreshed_period = self._group.refresh_claim(self._plan, claim)
                if refreshed_period != period:
                    raise Disabled("Group authority period differs")
                self._admission.require_active(period)
                step_deadline = min(
                    deadline,
                    claim_start + (claim.claimed_until_ms - claim.last_event_ms) / 1000,
                    refresh_start + remaining / 1000,
                )
                timeout = min(MAX_TIMEOUT_SECONDS, step_deadline - monotonic())
                if timeout <= 0:
                    raise Disabled("Pilot claim expired before exchange")
                observation = asyncio.run(exchange_fixture_step(step, transport, timeout))
                if monotonic() >= step_deadline:
                    raise Disabled("Pilot response arrived after claim")
                self._admission.require_active(period)
                record = self._group.finish(self._plan, step.index, confirmed=True)
                expected = (
                    GroupState.AWAITING_PROOF if step.index == STEP_COUNT - 1 else GroupState.READY
                )
                if (
                    record.state != expected
                    or record.next_step != step.index + 1
                    or not evidence.observed_at_ms <= record.last_event_ms < evidence.valid_until_ms
                ):
                    raise Disabled("Group step did not advance")
                observations.append(observation)
            return PilotResult(tuple(observations), record)
        except Exception:
            # If control is stopped or unavailable, quarantine may itself fail.
            # No automatic resume regardless of the persisted diagnostic state.
            try:
                self._group.quarantine(self._plan)
            except Exception:
                pass
            raise Disabled("Synthetic pilot stopped; full reservation retained") from None
