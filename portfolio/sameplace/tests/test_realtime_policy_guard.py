"""Policy write barrier and real Hub authorization regression vectors."""

from concurrent.futures import ThreadPoolExecutor
from threading import Event, RLock
from types import SimpleNamespace

import pytest

from sameplace.activities.realtime.policy_guard import policy_change_guard, policy_state
from sameplace.activities.realtime.runtime import RuntimeErrorCode
from sameplace.rooms.service import RoomError

from test_realtime_hub_access import issue, setup


def test_overlapping_policy_mutations_and_rollback():
    hub = SimpleNamespace(lock=RLock())
    assert policy_state(hub) == (0, 0)
    with policy_change_guard(hub):
        assert policy_state(hub) == (1, 1)
        with pytest.raises(ValueError), policy_change_guard(hub):
            assert policy_state(hub) == (2, 2)
            raise ValueError("rollback")
        assert policy_state(hub) == (1, 3)
    assert policy_state(hub) == (0, 4)


def test_guard_does_not_hold_lock_during_provider_io():
    hub = SimpleNamespace(lock=RLock())
    entered, release = Event(), Event()

    def writer():
        with policy_change_guard(hub):
            entered.set()
            assert release.wait(5)

    with ThreadPoolExecutor(max_workers=2) as pool:
        task = pool.submit(writer)
        try:
            assert entered.wait(5)
            assert pool.submit(policy_state, hub).result(timeout=3) == (1, 1)
        finally:
            release.set()
        task.result(timeout=5)
    assert policy_state(hub) == (0, 2)


def test_grants_blocked_before_commit_and_invalid_after_guard():
    env = setup()
    w, _, _, _, hub, _, _, fence, access = env
    grant = issue(env)
    with policy_change_guard(hub):
        with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
            access.check(grant, fence)
        with pytest.raises(RoomError, match="RETRY_REALTIME"):
            issue(env)
        # Durable policy can change before the usual Hub notification.
        w.denied.add("alice")
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        access.check(grant, fence)
    with pytest.raises(RoomError, match="ACTIVITY_NOT_FOUND"):
        issue(env)


def test_policy_change_even_if_rolled_back_requires_fresh_grant():
    env = setup()
    _, _, _, _, hub, _, _, fence, access = env
    grant = issue(env)
    with pytest.raises(ValueError), policy_change_guard(hub):
        raise ValueError("rolled back")
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        access.check(grant, fence)
    assert access.check(issue(env), fence).stamp.policy_epoch == 2


def test_policy_change_is_not_a_transport_departure():
    env = setup()
    _, _, owner, _, hub, _, _, fence, access = env
    grant = issue(env)
    with policy_change_guard(hub):
        hub.leave("friday", "alice", "alice_one")
    session = owner.session(fence)
    with pytest.raises(RuntimeErrorCode, match="RETRY_REALTIME"):
        access.disconnected(grant, fence, session)
    assert session.controllers[0].disconnected_until is None


def test_guard_spans_room_command_and_notification():
    from sameplace.rooms.api import make_room_router

    hub = SimpleNamespace(lock=RLock())
    seen = []

    def notify(action, result, command):
        seen.append((action, result, command, policy_state(hub)[0]))

    class Rooms:
        def change(self, current, slug, action, command):
            assert policy_state(hub) == (1, 1)
            return {"slug": slug}

    router = make_room_router(
        lambda request: {},
        lambda: (None, None),
        on_change=notify,
        activity_policy_guard=lambda: policy_change_guard(hub),
    )
    endpoint = next(r.endpoint for r in router.routes if r.path == "/sameplace/rooms/{slug}/block")
    command = object()
    assert endpoint("friday", command, current=object(), rooms=Rooms()) == {"slug": "friday"}
    assert seen == [("block", {"slug": "friday"}, command, 1)]
    assert policy_state(hub) == (0, 2)
