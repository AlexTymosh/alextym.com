"""One reader per socket; heartbeats never wait behind storage operations.

The bounded queue carries other frames to the existing authorization/command
loop. A heartbeat is only a transport lease renewal, not an authorization.
"""

import asyncio
import json


# A reconnect negotiates several peer links concurrently (up to nine peers).
# Allow short valid signaling bursts without making the queue an unbounded
# buffer. The byte budget is serialized size, not a Python heap measurement.
MAX_INPUT_PENDING = 128
MAX_INPUT_BYTES = 256 * 1024


class InputOverload(Exception):
    pass


class InputPump:
    def __init__(
        self, receive, heartbeat, *, capacity=MAX_INPUT_PENDING, byte_budget=MAX_INPUT_BYTES
    ):
        if not 1 <= capacity <= MAX_INPUT_PENDING or not 1 <= byte_budget <= MAX_INPUT_BYTES:
            raise ValueError("Invalid input queue bounds")
        self.receive = receive
        self.heartbeat = heartbeat
        self.queue = asyncio.Queue(maxsize=capacity)
        self.byte_budget = byte_budget
        self.queued_bytes = 0
        self.task = asyncio.create_task(self._run())

    async def _run(self):
        while True:
            frame = await self.receive()
            if await self.heartbeat(frame):
                continue
            # Compact ASCII JSON gives a deterministic byte count, including
            # escaped non-ASCII strings. The wire frame is already size-checked.
            size = len(json.dumps(frame, ensure_ascii=True, separators=(",", ":")))
            if self.queued_bytes + size > self.byte_budget:
                raise InputOverload("byte_budget")
            try:
                self.queue.put_nowait((frame, size))
            except asyncio.QueueFull as exc:
                raise InputOverload("frame_capacity") from exc
            self.queued_bytes += size

    async def _dequeue(self):
        frame, size = await self.queue.get()
        self.queued_bytes -= size
        return frame

    async def next(self):
        pending = asyncio.create_task(self._dequeue())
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
