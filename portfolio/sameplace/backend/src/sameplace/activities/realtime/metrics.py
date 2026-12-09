"""Bounded process-local realtime telemetry, with no identity or provider I/O."""

from collections import Counter
from contextlib import asynccontextmanager, contextmanager
from math import isfinite
from threading import Lock
from time import perf_counter

PREFIX = "sameplace_realtime_"
BUCKETS = (0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.033, 0.05, 0.1, 0.25, 0.5, 1, 2, 5)
OPERATIONS = ("scheduler", "control", "projection", "delivery_check", "other")
WORKER_NAMES = {
    "_step": "scheduler",
    "_control": "control",
    "_latest": "projection",
    "current": "delivery_check",
}
HISTOGRAMS = {
    "worker_wait": OPERATIONS,
    "worker_duration": OPERATIONS,
    "engine_tick": ("advance",),
    "snapshot_send": ("asgi",),
}
SNAPSHOT_OUTCOMES = ("sent", "busy", "fenced", "timeout", "error", "cancelled")


class RealtimeMetrics:
    def __init__(self):
        self._lock = Lock()
        self._counts = Counter()
        self._sums = Counter()
        self._buckets = Counter()
        self._snapshots = Counter()
        self._bytes = 0
        self._ticks = 0
        self._dropped = 0
        self._failures = 0
        self._waiting = 0
        self._matches = 0
        self._reservations = 0

    def observe(self, name, operation, seconds):
        if operation not in HISTOGRAMS.get(name, ()) or not isfinite(seconds) or seconds < 0:
            return
        key = (name, operation)
        with self._lock:
            self._counts[key] += 1
            self._sums[key] += seconds
            for bound in BUCKETS:
                if seconds <= bound:
                    self._buckets[key, bound] += 1

    @contextmanager
    def measure(self, name, operation):
        start = perf_counter()
        try:
            yield
        finally:
            self.observe(name, operation, perf_counter() - start)

    def snapshot(self, outcome, size=0):
        if outcome not in SNAPSHOT_OUTCOMES:
            return
        with self._lock:
            self._snapshots[outcome] += 1
            if outcome == "sent":
                self._bytes += max(0, size)

    def scheduler(self, ticks, dropped, failures, matches, reservations):
        with self._lock:
            self._ticks += ticks
            self._dropped += dropped
            self._failures += failures
            self._matches = matches
            self._reservations = reservations

    def scheduler_error(self):
        with self._lock:
            self._failures += 1

    @asynccontextmanager
    async def worker(self, lock, operation):
        """Observe waiters without changing the existing lock/cancellation contract."""
        if operation not in OPERATIONS:
            operation = "other"
        started = perf_counter()
        with self._lock:
            self._waiting += 1
        queued = True
        try:
            async with lock:
                with self._lock:
                    self._waiting -= 1
                queued = False
                self.observe("worker_wait", operation, perf_counter() - started)
                with self.measure("worker_duration", operation):
                    yield
        finally:
            if queued:
                with self._lock:
                    self._waiting -= 1

    def payload(self):
        with self._lock:
            counts, sums, buckets = self._counts.copy(), self._sums.copy(), self._buckets.copy()
            snapshots = self._snapshots.copy()
            values = (
                ("snapshot_payload_bytes_total", "counter", self._bytes),
                ("ticks_total", "counter", self._ticks),
                ("dropped_ticks_total", "counter", self._dropped),
                ("scheduler_failures_total", "counter", self._failures),
                ("worker_waiters", "gauge", self._waiting),
                ("matches", "gauge", self._matches),
                ("reservations", "gauge", self._reservations),
            )
        lines = []
        for name, kind, value in values:
            lines.extend((f"# TYPE {PREFIX}{name} {kind}", f"{PREFIX}{name} {value}"))
        name = PREFIX + "snapshot_outcomes_total"
        lines.append(f"# TYPE {name} counter")
        for outcome in SNAPSHOT_OUTCOMES:
            lines.append(f'{name}{{outcome="{outcome}"}} {snapshots[outcome]}')
        for family, operations in HISTOGRAMS.items():
            name = PREFIX + family + "_seconds"
            lines.append(f"# TYPE {name} histogram")
            for operation in operations:
                key = (family, operation)
                labels = f'operation="{operation}"'
                for bound in BUCKETS:
                    lines.append(f'{name}_bucket{{{labels},le="{bound}"}} {buckets[key, bound]}')
                lines.append(f'{name}_bucket{{{labels},le="+Inf"}} {counts[key]}')
                lines.append(f"{name}_count{{{labels}}} {counts[key]}")
                lines.append(f"{name}_sum{{{labels}}} {sums[key]}")
        return ("\n".join(lines) + "\n").encode("ascii")


realtime_metrics = RealtimeMetrics()
