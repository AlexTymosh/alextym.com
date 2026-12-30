"""Bounded, process-local Firestore telemetry. No provider dependency or private labels."""

from collections import Counter
from datetime import datetime, timezone
from threading import Lock
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..activities.realtime.metrics import realtime_metrics
from .game_storage_metrics import GameStorageMetrics
from .music_metrics import music_metrics
from .transition_metrics import transition_metrics

OPERATIONS = frozenset(
    {
        "room_core",
        "authorization",
        "profiles",
        "social",
        "decor",
        "chat",
        "activity_host",
        "game_projection",
        "recovery",
        "assistant",
        "calendar",
        "catalogue",
        "edition_library",
        "other",
    }
)
COUNTERS = (
    "document_reads",
    "documents_returned",
    "document_write_attempts",
    "document_writes",
    "transaction_attempts",
    "transaction_retries",
    "transaction_failures",
    "state_cache_hits",
    "state_cache_misses",
    "projection_batches",
    "projection_requests",
    "profile_coalesced",
    "optional_deferred",
)
try:
    PACIFIC = ZoneInfo("America/Los_Angeles")
except ZoneInfoNotFoundError:
    PACIFIC = None


def operation_for(callback):
    name = getattr(callback, "__qualname__", "")
    owner, _, method = name.partition(".")
    if owner == "ActivityHost":
        if method.startswith(("view.", "live_views.")):
            return "game_projection"
        if method.startswith(
            (
                "reconcile.",
                "maintain_activity.",
                "runtime_status.",
                "resume_admitted_preferans.",
                "finalize_deadline.",
                "interrupt_meeting.",
            )
        ):
            return "recovery"
        return "activity_host"
    if owner == "SocialService":
        if method.startswith("access."):
            return "authorization"
        if method.startswith(("chat.", "send.", "hide.", "cleanup_chat.")):
            return "chat"
        return "social"
    if owner == "DirectoryService":
        return "profiles" if method.startswith("people_profiles.") else "social"
    if owner == "RoomService":
        return "room_core"
    if owner.startswith("Decor"):
        return "decor"
    if owner == "AssistantService":
        return "assistant"
    if owner == "CalendarService":
        return "calendar"
    if owner == "EditionLibrary":
        return "edition_library"
    if owner == "CatalogueService":
        return "catalogue"
    return "other"


class StorageMetrics:
    def __init__(self, now=None):
        self._lock = Lock()
        self.games = GameStorageMetrics()
        self._values = Counter()
        self._duration = Counter()
        self._count = Counter()
        self._day = None
        self._today = 0
        self._now = now or (lambda: datetime.now(timezone.utc))

    def _roll_day(self):
        if PACIFIC is None:
            return
        day = self._now().astimezone(PACIFIC).date()
        if day != self._day:
            self._day = day
            self._today = 0

    def add(self, operation, metric, amount=1):
        operation = operation if operation in OPERATIONS else "other"
        if metric not in COUNTERS or amount < 0:
            raise ValueError("Invalid storage metric")
        with self._lock:
            self._values[operation, metric] += amount
            if metric == "document_reads":
                self._roll_day()
                self._today += amount

    def duration(self, operation, seconds):
        operation = operation if operation in OPERATIONS else "other"
        with self._lock:
            self._duration[operation] += max(0, seconds)
            self._count[operation] += 1

    def today(self):
        with self._lock:
            self._roll_day()
            return self._today if PACIFIC is not None else None

    def optional_deferred(self, threshold=45000):
        today = self.today()
        return today is not None and today >= threshold

    def payload(self):
        with self._lock:
            self._roll_day()
            values, duration, count = self._values.copy(), self._duration.copy(), self._count.copy()
            today = self._today if PACIFIC is not None else None
        lines = []
        for metric in COUNTERS:
            name = f"sameplace_firestore_{metric}_total"
            lines.append(f"# TYPE {name} counter")
            for op in sorted(OPERATIONS):
                if (op, metric) in values:
                    lines.append(f'{name}{{module="{op}"}} {values[op, metric]}')
        lines.append("# TYPE sameplace_firestore_transaction_duration_seconds summary")
        for op in sorted(count):
            lines.append(
                f'sameplace_firestore_transaction_duration_seconds_count{{module="{op}"}} {count[op]}'
            )
            lines.append(
                f'sameplace_firestore_transaction_duration_seconds_sum{{module="{op}"}} {duration[op]}'
            )
        lines.append("# TYPE sameplace_firestore_process_daily_reads gauge")
        if today is not None:
            lines.append(f"sameplace_firestore_process_daily_reads {today}")
        return (
            ("\n".join(lines) + "\n").encode("ascii")
            + self.games.payload()
            + transition_metrics.payload()
            + realtime_metrics.payload()
            + music_metrics.payload()
        )


storage_metrics = StorageMetrics()
