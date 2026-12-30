"""Independent durable admission for offline/local emulator acceptance only.

All participants must use the same trusted SQLite file on a local filesystem.
An ephemeral Render disk, a copied database, or separate replicas cannot prove
an account-wide bound. No production wiring, automatic provisioning, refill,
refund, or rollover is supplied here.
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
from uuid import UUID

from .domain import Disabled, Invalid
from .quota import INTERNAL_CEILINGS, Metric, VerifiedPeriod, Window
from .quota_store import STOP_COST, TransactionCost

SCHEMA = 1


def _wall_ms() -> int:
    return time_ns() // 1_000_000


@dataclass(frozen=True, slots=True)
class AdmissionPolicy:
    """A single explicit, finite allowance for one verified daily interval.

    Internal limits include the emergency reserve. Multipliers are conservative
    test inputs, not a measurement of production SDK/RPC billing.
    """

    authority_id: UUID
    period: VerifiedPeriod
    internal_reads: int
    internal_writes: int
    emergency_reads: int
    emergency_writes: int
    read_multiplier: int = 1
    write_multiplier: int = 1

    def __post_init__(self) -> None:
        if not isinstance(self.authority_id, UUID) or self.authority_id.version != 4:
            raise Invalid("Invalid admission authority")
        if not isinstance(self.period, VerifiedPeriod):
            raise Invalid("Invalid admission period")
        for value, metric in (
            (self.internal_reads, Metric.FIRESTORE_READS),
            (self.internal_writes, Metric.FIRESTORE_WRITES),
        ):
            if type(value) is not int or not 1 <= value <= INTERNAL_CEILINGS[metric, Window.DAILY]:
                raise Invalid("Invalid independent admission budget")
        for value in (self.read_multiplier, self.write_multiplier):
            if type(value) is not int or not 1 <= value <= 16:
                raise Invalid("Invalid admission cost multiplier")
        for reserve, ceiling, unit in (
            (self.emergency_reads, self.read_stop, STOP_COST.reads * self.read_multiplier),
            (self.emergency_writes, self.write_stop, STOP_COST.writes * self.write_multiplier),
        ):
            if type(reserve) is not int or not unit <= reserve <= ceiling:
                raise Invalid("Invalid emergency reserve")

    @property
    def read_stop(self) -> int:
        return self.internal_reads * 9 // 10

    @property
    def write_stop(self) -> int:
        return self.internal_writes * 9 // 10

    @property
    def fingerprint(self) -> str:
        values = (
            SCHEMA,
            self.authority_id.hex,
            self.period.identity,
            self.period.starts_ms,
            self.period.ends_ms,
            self.internal_reads,
            self.internal_writes,
            self.emergency_reads,
            self.emergency_writes,
            self.read_multiplier,
            self.write_multiplier,
        )
        return sha256(json.dumps(values, separators=(",", ":")).encode()).hexdigest()


@dataclass(frozen=True, slots=True)
class AdmissionUsage:
    reads: int
    writes: int
    emergency_reads: int
    emergency_writes: int
    stopped: bool
    last_ms: int


class SQLiteTransactionAdmission:
    """Cross-process reference for TransactionAdmission, not a live authority.

    BEGIN IMMEDIATE serializes consumption across processes. Confirm the local
    commit before returning permission. Failed/ambiguous Firestore operations
    cannot refund local allowances. The emergency path latches the local stop
    before the Firestore stop transaction, even if that transaction later fails.
    """

    def __init__(
        self,
        path: Path,
        policy: AdmissionPolicy,
        clock_ms: Callable[[], int] = _wall_ms,
    ) -> None:
        if not isinstance(policy, AdmissionPolicy) or not callable(clock_ms):
            raise Invalid("Invalid admission configuration")
        self._path = Path(path).absolute()
        self._policy = policy
        self._clock_ms = clock_ms
        # Opening is not provisioning. Reject missing or incompatible state now.
        self.usage()

    @classmethod
    def provision(cls, path: Path, policy: AdmissionPolicy) -> None:
        """Explicit test setup. Never call at application startup or on loss.

        Exclusive file creation rejects existing state. A partially provisioned
        file is intentionally not repaired/reset. It must be investigated.
        """
        if not isinstance(policy, AdmissionPolicy):
            raise Invalid("Invalid admission policy")
        path = Path(path).absolute()
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
            with closing(cls._connect_path(path)) as db:
                db.execute("BEGIN IMMEDIATE")
                db.execute(
                    "CREATE TABLE admission ("
                    "singleton INTEGER PRIMARY KEY CHECK(singleton=1), "
                    "schema_version INTEGER NOT NULL, fingerprint TEXT NOT NULL, "
                    "reads INTEGER NOT NULL, writes INTEGER NOT NULL, "
                    "emergency_reads INTEGER NOT NULL, emergency_writes INTEGER NOT NULL, "
                    "stopped INTEGER NOT NULL, last_ms INTEGER NOT NULL)"
                )
                db.execute(
                    "INSERT INTO admission VALUES (1, ?, ?, 0, 0, 0, 0, 0, ?)",
                    (SCHEMA, policy.fingerprint, policy.period.starts_ms),
                )
                db.commit()
        except Exception:
            raise Disabled("Admission provisioning refused or incomplete") from None

    @staticmethod
    def _connect_path(path: Path) -> sqlite3.Connection:
        # mode=rw prevents silent quota reset by SQLite creating a new file.
        db = sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=1.0)
        try:
            db.execute("PRAGMA synchronous=FULL")
            return db
        except Exception:
            db.close()
            raise

    def _load(self, db: sqlite3.Connection) -> AdmissionUsage:
        rows = db.execute(
            "SELECT schema_version, fingerprint, reads, writes, emergency_reads, "
            "emergency_writes, stopped, last_ms FROM admission"
        ).fetchall()
        if len(rows) != 1:
            raise Disabled("Admission state missing or invalid")
        version, fingerprint, reads, writes, er, ew, stopped, last = rows[0]
        policy = self._policy
        if (
            type(version) is not int
            or version != SCHEMA
            or fingerprint != policy.fingerprint
            or type(stopped) is not int
            or stopped not in (0, 1)
            or type(last) is not int
            or not policy.period.starts_ms <= last < policy.period.ends_ms
        ):
            raise Disabled("Admission state or period mismatch")
        for value, limit in (
            (reads, policy.read_stop - policy.emergency_reads),
            (writes, policy.write_stop - policy.emergency_writes),
            (er, policy.emergency_reads),
            (ew, policy.emergency_writes),
        ):
            if type(value) is not int or not 0 <= value <= limit:
                raise Disabled("Admission counter invalid")
        return AdmissionUsage(reads, writes, er, ew, bool(stopped), last)

    def usage(self) -> AdmissionUsage:
        """Read local diagnostic state; this does not authorize a transaction."""
        try:
            with closing(self._connect_path(self._path)) as db:
                return self._load(db)
        except Disabled:
            raise
        except Exception:
            raise Disabled("Independent admission unavailable") from None

    def _apply(self, cost: TransactionCost | None) -> None:
        policy = self._policy
        if cost is not None and (
            not isinstance(cost, TransactionCost)
            or type(cost.reads) is not int
            or type(cost.writes) is not int
            or type(cost.emergency) is not bool
            or not 1 <= cost.reads <= 6
            or not 0 <= cost.writes <= 5
            or (cost.emergency and cost != STOP_COST)
        ):
            raise Invalid("Invalid independent transaction cost")
        try:
            with closing(self._connect_path(self._path)) as db:
                db.execute("BEGIN IMMEDIATE")
                old = self._load(db)
                try:
                    now = self._clock_ms()
                except Exception:
                    now = None
                valid_time = type(now) is int and old.last_ms <= now and policy.period.contains(now)
                # Invalid or reversed time latches closed; it never resets the budget.
                stopped = old.stopped or not valid_time or bool(cost and cost.emergency)
                reads, writes = old.reads, old.writes
                er, ew = old.emergency_reads, old.emergency_writes
                allowed = bool(valid_time and not stopped)
                if cost is not None and valid_time:
                    dr = cost.reads * policy.read_multiplier
                    dw = cost.writes * policy.write_multiplier
                    if cost.emergency:
                        allowed = (
                            er + dr <= policy.emergency_reads and ew + dw <= policy.emergency_writes
                        )
                        if allowed:
                            er, ew = er + dr, ew + dw
                    elif allowed:
                        allowed = (
                            reads + dr <= policy.read_stop - policy.emergency_reads
                            and writes + dw <= policy.write_stop - policy.emergency_writes
                        )
                        if allowed:
                            reads, writes = reads + dr, writes + dw
                db.execute(
                    "UPDATE admission SET reads=?, writes=?, emergency_reads=?, "
                    "emergency_writes=?, stopped=?, last_ms=? WHERE singleton=1",
                    (reads, writes, er, ew, int(stopped), now if valid_time else old.last_ms),
                )
                # Latch and consumption must survive denial or process death.
                db.commit()
                if not allowed:
                    raise Disabled("Independent admission stopped, expired or exhausted")
        except Disabled:
            raise
        except Exception:
            # Even if commit succeeded, no permission escapes an uncertain result.
            raise Disabled("Independent admission outcome unavailable") from None

    def consume(self, cost: TransactionCost) -> None:
        if not isinstance(cost, TransactionCost):
            raise Invalid("Invalid independent transaction cost")
        self._apply(cost)

    def require_active(self, period: VerifiedPeriod | None = None) -> None:
        """Local stop/time fence for already precharged credits; no refill."""
        if period is not None and period != self._policy.period:
            raise Disabled("Admission period does not match quota control")
        self._apply(None)
