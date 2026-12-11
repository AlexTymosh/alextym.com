from sameplace.decor import music_playback, music_service
import sameplace.rooms.storage_metrics as storage_metrics
from sameplace.rooms.music_metrics import MusicMetrics
from test_music_http_adapter import World
from test_music_metrics import sample
from test_music_playback import Harness


def test_authoritative_commit_and_timeout_count_once(monkeypatch):
    metrics = MusicMetrics()
    monkeypatch.setattr(music_playback, "music_metrics", metrics)
    h = Harness()
    h.select()
    h.cmd("play")
    h.now += 2
    h.event("ready")
    assert sample(metrics, "ready_seconds_sum", phase="initial") == 2
    h.disconnect()
    h.now += 30
    assert h.player.maintain()
    assert not h.player.maintain()
    h.view()
    assert sample(metrics, "recovery_total", outcome="started") == 1
    assert sample(metrics, "recovery_total", outcome="fallback") == 1
    assert sample(metrics, "recovery_seconds_sum", outcome="fallback") == 30
    assert sample(metrics, "fallback_total", reason="deadline", result="radio") == 1


def test_actual_adapter_and_existing_export(monkeypatch):
    metrics = MusicMetrics()
    monkeypatch.setattr(music_service, "music_metrics", metrics)
    monkeypatch.setattr(storage_metrics, "music_metrics", metrics)
    w = World(monkeypatch)
    w.post("owner", w.h.owner, "view")
    reads = w.reads
    w.h.enabled = False
    w.post("owner", w.h.owner, "view", status=404)
    # PrivateRoute rejects a disabled feature before dependencies or service entry.
    assert w.reads == reads
    assert sample(metrics, "api_requests_total", operation="view", outcome="ok") == 1
    assert sample(metrics, "api_requests_total", operation="view", outcome="unavailable") is None
    assert sample(metrics, "api_duration_seconds_count", operation="view") == 1

    # An enabled route reaches the service, where a fresh ACL check can reject it.
    w.h.enabled = True
    w.room["members"]["owner"]["status"] = "inactive"
    w.post("owner", w.h.owner, "view", status=404)
    assert w.reads == reads + 1
    assert sample(metrics, "api_requests_total", operation="view", outcome="unavailable") == 1

    # A membership/Hub epoch race must be classified as a conflict, not unavailable.
    w.room["members"]["owner"]["status"] = "active"
    w.race = True
    w.post("owner", w.h.owner, "view", status=409)
    assert w.reads == reads + 2
    assert sample(metrics, "api_requests_total", operation="view", outcome="conflict") == 1
    assert sample(metrics, "api_requests_total", operation="view", outcome="ok") == 1
    assert sample(metrics, "api_requests_total", operation="view", outcome="unavailable") == 1
    assert sample(metrics, "api_duration_seconds_count", operation="view") == 3
    assert metrics.payload() in storage_metrics.storage_metrics.payload()
