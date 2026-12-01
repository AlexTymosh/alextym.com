"""Process-local notifications only; no payloads or extra connections."""

import asyncio
from threading import RLock


class Wakeups:
    def __init__(self):
        self.lock = RLock()
        self.listeners = {}

    def subscribe(self, meeting_id):
        event = asyncio.Event()
        token = (asyncio.get_running_loop(), event)
        with self.lock:
            self.listeners.setdefault(meeting_id, set()).add(token)
        return token

    def unsubscribe(self, meeting_id, token):
        with self.lock:
            listeners = self.listeners.get(meeting_id)
            if listeners is not None:
                listeners.discard(token)
                if not listeners:
                    self.listeners.pop(meeting_id, None)

    def notify(self, meeting_id):
        # Called by sync HTTP handlers and the ASGI loop. No private state crosses this port.
        with self.lock:
            listeners = tuple(self.listeners.get(meeting_id, ()))
        for loop, event in listeners:
            try:
                loop.call_soon_threadsafe(event.set)
            except RuntimeError:
                self.unsubscribe(meeting_id, (loop, event))


async def wait_for_input(reader, event, timeout=1.0):
    waiter = asyncio.create_task(event.wait())
    try:
        done, _ = await asyncio.wait(
            {reader, waiter}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED
        )
        return reader in done
    finally:
        waiter.cancel()
        await asyncio.gather(waiter, return_exceptions=True)
