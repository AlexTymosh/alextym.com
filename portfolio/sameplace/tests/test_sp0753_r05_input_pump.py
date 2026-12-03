import asyncio

import pytest

from sameplace.social.input_pump import InputOverload, InputPump


def test_heartbeats_do_not_wait_for_command_processing():
    async def exercise():
        wire = asyncio.Queue()
        pongs = []

        async def heartbeat(frame):
            if frame.get("type") == "ping":
                pongs.append(frame)
                return True
            return False

        pump = InputPump(wire.get, heartbeat)
        try:
            await wire.put({"type": "media.signal"})
            await wire.put({"type": "ping"})
            await wire.put({"type": "ping", "network_bad": True})
            await asyncio.sleep(0)
            assert len(pongs) == 2
            assert await pump.next() == {"type": "media.signal"}
        finally:
            await pump.stop()

    asyncio.run(exercise())


def test_overload_does_not_drain_stale_commands():
    async def exercise():
        wire = asyncio.Queue()

        async def heartbeat(_frame):
            return False

        pump = InputPump(wire.get, heartbeat, capacity=1)
        try:
            await wire.put({"type": "one"})
            await wire.put({"type": "two"})
            await asyncio.sleep(0)
            with pytest.raises(InputOverload):
                await pump.next()
        finally:
            await pump.stop()

    asyncio.run(exercise())


def test_disconnect_propagates_and_pump_stops():
    async def exercise():
        async def receive():
            raise ConnectionError("closed")

        async def heartbeat(_frame):
            return False

        pump = InputPump(receive, heartbeat)
        try:
            with pytest.raises(ConnectionError):
                await pump.next()
        finally:
            await pump.stop()
        assert pump.task.done()

    asyncio.run(exercise())
