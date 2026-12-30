"""Stop acknowledgements and suffix-only inventory, using real quota contracts."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from app.platform_storage.domain import Disabled, Forbidden, Invalid, Uncertain
from app.platform_storage.offline_control import OfflineStorageControl
from app.platform_storage.offline_reconciliation import MAX_PAGES, PAGE_SIZE
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy, SQLiteTransactionAdmission
from app.platform_storage.quota_store import (
    CONTROL,
    STOP_COST,
    StopConfirmation,
    TransactionalQuotaLedger,
    TransactionCost,
)
from test_platform_storage_offline_reconciliation import key, reservations, service
from test_platform_storage_offline_upload_service import Fixture


class StopTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()

    def control(self, **kwargs):
        return OfflineStorageControl(
            **(
                dict(ledger=self.f.ledger, ingress=self.f.ingress, verify_operator=self.f.verify)
                | kwargs
            )
        )

    def test_both_acknowledged(self):
        f = self.f
        self.assertEqual(self.control().stop(f.token), StopConfirmation.BOTH_ACKNOWLEDGED)
        self.assertFalse(f.db.docs[CONTROL]["enabled"])
        self.assertEqual(f.db.calls, [STOP_COST])
        with self.assertRaises(Uncertain):
            f.upload()
        self.assertFalse(f.objects())

    def test_authority_denial_or_lost_reply_never_dispatches(self):
        f = self.f
        f.quota_gate.count = 0
        self.assertEqual(self.control().stop(f.token), StopConfirmation.AUTHORITY_UNKNOWN)
        self.assertTrue(f.db.docs[CONTROL]["enabled"])
        self.assertEqual(f.db.calls, [])

    def test_durable_authority_latched_but_reply_lost(self):
        f = self.f
        with TemporaryDirectory() as folder:
            path = Path(folder) / "admission.db"
            policy = AdmissionPolicy(uuid4(), VerifiedPeriod("test", 1, 1000), 100, 100, 3, 3)
            SQLiteTransactionAdmission.provision(path, policy)
            authority = SQLiteTransactionAdmission(path, policy, clock_ms=lambda: 100)

            class LostReply:
                def consume(self, cost):
                    authority.consume(cost)
                    raise TimeoutError("Synthetic lost authority acknowledgement")

            ledger = TransactionalQuotaLedger(f.db, LostReply())
            result = self.control(ledger=ledger).stop(f.token)
            self.assertEqual(result, StopConfirmation.AUTHORITY_UNKNOWN)
            self.assertTrue(f.db.docs[CONTROL]["enabled"])
            self.assertFalse(f.db.calls)
            reopened = SQLiteTransactionAdmission(path, policy, clock_ms=lambda: 100)
            self.assertTrue(reopened.usage().stopped)
            with self.assertRaises(Disabled):
                reopened.consume(TransactionCost(1, 0))

    def test_lost_commit_reply_not_confirmed(self):
        f = self.f
        f.db.lose = lambda cost: cost == STOP_COST
        self.assertEqual(self.control().stop(f.token), StopConfirmation.CONTROL_UNKNOWN)
        self.assertFalse(f.db.docs[CONTROL]["enabled"])
        self.assertEqual(f.db.calls, [STOP_COST])

    def test_denied_operator_cannot_latch_stop(self):
        f = self.f
        for ctl, token in (
            (self.control(), object()),
            (self.control(verify_operator=lambda _: "demo-member"), f.token),
        ):
            with self.assertRaises(Forbidden):
                ctl.stop(token)
        self.assertTrue(f.db.docs[CONTROL]["enabled"])
        self.assertEqual(f.db.calls, [])

    def test_revocation_after_stop_does_not_undo_it(self):
        calls = iter([self.f.uid, "demo-member"])
        with self.assertRaises(Forbidden):
            self.control(verify_operator=lambda _: next(calls)).stop(self.f.token)
        self.assertFalse(self.f.db.docs[CONTROL]["enabled"])


class ContinuationTests(unittest.TestCase):
    def test_terminal_suffix_does_not_mark_earlier_variants_missing(self):
        f = Fixture(requests=20)
        asset = f.upload().asset_id
        original = f.journal.get(asset)
        # All actual variants precede the diagnostic starting key.
        for _ in range(PAGE_SIZE * MAX_PAGES + 1):
            f.storage.put_new(key(), b"x")
        audit = service(f)
        # A canonical extreme key yields a terminal suffix regardless of the
        # order of random fixture UUIDs.
        start = (
            "account/ffffffffffff4fffbfffffffffffffff/ffffffffffff4fffbfffffffffffffff/avatar.webp"
        )
        before = len(reservations(f))
        result = audit.audit(f.token, (asset,), after=start)
        self.assertTrue(result.inventory_complete)
        self.assertFalse(result.coverage_from_start)
        self.assertTrue(result.needs_review)
        self.assertEqual(result.missing_confirmed_variants, 0)
        self.assertEqual(result.observed_objects, 0)
        self.assertEqual(len(reservations(f)), before + 1)
        self.assertEqual(f.journal.get(asset), original)

    def test_resume_continues_with_fresh_bounded_accounted_pages(self):
        f = Fixture()
        for _ in range(PAGE_SIZE * MAX_PAGES + 1):
            f.storage.put_new(key(), b"x")
        audit = service(f)
        first = audit.audit(f.token)
        self.assertIsNotNone(first.next_cursor)
        self.assertFalse(first.inventory_complete)
        second = audit.audit(f.token, after=first.next_cursor)
        self.assertEqual(second.observed_objects, 1)
        self.assertTrue(second.inventory_complete)
        self.assertFalse(second.coverage_from_start)
        self.assertIsNone(second.next_cursor)
        self.assertEqual(len(reservations(f)), MAX_PAGES + 1)

    def test_invalid_cursor_no_reads(self):
        f = Fixture()
        with self.assertRaises(Invalid):
            service(f).audit(f.token, (uuid4(),), after="bad")
        self.assertFalse(f.db.calls)
