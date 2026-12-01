import asyncio
from threading import Thread

from sameplace.social.wakeup import Wakeups, wait_for_input


def test_thread_wakes_only_matching_meeting():
    async def exercise():
        bus = Wakeups()
        a = bus.subscribe("a")
        b = bus.subscribe("b")
        reader = asyncio.create_task(asyncio.sleep(10))
        try:
            worker = Thread(target=bus.notify, args=("a",))
            worker.start()
            worker.join()
            assert not await wait_for_input(reader, a[1], 1)
            assert a[1].is_set()
            assert not b[1].is_set()
            assert not reader.done()
        finally:
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)
            bus.unsubscribe("a", a)
            bus.unsubscribe("b", b)
        assert not bus.listeners

    asyncio.run(exercise())


def test_input_does_not_cancel_reader_or_require_notification():
    async def exercise():
        bus = Wakeups()
        token = bus.subscribe("a")
        reader = asyncio.create_task(asyncio.sleep(0))
        assert await wait_for_input(reader, token[1])
        assert reader.done()
        bus.unsubscribe("a", token)

    asyncio.run(exercise())


def test_inbox_change_wakes_only_meetings_with_recipient():
    from types import SimpleNamespace
    from sameplace.social.hub import Hub

    async def exercise():
        hub = Hub()
        hub.meetings = {
            "a": SimpleNamespace(id="a", people={"alice": None}),
            "b": SimpleNamespace(id="b", people={"bob": None}),
        }
        a = hub.wakeups.subscribe("a")
        b = hub.wakeups.subscribe("b")
        try:
            hub.notify(["alice"])
            await asyncio.sleep(0)
            assert hub.inbox_revision["alice"] == 1
            assert a[1].is_set() and not b[1].is_set()
        finally:
            hub.wakeups.unsubscribe("a", a)
            hub.wakeups.unsubscribe("b", b)

    asyncio.run(exercise())
