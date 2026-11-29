"""Serialize admission against capacity edits without holding a lock over I/O."""

from contextlib import contextmanager

from ..rooms.service import require


@contextmanager
def capacity_guard(hub, slug, requested):
    with hub.lock:
        hub._cleanup()
        require(slug not in hub.capacity_edits, 409, "RETRY_REALTIME")
        meeting = hub.meetings.get(slug)
        require(not meeting or len(meeting.people) <= requested, 409, "CAPACITY_OCCUPIED")
        hub.capacity_edits.add(slug)
        # Fence any ticket whose storage authorization has already started.
        hub.epoch += 1
    try:
        yield
    finally:
        with hub.lock:
            hub.capacity_edits.discard(slug)
            hub.fence(slug)
