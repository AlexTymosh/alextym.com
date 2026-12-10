"""Bounded transition telemetry; no private identifiers or provider dependencies."""

from collections import Counter
from contextlib import contextmanager
from threading import Lock
from time import monotonic

FAMILIES = {"social", "activity"}
GUARDS = {"stale", "revoked", "conflict", "replayed", "committed"}
LOCATIONS = {"lounge", "table", "gossip", "activity"}
ACTIONS = {
    "move",
    "recover_gossip",
    "answer",
    "propose",
    "cancel",
    "join",
    "leave",
    "invite",
    "close",
    "retire_drafts",
    "finish_leave",
    "finish_exit",
}
BUCKETS = (0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10)


class TransitionMetrics:
    def __init__(self):
        self.lock = Lock()
        self.guards = Counter()
        self.moves = Counter()
        self.commands = Counter()
        self.buckets = Counter()
        self.sums = Counter()

    def guard(self, family, outcome):
        if family in FAMILIES and outcome in GUARDS:
            with self.lock:
                self.guards[family, outcome] += 1

    def move(self, source, target):
        if source in LOCATIONS and target in LOCATIONS:
            with self.lock:
                self.moves[source, target] += 1

    @contextmanager
    def measure(self, family, action):
        if family not in FAMILIES or action not in ACTIONS:
            yield
            return
        start = monotonic()
        outcome = "ok"
        try:
            yield
        except Exception as exc:
            status = getattr(exc, "status", getattr(exc, "status_code", None))
            outcome = "rejected" if isinstance(status, int) and 400 <= status < 500 else "error"
            raise
        finally:
            seconds = max(0, monotonic() - start)
            with self.lock:
                self.commands[family, action, outcome] += 1
                self.sums[family, action] += seconds
                for bound in BUCKETS:
                    if seconds <= bound:
                        self.buckets[family, action, bound] += 1

    def payload(self):
        with self.lock:
            guards, moves, commands = self.guards.copy(), self.moves.copy(), self.commands.copy()
            buckets, sums = self.buckets.copy(), self.sums.copy()
        lines = ["# TYPE sameplace_transition_guard_total counter"]
        for (family, outcome), count in sorted(guards.items()):
            lines.append(
                f'sameplace_transition_guard_total{{family="{family}",outcome="{outcome}"}} {count}'
            )
        lines.append("# TYPE sameplace_transition_committed_total counter")
        for (source, target), count in sorted(moves.items()):
            lines.append(
                f'sameplace_transition_committed_total{{source="{source}",target="{target}"}} {count}'
            )
        lines.append("# TYPE sameplace_transition_command_total counter")
        for (family, action, outcome), count in sorted(commands.items()):
            lines.append(
                f'sameplace_transition_command_total{{family="{family}",action="{action}",outcome="{outcome}"}} {count}'
            )
        name = "sameplace_transition_command_duration_seconds"
        lines.append(f"# TYPE {name} histogram")
        for (family, action), seconds in sorted(sums.items()):
            labels = f'family="{family}",action="{action}"'
            count = sum(n for (f, a, _), n in commands.items() if (f, a) == (family, action))
            for bound in BUCKETS:
                lines.append(
                    f'{name}_bucket{{{labels},le="{bound}"}} {buckets[family, action, bound]}'
                )
            lines.append(f'{name}_bucket{{{labels},le="+Inf"}} {count}')
            lines.append(f"{name}_count{{{labels}}} {count}")
            lines.append(f"{name}_sum{{{labels}}} {seconds}")
        return ("\n".join(lines) + "\n").encode("ascii")


transition_metrics = TransitionMetrics()
