import unittest
from dataclasses import replace
from uuid import uuid4

from app.platform_storage.config import StorageSettings
from app.platform_storage.domain import Disabled
from app.platform_storage.pilot_authority_budget import AuthorityEvidence, review_authority_budget
from app.platform_storage.pilot_budget_plan import FREE_CEILINGS, review_pilot_budget
from app.platform_storage.pilot_preflight import BudgetEvidence
from app.platform_storage.quota import INTERNAL_CEILINGS, Metric, VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.remote_admission import AuthorityPolicy


class PilotAuthorityBudgetTests(unittest.TestCase):
    def setUp(self):
        self.rows = tuple(
            BudgetEvidence(m, w, FREE_CEILINGS.get(m, 10_000_000_000), 0, cap, 0)
            for (m, w), cap in INTERNAL_CEILINGS.items()
        )
        self.pilot = review_pilot_budget(
            StorageSettings(provider="r2"),
            self.rows,
            object_bytes=1024,
            observed_at_ms=100,
            valid_until_ms=200,
            now_ms=150,
        )
        self.policy = AuthorityPolicy(
            AdmissionPolicy(uuid4(), VerifiedPeriod("fixture", 0, 5000), 300, 200, 4, 4, 2, 2),
            "dev",
            1,
            100,
            2,
        )
        self.evidence = AuthorityEvidence(0, 0, 0, 0, 0, 0, 1000, 0, 100, 200, False)

    def evaluate(self, *, evidence=None, policy=None, rows=None):
        return review_authority_budget(
            self.pilot,
            self.evidence if evidence is None else evidence,
            self.policy if policy is None else policy,
            self.rows if rows is None else rows,
            now_ms=150,
        )

    def test_complete_partition_includes_emergency_and_multipliers(self):
        result = self.evaluate()
        self.assertEqual(result.ordinary_calls, 30)
        self.assertEqual(result.emergency_calls, 1)
        self.assertEqual(result.emergency_reads, 2)
        self.assertEqual(result.emergency_writes, 2)
        self.assertEqual(
            result.ordinary_reads,
            sum(s.cost.downstream.firestore_reads for s in self.pilot.steps) * 2,
        )
        self.assertFalse(result.activation_permitted)
        self.assertFalse(result.provider_io_enabled)

    def test_ordinary_and_emergency_limits_independent(self):
        result = self.evaluate()
        a = self.policy.admission
        for field, used in (
            (
                "ordinary_calls",
                self.policy.call_stop - self.policy.emergency_calls - result.ordinary_calls,
            ),
            ("ordinary_reads", a.read_stop - a.emergency_reads - result.ordinary_reads),
            ("ordinary_writes", a.write_stop - a.emergency_writes - result.ordinary_writes),
            ("emergency_calls", self.policy.emergency_calls - result.emergency_calls),
            ("emergency_reads", a.emergency_reads - result.emergency_reads),
            ("emergency_writes", a.emergency_writes - result.emergency_writes),
        ):
            with self.subTest(field=field):
                self.evaluate(evidence=replace(self.evidence, **{field: used}))
                with self.assertRaises(Disabled):
                    self.evaluate(evidence=replace(self.evidence, **{field: used + 1}))

    def test_stop_staleness_other_work_and_wrong_epoch(self):
        for e in (
            replace(self.evidence, stopped=True),
            replace(self.evidence, valid_until_ms=150),
            replace(self.evidence, observed_at_ms=151),
            replace(self.evidence, competing_call_upper_bound=900),
        ):
            with self.assertRaises(Disabled):
                self.evaluate(evidence=e)
        p = replace(
            self.policy,
            admission=replace(self.policy.admission, period=VerifiedPeriod("other", 200, 5000)),
        )
        with self.assertRaises(Disabled):
            self.evaluate(policy=p)

    def test_no_second_global_firestore_allocation(self):
        i = next(i for i, r in enumerate(self.rows) if r.metric == Metric.FIRESTORE_READS)
        row = self.rows[i]
        for changed in (
            replace(row, internal_allocation=299),
            replace(row, already_charged=row.hard_stop - 1),
        ):
            with self.assertRaises(Disabled):
                self.evaluate(rows=self.rows[:i] + (changed,) + self.rows[i + 1 :])
