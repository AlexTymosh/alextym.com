"""Opt-in measurements of the actual local ASGI integration, not WAN or billing."""

import asyncio
import ctypes
import json
import os
import platform
import subprocess
from collections import Counter
from math import ceil, isfinite
from pathlib import Path
from threading import Lock
from time import perf_counter, process_time

from prometheus_client.parser import text_string_to_metric_families
from sameplace.activities.realtime.metrics import realtime_metrics
from sameplace.rooms.storage_metrics import operation_for

PREFIX = "sameplace_realtime_"
FRAME = "activity.realtime."


def distribution(values):
    if not values:
        return {"count": 0, "p50": None, "p95": None, "p99": None, "max": None}
    ordered = sorted(values)
    return {
        "count": len(ordered),
        **{
            name: round(ordered[ceil(len(ordered) * q) - 1], 3)
            for name, q in (("p50", 0.5), ("p95", 0.95), ("p99", 0.99))
        },
        "max": round(ordered[-1], 3),
    }


def rss_bytes():
    """Current process working set on Windows or resident pages on Linux."""
    try:
        if os.name == "nt":
            from ctypes import wintypes

            class Counters(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    *[
                        (name, ctypes.c_size_t)
                        for name in (
                            "PeakWorkingSetSize",
                            "WorkingSetSize",
                            "QuotaPeakPagedPoolUsage",
                            "QuotaPagedPoolUsage",
                            "QuotaPeakNonPagedPoolUsage",
                            "QuotaNonPagedPoolUsage",
                            "PagefileUsage",
                            "PeakPagefileUsage",
                        )
                    ],
                ]

            kernel = ctypes.WinDLL("kernel32", use_last_error=True)
            psapi = ctypes.WinDLL("psapi", use_last_error=True)
            kernel.GetCurrentProcess.restype = wintypes.HANDLE
            read = psapi.GetProcessMemoryInfo
            read.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
            read.restype = wintypes.BOOL
            counters = Counters()
            counters.cb = ctypes.sizeof(counters)
            if read(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
                return int(counters.WorkingSetSize)
        elif Path("/proc/self/statm").exists():
            return int(Path("/proc/self/statm").read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except (OSError, AttributeError, ValueError, IndexError):
        pass
    return None


class StoreCounts:
    """Counts buffered MemoryStore operations, never provider reads or billing."""

    def __init__(self, store, monkeypatch):
        self.lock = Lock()
        self.counts = Counter()
        original = store.run

        def counted(operation):
            category = operation_for(operation)
            reads = writes = 0

            def measure(unit):
                nonlocal reads, writes
                try:
                    return operation(unit)
                finally:
                    reads = len(unit.cache)
                    writes = len(unit.writes)

            success = False
            try:
                result = original(measure)
                success = True
                return result
            finally:
                with self.lock:
                    self.counts[category, "transactions"] += 1
                    self.counts[category, "reads"] += reads
                    self.counts[category, "committed_writes"] += writes if success else 0
                    self.counts[category, "failures"] += int(not success)

        monkeypatch.setattr(store, "run", counted)

    def snapshot(self):
        with self.lock:
            return dict(self.counts)


def store_delta(before, after):
    result = {}
    for (category, name), count in sorted(after.items()):
        change = count - before.get((category, name), 0)
        if change:
            result.setdefault(category, {})[name] = change
    return result


def metric_snapshot():
    return {
        (sample.name.removeprefix(PREFIX), tuple(sorted(sample.labels.items()))): sample.value
        for family in text_string_to_metric_families(realtime_metrics.payload().decode("ascii"))
        for sample in family.samples
        if sample.name.startswith(PREFIX)
    }


def metric_delta(before, after):
    def delta(name, **labels):
        key = (name, tuple(sorted(labels.items())))
        return after.get(key, 0) - before.get(key, 0)

    result = {
        name: delta(name + "_total")
        for name in ("ticks", "dropped_ticks", "scheduler_failures", "snapshot_payload_bytes")
    }
    result["snapshot_outcomes"] = {
        outcome: delta("snapshot_outcomes_total", outcome=outcome)
        for outcome in ("sent", "busy", "fenced", "timeout", "error", "cancelled")
    }
    histograms = {}
    for (name, labels), _ in sorted(after.items()):
        if not name.endswith("_seconds_count"):
            continue
        operation = dict(labels)["operation"]
        base = name.removesuffix("_count")
        count = delta(name, operation=operation)
        buckets = sorted(
            (float(dict(tags)["le"]), delta(metric, **dict(tags)))
            for metric, tags in after
            if metric == base + "_bucket" and dict(tags).get("operation") == operation
        )

        def bound(q, *, count=count, buckets=buckets):
            for limit, cumulative in buckets:
                if count and cumulative >= ceil(q * count):
                    return round(limit * 1000, 3) if isfinite(limit) else None
            return None

        histograms[base + ":" + operation] = {
            "count": int(count),
            "mean_ms": round(1000 * delta(base + "_sum", operation=operation) / count, 3)
            if count
            else None,
            "p95_bucket_upper_ms": bound(0.95),
            "p99_bucket_upper_ms": bound(0.99),
        }
    result["histograms"] = histograms
    result["gauges_end"] = {
        name: after.get((name, ())) for name in ("worker_waiters", "matches", "reservations")
    }
    return result


async def observe_peer(peer, index, deadline, activity=None, *, steer=False):
    """One reader per socket, no extra server transport, no overlapping consumers."""
    pending = {}
    delays = []
    frames = bytes_received = sends = coalesced = stale = max_queue = pings = pongs = 0
    unavailable = 0
    # Only run in the second round, after ordinary steering checks. No further
    # input is sent by the integration test before its terminal transaction.
    seq = 1000
    next_input = perf_counter()
    next_ping = next_input
    last_tick = -1
    while perf_counter() < deadline:
        now = perf_counter()
        if now >= next_ping:
            await peer.send({"type": "ping"})
            pings += 1
            next_ping = now + 5
        if steer and now >= next_input:
            aid, epoch = activity
            pending[seq] = now
            await peer.send(
                {
                    "type": FRAME + "input",
                    "activity_id": aid,
                    "epoch": epoch,
                    "seq": seq,
                    "payload": {"heading": (index * 2 + sends // 5) % 16, "boost": sends % 60 == 0},
                }
            )
            sends += 1
            seq += 1
            next_input = now + 0.2  # no catch-up burst after a stall
        max_queue = max(max_queue, peer.outbox.qsize())
        wake = min(deadline, next_ping, next_input) if steer else min(deadline, next_ping)
        if wake <= perf_counter():
            continue
        try:
            msg = await asyncio.wait_for(peer.outbox.get(), wake - perf_counter())
        except TimeoutError:
            continue
        assert msg["type"] == "websocket.send", "ASGI peer stopped during measurement"
        frame = json.loads(msg["text"])
        assert frame["type"] not in {"error", FRAME + "error"}, "Unexpected socket error"
        if frame["type"] == "pong":
            pongs += 1
        if frame["type"] == FRAME + "unavailable":
            unavailable += 1
        if frame["type"] != FRAME + "snapshot":
            continue
        if activity is not None and (frame["activity_id"], frame["epoch"]) != activity:
            stale += 1
            continue
        frames += 1
        bytes_received += len(msg["text"].encode("utf-8"))
        tick = frame["tick"]
        assert tick >= last_tick, "Snapshot tick regressed"
        last_tick = tick
        if not steer:
            continue
        ack = frame.get("ack", -1)
        if ack in pending:
            delays.append((perf_counter() - pending.pop(ack)) * 1000)
        for skipped in [key for key in pending if key < ack]:
            del pending[skipped]
            coalesced += 1
    return {
        "seat": index,
        "snapshots": frames,
        "snapshot_payload_bytes": bytes_received,
        "input_sent": sends,
        "last_input_seq": seq - 1 if sends else None,
        "ack_ms": distribution(delays),
        "coalesced": coalesced,
        "pending_at_end": len(pending),
        "stale_frames": stale,
        "max_outbox_depth": max_queue,
        "pings": pings,
        "pongs": pongs,
        "unavailable_notices": unavailable,
    }


async def confirm_pending(peer, activity, row):
    """Keep the forced deadline outside the measured window and after all input."""
    if row["pending_at_end"]:
        await peer.until(
            lambda frame: (
                frame["type"] == FRAME + "snapshot"
                and (frame["activity_id"], frame["epoch"]) == activity
                and frame.get("ack") == row["last_input_seq"]
            ),
            timeout=10,
        )


class Profile:
    def __init__(self, count, path, duration, store, monkeypatch):
        self.count = count
        self.path = path
        self.duration = duration
        self.store = StoreCounts(store, monkeypatch)
        root = Path(__file__).resolve().parents[3]

        def git(*args):
            return subprocess.check_output(["git", *args], cwd=root, text=True).strip()

        self.report = {
            "kind": "local_asgi_memory_store_profile",
            "head": git("rev-parse", "HEAD"),
            "staged_tree": git("write-tree"),
            "unstaged_tracked": bool(git("diff", "--name-only")),
            "humans": count,
            "observer": 1,
            "duration_target_seconds": duration,
            "environment": {
                "os": platform.system(),
                "architecture": platform.machine(),
                "python": platform.python_version(),
                "logical_cpus": os.cpu_count(),
            },
            "limitations": [
                "Synthetic identities and MemoryStore; no Firestore billing or provider I/O.",
                "ASGI queue loopback, no actual network, video, browser, FPS or GPU.",
                "CPU/RSS includes pytest, ASGI peers and telemetry in the same process.",
                "Ack is accepted sequence observed at ASGI client, not input-to-visible latency.",
                "Histogram percentiles are upper bucket bounds, not exact quantiles.",
            ],
            "windows": {},
        }

    @classmethod
    def from_env(cls, count, store, monkeypatch):
        output = os.environ.get("CAPTAINS_PROFILE_DIR")
        if not output:
            return None
        seconds = int(os.environ.get("CAPTAINS_PROFILE_SECONDS", "30"))
        if not 10 <= seconds <= 60:
            raise ValueError("CAPTAINS_PROFILE_SECONDS must be 10..60")
        return cls(
            count, Path(output) / f"captains-profile-{count}.json", seconds, store, monkeypatch
        )

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(
            json.dumps(self.report, indent=2, allow_nan=False) + "\n", encoding="utf-8"
        )

    async def window(self, label, peers, humans, activity=None):
        # Drain setup backlog before starting a timed observation. Existing
        # test setup has already checked required responses. Keep next frames.
        for peer in peers.values():
            while not peer.outbox.empty():
                msg = peer.outbox.get_nowait()
                assert msg["type"] == "websocket.send"
                assert json.loads(msg["text"])["type"] not in {"error", FRAME + "error"}
        before, storage_before = metric_snapshot(), self.store.snapshot()
        start, cpu = perf_counter(), process_time()
        deadline = start + self.duration
        memory = []
        tasks = []
        error = None

        async def sample_rss():
            while perf_counter() < deadline:
                value = rss_bytes()
                if value is not None:
                    memory.append(value)
                await asyncio.sleep(min(1, max(0, deadline - perf_counter())))

        try:
            async with asyncio.TaskGroup() as group:
                group.create_task(sample_rss())
                for index, (uid, peer) in enumerate(peers.items()):
                    tasks.append(
                        group.create_task(
                            observe_peer(
                                peer,
                                index,
                                deadline,
                                activity,
                                steer=activity is not None and uid in humans,
                            )
                        )
                    )
        except BaseException as exc:
            error = type(exc).__name__
            raise
        finally:
            elapsed = perf_counter() - start
            cpu_elapsed = process_time() - cpu
            value = rss_bytes()
            if value is not None:
                memory.append(value)
            results = [
                task.result()
                for task in tasks
                if task.done() and not task.cancelled() and task.exception() is None
            ]
            self.report["windows"][label] = {
                "error": error,
                "elapsed_seconds": round(elapsed, 3),
                "cpu_seconds": round(cpu_elapsed, 3),
                "cpu_percent_one_core": round(100 * cpu_elapsed / elapsed, 2),
                "rss_bytes": {"start": memory[0], "end": memory[-1], "peak_sample": max(memory)}
                if memory
                else None,
                "realtime": metric_delta(before, metric_snapshot()),
                "memory_store": store_delta(storage_before, self.store.snapshot()),
                "peers": results,
            }
            self.save()
        result = self.report["windows"][label]
        assert len(result["peers"]) == len(peers)
        assert result["realtime"]["scheduler_failures"] == 0
        assert all(row["pongs"] > 0 for row in result["peers"])
        if activity is None:
            assert result["realtime"]["ticks"] == 0
            assert all(row["snapshots"] == 0 for row in result["peers"])
        else:
            assert result["realtime"]["ticks"] > 0
            assert all(row["snapshots"] > 0 for row in result["peers"])
            assert all(row["stale_frames"] == 0 for row in result["peers"])
            assert all(row["ack_ms"]["count"] > 0 for row in result["peers"] if row["input_sent"])
            assert sum(row["input_sent"] > 0 for row in result["peers"]) == self.count
            # The last input can still be in the ASGI inbox at the cutoff.
            # Preserve measured delays and outstanding counts exactly as sampled.
            async with asyncio.TaskGroup() as group:
                for peer, row in zip(peers.values(), results, strict=True):
                    group.create_task(confirm_pending(peer, activity, row))
        result["passed"] = True
        self.save()
