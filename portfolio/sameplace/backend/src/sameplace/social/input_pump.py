"""One reader per socket; heartbeats never wait behind storage operations.

The bounded queue carries other frames to the existing authorization/command
loop. A heartbeat is only a transport lease renewal, not an authorization.
"""

import asyncio


class InputOverload(Exception):
    pass


class InputPump:
    def __init__(self, receive, heartbeat, *, capacity=32):
        self.receive = receive
        self.heartbeat = heartbeat
        self.queue = asyncio.Queue(maxsize=capacity)
        self.task = asyncio.create_task(self._run())

    async def _run(self):
        while True:
            frame = await self.receive()
            if await self.heartbeat(frame):
                continue
            try:
                self.queue.put_nowait(frame)
            except asyncio.QueueFull as exc:
                raise InputOverload() from exc

    async def next(self):
        pending = asyncio.create_task(self.queue.get())
        try:
            done, _ = await asyncio.wait({pending, self.task}, return_when=asyncio.FIRST_COMPLETED)
            if self.task in done:
                # A disconnected/overloaded socket must never drain stale commands.
                self.task.result()
                raise RuntimeError("Input pump stopped")
            return pending.result()
        finally:
            pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)

    async def stop(self):
        self.task.cancel()
        await asyncio.gather(self.task, return_exceptions=True)
