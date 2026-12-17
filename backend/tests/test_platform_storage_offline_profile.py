"""Atomic profile/reference CAS and existing avatar fallback regressions."""

import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

from app.platform_storage.domain import Conflict, Disabled, Forbidden, NotFound, State
from app.platform_storage.offline_profile import (
    PROFILE_CHANGE_COST,
    PROFILE_FIELD,
    OfflineProfileAttachments,
)
from app.platform_storage.quota_store import CONTROL
from test_platform_storage_offline_file_service import make_service
from test_platform_storage_offline_upload_service import Fixture


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture(requests=30)
        self.path = "portfolio_lab_profiles/" + self.f.uid
        self.legacy = {
            "first_name": "Example",
            "avatar_source": "upload",
            "avatar_data_url": "data:image/webp;base64,AAAA",
            "revision": 4,
            "directory_organization": "fixture",
        }
        self.f.db.docs[self.path] = deepcopy(self.legacy)
        self.links = OfflineProfileAttachments(
            transactions=self.f.db,
            admission=self.f.metadata_gate,
            ingress=self.f.ingress,
            verify_actor=self.f.verify,
        )

    def upload(self):
        return self.f.upload().asset_id

    def entry(self, aid):
        return self.f.journal.get(aid)

    def test_attach_enables_current_reference_only_and_keeps_legacy(self):
        aid = self.upload()
        self.assertEqual(self.links.attach(self.f.token, 4, aid), 5)
        record = self.entry(aid).record
        self.assertEqual(record.asset.state, State.READY)
        profile = self.f.db.docs[self.path]
        self.assertEqual(profile[PROFILE_FIELD], {"asset_id": aid.hex, "revision": 5})
        for field in ("first_name", "avatar_source", "avatar_data_url", "directory_organization"):
            self.assertEqual(profile[field], self.legacy[field])
        self.assertTrue(self.links.allow_reference(self.f.uid, record.references[0]))
        reader = make_service(self.f, allow_reference=self.links.allow_reference)
        self.assertTrue(reader.read(self.f.token, aid, "avatar"))

    def test_replacement_atomically_revokes_old_and_read_only_current(self):
        first, second = self.upload(), self.upload()
        self.links.attach(self.f.token, 4, first)
        ref = self.entry(first).record.references[0]
        self.links.attach(self.f.token, 5, second)
        self.assertEqual(self.entry(first).record.asset.state, State.DELETING)
        self.assertEqual(self.entry(second).record.asset.state, State.READY)
        self.assertFalse(self.links.allow_reference(self.f.uid, ref))
        self.assertEqual(len(self.f.objects()), 4)  # no physical cleanup or refund
        self.assertEqual(
            self.f.db.docs[self.path]["avatar_data_url"], self.legacy["avatar_data_url"]
        )

    def test_stale_revision_or_bad_identity_no_change(self):
        aid = self.upload()
        with self.assertRaises(Forbidden):
            self.links.attach(object(), 4, aid)
        with self.assertRaises(Conflict):
            self.links.attach(self.f.token, 3, aid)
        self.assertEqual(self.entry(aid).record.asset.state, State.STORED)
        self.assertEqual(self.f.db.docs[self.path], self.legacy)

    def test_concurrent_replacements_one_winner(self):
        one, two = self.upload(), self.upload()

        def attach(aid):
            links = OfflineProfileAttachments(
                transactions=self.f.db,
                admission=self.f.metadata_gate,
                ingress=self.f.ingress,
                verify_actor=self.f.verify,
            )
            try:
                return links.attach(self.f.token, 4, aid)
            except Conflict:
                return None

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(attach, (one, two)))
        self.assertEqual(results.count(5), 1)
        states = {self.entry(one).record.asset.state, self.entry(two).record.asset.state}
        self.assertEqual(states, {State.READY, State.STORED})

    def test_lost_reply_keeps_atomic_result_without_reopening(self):
        aid = self.upload()
        self.f.db.lose = lambda cost: cost == PROFILE_CHANGE_COST
        with self.assertRaises(Disabled):
            self.links.attach(self.f.token, 4, aid)
        self.assertEqual(self.f.db.docs[self.path][PROFILE_FIELD]["asset_id"], aid.hex)
        self.assertEqual(self.entry(aid).record.asset.state, State.READY)
        with self.assertRaises(Conflict):
            self.links.attach(self.f.token, 4, aid)

    def test_control_and_legacy_fallback_required(self):
        aid = self.upload()
        self.f.db.docs[CONTROL]["enabled"] = False
        with self.assertRaises(Disabled):
            self.links.attach(self.f.token, 4, aid)
        self.f.db.docs[CONTROL]["enabled"] = True
        self.f.db.docs[self.path]["avatar_source"] = "none"
        with self.assertRaises(Conflict):
            self.links.attach(self.f.token, 4, aid)
        self.assertEqual(self.entry(aid).record.asset.state, State.STORED)

    def test_detach_revokes_without_removing_legacy(self):
        aid = self.upload()
        self.links.attach(self.f.token, 4, aid)
        old = self.entry(aid).record.references[0]
        self.assertEqual(self.links.detach(self.f.token, 5), 6)
        self.assertIsNone(self.f.db.docs[self.path][PROFILE_FIELD])
        self.assertFalse(self.links.allow_reference(self.f.uid, old))
        self.assertEqual(self.entry(aid).record.asset.state, State.DELETING)
        self.assertEqual(
            self.f.db.docs[self.path]["avatar_data_url"], self.legacy["avatar_data_url"]
        )
        self.assertEqual(self.links.detach(self.f.token, 6), 6)

    def test_legacy_writer_invalidates_reference_without_delete(self):
        aid = self.upload()
        self.links.attach(self.f.token, 4, aid)
        # Existing public profile CAS changing the picture removes the dormant
        # pointer. A stale READY journal alone is never sufficient to read.
        profile = self.f.db.docs[self.path]
        del profile[PROFILE_FIELD]
        profile["revision"] += 1
        reader = make_service(self.f, allow_reference=self.links.allow_reference)
        with self.assertRaises(NotFound):
            reader.read(self.f.token, aid, "avatar")
        self.assertEqual(self.entry(aid).record.asset.state, State.READY)
        self.assertEqual(len(self.f.objects()), 2)

    def test_other_account_cannot_attach(self):
        aid = self.upload()
        other = "other-fixture"
        self.f.db.docs["portfolio_lab_profiles/" + other] = deepcopy(self.legacy)
        links = OfflineProfileAttachments(
            transactions=self.f.db,
            admission=self.f.metadata_gate,
            ingress=self.f.ingress,
            verify_actor=lambda _: other,
        )
        with self.assertRaises(NotFound):
            links.attach(self.f.token, 4, aid)
        self.assertEqual(self.entry(aid).record.asset.state, State.STORED)
