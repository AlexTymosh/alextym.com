"""HTTP contracts for an explicitly constructed offline admin router."""

import json
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.platform_storage.domain import Forbidden
from app.platform_storage.offline_admin import build_offline_admin_router, inventory_projection
from app.platform_storage.offline_control import OfflineStorageControl
from app.platform_storage.offline_reconciliation import MAX_PAGES, PAGE_SIZE
from app.platform_storage.quota_store import CONTROL, STOP_COST
from test_platform_storage_offline_reconciliation import key, service
from test_platform_storage_offline_upload_service import Fixture

PREFIX = "/api/platform/files/v1/admin"
AUTH = {"Authorization": "Bearer fixture"}
STOP = AUTH | {"X-Storage-Confirm": "stop"}


class Metrics:
    def __init__(self):
        self.events = []

    def record(self, action, outcome):
        self.events.append((action, outcome))


class AdminTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.metrics = Metrics()

        def verify(token):
            if token != "Bearer fixture":
                raise Forbidden("Invalid credential")
            return self.f.uid

        self.audit = service(self.f, verify_operator=verify)
        self.app = FastAPI()
        self.app.include_router(
            build_offline_admin_router(
                self.audit,
                OfflineStorageControl(
                    ledger=self.f.ledger, ingress=self.f.ingress, verify_operator=verify
                ),
                self.metrics,
            )
        )
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def test_usage_is_explicit_no_cache_no_provider(self):
        response = self.client.get(PREFIX + "/usage", headers=AUTH)
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["cache-control"])
        self.assertTrue(response.json()["control_active"])
        self.assertTrue(all(isinstance(r["charged"], str) for r in response.json()["budgets"]))
        self.assertEqual(len(self.f.db.calls), 1)
        self.assertNotIn(self.f.uid, response.text)
        self.assertEqual(self.metrics.events, [("usage", "ok")])

    def test_unauthorized_no_transaction(self):
        for headers, status in (({}, 401), ({"Authorization": "Bearer wrong"}, 404)):
            self.assertEqual(
                self.client.get(PREFIX + "/usage", headers=headers).status_code, status
            )
        self.assertFalse(self.f.db.calls)

    def test_post_requires_explicit_action(self):
        response = self.client.post(PREFIX + "/control/stop", headers=AUTH)
        self.assertEqual(response.status_code, 422)
        self.assertTrue(self.f.db.docs[CONTROL]["enabled"])
        self.assertFalse(self.f.db.calls)

    def test_stop_unknown_not_success(self):
        self.f.db.lose = lambda cost: cost == STOP_COST
        response = self.client.post(PREFIX + "/control/stop", headers=STOP)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["confirmation"], "control_unknown")
        self.assertFalse(response.json()["in_flight_quiescence_proven"])
        self.assertFalse(self.f.db.docs[CONTROL]["enabled"])

    def test_successful_stop_never_offers_restart(self):
        response = self.client.post(PREFIX + "/control/stop", headers=STOP)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["restart_available"])
        self.assertFalse(response.json()["in_flight_quiescence_proven"])
        self.assertEqual(self.client.post(PREFIX + "/control/start", headers=STOP).status_code, 404)

    def test_inventory_projection_hides_cursor(self):
        for _ in range(PAGE_SIZE * MAX_PAGES + 1):
            self.f.storage.put_new(key(), b"x")
        report = self.audit.audit("Bearer fixture")
        self.assertIsNotNone(report.next_cursor)
        payload = inventory_projection(report)
        self.assertTrue(payload["has_more"])
        self.assertNotIn(report.next_cursor, json.dumps(payload))
        self.assertNotIn("next_cursor", payload)

    def test_reconcile_is_read_only_and_explicit(self):
        response = self.client.post(
            PREFIX + "/reconcile", headers=AUTH | {"X-Storage-Confirm": "dry-run"}
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["terminal_page"])
        self.assertEqual(response.json()["observed_objects"], 0)
        self.assertEqual(self.metrics.events, [("reconcile", "ok")])
