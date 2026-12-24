"""Review all cloud cost dimensions without provider calls."""

import unittest
from dataclasses import replace
from uuid import UUID

from app.platform_storage.authority_cloud_budget import (
    DAY_MS,
    FREE_CEILINGS,
    CloudEvidence,
    CloudMetric,
    TrafficBound,
    review_cloud_authority,
)
from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.remote_admission import AuthorityPolicy

DAY = DAY_MS * 20_000


class TestCloudAuthorityBudget(unittest.TestCase):
    def setUp(self):
        self.policy = AuthorityPolicy(
            AdmissionPolicy(
                UUID("12345678-1234-4234-9234-123456789abc"),
                VerifiedPeriod("day-fixture", DAY, DAY + DAY_MS),
                20,
                10,
                2,
                2,
            ),
            "dev",
            1,
            10,
            2,
        )
        self.rows = tuple(
            CloudEvidence(metric, allowance, 0, 0, 0) for metric, allowance in FREE_CEILINGS.items()
        )
        self.traffic = TrafficBound(20, 12, 1, 1, 1, 1, 1, 1, 524288)
        self.context = {
            "account_scope": "0" * 32,
            "day_start_ms": DAY,
            "observed_at_ms": DAY + 100,
            "now_ms": DAY + 200,
            "valid_until_ms": DAY + 1000,
            "workers_free_confirmed": True,
            "exclusive_namespace_confirmed": True,
        }

    def review(self, *, rows=None, traffic=None, **overrides):
        return review_cloud_authority(
            self.policy,
            self.rows if rows is None else rows,
            self.traffic if traffic is None else traffic,
            **(self.context | overrides),
        )

    def changed_row(self, metric, **changes):
        return tuple(replace(row, **changes) if row.metric == metric else row for row in self.rows)

    def test_complete_bound_all_dimensions_and_no_activation(self):
        result = self.review()
        rows = {row.metric: row for row in result.partitions}
        self.assertEqual([row.proposed for row in result.partitions], [20, 12, 12, 36, 24, 524288])
        self.assertEqual(rows[CloudMetric.WORKER_REQUESTS].allocation, 70000)
        self.assertEqual(rows[CloudMetric.WORKER_REQUESTS].hard_stop, 63000)
        self.assertEqual(result.account_scope, "0" * 32)
        self.assertEqual(result.policy_fingerprint, self.policy.fingerprint)
        self.assertFalse(result.provider_io_enabled)
        self.assertFalse(result.activation_permitted)

    def test_account_residual_and_exact_hard_stop(self):
        metric = CloudMetric.WORKER_REQUESTS
        rows = self.changed_row(
            metric, allowance=100, competing_upper=20, unmetered_upper=10, project_charged=24
        )
        result = self.review(rows=rows)
        self.assertEqual(result.partitions[0].allocation, 49)
        self.assertEqual(result.partitions[0].hard_stop, 44)
        with self.assertRaises(Disabled):
            self.review(
                rows=self.changed_row(
                    metric,
                    allowance=100,
                    competing_upper=20,
                    unmetered_upper=10,
                    project_charged=25,
                )
            )

    def test_each_metric_independently_stops(self):
        for metric in CloudMetric:
            with self.subTest(metric=metric), self.assertRaises(Disabled):
                self.review(rows=self.changed_row(metric, project_charged=FREE_CEILINGS[metric]))

    def test_invalid_missing_duplicate_above_free_and_bad_evidence(self):
        for rows in (
            self.rows[:-1],
            self.rows + (self.rows[0],),
            self.changed_row(CloudMetric.DO_STORAGE_BYTES, allowance=5_000_000_001),
            self.changed_row(CloudMetric.DO_REQUESTS, competing_upper=-1),
            self.changed_row(CloudMetric.DO_REQUESTS, unmetered_upper=None),
            self.changed_row(CloudMetric.DO_ROWS_READ, project_charged=True),
        ):
            with self.subTest(rows=rows), self.assertRaises(Invalid):
                self.review(rows=rows)

    def test_denials_and_delivery_amplification_count(self):
        result = self.review(
            traffic=replace(
                self.traffic,
                ingress=50,
                forwarded=30,
                do_request_multiplier=2,
                row_read_multiplier=2,
                row_write_multiplier=3,
            )
        )
        self.assertEqual([row.proposed for row in result.partitions][:5], [50, 60, 60, 360, 360])
        for traffic in (
            replace(self.traffic, forwarded=9),
            replace(self.traffic, ingress=11),
            replace(self.traffic, bootstrap=2),
            replace(self.traffic, row_write_multiplier=0),
            replace(self.traffic, duration_upper_gb_seconds_per_delivery=0),
            replace(self.traffic, storage_growth_upper_bytes=0),
            replace(self.traffic, storage_growth_upper_bytes=100),
        ):
            with self.subTest(traffic=traffic), self.assertRaises(Invalid):
                self.review(traffic=traffic)

    def test_expired_future_day_and_unknown_plan_deny(self):
        for overrides in (
            {"workers_free_confirmed": False},
            {"exclusive_namespace_confirmed": False},
            {"observed_at_ms": DAY + 201},
            {"valid_until_ms": DAY + 200},
            {"valid_until_ms": DAY + DAY_MS + 1},
            {"day_start_ms": DAY - DAY_MS},
        ):
            with self.subTest(overrides=overrides), self.assertRaises(Disabled):
                self.review(**overrides)
