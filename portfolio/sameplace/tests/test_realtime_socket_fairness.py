"""Bounded game sends and cancellation on the shared room transport."""

import asyncio
from threading import Event
from types import SimpleNamespace

import pytest
from sameplace.activities.realtime.socket_driver import SocketDriver, send_latest_snapshot


def test_repeated_cancellation_preserves_worker_serialization():
    async def exercise():
        entered, release = Event(), Event()
        driver = SocketDriver(None, None, lambda: True)
        order = []

        def first():
            entered.set()
            assert release.wait(3)
            order.append("first")

        task = asyncio.create_task(driver._run(first))
        try:
            assert await asyncio.to_thread(entered.wait, 1)
            task.cancel()
            await asyncio.sleep(0)
            task.cancel()
            await asyncio.sleep(0)
            second = asyncio.create_task(driver._run(lambda: order.append("second")))
            await asyncio.sleep(0.01)
            assert order == [] and not second.done()
        finally:
            release.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        await second
        assert order == ["first", "second"]

    asyncio.run(exercise())


def test_busy_send_lock_drops_optional_snapshot_without_waiting():
    async def exercise():
        lock = asyncio.Lock()
        async with lock:
            assert not await send_latest_snapshot(None, None, object(), lock, None)

    asyncio.run(exercise())


def test_busy_worker_does_not_queue_delivery_validation():
    async def exercise():
        driver = SocketDriver(None, None, lambda: True)
        grant = object()
        cursor = SimpleNamespace(fence=object(), grant=grant)
        async with driver.lock:
            assert not await asyncio.wait_for(
                driver.deliverable(cursor, SimpleNamespace(grant=grant)), 0.1
            )

    asyncio.run(exercise())


@pytest.mark.parametrize("allowed", [True, False])
def test_send_rechecks_and_advances_cursor_only_on_success(allowed):
    async def exercise():
        trace = []
        lock = asyncio.Lock()
        cursor = object()
        packet = SimpleNamespace(text="snapshot")

        class Driver:
            async def deliverable(self, actual_cursor, actual_packet):
                assert lock.locked() and actual_cursor is cursor and actual_packet is packet
                trace.append("check")
                return allowed

            def delivered(self, actual_cursor, actual_packet):
                assert actual_cursor is cursor and actual_packet is packet
                trace.append("delivered")

        async def send(text):
            assert text == "snapshot"
            trace.append("send")

        assert await send_latest_snapshot(Driver(), cursor, packet, lock, send) is allowed
        assert trace == (["check", "send", "delivered"] if allowed else ["check"])
        assert not lock.locked()

    asyncio.run(exercise())


def test_slow_send_times_out_without_advancing_cursor(monkeypatch):
    async def exercise():
        from sameplace.activities.realtime import socket_driver

        monkeypatch.setattr(socket_driver, "SNAPSHOT_SEND_SECONDS", 0.02)
        lock = asyncio.Lock()
        driver = SimpleNamespace()

        async def deliverable(*args):
            return True

        def delivered(*args):
            pytest.fail("A timed-out packet must not advance the cursor")

        async def send(_text):
            await asyncio.Event().wait()

        driver.deliverable = deliverable
        driver.delivered = delivered
        with pytest.raises(TimeoutError):
            await send_latest_snapshot(driver, None, SimpleNamespace(text="x"), lock, send)
        assert not lock.locked()

    asyncio.run(exercise())
