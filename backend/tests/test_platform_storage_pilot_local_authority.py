"""Real local SQLite journal; only invented credential and mocked wire."""

import json
import multiprocessing
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx

from app.platform_storage.domain import Disabled
from app.platform_storage.offline_pilot_group import GroupState, group_path
from app.platform_storage.pilot_live_dispatch import DevPilotInterrupted
from app.platform_storage.pilot_local_authority import (
    LocalPilotSpec,
    acquire_local_pilot,
    provision_local_pilot,
    rehearse_local_pilot,
)
from app.platform_storage.pilot_local_headroom import (
    LOCAL_CAPS,
    R2UsageBound,
    review_local_r2_headroom,
)
from app.platform_storage.quota import Metric
from app.platform_storage.quota_admission import SQLiteTransactionAdmission
from app.platform_storage.quota_store import CONTROL, StopConfirmation, TransactionCost
from test_platform_storage_live_dispatch import dev_response, reviewed
from test_platform_storage_live_preflight import inputs


def make_spec():
    snap, plan, rows, authority, policy = inputs()
    rows = tuple(
        replace(row, internal_allocation=LOCAL_CAPS[row.metric], other_work_upper_bound=20)
        if row.metric in LOCAL_CAPS
        else row
        for row in rows
    )
    args = snap, plan, rows, authority, policy
    return LocalPilotSpec(plan, reviewed(args), policy), args


def documents(directory):
    with closing(sqlite3.connect(directory / "journal.sqlite")) as db:
        return {
            key: json.loads(data) for key, data in db.execute("SELECT path, payload FROM documents")
        }


def acquire_child(directory, spec):
    try:
        acquire_local_pilot(directory, spec, clock_ms=lambda: 100)
    except Disabled:
        raise SystemExit(3) from None


class TestLocalPilot(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "pilot"
        self.spec, self.args = make_spec()
        self.now = 100
        provision_local_pilot(self.directory, self.spec)

    def acquire(self):
        return acquire_local_pilot(self.directory, self.spec, clock_ms=lambda: self.now)

    def test_single_winner_across_independent_connections(self):
        def attempt(_):
            try:
                self.acquire()
                return True
            except Disabled:
                return False

        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(attempt, range(12))), 1)
        with self.assertRaises(Disabled):
            self.acquire()
        with self.assertRaises(Disabled):
            provision_local_pilot(self.directory, self.spec)

    def test_single_winner_after_separate_processes_exit(self):
        context = multiprocessing.get_context("spawn")
        children = [
            context.Process(target=acquire_child, args=(self.directory, self.spec))
            for _ in range(2)
        ]
        try:
            for child in children:
                child.start()
            for child in children:
                child.join(15)
            self.assertEqual(sorted(child.exitcode for child in children), [0, 3])
        finally:
            for child in children:
                if child.is_alive():
                    child.terminate()
                    child.join()
                child.close()
        with self.assertRaises(Disabled):
            self.acquire()

    def test_no_recreation_after_missing_state(self):
        (self.directory / "journal.sqlite").unlink()
        with self.assertRaises(Disabled):
            self.acquire()
        self.assertFalse((self.directory / "journal.sqlite").exists())

    def test_missing_admission(self):
        (self.directory / "admission.sqlite").unlink()
        with self.assertRaises(Disabled):
            self.acquire()
        self.assertFalse((self.directory / "admission.sqlite").exists())

    def test_mismatched_plan_and_time(self):
        other, _ = make_spec()
        with self.assertRaises(Disabled):
            acquire_local_pilot(self.directory, other, clock_ms=lambda: self.now)
        self.now = self.spec.budget.valid_until_ms
        with self.assertRaises(Disabled):
            self.acquire()

    def test_seed_mutation_refused(self):
        with closing(sqlite3.connect(self.directory / "journal.sqlite")) as db, db:
            db.execute("UPDATE documents SET payload='{}' WHERE path=?", (CONTROL,))
        with self.assertRaises(Disabled):
            self.acquire()

    def test_transaction_rollback_and_clock(self):
        port, _ = self.acquire()
        before = documents(self.directory)

        def broken(tx):
            tx.read(CONTROL)
            tx.write(CONTROL, {"bad": True})
            tx.read(CONTROL)

        with self.assertRaises(Disabled):
            port.run(broken, TransactionCost(2, 1))
        self.assertEqual(before, documents(self.directory))
        with self.assertRaises(Disabled):
            port.run(lambda tx: tx.read("other"), TransactionCost(1, 0))
        self.now = 101
        port.run(lambda tx: tx.read(CONTROL), TransactionCost(1, 0))
        self.now = 100
        with self.assertRaises(Disabled):
            port.run(lambda tx: tx.read(CONTROL), TransactionCost(1, 0))

    def test_consumed_after_simulated_process_loss(self):
        port, _ = self.acquire()
        del port
        with self.assertRaises(Disabled):
            self.acquire()

    def test_review_account_bounds_not_current_bucket_bytes(self):
        b = self.spec.budget
        budget = b
        bounds = tuple(R2UsageBound(metric, 10, 5, 5) for metric in LOCAL_CAPS)

        def check(selected):
            review_local_r2_headroom(
                budget, b.billing, selected, observed_at_ms=b.observed_at_ms, now_ms=100
            )

        check(bounds)
        for value in (None, -1, 11):
            with self.assertRaises(Disabled):
                check((replace(bounds[0], unmetered_upper=value), *bounds[1:]))
        with self.assertRaises(Disabled):
            check((R2UsageBound(Metric.STORAGE, None, 0, 0), *bounds[1:]))

    def test_complete_mock_cycle_and_durable_stop(self):
        snap, plan, _, authority, policy = self.args
        calls = []

        def handler(index):
            def send(_):
                group = documents(self.directory)[group_path(plan.group_id)]
                self.assertEqual((group["state"], group["next"]), ("claimed", index))
                calls.append(index)
                return dev_response(plan, index)

            return send

        with patch("httpx.AsyncHTTPTransport", side_effect=AssertionError("No real transport")):
            result = rehearse_local_pilot(
                self.directory,
                self.spec,
                snap,
                authority,
                tuple(R2UsageBound(metric, 10, 5, 5) for metric in LOCAL_CAPS),
                tuple(httpx.MockTransport(handler(i)) for i in range(6)),
                clock_ms=lambda: self.now,
            )
        self.assertEqual(calls, list(range(6)))
        self.assertIs(result.group.state, GroupState.AWAITING_PROOF)
        self.assertIs(result.stop_confirmation, StopConfirmation.BOTH_ACKNOWLEDGED)
        self.assertFalse(documents(self.directory)[CONTROL]["enabled"])
        admission = SQLiteTransactionAdmission(
            self.directory / "admission.sqlite", policy.admission, lambda: self.now
        )
        self.assertTrue(admission.usage().stopped)
        with self.assertRaises(Disabled):
            self.acquire()

    def test_wire_failure_latches_stop_without_next_request(self):
        snap, plan, _, authority, policy = self.args
        calls = []

        def send(request):
            calls.append(request.method)
            return httpx.Response(403)

        with self.assertRaises(DevPilotInterrupted):
            rehearse_local_pilot(
                self.directory,
                self.spec,
                snap,
                authority,
                tuple(R2UsageBound(metric, 10, 5, 5) for metric in LOCAL_CAPS),
                tuple(httpx.MockTransport(send) for _ in range(6)),
                clock_ms=lambda: self.now,
            )
        self.assertEqual(calls, ["PUT"])
        self.assertEqual(
            documents(self.directory)[group_path(plan.group_id)]["state"], "quarantined"
        )
        self.assertFalse(documents(self.directory)[CONTROL]["enabled"])
        self.assertTrue(
            SQLiteTransactionAdmission(
                self.directory / "admission.sqlite", policy.admission, lambda: self.now
            )
            .usage()
            .stopped
        )
        with self.assertRaises(Disabled):
            self.acquire()
