"""PFS07C4B: persistent, single-use local rehearsal authority.

No credential, network, application startup or production construction.
Trust one private local filesystem and operator: copies, restores, malicious
database edits and provisioning another directory are NOT a provider fence.
"""

import json
import os
import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from time import time_ns
from typing import Any, TypeVar

import httpx

from .domain import Disabled, Invalid, StorageError
from .offline_pilot_group import PilotGroupPlan, ReviewedGroupBudget, group_path
from .pilot_authority_budget import AuthorityEvidence
from .pilot_live_dispatch import REHEARSAL_CONNECTION, DevPilotExecution, DevRehearsalResult
from .pilot_live_preflight import DEV_SCOPE, DevPilotEvidence
from .pilot_live_r2 import DEV_DATA, require_dev_review
from .pilot_local_headroom import R2UsageBound, review_local_r2_headroom
from .quota import BudgetKey, BudgetLimit
from .quota_admission import SQLiteTransactionAdmission
from .quota_store import (
    CONTROL,
    STOP_COST,
    Control,
    Document,
    Transaction,
    TransactionCost,
    encode_control,
    encode_scope,
    scope_path,
)
from .remote_admission import AuthorityPolicy

T = TypeVar("T")
MAX_DOCUMENT_BYTES = 32_768


def _wall_ms() -> int:
    return time_ns() // 1_000_000


def _json(data: object) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False)


@dataclass(frozen=True, slots=True, repr=False)
class LocalPilotSpec:
    plan: PilotGroupPlan
    budget: ReviewedGroupBudget
    policy: AuthorityPolicy

    def __post_init__(self) -> None:
        if (
            type(self.plan) is not PilotGroupPlan
            or type(self.budget) is not ReviewedGroupBudget
            or type(self.policy) is not AuthorityPolicy
            or self.plan.scope != DEV_SCOPE
            or self.plan.key.variant != "display"
            or self.plan.size != len(DEV_DATA)
            or self.plan.digest != sha256(DEV_DATA).hexdigest()
            or self.plan.target_binding is None
            or self.plan.binding != self.budget.plan_binding
            or self.policy.environment != "dev"
            or self.policy.generation != self.budget.generation
            or self.policy.admission.period != self.budget.daily
        ):
            raise Invalid("Local pilot binding differs")

    @property
    def fingerprint(self) -> str:
        b = self.budget
        return sha256(
            _json(
                [
                    "local-pilot-v1",
                    self.plan.binding,
                    self.policy.fingerprint,
                    [b.billing.identity, b.billing.starts_ms, b.billing.ends_ms],
                    [b.daily.identity, b.daily.starts_ms, b.daily.ends_ms],
                    b.observed_at_ms,
                    b.valid_until_ms,
                    sorted(
                        (
                            row.metric.value,
                            row.window.value,
                            row.verified_allowance,
                            row.other_work_upper_bound,
                            row.internal_allocation,
                            row.already_charged,
                        )
                        for row in b.rows
                    ),
                ]
            ).encode()
        ).hexdigest()

    def seed(self) -> dict[str, dict[str, Any]]:
        b = self.budget
        control = Control(b.generation, b.billing, b.daily, b.valid_until_ms, True)
        docs = {CONTROL: encode_control(control)}
        for scope in self.plan.scope.scopes():
            limits = {}
            used = {}
            for row in b.rows:
                key = BudgetKey(scope, row.metric, row.window)
                limits[key] = BudgetLimit(key, row.internal_allocation)
                # Conservatively carry the reviewed charge into every scope.
                used[key] = row.already_charged
            docs[scope_path(scope)] = encode_scope(scope, control, limits, used)
        return docs


def _connect(path: Path) -> sqlite3.Connection:
    if path.is_symlink() or not path.is_file() or path.parent.is_symlink():
        raise Disabled("Local pilot journal unavailable")
    db = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=1.0)
    try:
        db.execute("PRAGMA synchronous=FULL")
        return db
    except Exception:
        db.close()
        raise


def provision_local_pilot(directory: Path, spec: LocalPilotSpec) -> None:
    """Explicit setup only; incomplete/existing state is never repaired."""
    directory = Path(directory).absolute()
    if type(spec) is not LocalPilotSpec:
        raise Invalid("Invalid local pilot specification")
    try:
        directory.mkdir(mode=0o700, exist_ok=False)
        journal = directory / "journal.sqlite"
        fd = os.open(journal, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        with closing(_connect(journal)) as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute(
                "CREATE TABLE pilot (singleton INTEGER PRIMARY KEY CHECK(singleton=1), "
                "fingerprint TEXT NOT NULL, consumed INTEGER NOT NULL, last_ms INTEGER NOT NULL)"
            )
            db.execute("CREATE TABLE documents (path TEXT PRIMARY KEY, payload TEXT NOT NULL)")
            db.execute(
                "INSERT INTO pilot VALUES (1, ?, 0, ?)",
                (spec.fingerprint, spec.budget.observed_at_ms),
            )
            db.executemany(
                "INSERT INTO documents VALUES (?, ?)",
                [(path, _json(data)) for path, data in spec.seed().items()],
            )
            db.commit()
        SQLiteTransactionAdmission.provision(directory / "admission.sqlite", spec.policy.admission)
    except Exception:
        raise Disabled("Local pilot provisioning refused or incomplete") from None


def _validate_state(
    db: sqlite3.Connection, spec: LocalPilotSpec, expected_consumed: int, now: int
) -> None:
    rows = db.execute("SELECT fingerprint, consumed, last_ms FROM pilot").fetchall()
    if len(rows) != 1:
        raise Disabled("Local pilot state missing")
    fingerprint, consumed, last = rows[0]
    if (
        fingerprint != spec.fingerprint
        or type(consumed) is not int
        or consumed != expected_consumed
        or type(last) is not int
        or type(now) is not int
        or not spec.budget.observed_at_ms <= last <= now
        or not spec.budget.billing.contains(now)
        or not spec.budget.daily.contains(now)
    ):
        raise Disabled("Local pilot consumed, mismatched or outside its period")
    required = set(spec.seed())
    paths = {row[0] for row in db.execute("SELECT path FROM documents")}
    optional = {group_path(spec.plan.group_id)} if expected_consumed else set()
    if not required <= paths <= required | optional:
        raise Disabled("Local pilot document namespace differs")


class _LocalTransaction:
    def __init__(
        self, db: sqlite3.Connection, allowed: set[str], cost: TransactionCost, now: int
    ) -> None:
        self._db = db
        self._allowed = allowed
        self._cost = cost
        self._now = now
        self._reads: set[str] = set()
        self._writes: set[str] = set()

    def read(self, path: str) -> Document | None:
        if (
            path not in self._allowed
            or self._writes
            or path in self._reads
            or len(self._reads) >= self._cost.reads
        ):
            raise Disabled("Local pilot read bound exceeded")
        self._reads.add(path)
        row = self._db.execute("SELECT payload FROM documents WHERE path=?", (path,)).fetchone()
        if row is None:
            return None
        if len(row[0]) > MAX_DOCUMENT_BYTES:
            raise Disabled("Local pilot document too large")
        value = json.loads(row[0])
        if type(value) is not dict:
            raise Disabled("Invalid local pilot document")
        return Document(value, self._now)

    def write(self, path: str, data: dict[str, Any]) -> None:
        if (
            path not in self._reads
            or path in self._writes
            or len(self._writes) >= self._cost.writes
            or type(data) is not dict
        ):
            raise Disabled("Local pilot write bound exceeded")
        payload = _json(data)
        if len(payload.encode()) > MAX_DOCUMENT_BYTES:
            raise Disabled("Local pilot document too large")
        self._writes.add(path)
        self._db.execute(
            "INSERT INTO documents VALUES (?, ?) ON CONFLICT(path) "
            "DO UPDATE SET payload=excluded.payload",
            (path, payload),
        )


class _LocalPilotTransactions:
    def __init__(self, journal: Path, spec: LocalPilotSpec, clock_ms: Callable[[], int]) -> None:
        self._journal = journal
        self._spec = spec
        self._clock_ms = clock_ms
        self._pid = os.getpid()
        self._allowed = set(spec.seed()) | {group_path(spec.plan.group_id)}

    def run(self, callback: Callable[[Transaction], T], cost: TransactionCost) -> T:
        if (
            os.getpid() != self._pid
            or type(cost) is not TransactionCost
            or type(cost.reads) is not int
            or type(cost.writes) is not int
            or type(cost.emergency) is not bool
            or not 1 <= cost.reads <= 6
            or not 0 <= cost.writes <= 5
            or (cost.emergency and cost != STOP_COST)
        ):
            raise Disabled("Local pilot transaction not permitted")
        try:
            with closing(_connect(self._journal)) as db:
                db.execute("BEGIN IMMEDIATE")
                now = self._clock_ms()
                _validate_state(db, self._spec, 1, now)
                if not cost.emergency and now >= self._spec.budget.valid_until_ms:
                    raise Disabled("Local pilot review expired")
                allowed = {CONTROL} if cost.emergency else self._allowed
                result = callback(_LocalTransaction(db, allowed, cost, now))
                db.execute("UPDATE pilot SET last_ms=? WHERE singleton=1", (now,))
                db.commit()
                return result
        except StorageError:
            raise
        except Exception:
            raise Disabled("Local pilot transaction failed or outcome unavailable") from None


def acquire_local_pilot(
    directory: Path,
    spec: LocalPilotSpec,
    *,
    clock_ms: Callable[[], int] = _wall_ms,
) -> tuple[_LocalPilotTransactions, SQLiteTransactionAdmission]:
    """Burn the one-shot journal before returning a process-local port.

    Even a failed later review or a crashed process must not open it again.
    """
    directory = Path(directory).absolute()
    journal = directory / "journal.sqlite"
    admission_path = directory / "admission.sqlite"
    if type(spec) is not LocalPilotSpec or not callable(clock_ms):
        raise Invalid("Invalid local pilot acquisition")
    try:
        with closing(_connect(journal)) as db:
            db.execute("BEGIN IMMEDIATE")
            now = clock_ms()
            _validate_state(db, spec, 0, now)
            if now >= spec.budget.valid_until_ms or admission_path.is_symlink():
                raise Disabled("Local pilot review expired or admission differs")
            admission = SQLiteTransactionAdmission(admission_path, spec.policy.admission, clock_ms)
            usage = admission.usage()
            if usage.stopped or any(
                (usage.reads, usage.writes, usage.emergency_reads, usage.emergency_writes)
            ):
                raise Disabled("Local pilot admission is not fresh")
            # The stored counters must be exactly the originally reviewed state.
            actual = dict(db.execute("SELECT path, payload FROM documents"))
            if actual != {path: _json(data) for path, data in spec.seed().items()}:
                raise Disabled("Local pilot seed differs")
            admission.require_active(spec.budget.daily)
            db.execute("UPDATE pilot SET consumed=1, last_ms=? WHERE singleton=1", (now,))
            db.commit()
        return _LocalPilotTransactions(journal, spec, clock_ms), admission
    except Disabled:
        raise
    except Exception:
        raise Disabled("Local pilot acquisition failed or outcome unavailable") from None


def rehearse_local_pilot(
    directory: Path,
    spec: LocalPilotSpec,
    snapshot: DevPilotEvidence,
    authority: AuthorityEvidence,
    bounds: tuple[R2UsageBound, ...],
    transports: tuple[httpx.MockTransport, ...],
    *,
    clock_ms: Callable[[], int] = _wall_ms,
) -> DevRehearsalResult:
    """Only the invented credential and existing mock-only execution path."""
    now = clock_ms()
    b = spec.budget
    if snapshot.observed_at_ms != b.observed_at_ms or snapshot.valid_until_ms != b.valid_until_ms:
        raise Disabled("Local pilot evidence window differs")
    review_local_r2_headroom(
        b, b.billing, bounds, observed_at_ms=snapshot.observed_at_ms, now_ms=now
    )
    require_dev_review(
        REHEARSAL_CONNECTION, snapshot, spec.plan, b.rows, authority, spec.policy, now_ms=now
    )
    transactions, admission = acquire_local_pilot(directory, spec, clock_ms=clock_ms)
    return DevPilotExecution(transactions, admission, REHEARSAL_CONNECTION, spec.plan).rehearse(
        snapshot, b.rows, authority, spec.policy, b.billing, transports, clock_ms=clock_ms
    )
