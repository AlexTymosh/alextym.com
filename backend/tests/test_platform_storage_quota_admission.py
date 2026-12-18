"""Independent local admission: persistence, contention and emergency fence."""

import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from uuid import UUID, uuid4

import pytest

from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
from app.platform_storage.quota_store import RESERVE_COST, STOP_COST, TransactionCost


def policy(**changes):
    value = AdmissionPolicy(uuid4(), VerifiedPeriod("day-fixture", 0, 50_000), 100, 100, 2, 2)
    return replace(value, **changes)


def admission(tmp_path, *, limits=None, clock=lambda: 100):
    path = tmp_path / "admission.sqlite3"
    limits = limits or policy()
    SQLiteTransactionAdmission.provision(path, limits)
    return SQLiteTransactionAdmission(path, limits, clock), path, limits


def test_no_implicit_creation_or_overwrite(tmp_path):
    path = tmp_path / "missing.sqlite3"
    limits = policy()
    with pytest.raises(Disabled):
        SQLiteTransactionAdmission(path, limits)
    assert not path.exists()
    first, path, limits = admission(tmp_path, limits=limits)
    first.consume(RESERVE_COST)
    with pytest.raises(Disabled):
        SQLiteTransactionAdmission.provision(path, limits)
    assert first.usage().reads == 6


def test_budget_and_emergency_partition_survive_reopen(tmp_path):
    limits = policy(internal_reads=10, internal_writes=10, emergency_reads=2, emergency_writes=2)
    one, path, limits = admission(tmp_path, limits=limits)
    one.consume(RESERVE_COST)
    two = SQLiteTransactionAdmission(path, limits, lambda: 100)
    with pytest.raises(Disabled):
        two.consume(RESERVE_COST)
    two.consume(TransactionCost(1, 2))
    assert two.usage().reads == 7
    assert two.usage().writes == 7
    two.consume(STOP_COST)
    assert one.usage().stopped
    with pytest.raises(Disabled):
        one.require_active()
    two.consume(STOP_COST)
    with pytest.raises(Disabled):
        two.consume(STOP_COST)
    assert one.usage().reads + one.usage().emergency_reads == 9
    assert one.usage().writes + one.usage().emergency_writes == 9


def test_cross_process_consumption_survives_restart(tmp_path):
    limits = policy(internal_reads=20, internal_writes=20, emergency_reads=2, emergency_writes=2)
    one, path, limits = admission(tmp_path, limits=limits)
    script = """
import sys
from pathlib import Path
from uuid import UUID
from app.platform_storage.domain import Disabled
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
from app.platform_storage.quota_store import RESERVE_COST
p = AdmissionPolicy(UUID(sys.argv[2]), VerifiedPeriod('day-fixture',0,50000),20,20,2,2)
a = SQLiteTransactionAdmission(Path(sys.argv[1]),p,lambda:100)
try:
    a.consume(RESERVE_COST)
except Disabled:
    sys.exit(7)
"""

    def child(_):
        return subprocess.run(
            [sys.executable, "-c", script, str(path), str(limits.authority_id)],
            cwd=Path(__file__).resolve().parents[1],
            check=False,
            capture_output=True,
            timeout=20,
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(child, range(4)))
    assert sorted(result.returncode for result in results) == [0, 0, 7, 7], results
    assert one.usage().reads == 12
    assert one.usage().writes == 10
    with pytest.raises(Disabled):
        one.consume(RESERVE_COST)


def test_multipliers_are_charged_before_work(tmp_path):
    one, _, _ = admission(tmp_path, limits=policy(read_multiplier=2, write_multiplier=2))
    one.consume(RESERVE_COST)
    assert one.usage().reads == 12
    assert one.usage().writes == 10
    one.consume(STOP_COST)
    assert one.usage().emergency_reads == 2


@pytest.mark.parametrize("now", [99, 50_000, None, True])
def test_clock_failure_latches_persistently(tmp_path, now):
    current = [100]
    one, path, limits = admission(tmp_path, clock=lambda: current[0])
    one.consume(RESERVE_COST)
    current[0] = now
    with pytest.raises(Disabled):
        one.require_active()
    current[0] = 101
    two = SQLiteTransactionAdmission(path, limits, lambda: current[0])
    assert two.usage().stopped
    with pytest.raises(Disabled):
        two.consume(RESERVE_COST)


def test_missing_database_or_changed_policy_fails_closed(tmp_path):
    one, path, limits = admission(tmp_path)
    with pytest.raises(Disabled):
        SQLiteTransactionAdmission(path, replace(limits, authority_id=uuid4()))
    with pytest.raises(Disabled):
        SQLiteTransactionAdmission(path, replace(limits, internal_reads=99))
    path.unlink()
    with pytest.raises(Disabled):
        one.consume(RESERVE_COST)
    assert not path.exists()


def test_corrupt_state_not_reset(tmp_path):
    one, path, _ = admission(tmp_path)
    with closing(sqlite3.connect(path)) as db:
        db.execute("UPDATE admission SET reads=-1")
        db.commit()
    with pytest.raises(Disabled):
        one.consume(RESERVE_COST)


def test_period_mismatch_denied(tmp_path):
    one, _, _ = admission(tmp_path)
    with pytest.raises(Disabled):
        one.require_active(VerifiedPeriod("other", 0, 50_000))


@pytest.mark.parametrize(
    "change",
    [
        {"internal_reads": 2001},
        {"internal_writes": 501},
        {"emergency_reads": 0},
        {"emergency_writes": 91},
        {"read_multiplier": True},
        {"authority_id": UUID(int=0)},
    ],
)
def test_policy_validation(change):
    with pytest.raises(Invalid):
        policy(**change)


@pytest.mark.parametrize(
    "cost", [TransactionCost(0, 1), TransactionCost(7, 0), TransactionCost(2, 1, True)]
)
def test_invalid_cost_not_charged(tmp_path, cost):
    one, _, _ = admission(tmp_path)
    with pytest.raises(Invalid):
        one.consume(cost)
    assert one.usage().reads == 0
    assert not one.usage().stopped
