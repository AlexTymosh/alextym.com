"""Pure control protocol, cursor and asynchronous serialization tests."""

import asyncio
from threading import Event

import pytest
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.activities.realtime.socket_driver import (
    PREFIX,
    SocketCursor,
    SocketDriver,
    validate_control,
)


@pytest.mark.parametrize(
    "frame",
    [
        {},
        {"type": PREFIX + "attach", "activity_id": "../bad"},
        {"type": PREFIX + "attach", "activity_id": "a", "uid": "bob"},
        {"type": PREFIX + "start", "activity_id": "a", "revision": True, "request_id": "r"},
        {"type": PREFIX + "start", "activity_id": "a", "revision": -1, "request_id": "r"},
        {"type": PREFIX + "pause", "activity_id": "a", "epoch": "e", "paused": 1},
        {"type": PREFIX + "replace", "activity_id": "a"},
    ],
)
def test_control_schema_rejects_identity_and_invalid_fields(frame):
    with pytest.raises(RuntimeErrorCode, match="INVALID_FRAME"):
        validate_control(frame)


def test_cursor_clears_stale_projection_and_ack_state():
    from types import SimpleNamespace

    cursor = SocketCursor()
    cursor.attach(SimpleNamespace(activity_id="a"), object())
    cursor.last_tick = 15
    cursor.clear("REALTIME_REVOKED")
    assert cursor.grant is None and cursor.fence is None and cursor.last_tick == -1
    assert cursor.take_notice() == {
        "type": PREFIX + "unavailable",
        "activity_id": "a",
        "code": "REALTIME_REVOKED",
    }
    assert cursor.take_notice() is None


def test_worker_serialization_survives_socket_cancellation():
    async def exercise():
        entered, release = Event(), Event()
        driver = SocketDriver(None, None, lambda: True)
        order = []

        def first():
            entered.set()
            assert release.wait(2)
            order.append("first")

        def second():
            order.append("second")

        task = asyncio.create_task(driver._run(first))
        assert await asyncio.to_thread(entered.wait, 1)
        task.cancel()
        next_task = asyncio.create_task(driver._run(second))
        await asyncio.sleep(0.01)
        assert order == []
        release.set()
        with pytest.raises(asyncio.CancelledError):
            await task
        await next_task
        assert order == ["first", "second"]

    asyncio.run(exercise())


def test_one_scheduler_for_multiple_wake_requests():
    async def exercise():
        from types import SimpleNamespace

        owner = SimpleNamespace(
            matches={"a": object()}, start_owner=SimpleNamespace(ports=SimpleNamespace(entries={}))
        )
        driver = SocketDriver(None, None, lambda: True, owner=owner)
        driver._step = lambda: False
        driver._ensure_task()
        first = driver.task
        driver._ensure_task()
        assert driver.task is first
        await first
        assert first.done()

    asyncio.run(exercise())
