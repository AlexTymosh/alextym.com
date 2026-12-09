"""Bounded telemetry semantics and integration with actual realtime paths."""

import asyncio
from types import SimpleNamespace

import pytest
from sameplace.activities.realtime import runtime, socket_driver
from sameplace.activities.realtime.metrics import RealtimeMetrics
from sameplace.rooms import storage_metrics


def test_histogram_counter_and_privacy():
    metrics = RealtimeMetrics()
    metrics.observe("engine_tick", "advance", 0.003)
    metrics.observe("engine_tick", "advance", 0.05)
    metrics.observe("engine_tick", 'private"id', 0.01)
    metrics.observe("engine_tick", "advance", float("nan"))
    metrics.snapshot("sent", 24)
    metrics.snapshot("fenced", 100)
    metrics.snapshot("private", 100)
    metrics.scheduler(3, 1, 0, 1, 1)
    metrics.scheduler(2, 0, 1, 0, 0)
    payload = metrics.payload().decode()
    assert 'sameplace_realtime_engine_tick_seconds_count{operation="advance"} 2' in payload
    assert (
        'sameplace_realtime_engine_tick_seconds_bucket{operation="advance",le="0.005"} 1' in payload
    )
    assert (
        'sameplace_realtime_engine_tick_seconds_bucket{operation="advance",le="+Inf"} 2' in payload
    )
    assert "sameplace_realtime_snapshot_payload_bytes_total 24" in payload
    assert "sameplace_realtime_ticks_total 5" in payload
    assert "sameplace_realtime_dropped_ticks_total 1" in payload
    assert "sameplace_realtime_scheduler_failures_total 1" in payload
    assert "sameplace_realtime_matches 0" in payload
    assert "private" not in payload


def test_worker_waiters_and_cancelled_waiter():
    async def exercise():
        metrics = RealtimeMetrics()
        lock = asyncio.Lock()

        async def wait():
            async with metrics.worker(lock, "control"):
                pytest.fail("Cancelled waiter must never acquire the lock")

        async with lock:
            task = asyncio.create_task(wait())
            await asyncio.sleep(0)
            assert b"sameplace_realtime_worker_waiters 1\n" in metrics.payload()
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        assert b"sameplace_realtime_worker_waiters 0\n" in metrics.payload()
        async with metrics.worker(lock, "control"):
            assert lock.locked()
        assert (
            b'sameplace_realtime_worker_wait_seconds_count{operation="control"} 1'
            in metrics.payload()
        )
        assert (
            b'sameplace_realtime_worker_duration_seconds_count{operation="control"} 1'
            in metrics.payload()
        )

    asyncio.run(exercise())


def test_engine_measurement_and_existing_metrics_port(monkeypatch):
    metrics = RealtimeMetrics()
    monkeypatch.setattr(runtime, "realtime_metrics", metrics)
    monkeypatch.setattr(storage_metrics, "realtime_metrics", metrics)

    class Engine:
        def finished(self, state):
            return False

        def advance(self, state, inputs):
            state.append(1)

    state = []
    session = runtime.Session(
        "activity", "epoch", Engine(), state, (runtime.Binding(0, "c", 1),), 0
    )
    report = session.pump(runtime.SECOND // 10)
    assert report.ticks == 3 and state == [1, 1, 1]
    payload = storage_metrics.StorageMetrics().payload()
    assert b'sameplace_realtime_engine_tick_seconds_count{operation="advance"} 3' in payload
    assert payload.count(b"# TYPE sameplace_realtime_engine_tick_seconds histogram") == 1


def test_send_outcomes_do_not_advance_failed_cursor(monkeypatch):
    async def exercise():
        metrics = RealtimeMetrics()
        monkeypatch.setattr(socket_driver, "realtime_metrics", metrics)
        monkeypatch.setattr(socket_driver, "SNAPSHOT_SEND_SECONDS", 0.01)
        lock = asyncio.Lock()
        sent = []
        packet = SimpleNamespace(text="abc")

        class Driver:
            allowed = True

            async def deliverable(self, *_):
                return self.allowed

            def delivered(self, *_):
                sent.append(True)

        driver = Driver()

        async def send(_):
            pass

        async def slow(_):
            await asyncio.Event().wait()

        async def broken(_):
            raise OSError("broken")

        async with lock:
            assert not await socket_driver.send_latest_snapshot(driver, None, packet, lock, send)
        driver.allowed = False
        assert not await socket_driver.send_latest_snapshot(driver, None, packet, lock, send)
        driver.allowed = True
        assert await socket_driver.send_latest_snapshot(driver, None, packet, lock, send)
        with pytest.raises(TimeoutError):
            await socket_driver.send_latest_snapshot(driver, None, packet, lock, slow)
        with pytest.raises(OSError):
            await socket_driver.send_latest_snapshot(driver, None, packet, lock, broken)
        task = asyncio.create_task(
            socket_driver.send_latest_snapshot(driver, None, packet, lock, slow)
        )
        await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert sent == [True] and not lock.locked()
        payload = metrics.payload().decode()
        for outcome in ("sent", "busy", "fenced", "timeout", "error", "cancelled"):
            assert f'sameplace_realtime_snapshot_outcomes_total{{outcome="{outcome}"}} 1' in payload
        assert "sameplace_realtime_snapshot_payload_bytes_total 3" in payload
        assert 'sameplace_realtime_snapshot_send_seconds_count{operation="asgi"} 4' in payload

    asyncio.run(exercise())
