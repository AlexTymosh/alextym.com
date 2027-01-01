"""Fast regressions for the opt-in baseline measurement code."""

import asyncio
import json
from time import perf_counter

from sameplace.activities.realtime.metrics import RealtimeMetrics

import captains_asgi_profile as profile


def test_empty_and_nonempty_distributions():
    assert profile.distribution([])["p95"] is None
    assert profile.distribution([3, 1, 2, 4])["p50"] == 2
    assert profile.distribution([3, 1, 2, 4])["p99"] == 4


def test_metric_deltas_are_per_window_and_cumulative_buckets(monkeypatch):
    metrics = RealtimeMetrics()
    monkeypatch.setattr(profile, "realtime_metrics", metrics)
    metrics.observe("engine_tick", "advance", 0.5)
    before = profile.metric_snapshot()
    metrics.observe("engine_tick", "advance", 0.0011)
    metrics.observe("engine_tick", "advance", 0.003)
    metrics.scheduler(2, 1, 0, 1, 1)
    metrics.snapshot("sent", 123)
    metrics.snapshot("fenced")
    delta = profile.metric_delta(before, profile.metric_snapshot())
    assert delta["ticks"] == 2 and delta["dropped_ticks"] == 1
    assert delta["snapshot_payload_bytes"] == 123
    assert delta["snapshot_outcomes"]["fenced"] == 1
    row = delta["histograms"]["engine_tick_seconds:advance"]
    assert row == {
        "count": 2,
        "mean_ms": 2.05,
        "p95_bucket_upper_ms": 5.0,
        "p99_bucket_upper_ms": 5.0,
    }


def test_observed_ack_and_observer_never_sends_input():
    class Peer:
        def __init__(self):
            self.outbox = asyncio.Queue()
            self.sent = []

        async def send(self, frame):
            if frame["type"] == "ping":
                await self.outbox.put({"type": "websocket.send", "text": '{"type":"pong"}'})
                return
            self.sent.append(frame)
            await self.outbox.put(
                {
                    "type": "websocket.send",
                    "text": json.dumps(
                        {
                            "type": profile.FRAME + "snapshot",
                            "activity_id": "a",
                            "epoch": "e",
                            "tick": len(self.sent),
                            "ack": frame["seq"],
                        }
                    ),
                }
            )

    async def exercise():
        player, spectator = Peer(), Peer()
        await spectator.outbox.put(
            {
                "type": "websocket.send",
                "text": json.dumps(
                    {
                        "type": profile.FRAME + "snapshot",
                        "activity_id": "a",
                        "epoch": "e",
                        "tick": 1,
                    }
                ),
            }
        )
        end = perf_counter() + 0.3
        p, s = await asyncio.gather(
            profile.observe_peer(player, 0, end, ("a", "e"), steer=True),
            profile.observe_peer(spectator, 1, end, ("a", "e")),
        )
        assert p["input_sent"] == p["ack_ms"]["count"] >= 1
        assert p["last_input_seq"] == player.sent[-1]["seq"]
        assert s["last_input_seq"] is None
        assert p["pending_at_end"] == 0
        assert s["snapshots"] == 1 and not spectator.sent
        assert p["pongs"] == s["pongs"] == 1

    asyncio.run(exercise())


def test_pending_input_must_be_acknowledged_by_the_exact_match_before_forced_finish():
    class Peer:
        checked = False

        async def until(self, predicate, timeout):
            frame = {"type": profile.FRAME + "snapshot", "activity_id": "a", "epoch": "e", "ack": 7}
            assert not predicate({**frame, "ack": 6})
            assert not predicate({**frame, "epoch": "old"})
            assert not predicate({**frame, "activity_id": "other"})
            assert predicate(frame)
            self.checked = True

    peer = Peer()
    row = {"pending_at_end": 1, "last_input_seq": 7}
    asyncio.run(profile.confirm_pending(peer, ("a", "e"), {"pending_at_end": 0}))
    assert not peer.checked
    asyncio.run(profile.confirm_pending(peer, ("a", "e"), row))
    assert peer.checked and row["pending_at_end"] == 1


def test_store_deltas_and_memory_probe():
    assert profile.store_delta({("other", "reads"): 2}, {("other", "reads"): 5}) == {
        "other": {"reads": 3}
    }
    value = profile.rss_bytes()
    assert value is None or value > 0
