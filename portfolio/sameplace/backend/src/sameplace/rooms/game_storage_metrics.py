"""Bounded attribution of a subset of existing provider transactions, not billing."""

from collections import Counter
from threading import Lock

from ..activities.module_catalog import installed_games

GAMES = tuple(sorted(installed_games()))
SCOPES = ("command", "projection")
COUNTERS = (
    "document_reads",
    "documents_returned",
    "document_write_attempts",
    "document_writes",
    "transaction_attempts",
    "transaction_retries",
    "transaction_failures",
    "transactions_committed",
)
BUCKETS = (0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15)
PREFIX = "sameplace_game_firestore_"


def game_attribution(game, scope):
    if game in GAMES and scope in SCOPES:
        return game, scope
    return None


class GameStorageMetrics:
    def __init__(self):
        self._lock = Lock()
        self._values = Counter()
        self._buckets = Counter()
        self._sum = Counter()
        self._count = Counter()

    def attempt(self, key, reads, returned, write_attempts, retry):
        if game_attribution(*key) is None:
            return
        with self._lock:
            for name, amount in (
                ("document_reads", reads),
                ("documents_returned", returned),
                ("document_write_attempts", write_attempts),
                ("transaction_attempts", 1),
                ("transaction_retries", int(retry)),
            ):
                self._values[key, name] += amount

    def finish(self, key, writes, success, seconds):
        if game_attribution(*key) is None:
            return
        with self._lock:
            if success:
                self._values[key, "document_writes"] += writes
                self._values[key, "transactions_committed"] += 1
            else:
                self._values[key, "transaction_failures"] += 1
            self._count[key] += 1
            self._sum[key] += max(0, seconds)
            for bound in BUCKETS:
                if seconds <= bound:
                    self._buckets[key, bound] += 1

    def payload(self):
        with self._lock:
            values = self._values.copy()
            buckets = self._buckets.copy()
            counts = self._count.copy()
            sums = self._sum.copy()
        lines = []
        for name in COUNTERS:
            metric = f"{PREFIX}{name}_total"
            lines.append(f"# TYPE {metric} counter")
            for game in GAMES:
                for scope in SCOPES:
                    lines.append(
                        f'{metric}{{game="{game}",scope="{scope}"}} {values[(game, scope), name]}'
                    )
        metric = f"{PREFIX}transaction_duration_seconds"
        lines.append(f"# TYPE {metric} histogram")
        for game in GAMES:
            for scope in SCOPES:
                key = (game, scope)
                label = f'game="{game}",scope="{scope}"'
                for bound in BUCKETS:
                    lines.append(f'{metric}_bucket{{{label},le="{bound}"}} {buckets[key, bound]}')
                lines.append(f'{metric}_bucket{{{label},le="+Inf"}} {counts[key]}')
                lines.append(f"{metric}_sum{{{label}}} {sums[key]}")
                lines.append(f"{metric}_count{{{label}}} {counts[key]}")
        return ("\n".join(lines) + "\n").encode("ascii")
