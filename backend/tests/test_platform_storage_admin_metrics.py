import unittest

from prometheus_client import CollectorRegistry, generate_latest

from app.platform_storage.admin_metrics import StorageAdminMetrics
from app.platform_storage.domain import Invalid


class AdminMetricsTests(unittest.TestCase):
    def test_only_fixed_labels_no_io(self):
        registry = CollectorRegistry()
        metrics = StorageAdminMetrics(registry)
        metrics.record("usage", "ok")
        metrics.record("stop", "unknown")
        with self.assertRaises(Invalid):
            metrics.record("user-uid", "ok")
        with self.assertRaises(Invalid):
            metrics.record("stop", "secret")
        text = generate_latest(registry).decode()
        self.assertIn('action="usage",outcome="ok"', text)
        self.assertIn('action="stop",outcome="unknown"', text)
        self.assertNotIn("user-uid", text)
        self.assertNotIn("secret", text)
