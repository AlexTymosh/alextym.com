"""Atomic, non-dispatchable reservation of the complete six-step pilot.

The group is not an ordinary Reservation and cannot feed any SDK fence.
It precharges all steps, cleanup and its own lifecycle overhead. No
counter is reduced, even after authenticated synthetic closure.
"""

from dataclasses import dataclass, replace
from enum import StrEnum
from hashlib import sha256
from hmac import compare_digest, digest as hmac_digest
import json
from re import fullmatch
from uuid import UUID

from .domain import Conflict, Disabled, Invalid, NotFound, ObjectKey
from .pilot_budget_plan import pilot_steps
from .pilot_preflight import BudgetEvidence
from .quota import (
    GLOBAL,
    INTERNAL_CEILINGS,
    MAX_COUNTER,
    MAX_PERMIT_MS,
    AdmissionRequest,
    BudgetKey,
    BudgetLimit,
    RequestScope,
    VerifiedPeriod,
    _counter,
    _uuid4,
    plan_charges,
)
from .quota_store import (
    RESERVE_COST,
    STOP_COST,
    Control,
    Transaction,
    TransactionAdmission,
    TransactionCost,
    TransactionalQuotaLedger,
    Transactions,
    decode_scope,
    encode_scope,
    scope_path,
)

GROUPS = "platform_storage_offline_pilot_groups"
GROUP_RESERVE_COST = RESERVE_COST
GROUP_TRANSITION_COST = TransactionCost(2, 1)
GROUP_REFRESH_COST = TransactionCost(2, 0)
GROUP_LIFETIME_MS = 60_000
STEP_COUNT = 6
# Charge all normal transitions, one closure, one quarantine and emergency
# stop in addition to the earlier per-step proposal; no hidden new budget.
GROUP_OVERHEAD_READS = GROUP_RESERVE_COST.reads + 14 * GROUP_TRANSITION_COST.reads + STOP_COST.reads
GROUP_OVERHEAD_WRITES = (
    GROUP_RESERVE_COST.writes + 14 * GROUP_TRANSITION_COST.writes + STOP_COST.writes
)


def _hash(value: object) -> str:
    return sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def group_path(group_id: UUID) -> str:
    _uuid4(group_id)
    return f"{GROUPS}/{group_id.hex}"


@dataclass(frozen=True, slots=True)
class PilotGroupPlan:
    group_id: UUID
    namespace: UUID
    scope: RequestScope
    key: ObjectKey
    size: int
    digest: str
    target_binding: str | None = None

    def __post_init__(self) -> None:
        _uuid4(self.group_id)
        _uuid4(self.namespace)
        if (
            not isinstance(self.scope, RequestScope)
            or not isinstance(self.key, ObjectKey)
            or self.key.purpose != self.scope.purpose
            or not isinstance(self.digest, str)
            or not fullmatch(r"[0-9a-f]{64}", self.digest)
            or (
                self.target_binding is not None
                and (
                    not isinstance(self.target_binding, str)
                    or not fullmatch(r"[0-9a-f]{64}", self.target_binding)
                )
            )
        ):
            raise Invalid("Invalid offline pilot binding")
        pilot_steps(self.size)  # validated fixed bounded schedule

    def requests(self) -> tuple[AdmissionRequest, ...]:
        # The IDs are accounting-only: no ordinary reservation is written.
        steps = pilot_steps(self.size)
        result = []
        for i, step in enumerate(steps):
            cost = step.cost
            if i == 0:
                downstream = cost.downstream
                cost = replace(
                    cost,
                    downstream=replace(
                        downstream,
                        firestore_reads=(
                            downstream.firestore_reads
                            + GROUP_OVERHEAD_READS
                            + (STEP_COUNT * GROUP_REFRESH_COST.reads if self.target_binding else 0)
                        ),
                        firestore_writes=downstream.firestore_writes + GROUP_OVERHEAD_WRITES,
                    ),
                )
            result.append(
                AdmissionRequest(
                    self.group_id,
                    self.scope,
                    cost,
                    _hash(["offline-group-step-v1", self.group_id.hex, i, step.name]),
                )
            )
        return tuple(result)

    @property
    def binding(self) -> str:
        values = [
            "offline-group-v1",
            self.group_id.hex,
            self.namespace.hex,
            self.scope.project_id,
            self.scope.user_id,
            self.scope.purpose.value,
            self.key.value,
            self.size,
            self.digest,
            [
                [
                    r.cost.operation.value,
                    r.cost.object_bytes,
                    r.cost.maintenance,
                    sorted((metric.value, amount) for metric, amount in r.cost.amounts().items()),
                ]
                for r in self.requests()
            ],
        ]
        if self.target_binding is not None:
            values.extend(("wire-bound-v1", self.target_binding))
        return _hash(values)


@dataclass(frozen=True, slots=True)
class ReviewedGroupBudget:
    """Bind the reviewed global counters and exact periods to atomic admission.

    These values are supplied evidence, not provider observations. They must
    match the durable control and global scope before ANY counter is written.
    """

    plan_binding: str
    generation: int
    billing: VerifiedPeriod
    daily: VerifiedPeriod
    observed_at_ms: int
    valid_until_ms: int
    rows: tuple[BudgetEvidence, ...]

    def __post_init__(self) -> None:
        if (
            type(self.plan_binding) is not str
            or not fullmatch(r"[0-9a-f]{64}", self.plan_binding)
            or type(self.billing) is not VerifiedPeriod
            or type(self.daily) is not VerifiedPeriod
            or type(self.rows) is not tuple
            or len(self.rows) != len(INTERNAL_CEILINGS)
        ):
            raise Invalid("Invalid reviewed group budget")
        _counter(self.generation, positive=True)
        _counter(self.observed_at_ms)
        _counter(self.valid_until_ms)
        if not (
            max(self.billing.starts_ms, self.daily.starts_ms)
            <= self.observed_at_ms
            < self.valid_until_ms
            <= min(self.billing.ends_ms, self.daily.ends_ms, self.observed_at_ms + 60_000)
        ):
            raise Invalid("Reviewed group periods or window differ")
        keys = set()
        for row in self.rows:
            if type(row) is not BudgetEvidence:
                raise Invalid("Invalid reviewed budget row")
            row.validate()
            keys.add((row.metric, row.window))
        if keys != set(INTERNAL_CEILINGS):
            raise Invalid("Incomplete reviewed budget rows")

    def require_control(self, plan: PilotGroupPlan, control: Control, now: int) -> None:
        if (
            plan.target_binding is None
            or plan.binding != self.plan_binding
            or control.generation != self.generation
            or control.billing != self.billing
            or control.daily != self.daily
            or not self.observed_at_ms <= now < self.valid_until_ms <= control.verified_until_ms
        ):
            raise Disabled("Reviewed group control differs")

    def require_global(
        self, limits: dict[BudgetKey, BudgetLimit], used: dict[BudgetKey, int]
    ) -> None:
        # Do not allow even one counter or limit to drift between review and
        # reservation. Do not overwrite usage or silently reset it to evidence.
        for row in self.rows:
            key = BudgetKey(GLOBAL, row.metric, row.window)
            if (
                key not in limits
                or limits[key].internal != row.internal_allocation
                or used.get(key) != row.already_charged
            ):
                raise Disabled("Reviewed global budget differs from durable state")


class GroupState(StrEnum):
    READY = "ready"
    CLAIMED = "claimed"
    AWAITING_PROOF = "awaiting_proof"
    QUARANTINED = "quarantined"
    CLOSED = "closed"


@dataclass(frozen=True, slots=True)
class GroupSnapshot:
    """Diagnostic snapshot only; no provider permit and no refundable credit."""

    binding: str
    generation: int
    billing_id: str
    daily_id: str
    expires_at_ms: int
    next_step: int
    state: GroupState
    claimed_until_ms: int
    last_event_ms: int
    proof_digest: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.binding, str) or not fullmatch(r"[0-9a-f]{64}", self.binding):
            raise Invalid("Invalid group binding")
        for n in (self.generation, self.expires_at_ms, self.claimed_until_ms, self.last_event_ms):
            _counter(n)
        if (
            self.generation < 1
            or self.expires_at_ms < 1
            or not isinstance(self.billing_id, str)
            or not isinstance(self.daily_id, str)
            or not self.billing_id
            or not self.daily_id
            or type(self.next_step) is not int
            or not 0 <= self.next_step <= STEP_COUNT
            or not isinstance(self.state, GroupState)
        ):
            raise Invalid("Invalid group state")
        if self.state in (GroupState.READY, GroupState.CLAIMED) and self.next_step >= STEP_COUNT:
            raise Invalid("Invalid group cursor")
        if (
            self.state in (GroupState.AWAITING_PROOF, GroupState.CLOSED)
            and self.next_step != STEP_COUNT
        ):
            raise Invalid("Incomplete group closure")
        if self.state == GroupState.CLAIMED:
            if not self.last_event_ms < self.claimed_until_ms <= self.expires_at_ms:
                raise Invalid("Invalid group claim deadline")
        elif self.claimed_until_ms != 0:
            raise Invalid("Unexpected group claim deadline")
        if self.state == GroupState.CLOSED:
            if not isinstance(self.proof_digest, str) or not fullmatch(
                r"[0-9a-f]{64}", self.proof_digest
            ):
                raise Invalid("Invalid group closure digest")
        elif self.proof_digest is not None:
            raise Invalid("Unexpected group closure digest")


def _encode(record: GroupSnapshot) -> dict:
    return {
        "schema": 1,
        "binding": record.binding,
        "generation": record.generation,
        "billing": record.billing_id,
        "daily": record.daily_id,
        "expires": record.expires_at_ms,
        "next": record.next_step,
        "state": record.state.value,
        "claimed_until": record.claimed_until_ms,
        "last_event": record.last_event_ms,
        "proof_digest": record.proof_digest,
    }


def _decode(data: dict) -> GroupSnapshot:
    if (
        set(data)
        != {
            "schema",
            "binding",
            "generation",
            "billing",
            "daily",
            "expires",
            "next",
            "state",
            "claimed_until",
            "last_event",
            "proof_digest",
        }
        or type(data["schema"]) is not int
        or data["schema"] != 1
    ):
        raise Invalid("Invalid group document")
    try:
        return GroupSnapshot(
            data["binding"],
            data["generation"],
            data["billing"],
            data["daily"],
            data["expires"],
            data["next"],
            GroupState(data["state"]),
            data["claimed_until"],
            data["last_event"],
            data["proof_digest"],
        )
    except (ValueError, TypeError):
        raise Invalid("Invalid group state") from None


@dataclass(frozen=True, slots=True)
class OfflineAbsenceProof:
    """A bounded test-authority attestation, not a real provider observation.

    The trusted fixture issuer asserts exclusive writer quiescence and exact
    absence after the maintenance steps. HMAC authenticates the statement,
    not its truth. No production issuer or real credentials are supported.
    """

    writer_barrier: UUID
    observed_at_ms: int
    mac: bytes

    def __post_init__(self) -> None:
        _uuid4(self.writer_barrier)
        _counter(self.observed_at_ms)
        if type(self.mac) is not bytes or len(self.mac) != 32:
            raise Invalid("Invalid offline proof MAC")


def closure_message(
    plan: PilotGroupPlan, record: GroupSnapshot, proof: OfflineAbsenceProof
) -> bytes:
    return json.dumps(
        [
            "offline-only-absence-v1",
            plan.binding,
            record.generation,
            record.billing_id,
            record.daily_id,
            record.expires_at_ms,
            record.last_event_ms,
            record.next_step,
            proof.writer_barrier.hex,
            proof.observed_at_ms,
            "exclusive-writers-quiescent",
            "exact-object-absent",
        ],
        separators=(",", ":"),
    ).encode()


class OfflinePilotGroupLedger:
    """All actions are durable diagnostic operations, never media dispatch.

    The authority must separately budget each transaction, with no assumption
    that a group hold overrides stop, authority exhaustion or expiry.
    """

    def __init__(
        self,
        transactions: Transactions,
        admission: TransactionAdmission,
        *,
        fixture_proof_key: bytes,
    ) -> None:
        if type(fixture_proof_key) is not bytes or len(fixture_proof_key) != 32:
            raise Invalid("Explicit 32-byte offline proof key required")
        self._ledger = TransactionalQuotaLedger(transactions, admission)
        self._key = fixture_proof_key

    @staticmethod
    def _load(tx: Transaction, plan: PilotGroupPlan, control: Control) -> GroupSnapshot:
        doc = tx.read(group_path(plan.group_id))
        if doc is None:
            raise NotFound("Offline group not found")
        record = _decode(doc.data)
        if record.binding != plan.binding:
            raise Conflict("Offline group binding conflict")
        if (record.generation, record.billing_id, record.daily_id) != (
            control.generation,
            control.billing.identity,
            control.daily.identity,
        ):
            raise Disabled("Offline group epoch changed")
        return record

    @staticmethod
    def _live(record: GroupSnapshot, now: int) -> None:
        if not record.last_event_ms <= now < record.expires_at_ms:
            raise Disabled("Offline group expired or time reversed")

    def reserve(
        self,
        plan: PilotGroupPlan,
        *,
        fresh_only: bool = False,
        reviewed_budget: ReviewedGroupBudget | None = None,
    ) -> GroupSnapshot:
        if (
            type(plan) is not PilotGroupPlan
            or type(fresh_only) is not bool
            or (
                reviewed_budget is not None
                and (type(reviewed_budget) is not ReviewedGroupBudget or not fresh_only)
            )
        ):
            raise Invalid("Offline group plan required")

        def transaction(tx: Transaction) -> GroupSnapshot:
            control, now = self._ledger._control(tx)
            if reviewed_budget is not None:
                reviewed_budget.require_control(plan, control, now)
            path = group_path(plan.group_id)
            existing = tx.read(path)
            if existing is not None:
                if fresh_only:
                    raise Conflict("Offline pilot group already exists; no automatic resume")
                record = _decode(existing.data)
                if record.binding != plan.binding:
                    raise Conflict("Offline group binding conflict")
                if (record.generation, record.billing_id, record.daily_id) != (
                    control.generation,
                    control.billing.identity,
                    control.daily.identity,
                ):
                    raise Disabled("Offline group epoch changed")
                # Diagnostic recovery only. No extra charge or fresh lease.
                return record
            limits, used = {}, {}
            for scope in plan.scope.scopes():
                snapshot = tx.read(scope_path(scope))
                if snapshot is None:
                    raise Disabled("Offline group quota scope missing")
                rules, counters = decode_scope(snapshot.data, scope, control)
                limits.update(rules)
                used.update(counters)
            if reviewed_budget is not None:
                reviewed_budget.require_global(limits, used)
            # A later step can deny the entire transaction. Nothing is written
            # until all counters fit, including the separately costed cleanup.
            for request in plan.requests():
                for key, amount in plan_charges(request, limits, used):
                    used[key] += amount
            for scope in plan.scope.scopes():
                selected = {key: value for key, value in limits.items() if key.scope == scope}
                tx.write(
                    scope_path(scope),
                    encode_scope(
                        scope,
                        control,
                        selected,
                        {key: used[key] for key in selected},
                    ),
                )
            result = GroupSnapshot(
                plan.binding,
                control.generation,
                control.billing.identity,
                control.daily.identity,
                min(
                    now + GROUP_LIFETIME_MS,
                    control.verified_until_ms,
                    control.billing.ends_ms,
                    control.daily.ends_ms,
                    reviewed_budget.valid_until_ms if reviewed_budget else MAX_COUNTER,
                    MAX_COUNTER,
                ),
                0,
                GroupState.READY,
                0,
                now,
            )
            tx.write(path, _encode(result))
            return result

        return self._ledger._run(GROUP_RESERVE_COST, transaction)

    def claim(self, plan: PilotGroupPlan, step: int) -> GroupSnapshot:
        if type(plan) is not PilotGroupPlan or type(step) is not int or not 0 <= step < STEP_COUNT:
            raise Invalid("Invalid offline group step")

        def transaction(tx: Transaction) -> GroupSnapshot:
            control, now = self._ledger._control(tx)
            record = self._load(tx, plan, control)
            self._live(record, now)
            if record.state != GroupState.READY or record.next_step != step:
                raise Conflict("Offline group step cannot be claimed")
            result = replace(
                record,
                state=GroupState.CLAIMED,
                last_event_ms=now,
                claimed_until_ms=min(record.expires_at_ms, now + MAX_PERMIT_MS),
            )
            tx.write(group_path(plan.group_id), _encode(result))
            return result

        return self._ledger._run(GROUP_TRANSITION_COST, transaction)

    def refresh_claim(
        self, plan: PilotGroupPlan, claim: GroupSnapshot
    ) -> tuple[int, VerifiedPeriod]:
        """Recheck the exact claimed step immediately before synthetic I/O."""
        if (
            type(plan) is not PilotGroupPlan
            or plan.target_binding is None
            or type(claim) is not GroupSnapshot
            or claim.state != GroupState.CLAIMED
        ):
            raise Invalid("Wire-bound claimed group required")

        def transaction(tx: Transaction) -> tuple[int, VerifiedPeriod]:
            control, now = self._ledger._control(tx)
            record = self._load(tx, plan, control)
            self._live(record, now)
            if record != claim:
                raise Conflict("Offline group claim changed")
            remaining = (
                min(
                    record.claimed_until_ms,
                    control.verified_until_ms,
                    control.billing.ends_ms,
                    control.daily.ends_ms,
                )
                - now
            )
            if not 0 < remaining <= MAX_PERMIT_MS:
                raise Disabled("Offline group claim expired")
            return remaining, control.daily

        return self._ledger._run(GROUP_REFRESH_COST, transaction)

    def finish(self, plan: PilotGroupPlan, step: int, *, confirmed: bool) -> GroupSnapshot:
        if (
            type(plan) is not PilotGroupPlan
            or type(step) is not int
            or not 0 <= step < STEP_COUNT
            or type(confirmed) is not bool
        ):
            raise Invalid("Invalid offline result")

        def transaction(tx: Transaction) -> GroupSnapshot:
            control, now = self._ledger._control(tx)
            record = self._load(tx, plan, control)
            if record.state != GroupState.CLAIMED or record.next_step != step:
                raise Conflict("Offline group step is not claimed")
            if now < record.last_event_ms:
                raise Disabled("Offline group time reversed")
            # A late or uncertain result is quarantined, never advanced.
            if not confirmed or now >= record.claimed_until_ms:
                result = replace(
                    record, state=GroupState.QUARANTINED, claimed_until_ms=0, last_event_ms=now
                )
            else:
                cursor = step + 1
                result = replace(
                    record,
                    next_step=cursor,
                    claimed_until_ms=0,
                    last_event_ms=now,
                    state=GroupState.AWAITING_PROOF if cursor == STEP_COUNT else GroupState.READY,
                )
            tx.write(group_path(plan.group_id), _encode(result))
            return result

        return self._ledger._run(GROUP_TRANSITION_COST, transaction)

    def quarantine(self, plan: PilotGroupPlan) -> GroupSnapshot:
        """No further steps after a lost claim/response; never release counters."""
        if type(plan) is not PilotGroupPlan:
            raise Invalid("Offline group plan required")

        def transaction(tx: Transaction) -> GroupSnapshot:
            control, now = self._ledger._control(tx)
            record = self._load(tx, plan, control)
            if record.state == GroupState.CLOSED or now < record.last_event_ms:
                raise Conflict("Offline group cannot be quarantined")
            if record.state == GroupState.QUARANTINED:
                return record
            result = replace(
                record, state=GroupState.QUARANTINED, claimed_until_ms=0, last_event_ms=now
            )
            tx.write(group_path(plan.group_id), _encode(result))
            return result

        return self._ledger._run(GROUP_TRANSITION_COST, transaction)

    def seal(self, plan: PilotGroupPlan, proof: OfflineAbsenceProof) -> GroupSnapshot:
        """Record authenticated fixture closure; retain every charged unit."""
        if (
            type(plan) is not PilotGroupPlan
            or plan.target_binding is not None
            or type(proof) is not OfflineAbsenceProof
        ):
            raise Invalid("Offline absence proof required")

        def transaction(tx: Transaction) -> GroupSnapshot:
            control, now = self._ledger._control(tx)
            record = self._load(tx, plan, control)
            # Retain last_event_ms at the final step for stable replay binding.
            if record.state not in (GroupState.AWAITING_PROOF, GroupState.CLOSED):
                raise Conflict("Offline group is not ready for closure")
            message = closure_message(plan, record, proof)
            expected = hmac_digest(self._key, message, "sha256")
            if not compare_digest(expected, proof.mac):
                raise Disabled("Offline absence proof authentication failed")
            receipt = sha256(message + proof.mac).hexdigest()
            if record.state == GroupState.CLOSED:
                if record.proof_digest != receipt:
                    raise Conflict("Offline group closure proof differs")
                return record
            self._live(record, now)
            if (
                not record.last_event_ms <= proof.observed_at_ms <= now
                or now - proof.observed_at_ms > MAX_PERMIT_MS
            ):
                raise Disabled("Offline absence proof time invalid")
            result = replace(record, state=GroupState.CLOSED, proof_digest=receipt)
            tx.write(group_path(plan.group_id), _encode(result))
            return result

        return self._ledger._run(GROUP_TRANSITION_COST, transaction)
