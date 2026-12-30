import unittest
from dataclasses import replace

from app.platform_storage.config import StorageSettings
from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.pilot_budget_plan import FREE_CEILINGS, pilot_steps, review_pilot_budget
from app.platform_storage.pilot_preflight import BudgetEvidence
from app.platform_storage.quota import INTERNAL_CEILINGS, Metric, Operation, Window


class PilotBudgetPlanTests(unittest.TestCase):
    def setUp(self):
        self.settings = StorageSettings(provider="r2")
        self.rows = tuple(
            BudgetEvidence(metric, window, FREE_CEILINGS.get(metric, 10_000_000_000), 0, cap, 0)
            for (metric, window), cap in INTERNAL_CEILINGS.items()
        )

    def evaluate(self, rows=None, **kwargs):
        return review_pilot_budget(
            self.settings,
            self.rows if rows is None else rows,
            **(
                dict(object_bytes=1024, observed_at_ms=100, valid_until_ms=200, now_ms=150) | kwargs
            ),
        )

    def test_whole_scenario_charges_failure_and_cleanup(self):
        result = self.evaluate()
        self.assertEqual(
            [s.cost.operation for s in result.steps],
            [
                Operation.PUT,
                Operation.HEAD,
                Operation.GET,
                Operation.LIST,
                Operation.DELETE,
                Operation.HEAD,
            ],
        )
        totals = {(m, w): n for m, w, n in result.totals}
        cleanup = {(m, w): n for m, w, n in result.cleanup_totals}
        self.assertEqual(totals[Metric.CLASS_A, Window.BILLING], 2)
        self.assertEqual(totals[Metric.CLASS_B, Window.BILLING], 3)
        self.assertEqual(totals[Metric.STORAGE, Window.PHYSICAL], 1024)
        self.assertEqual(cleanup[Metric.CLASS_B, Window.DAILY], 1)
        self.assertEqual(cleanup[Metric.CLASS_A, Window.DAILY], 0)
        self.assertEqual(cleanup[Metric.MAINTENANCE, Window.DAILY], 2)
        self.assertGreater(cleanup[Metric.FIRESTORE_READS, Window.DAILY], 0)
        self.assertFalse(result.provider_io_enabled)
        self.assertFalse(result.activation_permitted)

    def test_exact_hard_stop_and_one_above(self):
        result = self.evaluate()
        totals = {(m, w): n for m, w, n in result.totals}
        for index, row in enumerate(self.rows):
            charge = totals[row.metric, row.window]
            if charge == 0:
                continue
            fit = replace(row, already_charged=row.hard_stop - charge)
            self.evaluate(self.rows[:index] + (fit,) + self.rows[index + 1 :])
            overflow = replace(fit, already_charged=fit.already_charged + 1)
            with self.assertRaises(Disabled):
                self.evaluate(self.rows[:index] + (overflow,) + self.rows[index + 1 :])

    def test_no_expanded_free_allowance(self):
        for index, row in enumerate(self.rows):
            if row.metric not in FREE_CEILINGS:
                continue
            changed = replace(row, verified_allowance=FREE_CEILINGS[row.metric] + 1)
            with self.assertRaises(Disabled):
                self.evaluate(self.rows[:index] + (changed,) + self.rows[index + 1 :])

    def test_no_stale_partial_or_large_scenario(self):
        with self.assertRaises(Disabled):
            self.evaluate(now_ms=200)
        with self.assertRaises(Disabled):
            self.evaluate(self.rows[:-1])
        for size in (0, True, 64 * 1024 + 1):
            with self.assertRaises(Invalid):
                pilot_steps(size)

    def test_other_account_work_reduces_allowed_allocation(self):
        row = self.rows[0]
        changed = replace(row, other_work_upper_bound=1)
        with self.assertRaises(Disabled):
            self.evaluate((changed,) + self.rows[1:])
