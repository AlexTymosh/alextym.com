"""Regression for concurrent media negotiation bursts and bounded input memory."""

import asyncio
import json

import pytest

from sameplace.social.input_pump import MAX_INPUT_BYTES, MAX_INPUT_PENDING, InputOverload, InputPump


async def ignore_heartbeat(_frame):
    return False


def signal(peer, index):
    return {
        "type": "media.signal",
        "target": f"{peer:032x}",
        "pair": f"{peer + 100:032x}",
        "signal": {
            "kind": "ice",
            "candidate": f"candidate:{index} 1 udp 2122260223 192.0.2.1 50000 typ host",
            "sdpMid": str(index % 3),
            "sdpMLineIndex": index % 3,
        },
    }


def test_five_peer_reconnect_burst_preserves_fifo_and_heartbeat():
    async def exercise():
        wire = asyncio.Queue()
        pongs = []

        async def heartbeat(frame):
            if frame.get("type") == "ping":
                pongs.append(frame)
                return True
            return False

        pump = InputPump(wire.get, heartbeat)
        # Five concurrent links, each with an SDP and 15 candidate messages.
        frames = []
        for peer in range(1, 6):
            offer = signal(peer, 0)
            offer["signal"] = {"kind": "offer", "sdp": "v=0\r\n" + "a=fixture\r\n" * 500}
            frames.append(offer)
            frames.extend(signal(peer, index) for index in range(15))
        try:
            for frame in frames:
                wire.put_nowait(frame)
            wire.put_nowait({"type": "ping"})
            await asyncio.sleep(0)
            assert pump.queue.qsize() == 80
            assert len(pongs) == 1
            assert not pump.task.done()
            assert [await pump.next() for _ in frames] == frames
            assert pump.queued_bytes == 0
        finally:
            await pump.stop()

    asyncio.run(exercise())


def test_frame_limit_still_fails_closed():
    async def exercise():
        wire = asyncio.Queue()
        pump = InputPump(wire.get, ignore_heartbeat)
        try:
            for index in range(MAX_INPUT_PENDING + 1):
                wire.put_nowait(signal(1, index))
            await asyncio.sleep(0)
            assert pump.queue.qsize() == MAX_INPUT_PENDING
            with pytest.raises(InputOverload, match="frame_capacity"):
                await pump.next()
        finally:
            await pump.stop()

    asyncio.run(exercise())


def test_large_frames_hit_byte_budget_before_count_limit():
    async def exercise():
        wire = asyncio.Queue()
        pump = InputPump(wire.get, ignore_heartbeat)
        frame = signal(1, 1)
        frame["signal"] = {"kind": "offer", "sdp": "x" * 24000}
        size = len(json.dumps(frame, ensure_ascii=True, separators=(",", ":")))
        try:
            for _ in range(MAX_INPUT_BYTES // size + 1):
                wire.put_nowait(frame)
            await asyncio.sleep(0)
            assert pump.queue.qsize() == MAX_INPUT_BYTES // size
            assert pump.queued_bytes <= MAX_INPUT_BYTES
            with pytest.raises(InputOverload, match="byte_budget"):
                await pump.next()
        finally:
            await pump.stop()

    asyncio.run(exercise())


def test_byte_budget_reused_after_dequeue_and_counts_unicode():
    async def exercise():
        wire = asyncio.Queue()
        frame = {"type": "media.signal", "text": "\u0436" * 50}
        size = len(json.dumps(frame, ensure_ascii=True, separators=(",", ":")))
        pump = InputPump(wire.get, ignore_heartbeat, byte_budget=size)
        try:
            for _ in range(3):
                wire.put_nowait(frame)
                await asyncio.sleep(0)
                assert pump.queued_bytes == size
                assert await pump.next() == frame
                assert pump.queued_bytes == 0
        finally:
            await pump.stop()

    asyncio.run(exercise())


@pytest.mark.parametrize(
    "kwargs", [{"capacity": 0}, {"capacity": 129}, {"byte_budget": 0}, {"byte_budget": 262145}]
)
def test_invalid_bounds_rejected(kwargs):
    with pytest.raises(ValueError, match="Invalid input queue bounds"):
        InputPump(None, None, **kwargs)
