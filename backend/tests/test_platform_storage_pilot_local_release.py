"""The live candidate is exercised only with invented IDs and intercepted HTTP."""

import logging
from copy import deepcopy
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time_ns
from unittest import TestCase
from unittest.mock import patch

import httpx

from app.platform_storage.domain import Disabled
from app.platform_storage.pilot_budget_plan import FREE_CEILINGS
from app.platform_storage.pilot_live_dispatch import DevPilotInterrupted
from app.platform_storage.pilot_live_preflight import (
    DEV_BUCKET,
    DEV_JURISDICTION,
    EvidenceState,
    LiveGate,
    review_dev_pilot,
)
from app.platform_storage.pilot_local_release import (
    ACCOUNT_CONFIRMATION,
    ACCOUNT_GATES,
    CONFIRMATION,
    ESTIMATED_GATES,
    LOCAL_ONLY_GATES,
    MICROTEST_CONFIRMATION,
    LocalAccountReview,
    _budget_rows,
    _execute_once,
    _operator_microtest_review,
    _prepare,
    main,
)
from app.platform_storage.pilot_r2_wire import METHODS
from app.platform_storage.providers.sdk import R2Connection
from app.platform_storage.quota import Metric
from app.platform_storage.quota_store import StopConfirmation
from test_platform_storage_live_dispatch import dev_response

CONNECTION = R2Connection("d" * 32, DEV_BUCKET, DEV_JURISDICTION, "e" * 32, "f" * 64)


def evidence(now):
    return {
        "account_binding": sha256(CONNECTION.account_id.encode("ascii")).hexdigest(),
        "billing": {
            "identity": "test-billing",
            "starts_ms": now - 100_000,
            "ends_ms": now + 100_000,
        },
        "daily": {"identity": "test-daily", "starts_ms": now - 100_000, "ends_ms": now + 100_000},
        "observed_at_ms": now,
        "valid_until_ms": now + 50_000,
        "usage": {
            metric.value: {"recorded": 100, "unmetered_upper": 10, "competing_upper": 0}
            for metric in (Metric.STORAGE, Metric.CLASS_A, Metric.CLASS_B)
        },
        "checks": {gate.value: True for gate in ACCOUNT_GATES},
    }


class TestLocalRelease(TestCase):
    def setUp(self):
        self.now = time_ns() // 1_000_000
        self.data = evidence(self.now)
        self.review = LocalAccountReview.from_mapping(self.data)
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name) / "one-shot"

    def test_unknown_usage_and_gate_denied(self):
        for value in (None, -1, True):
            data = deepcopy(self.data)
            data["usage"][Metric.STORAGE.value]["unmetered_upper"] = value
            with self.assertRaises(Disabled):
                LocalAccountReview.from_mapping(data)
        data = deepcopy(self.data)
        data["checks"][LiveGate.EXCLUSIVE_WRITER.value] = False
        with self.assertRaises(Disabled):
            LocalAccountReview.from_mapping(data)

    def test_remaining_allowance_applies_before_credential(self):
        data = deepcopy(self.data)
        data["usage"][Metric.CLASS_A.value]["recorded"] = 999_988
        with self.assertRaises(Disabled):
            _budget_rows(LocalAccountReview.from_mapping(data), now_ms=self.now)

    def test_expired_review_rejected(self):
        with self.assertRaises(Disabled):
            _budget_rows(self.review, now_ms=self.data["valid_until_ms"])

    def test_local_only_does_not_attest_distributed_authority(self):
        spec, snap, authority = _prepare(
            self.review,
            CONNECTION,
            self.now - 1,
            self.now + 120_000,
            now_ms=self.now,
            scope_verified=True,
        )
        for check in snap.checks:
            if check.gate in LOCAL_ONLY_GATES:
                self.assertIs(check.state, EvidenceState.LOCAL_ONLY)
        report = review_dev_pilot(
            snap, spec.plan, spec.budget.rows, authority, spec.policy, now_ms=self.now
        )
        self.assertEqual(set(report.blockers), LOCAL_ONLY_GATES)

    def test_expired_or_oversized_credential_denied(self):
        for expires in (self.now, self.now + 8 * 86_400_000):
            with self.assertRaises(Disabled):
                _prepare(
                    self.review,
                    CONNECTION,
                    self.now - 1,
                    expires,
                    now_ms=self.now,
                    scope_verified=True,
                )

    def test_release_latch_denies_before_any_journal_or_wire(self):
        with patch("httpx.AsyncHTTPTransport", side_effect=AssertionError("Unexpected socket")):
            with self.assertRaises(Disabled):
                _execute_once(
                    self.directory,
                    self.review,
                    CONNECTION,
                    self.now - 1,
                    self.now + 120_000,
                    CONFIRMATION,
                    scope_verified=True,
                )
        self.assertFalse(self.directory.exists())

    def test_intercepted_socket_candidate_full_cycle_and_no_replay(self):
        calls = []
        original_disable = logging.root.manager.disable
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, original_disable)

        # Build the exact plan before the intercepted socket factory is invoked.
        prepared = _prepare(
            self.review,
            CONNECTION,
            self.now - 1,
            self.now + 120_000,
            now_ms=self.now,
            scope_verified=True,
        )
        spec = prepared[0]

        def factory(**options):
            self.assertFalse(options["trust_env"])
            self.assertEqual(options["retries"], 0)
            self.assertFalse(options["http2"])
            self.assertTrue(options["verify"].check_hostname)
            index = len(calls)

            def send(request):
                self.assertEqual(request.method, METHODS[index])
                calls.append(index)
                return dev_response(spec.plan, index)

            return httpx.MockTransport(send)

        with (
            patch("app.platform_storage.pilot_live_dispatch._LIVE_DEV_SOCKET_RELEASED", True),
            patch("app.platform_storage.pilot_local_release._prepare", return_value=prepared),
            patch("httpx.AsyncHTTPTransport", side_effect=factory) as intercepted,
        ):
            result = _execute_once(
                self.directory,
                self.review,
                CONNECTION,
                self.now - 1,
                self.now + 120_000,
                CONFIRMATION,
                scope_verified=True,
            )
            self.assertTrue(result.used_live_socket_path)
            self.assertEqual(result.stop_confirmation, StopConfirmation.BOTH_ACKNOWLEDGED)
            self.assertFalse(result.closure_proven)
            self.assertEqual(calls, list(range(6)))
            with self.assertRaises(Disabled):
                _execute_once(
                    self.directory,
                    self.review,
                    CONNECTION,
                    self.now - 1,
                    self.now + 120_000,
                    CONFIRMATION,
                    scope_verified=True,
                )
            self.assertEqual(intercepted.call_count, 6)

    def test_intercepted_failure_stops_before_second_request(self):
        original_disable = logging.root.manager.disable
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, original_disable)
        calls = []

        def factory(**_options):
            def send(request):
                calls.append(request.method)
                return httpx.Response(403)

            return httpx.MockTransport(send)

        with (
            patch("app.platform_storage.pilot_live_dispatch._LIVE_DEV_SOCKET_RELEASED", True),
            patch("httpx.AsyncHTTPTransport", side_effect=factory),
        ):
            with self.assertRaises(DevPilotInterrupted) as result:
                _execute_once(
                    self.directory,
                    self.review,
                    CONNECTION,
                    self.now - 1,
                    self.now + 120_000,
                    CONFIRMATION,
                    scope_verified=True,
                )
            self.assertEqual(result.exception.stop_confirmation, StopConfirmation.BOTH_ACKNOWLEDGED)
            self.assertEqual(calls, ["PUT"])
            with self.assertRaises(Disabled):
                _execute_once(
                    self.directory,
                    self.review,
                    CONNECTION,
                    self.now - 1,
                    self.now + 120_000,
                    CONFIRMATION,
                    scope_verified=True,
                )
            self.assertEqual(calls, ["PUT"])

    def test_token_scope_and_account_binding_required(self):
        with self.assertRaises(Disabled):
            _prepare(
                self.review,
                CONNECTION,
                self.now - 1,
                self.now + 120_000,
                now_ms=self.now,
                scope_verified=False,
            )
        data = deepcopy(self.data)
        data["account_binding"] = "0" * 64
        with self.assertRaises(Disabled):
            _prepare(
                LocalAccountReview.from_mapping(data),
                CONNECTION,
                self.now - 1,
                self.now + 120_000,
                now_ms=self.now,
                scope_verified=True,
            )


class TestOwnerMicrotest(TestCase):
    def setUp(self):
        self.now = time_ns() // 1_000_000
        day = datetime.fromtimestamp(self.now / 1000, UTC).date()
        self.first = (day - timedelta(days=2)).isoformat()
        self.last = (day + timedelta(days=28)).isoformat()
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name) / "microtest"
        prior = logging.root.manager.disable
        logging.disable(logging.CRITICAL)
        self.addCleanup(logging.disable, prior)

    def review(self, **changes):
        arguments = {
            "account_id": CONNECTION.account_id,
            "billing_start": self.first,
            "billing_end": self.last,
            "class_a": 20,
            "class_b": 5,
            "observed_at_ms": self.now,
            "account_confirmation": ACCOUNT_CONFIRMATION,
            "confirmation": MICROTEST_CONFIRMATION,
            "now_ms": self.now,
        }
        arguments.update(changes)
        return _operator_microtest_review(**arguments)

    def test_estimate_is_explicit_and_half_reserved(self):
        review = self.review()
        self.assertTrue(review.operator_estimate)
        for bound in review.bounds:
            self.assertEqual(bound.unmetered_upper, FREE_CEILINGS[bound.metric] // 2)
        for row in _budget_rows(review, now_ms=self.now):
            if row.metric in FREE_CEILINGS:
                self.assertGreaterEqual(row.other_work_upper_bound, FREE_CEILINGS[row.metric] // 2)
        spec, snapshot, authority = _prepare(
            review,
            CONNECTION,
            self.now - 1,
            self.now + 150_000,
            now_ms=self.now,
            scope_verified=True,
        )
        result = review_dev_pilot(
            snapshot, spec.plan, spec.budget.rows, authority, spec.policy, now_ms=self.now
        )
        self.assertEqual(set(result.blockers), ESTIMATED_GATES | LOCAL_ONLY_GATES)

    def test_reserve_and_operator_confirmation_are_mandatory(self):
        for changes in (
            {"account_confirmation": ""},
            {"confirmation": ""},
            {"class_a": 500_000},
            {"class_b": None},
            {"observed_at_ms": self.now - 60_000},
            {"billing_start": datetime.fromtimestamp(self.now / 1000, UTC).date().isoformat()},
        ):
            with self.assertRaises(Disabled):
                self.review(**changes)
        review = self.review()
        bad = replace(review.bounds[0], unmetered_upper=0)
        with self.assertRaises(Disabled):
            _budget_rows(replace(review, bounds=(bad, *review.bounds[1:])), now_ms=self.now)

    def run_cycle(self, review):
        return _execute_once(
            self.directory,
            review,
            CONNECTION,
            self.now - 1,
            self.now + 150_000,
            MICROTEST_CONFIRMATION,
            scope_verified=True,
        )

    def test_intercepted_microtest_exact_six_without_generic_latch(self):
        review = self.review()
        prepared = _prepare(
            review,
            CONNECTION,
            self.now - 1,
            self.now + 150_000,
            now_ms=self.now,
            scope_verified=True,
        )
        calls = []

        def factory(**options):
            self.assertFalse(options["trust_env"])
            self.assertEqual(options["retries"], 0)
            self.assertTrue(options["verify"].check_hostname)

            def send(request):
                index = len(calls)
                self.assertEqual(request.method, METHODS[index])
                calls.append(index)
                return dev_response(prepared[0].plan, index)

            return httpx.MockTransport(send)

        with (
            patch("app.platform_storage.pilot_live_dispatch._LOCAL_MICROTEST_RELEASED", True),
            patch("app.platform_storage.pilot_local_release._prepare", return_value=prepared),
            patch("httpx.AsyncHTTPTransport", side_effect=factory),
        ):
            result = self.run_cycle(review)
            self.assertEqual(calls, list(range(6)))
            self.assertEqual(result.stop_confirmation, StopConfirmation.BOTH_ACKNOWLEDGED)
            self.assertFalse(result.closure_proven)
            with self.assertRaises(Disabled):
                self.run_cycle(review)
            self.assertEqual(calls, list(range(6)))

    def test_microtest_403_stops_and_burns_without_retries(self):
        review = self.review()
        calls = []

        def factory(**_options):
            def send(request):
                calls.append(request.method)
                return httpx.Response(403)

            return httpx.MockTransport(send)

        with (
            patch("app.platform_storage.pilot_live_dispatch._LOCAL_MICROTEST_RELEASED", True),
            patch("httpx.AsyncHTTPTransport", side_effect=factory),
        ):
            with self.assertRaises(DevPilotInterrupted):
                self.run_cycle(review)
            with self.assertRaises(Disabled):
                self.run_cycle(review)
        self.assertEqual(calls, ["PUT"])

    def test_microtest_release_gate_before_journal(self):
        # Check the actual shipped gate, not a monkeypatched denial.
        with (
            patch(
                "httpx.AsyncHTTPTransport", side_effect=AssertionError("unexpected socket")
            ) as wire,
            patch("app.platform_storage.pilot_local_release.provision_local_pilot") as provision,
        ):
            with self.assertRaisesRegex(Disabled, "microtest release is not approved"):
                self.run_cycle(self.review())
            provision.assert_not_called()
            wire.assert_not_called()
            self.assertFalse(self.directory.exists())

    def test_retired_cli_denies_before_credentials_or_files(self):
        for argv in (
            ["pilot", "--microtest"],
            ["pilot", "dummy.json", "--execute"],
        ):
            with (
                self.subTest(argv=argv),
                patch("sys.argv", argv),
                patch("builtins.input", side_effect=AssertionError("unexpected input")) as prompt,
                patch("app.platform_storage.pilot_local_release.getpass") as secret,
                patch("app.platform_storage.pilot_local_release._read_evidence") as evidence_reader,
                patch(
                    "app.platform_storage.pilot_local_release.provision_local_pilot"
                ) as provision,
                patch("httpx.AsyncHTTPTransport") as wire,
            ):
                self.assertEqual(main(), 1)
                for mocked in (prompt, secret, evidence_reader, provision, wire):
                    mocked.assert_not_called()
