"""Storage administration metrics with fixed, low-cardinality labels.

Register explicitly in the existing host registry only when the real service is
approved. Scraping must never read Firestore or dispatch provider requests.
"""

from prometheus_client import CollectorRegistry, Counter

from .domain import Invalid

ACTIONS = frozenset({"usage", "reconcile", "stop"})
OUTCOMES = frozenset({"ok", "acknowledged", "unknown", "denied", "invalid"})


class StorageAdminMetrics:
    def __init__(self, registry: CollectorRegistry) -> None:
        self._requests = Counter(
            "platform_storage_admin_requests_total",
            "Completed storage administration requests by fixed action and result.",
            ("action", "outcome"),
            registry=registry,
        )

    def record(self, action: str, outcome: str) -> None:
        if action not in ACTIONS or outcome not in OUTCOMES:
            raise Invalid("Unknown storage metric label")
        self._requests.labels(action=action, outcome=outcome).inc()
