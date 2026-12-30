"""Reference-only release tests. HMAC witnesses are synthetic, not R2 proof."""

import hmac
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier
from uuid import uuid4

from test_platform_storage_offline_file_service import make_service, ready
from test_platform_storage_offline_upload_service import Fixture

from app.platform_storage.domain import Conflict, Disabled, Forbidden, Invalid, NotFound
from app.platform_storage.metadata_journal import deletion_path
from app.platform_storage.offline_quota_release import (
    MAX_PROOF_BYTES,
    PREPARE_COST,
    RELEASE_COST,
    OfflineQuotaRelease,
    ReleaseResult,
    release_path,
)
from app.platform_storage.quota_store import CONTROL, reservation_path, scope_path

STORAGE = "storage_bytes:physical"
# Deliberately synthetic test key. This issuer exists only in tests and never
# claims to establish a real cross-worker provider fence.
TEST_KEY = b"synthetic-release-witness-key"


def sign(candidate):
    return hmac.digest(TEST_KEY, candidate.binding_digest.encode("ascii"), "sha256")


def verify(binding, evidence):
    return hmac.compare_digest(sign(binding.candidate), evidence)


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture(requests=64)
        self.namespace = uuid4()
        self.token = object()
        self.entry = ready(self.f)
        self.aid = self.entry.record.asset.asset_id
        make_service(self.f).delete(self.f.token, self.aid)
        self.amount = sum(v.info.size for v in self.entry.record.variants)
        self.service = self.make_release()

    def operator(self, credential):
        if credential is not self.token:
            raise Forbidden("Not operator")
        return "fixture-operator"

    def make_release(self, **kwargs):
        return OfflineQuotaRelease(
            **(
                dict(
                    transactions=self.f.db,
                    admission=self.f.quota_gate,
                    ingress=self.f.ingress,
                    namespace=self.namespace,
                    verify_operator=self.operator,
                    verify_absence=verify,
                )
                | kwargs
            )
        )

    def proof(self):
        return sign(self.service.inspect(self.token, self.aid))

    def scope_docs(self):
        return {
            scope_path(s): deepcopy(self.f.db.docs[scope_path(s)]) for s in self.f.scope.scopes()
        }

    def assert_decrement(self, before):
        for path, old in before.items():
            old["used"][STORAGE] -= self.amount
            self.assertEqual(self.f.db.docs[path], old)

    def test_exact_storage_only_release_and_replay(self):
        # Another asset keeps its own physical charge.
        self.f.upload()
        before = self.scope_docs()
        proof = self.proof()
        result = self.service.release(self.token, self.aid, proof)
        self.assertEqual(result, ReleaseResult(self.amount, True))
        self.assertEqual(self.f.db.calls[-2:], [PREPARE_COST, RELEASE_COST])
        self.assert_decrement(before)
        marker = self.f.db.docs[release_path(self.aid)]
        self.assertEqual(marker["storage_bytes"], self.amount)
        self.assertNotIn("key", marker)
        after = deepcopy(self.f.db.docs)
        restarted = self.make_release()
        self.assertEqual(
            restarted.release(self.token, self.aid, proof), ReleaseResult(self.amount, False)
        )
        self.assertEqual(self.f.db.docs, after)

    def test_candidate_is_not_proof_no_verifier_or_bad_proof(self):
        before = deepcopy(self.f.db.docs)
        candidate = self.service.inspect(self.token, self.aid)
        self.assertEqual(candidate.candidate_bytes, self.amount)
        proof = sign(candidate)
        for service, witness in (
            (self.make_release(verify_absence=None), proof),
            (self.service, candidate.binding_digest.encode()),
            (self.make_release(verify_absence=lambda *_: 1), proof),
        ):
            with self.subTest(service=service):
                with self.assertRaises(Disabled):
                    service.release(self.token, self.aid, witness)
                self.assertEqual(self.f.db.docs, before)

    def test_invalid_evidence_is_bounded_before_db(self):
        calls = len(self.f.db.calls)
        for evidence in (b"", b"x" * (MAX_PROOF_BYTES + 1), "not-bytes"):
            with self.subTest(evidence_type=type(evidence)):
                with self.assertRaises(Invalid):
                    self.service.release(self.token, self.aid, evidence)
        self.assertEqual(len(self.f.db.calls), calls)

    def test_missing_and_corrupt_receipt(self):
        path = deletion_path(self.aid)
        proof = self.proof()
        original = deepcopy(self.f.db.docs[path])
        del self.f.db.docs[path]
        with self.assertRaises(NotFound):
            self.service.release(self.token, self.aid, proof)
        self.f.db.docs[path] = original
        original["asset"]["variants"][0]["sha256"] = "0" * 64
        before = deepcopy(self.f.db.docs)
        with self.assertRaises(Disabled):
            self.service.release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_undeleted_asset_not_eligible(self):
        other = self.f.upload().asset_id
        with self.assertRaises(Conflict):
            self.service.inspect(self.token, other)

    def test_missing_and_mismatched_put_reservations(self):
        proof = self.proof()
        path = reservation_path(self.entry.record.variants[0].key.attempt_id)
        original = deepcopy(self.f.db.docs[path])
        mutations = (
            ("state", "uncertain"),
            ("state", "reserved"),
            ("state", "claimed"),
            ("state", "abandoned"),
            ("id", uuid4().hex),
            ("fingerprint", "0" * 64),
            ("user", "other-fixture"),
            ("project", "sameplace"),
            ("purpose", "gallery"),
            ("object_bytes", original["object_bytes"] + 1),
            ("operation", "get"),
            ("generation", 2),
            ("billing_id", "other-period"),
            ("daily_id", "other-day"),
        )
        for field, value in mutations:
            with self.subTest(field=field, value=value):
                self.f.db.docs[path] = deepcopy(original)
                self.f.db.docs[path][field] = value
                before = deepcopy(self.f.db.docs)
                with self.assertRaises(Disabled):
                    self.service.release(self.token, self.aid, proof)
                self.assertEqual(before, self.f.db.docs)
        del self.f.db.docs[path]
        before = deepcopy(self.f.db.docs)
        with self.assertRaises(Disabled):
            self.service.release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_other_asset_and_namespace_proof_rejected(self):
        proof = self.proof()
        other = self.f.upload().asset_id
        make_service(self.f).delete(self.f.token, other)
        before = deepcopy(self.f.db.docs)
        with self.assertRaises(Disabled):
            self.service.release(self.token, other, proof)
        with self.assertRaises(Disabled):
            self.make_release(namespace=uuid4()).release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_corrupt_missing_or_undercharged_scope_refuses_all_writes(self):
        proof = self.proof()
        path = scope_path(self.f.scope.scopes()[-1])
        original = deepcopy(self.f.db.docs[path])
        for damage in ("missing", "counter", "underflow", "epoch", "nonstorage"):
            with self.subTest(damage=damage):
                self.f.db.docs[path] = deepcopy(original)
                if damage == "missing":
                    del self.f.db.docs[path]
                elif damage == "counter":
                    del self.f.db.docs[path]["used"][STORAGE]
                elif damage == "underflow":
                    self.f.db.docs[path]["used"][STORAGE] = self.amount - 1
                elif damage == "epoch":
                    self.f.db.docs[path]["generation"] += 1
                else:
                    self.f.db.docs[path]["used"]["class_a:daily"] = 0
                before = deepcopy(self.f.db.docs)
                with self.assertRaises(Disabled):
                    self.service.release(self.token, self.aid, proof)
                self.assertEqual(self.f.db.docs, before)

    def test_stop_between_prepare_and_commit(self):
        proof = self.proof()
        before = self.scope_docs()

        def stop(binding, evidence):
            self.f.ledger.stop()
            return verify(binding, evidence)

        with self.assertRaises(Disabled):
            self.make_release(verify_absence=stop).release(self.token, self.aid, proof)
        self.assertFalse(self.f.db.docs[CONTROL]["enabled"])
        self.assertEqual(before, self.scope_docs())
        self.assertNotIn(release_path(self.aid), self.f.db.docs)

    def test_period_fence_between_prepare_and_commit(self):
        proof = self.proof()
        before = self.scope_docs()

        def rollover(binding, evidence):
            self.f.db.docs[CONTROL]["daily"]["id"] = "other-day"
            return verify(binding, evidence)

        with self.assertRaises(Disabled):
            self.make_release(verify_absence=rollover).release(self.token, self.aid, proof)
        self.assertEqual(before, self.scope_docs())
        self.assertNotIn(release_path(self.aid), self.f.db.docs)

    def test_unauthenticated_operator_before_db_and_revocation_before_commit(self):
        proof = self.proof()
        before = deepcopy(self.f.db.docs)
        calls = len(self.f.db.calls)
        with self.assertRaises(Forbidden):
            self.service.release(object(), self.aid, proof)
        self.assertEqual(len(self.f.db.calls), calls)

        def revoke(binding, evidence):
            self.token = object()
            return verify(binding, evidence)

        with self.assertRaises(Forbidden):
            self.make_release(verify_absence=revoke).release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_verifier_unavailable_retains_charges(self):
        proof = self.proof()
        before = deepcopy(self.f.db.docs)

        def unavailable(*_):
            raise TimeoutError("synthetic verifier outage")

        with self.assertRaises(Disabled):
            self.make_release(verify_absence=unavailable).release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_corrupt_marker_is_not_overwritten(self):
        proof = self.proof()
        self.f.db.docs[release_path(self.aid)] = {"schema": 1}
        before = deepcopy(self.f.db.docs)
        with self.assertRaises(Conflict):
            self.service.release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)

    def test_unknown_commit_outcome_has_durable_once_only_marker(self):
        proof = self.proof()
        before = self.scope_docs()
        self.f.db.lose = lambda cost: cost == RELEASE_COST
        with self.assertRaises(Disabled):
            self.service.release(self.token, self.aid, proof)
        self.assert_decrement(before)
        after = deepcopy(self.f.db.docs)
        self.assertEqual(
            self.make_release().release(self.token, self.aid, proof),
            ReleaseResult(self.amount, False),
        )
        self.assertEqual(self.f.db.docs, after)

    def test_aborted_commit_does_not_release_any_scope(self):
        proof = self.proof()
        before = deepcopy(self.f.db.docs)
        db = self.f.db

        class AbortCommit:
            def run(self, callback, cost):
                def abort(tx):
                    result = callback(tx)
                    if cost == RELEASE_COST:
                        raise TimeoutError("synthetic aborted commit")
                    return result

                return db.run(abort, cost)

        with self.assertRaises(Disabled):
            self.make_release(transactions=AbortCommit()).release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)
        self.assertEqual(
            self.make_release().release(self.token, self.aid, proof),
            ReleaseResult(self.amount, True),
        )

    def test_concurrent_release_only_one_decrement(self):
        proof = self.proof()
        before = self.scope_docs()
        barrier = Barrier(2)

        def concurrent_verify(binding, evidence):
            barrier.wait(timeout=5)
            return verify(binding, evidence)

        def release(_):
            return self.make_release(verify_absence=concurrent_verify).release(
                self.token, self.aid, proof
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(release, range(2)))
        self.assertEqual(sorted(r.applied for r in results), [False, True])
        self.assert_decrement(before)

    def test_independent_admission_denial_before_commit(self):
        proof = self.proof()
        before = deepcopy(self.f.db.docs)
        calls = len(self.f.db.calls)

        class DenyCommit:
            def consume(self, cost):
                if cost == RELEASE_COST:
                    raise Disabled("Synthetic exhausted admission")

        with self.assertRaises(Disabled):
            self.make_release(admission=DenyCommit()).release(self.token, self.aid, proof)
        self.assertEqual(self.f.db.calls[calls:], [PREPARE_COST])
        self.assertEqual(before, self.f.db.docs)

    def test_lost_preparation_reply_cannot_release(self):
        proof = self.proof()
        before = deepcopy(self.f.db.docs)
        self.f.db.lose = lambda cost: cost == PREPARE_COST
        with self.assertRaises(Disabled):
            self.service.release(self.token, self.aid, proof)
        self.assertEqual(before, self.f.db.docs)
