import unittest
from dataclasses import replace

from app.platform_storage.config import StorageSettings
from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.pilot_preflight import BudgetEvidence, validate_offline_pilot
from app.platform_storage.quota import INTERNAL_CEILINGS


class PilotPreflightTests(unittest.TestCase):
    def setUp(self):
        self.settings = StorageSettings.from_mapping({"STORAGE_PROVIDER": "r2"})
        self.rows = tuple(
            BudgetEvidence(metric, window, 1000, 100, min(100, cap), 0)
            for (metric, window), cap in INTERNAL_CEILINGS.items()
        )

    def evaluate(self, rows=None, **kwargs):
        return validate_offline_pilot(
            self.settings,
            self.rows if rows is None else rows,
            **(dict(observed_at_ms=100, valid_until_ms=200, now_ms=150) | kwargs),
        )

    def test_valid_proposal_never_enables_io(self):
        result = self.evaluate()
        self.assertTrue(result.proposed_budget_consistent)
        self.assertFalse(result.provider_io_enabled)
        self.assertFalse(result.activation_permitted)

    def test_missing_and_duplicate_rows(self):
        with self.assertRaises(Disabled):
            self.evaluate(self.rows[:-1])
        with self.assertRaises(Invalid):
            self.evaluate(self.rows[:-1] + self.rows[:1])

    def test_stale_and_future_evidence(self):
        for times in ({"now_ms": 200}, {"now_ms": 99}, {"valid_until_ms": 1_000_000}):
            with self.assertRaises(Disabled):
                self.evaluate(**times)

    def test_overallocation_and_stop(self):
        first = self.rows[0]
        for row in (
            replace(first, other_work_upper_bound=999),
            replace(first, internal_allocation=631),
            replace(first, already_charged=90),
        ):
            with self.assertRaises(Disabled):
                self.evaluate((row,) + self.rows[1:])

    def test_does_not_raise_existing_policy_cap(self):
        index = next(
            i
            for i, row in enumerate(self.rows)
            if row.internal_allocation == 100 and INTERNAL_CEILINGS[row.metric, row.window] == 100
        )
        changed = replace(self.rows[index], internal_allocation=101)
        with self.assertRaises(Disabled):
            self.evaluate(self.rows[:index] + (changed,) + self.rows[index + 1 :])

    def test_production_and_enabled_config_refused(self):
        self.settings = StorageSettings(provider="r2", environment="prod")
        with self.assertRaises(Disabled):
            self.evaluate()
        with self.assertRaises(Disabled):
            StorageSettings.from_mapping({"PLATFORM_STORAGE_ENABLED": "true"})

    def test_invalid_amount(self):
        with self.assertRaises(Invalid):
            self.evaluate((replace(self.rows[0], already_charged=False),) + self.rows[1:])
