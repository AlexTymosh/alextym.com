"""Conservative process-local barrier for core policy mutations.

It fences only realtime grants; normal Hub epochs and tabletop behavior do not
change. Never hold the Hub lock during storage or notification callbacks.
"""

from contextlib import contextmanager


def policy_state(hub):
    with hub.lock:
        return (
            getattr(hub, "_realtime_policy_writes", 0),
            getattr(hub, "_realtime_policy_epoch", 0),
        )


@contextmanager
def policy_change_guard(hub):
    """Invalidate old grants before a write; block new ones until notification.

    Concurrent policy writers are counted, not represented by a Boolean. Failure,
    rollback, or uncertain commit still forces fresh durable authorization.
    The owner must validate and consume grants atomically under Hub.lock.
    """
    with hub.lock:
        busy, epoch = policy_state(hub)
        hub._realtime_policy_writes = busy + 1
        hub._realtime_policy_epoch = epoch + 1
    try:
        yield
    finally:
        with hub.lock:
            busy, epoch = policy_state(hub)
            hub._realtime_policy_writes = busy - 1
            hub._realtime_policy_epoch = epoch + 1
