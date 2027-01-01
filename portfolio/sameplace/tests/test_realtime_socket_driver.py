"""Transport regression tests, using the real SDK fixture in the full checkout."""

import asyncio
import json

from sameplace.activities import persistence as p
from sameplace.activities.realtime.match_owner import MatchOwner
from sameplace.activities.realtime.policy_guard import policy_change_guard
from sameplace.activities.realtime.socket_driver import PREFIX, SocketCursor, SocketDriver
from sameplace.activities.space_runtime import reconcile

from test_realtime_hub_access import setup


def scenario_driver():
    w, aid, start, clock, hub, meeting, _, fence, _ = setup(activate=False)
    start.cancel_prepared(fence)
    owner = MatchOwner(hub, start)
    driver = SocketDriver(hub, lambda: w.host, lambda: True, clock=hub.clock, owner=owner)
    # Drive one scheduler iteration explicitly for deterministic fake time.
    driver._ensure_task = lambda: None
    return w, aid, start, clock, hub, meeting, owner, driver


def start_frame(w, aid):
    return {
        "type": PREFIX + "start",
        "activity_id": aid,
        "revision": w.record(aid)["revision"],
        "request_id": "transport_request",
    }


def test_real_owner_start_attach_input_and_latest_snapshot(monkeypatch):
    async def exercise():
        w, aid, start, clock, _, _, _, driver = scenario_driver()
        alice, bob = SocketCursor(), SocketCursor()
        assert (
            await driver.receive(
                w.actor("alice"), "friday", "alice_one", alice, start_frame(w, aid)
            )
            is None
        )
        assert (
            await driver.receive(
                w.actor("bob"),
                "friday",
                "bob_one",
                bob,
                {"type": PREFIX + "attach", "activity_id": aid},
            )
            is None
        )
        assert bob.fence == alice.fence and bob.grant.binding.seat == 1
        original = w.store.run

        def forbidden(*args, **kwargs):
            raise AssertionError("Unexpected steady-state storage")

        monkeypatch.setattr(w.store, "run", forbidden)
        assert (
            await driver.receive(
                w.actor("alice"),
                "friday",
                "alice_one",
                alice,
                {
                    "type": PREFIX + "input",
                    "activity_id": aid,
                    "epoch": alice.fence.epoch,
                    "seq": 1,
                    "payload": {"heading": 3, "boost": False},
                },
            )
            is None
        )
        clock.now = 100_000_000
        assert await driver._run(driver._step)
        packet = await driver.latest(w.actor("alice"), "friday", "alice_one", alice)
        assert json.loads(packet.text)["ack"] == 1
        assert await driver.deliverable(alice, packet)
        driver.delivered(alice, packet)
        assert await driver.latest(w.actor("alice"), "friday", "alice_one", alice) is None
        assert start.session(alice.fence).ticks == 3
        monkeypatch.setattr(w.store, "run", original)
        await driver.close()
        assert w.record(aid)["lifecycle"] == "abandoned"

    asyncio.run(exercise())


def test_control_during_grant_renewal_preserves_only_the_current_epoch():
    async def exercise():
        w, aid, start, clock, hub, _, _, driver = scenario_driver()
        cursor = SocketCursor()
        args = (w.actor("alice"), "friday", "alice_one", cursor)
        assert await driver.receive(*args, start_frame(w, aid)) is None
        fence = cursor.fence
        frame = {
            "type": PREFIX + "input",
            "activity_id": aid,
            "epoch": fence.epoch,
            "seq": 1,
            "payload": {"heading": 3, "boost": False},
        }
        with policy_change_guard(hub):
            assert await driver.latest(*args) is None
            assert cursor.fence == fence and cursor.grant is None
            assert cursor.take_notice()["code"] == "RETRY_REALTIME"
            pending = await driver.receive(*args, frame)
            assert pending["code"] == "RETRY_REALTIME"
            wrong = await driver.receive(*args, {**frame, "epoch": "old"})
            assert wrong["code"] == "STALE_FENCE"
            assert start.session(fence).controllers[0].received == -1
        clock.now += 1_100_000_000
        packet = await driver.latest(*args)
        assert packet and json.loads(packet.text)["ack"] == -1
        assert cursor.fence == fence and cursor.grant is not None
        assert await driver.receive(*args, frame) is None
        assert start.session(fence).controllers[0].received == 1
        await driver.close()

    asyncio.run(exercise())


def test_reconnect_keeps_scoped_admission_and_old_packet_is_rejected():
    async def exercise():
        w, aid, start, clock, hub, meeting, _, driver = scenario_driver()
        alice = SocketCursor()
        await driver.receive(w.actor("alice"), "friday", "alice_one", alice, start_frame(w, aid))
        packet = await driver.latest(w.actor("alice"), "friday", "alice_one", alice)
        hub.leave("friday", "alice", "alice_one")
        hub.leave("friday", "alice", "alice_two")
        from sameplace.contracts.activity_runtime import ModuleRef

        meeting.activity_space.module = ModuleRef.model_validate(meeting.activity_space.module)
        with hub.lock:
            reconcile(hub, meeting)
        assert p.public_id("alice") in meeting.activity_space.joined
        clock.now = 100_000_000
        await driver._run(driver._step)
        assert not await driver.deliverable(alice, packet)
        # Re-admit via the existing Hub; the fixture already has a durable grant.
        from sameplace.social.hub import Person

        with hub.lock:
            meeting.people["alice"] = Person(
                p.public_id("alice"), "alice", "initials", connections={"new": 90.0}
            )
        new = SocketCursor()
        assert (
            await driver.receive(
                w.actor("alice"),
                "friday",
                "new",
                new,
                {"type": PREFIX + "attach", "activity_id": aid},
            )
            is None
        )
        assert new.grant.binding.generation == 2
        assert start.session(new.fence).controllers[0].disconnected_until is None
        await driver.close()

    asyncio.run(exercise())


def test_revoked_packet_and_wrong_room_attach_fail_closed():
    async def exercise():
        w, aid, _, _, hub, _, _, driver = scenario_driver()
        alice = SocketCursor()
        await driver.receive(w.actor("alice"), "friday", "alice_one", alice, start_frame(w, aid))
        packet = await driver.latest(w.actor("alice"), "friday", "alice_one", alice)
        other = SocketCursor()
        result = await driver.receive(
            w.actor("alice"),
            "wrong",
            "alice_one",
            other,
            {"type": PREFIX + "attach", "activity_id": aid},
        )
        assert result["code"] == "ACTIVITY_NOT_FOUND" and other.grant is None
        with policy_change_guard(hub):
            assert not await driver.deliverable(alice, packet)
            assert await driver.latest(w.actor("alice"), "friday", "alice_one", alice) is None
        await driver.close()

    asyncio.run(exercise())
