"""Process-local shared music telemetry; only finite, predefined labels."""

from collections import Counter
from contextlib import contextmanager
from math import isfinite
from threading import Lock
from time import monotonic

OPERATIONS = frozenset(
    {
        "view",
        "catalogue_page",
        "radio_metadata",
        "consent",
        "begin",
        "append",
        "commit",
        "abort",
        "restore",
        "moderate",
        "select",
        "queue_select",
        "queue_select_owner",
        "queue_play_next",
        "queue_move",
        "queue_remove",
        "queue_add",
        "radio_play",
        "play",
        "pause",
        "stop",
        "seek",
        "next",
        "previous",
        "shuffle",
        "repeat",
        "event_ready",
        "event_failed",
        "event_ended",
        "other",
    }
)
READINESS = frozenset({"idle", "preparing", "ready", "recovering", "failed"})
FALLBACK_REASONS = frozenset(
    {
        "deadline",
        "stale_source",
        "radio_unavailable",
        "explicit_loss",
        "publisher_failed",
        "inactive",
    }
)
BUCKETS = (0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 20, 30, 60)
COUNTER_FIELDS = {
    "api_requests": ("operation", "outcome"),
    "readiness_transitions": ("previous", "current"),
    "source_changes": ("previous", "current"),
    "fallback": ("reason", "result"),
    "recovery": ("outcome",),
}
HISTOGRAM_FIELDS = {
    "api_duration_seconds": "operation",
    "ready_seconds": "phase",
    "recovery_seconds": "outcome",
}


def operation(command):
    op = getattr(command, "op", None)
    action = getattr(command, "action", None)
    if op == "command":
        op = action
    elif op == "event":
        op = "event_" + action if isinstance(action, str) else None
    return op if isinstance(op, str) and op in OPERATIONS else "other"


def outcome(error):
    status = getattr(error, "status", getattr(error, "status_code", None))
    code = getattr(error, "code", None)
    if status == 409 and code in ("MUSIC_CONFLICT", "REQUEST_CONFLICT", "RETRY_REALTIME"):
        return "conflict"
    if status in (401, 403):
        return "denied"
    if status == 429:
        return "limited"
    if status in (404, 409):
        return "unavailable"
    if isinstance(status, int) and 400 <= status < 500:
        return "invalid"
    return "error"


def source_kind(state):
    if state.personal is not None:
        return "personal"
    return "radio" if state.radio is not None else "none"


class MusicMetrics:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.lock = Lock()
        self.counters = Counter()
        self.buckets = Counter()
        self.counts = Counter()
        self.sums = Counter()

    def _observe(self, metric, label, seconds):
        if not isfinite(seconds) or seconds < 0:
            return
        self.counts[metric, label] += 1
        self.sums[metric, label] += seconds
        for bound in BUCKETS:
            if seconds <= bound:
                self.buckets[metric, label, bound] += 1

    @contextmanager
    def request(self, command):
        op = operation(command)
        start = self.clock()
        result = "ok"
        try:
            yield
        except Exception as error:
            result = outcome(error)
            raise
        finally:
            elapsed = max(0, self.clock() - start)
            with self.lock:
                self.counters["api_requests", op, result] += 1
                self._observe("api_duration_seconds", op, elapsed)

    def transition(self, before, after, now, fallback_reason=None):
        """Called only after authoritative commit, never from a read or replay."""
        previous, current = source_kind(before), source_kind(after)
        with self.lock:
            if previous != current:
                self.counters["source_changes", previous, current] += 1
            if (
                before.readiness != after.readiness
                and before.readiness in READINESS
                and after.readiness in READINESS
            ):
                self.counters["readiness_transitions", before.readiness, after.readiness] += 1
            fallback = fallback_reason in FALLBACK_REASONS
            if fallback:
                result = "radio" if current == "radio" else "stopped"
                self.counters["fallback", fallback_reason, result] += 1
            ready = (
                before.readiness == "preparing"
                and after.readiness == "ready"
                and previous == current == "personal"
                and before.epoch == after.epoch
            )
            if ready:
                phase = "recovery" if before.recovery else "initial"
                self._observe("ready_seconds", phase, now - before.anchor)
            if after.recovery and not before.recovery:
                self.counters["recovery", "started"] += 1
            elif before.recovery and not after.recovery:
                result = "restored" if ready else "fallback" if fallback else "cancelled"
                self.counters["recovery", result] += 1
                # The original 30s deadline survives restore and repeated loss.
                if before.deadline is not None:
                    self._observe("recovery_seconds", result, now - (before.deadline - 30))

    def payload(self):
        with self.lock:
            counters = self.counters.copy()
            buckets, counts, sums = self.buckets.copy(), self.counts.copy(), self.sums.copy()
        lines = []
        for metric, fields in COUNTER_FIELDS.items():
            name = f"sameplace_music_{metric}_total"
            lines.append(f"# TYPE {name} counter")
            for (kind, *values), count in sorted(counters.items()):
                if kind == metric:
                    labels = ",".join(
                        f'{field}="{value}"' for field, value in zip(fields, values, strict=True)
                    )
                    lines.append(f"{name}{{{labels}}} {count}")
        for metric, field in HISTOGRAM_FIELDS.items():
            name = f"sameplace_music_{metric}"
            lines.append(f"# TYPE {name} histogram")
            for (kind, label), count in sorted(counts.items()):
                if kind != metric:
                    continue
                labels = f'{field}="{label}"'
                for bound in BUCKETS:
                    lines.append(
                        f'{name}_bucket{{{labels},le="{bound}"}} {buckets[metric, label, bound]}'
                    )
                lines.append(f'{name}_bucket{{{labels},le="+Inf"}} {count}')
                lines.append(f"{name}_count{{{labels}}} {count}")
                lines.append(f"{name}_sum{{{labels}}} {sums[metric, label]}")
        return ("\n".join(lines) + "\n").encode("ascii")


music_metrics = MusicMetrics()
