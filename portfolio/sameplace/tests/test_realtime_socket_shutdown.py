"""Mounted lifespan can invoke the same shutdown callback more than once."""

import asyncio
from threading import Event

import pytest
from sameplace.activities.realtime.socket_driver import SocketDriver


def test_duplicate_shutdown_callbacks_share_one_finalization():
    async def exercise():
        driver = SocketDriver(None, None, lambda: True, owner=object())
        calls = []

        def step():
            calls.append(driver.closed)
            return False

        driver._step = step
        await asyncio.gather(driver.close(), driver.close())
        await driver.close()
        assert calls == [True]

    asyncio.run(exercise())


def test_cancelled_shutdown_waiter_does_not_cancel_shared_cleanup():
    async def exercise():
        driver = SocketDriver(None, None, lambda: True, owner=object())
        entered, release = Event(), Event()
        calls = []

        def step():
            entered.set()
            assert release.wait(2)
            calls.append(driver.closed)
            return False

        driver._step = step
        first = asyncio.create_task(driver.close())
        try:
            assert await asyncio.to_thread(entered.wait, 1)
            first.cancel()
            with pytest.raises(asyncio.CancelledError):
                await first
        finally:
            release.set()
        await driver.close()
        assert calls == [True]

    asyncio.run(exercise())
