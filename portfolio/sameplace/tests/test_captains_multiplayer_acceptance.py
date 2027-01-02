"""Production-registry room/HTTP/ASGI integration at six and eight humans.

MemoryStore by default; opt-in emulator coverage reuses the same scenario.
No browser, real network or AV. Only the deadline trigger is
accelerated after live steering has been acknowledged. The actual game result,
SDK finish transaction, room reset, readiness and socket paths remain real.
"""

import asyncio
import json
from copy import deepcopy
from threading import Event
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from sameplace.activities import persistence as p
from sameplace.activities.registry import Access, module_ref
from sameplace.activities.runtime import ActivityRuntime
from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains_activity.runtime_adapter import CaptainsEngine
from sameplace.games.registration import production_configuration
from sameplace.rooms.quota import QuotaCircuit
from sameplace.rooms.rate_limit import RequestLimiter
from sameplace.social import api
from sameplace.social.hub import Hub

from captains_asgi_profile import Profile
from test_activity_host import World
from test_captains_catalogue_launch import MODULE, opt_in, publish
from test_realtime_asgi import ORIGIN, PREFIX, Peer


async def expect_error(peer, code):
    async def read():
        while True:
            message = await peer.outbox.get()
            assert message["type"] == "websocket.send", message
            frame = json.loads(message["text"])
            if frame["type"] == PREFIX + "error":
                assert frame["code"] == code, frame
                return
            assert frame["type"] != "error", frame

    await asyncio.wait_for(read(), 10)


async def verify_multitab_media(app, hub, world, peers, aid):
    """Real SDK signaling on the existing sockets while Bob retains his game seat."""
    alice, bob = peers["alice"], peers["bob"]
    bob_id = p.public_id("bob")
    original = deepcopy(world.record(aid)["seats"][1])

    async def media_view(peer, predicate):
        return await peer.until(lambda f: f["type"] == "media.state" and predicate(f), timeout=10)

    def remote(frame):
        return next((item for item in frame["peers"] if item["id"] == bob_id), None)

    async def join(peer):
        await peer.send({"type": "media.join", "scope_protocol": 2})
        await media_view(peer, lambda f: f["joined"])

    def check_controller():
        record = world.record(aid)
        assert record["lifecycle"] == "running"
        for key in ("seat_id", "connection", "generation"):
            assert record["seats"][1][key] == original[key]
        assert hub.in_room("friday", "bob")

    await join(alice)
    await join(bob)
    first = remote(await media_view(alice, lambda f: remote(f) is not None))["pair"]
    passive = Peer(app, hub, "bob")
    publisher = Peer(app, hub, "bob")
    try:
        await passive.connect()
        await media_view(passive, lambda f: f["occupied"] and not f["joined"])
        await passive.send({"type": "media.join", "scope_protocol": 2})
        await passive.until(lambda f: f["type"] == "media.error" and f["code"] == "MEDIA_TAB_LIMIT")
        await passive.close()
        # A real tracks update proves the surviving endpoint is still active,
        # not merely that Alice retained an obsolete media.state in the queue.
        await bob.send({"type": "media.tracks", "microphone": True, "camera": True})
        retained = await media_view(alice, lambda f: bool((remote(f) or {}).get("camera")))
        assert remote(retained)["pair"] == first
        check_controller()

        await publisher.connect()
        await media_view(publisher, lambda f: f["occupied"] and not f["joined"])
        # Voluntary media-only handoff; this is not game-controller takeover.
        await bob.send({"type": "media.leave"})
        await media_view(alice, lambda f: remote(f) is None)
        await media_view(publisher, lambda f: not f["occupied"] and not f["joined"])
        await join(publisher)
        second = remote(await media_view(alice, lambda f: remote(f) is not None))["pair"]
        assert second != first
        check_controller()

        # The media owner disconnects, but Bob's original game socket survives.
        await publisher.close()
        await media_view(alice, lambda f: remote(f) is None)
        check_controller()
        await join(bob)
        third = remote(await media_view(alice, lambda f: remote(f) is not None))["pair"]
        assert third not in (first, second)
        await alice.send(
            {
                "type": "media.signal",
                "target": bob_id,
                "pair": second,
                "signal": {"kind": "offer", "sdp": "v=0\r\n"},
            }
        )
        await alice.until(lambda f: f["type"] == "media.error" and f["code"] == "MEDIA_STALE_PEER")
        check_controller()
    finally:
        await publisher.close()
        await passive.close()
    for peer in (bob, alice):
        await peer.send({"type": "media.leave"})
        await media_view(peer, lambda f: not f["joined"] and not f["occupied"])


@pytest.mark.parametrize("human_count,bots", [(3, []), (5, []), (6, ["Normal", "Hard"]), (8, [])])
def test_full_roster_observer_and_two_rounds_in_same_room(monkeypatch, human_count, bots):
    exercise_full_roster(monkeypatch, human_count, bots)


def exercise_full_roster(monkeypatch, human_count, bots, *, provider=None):
    boat_count = human_count + len(bots)
    spectator_mode = "public_summary" if human_count == 3 else "public_board"

    async def exercise():
        world = World()
        profile = (
            Profile.from_env(human_count, world.store, monkeypatch) if provider is None else None
        )
        humans = ("alice", "bob", *(f"captain_{i}" for i in range(2, human_count)))
        observer = "observer"
        uids = (*humans, observer)
        rid = world.store.records["slug_friday"]["id"]
        room = world.store.records["room_" + rid]
        # Synthetic room only. Stay within the existing ten-person ceiling.
        room["capacity"] = len(uids)
        for uid in uids:
            room["members"].setdefault(uid, {"status": "active", "roles": []})
        if provider is not None:
            world.store = provider(world.store.records)
        publish(world.store)
        opt_in(world)
        registry, access = production_configuration()
        hub = Hub()
        runtime = ActivityRuntime(hub, registry, access, targeted=True, spaces=True)
        monkeypatch.setattr(api, "FirestoreStore", lambda *_: world.store)
        finish_requested = Event()
        original_advance = CaptainsEngine.advance

        def advance(self, state, inputs):
            original_advance(self, state, inputs)
            if finish_requested.is_set():
                finish_requested.clear()
                game._check_finish(state, deadline=True)

        monkeypatch.setattr(CaptainsEngine, "advance", advance)

        def identify(request):
            uid = request.headers.get("authorization")
            if uid not in uids:
                raise HTTPException(401, "AUTH_REQUIRED")
            return {"uid": uid, "platform_owner": uid == "alice"}

        app = FastAPI()
        app.include_router(
            api.make_social_router(
                identify,
                lambda: (None, None),
                lambda: True,
                lambda: True,
                lambda origin: origin == ORIGIN,
                hub,
                QuotaCircuit(),
                RequestLimiter(),
                media_enabled=lambda: True,
                ice_servers=lambda: [],
                media_capacity=lambda: 10,
                activity_runtime=runtime,
            )
        )
        peers = {uid: Peer(app, hub, uid) for uid in uids}
        manifest = next(
            m
            for m in registry.catalogue(lambda _: Access(True, True, True, False))
            if m.module_id == MODULE
        )
        ref = module_ref(manifest).model_dump(mode="json")

        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://testserver"
            ) as client:
                try:
                    connections = {uid: await peers[uid].connect() for uid in uids}

                    async def post(path, uid="alice", *, expected=200, **body):
                        response = await client.post(
                            "/sameplace/rooms/friday/activity/" + path,
                            headers={"Authorization": uid},
                            json={"connection_id": connections[uid], **body},
                        )
                        assert response.status_code == expected, response.text
                        return response.json()

                    async def snapshot(uid, aid, predicate=lambda _: True):
                        return await peers[uid].until(
                            lambda frame: (
                                frame["type"] == PREFIX + "snapshot"
                                and frame["activity_id"] == aid
                                and predicate(frame)
                            ),
                            timeout=10,
                        )

                    def chat_scope(uid):
                        snap = hub.snapshot("friday", uid, connections[uid])
                        local = snap["local_chat"]
                        return local["location_id"], {
                            "meeting_id": snap["meeting_id"],
                            "connection_id": local["connection_id"],
                            "membership_id": local["membership_id"],
                        }

                    def transition(uid):
                        location, proof = chat_scope(uid)
                        return {**proof, "location_id": location, "request_id": uuid4().hex}

                    async def chat(action, uid, proof, *, expected=200, **fields):
                        response = await client.post(
                            "/sameplace/rooms/friday/chat/local_" + action,
                            headers={"Authorization": uid},
                            json={**proof, **fields},
                        )
                        assert response.status_code == expected, response.text
                        return response.json()

                    if profile is not None:
                        await profile.window("room_only", peers, humans)

                    lounge, original_alice_chat = chat_scope("alice")
                    assert lounge == "lounge"
                    child_message = "synthetic-captains-local-chat"

                    invited = await post(
                        "space",
                        action="invite",
                        module=ref,
                        recipients=[p.public_id(uid) for uid in uids[1:]],
                        isolate=True,
                        transition=transition("alice"),
                    )
                    space_id = invited["space"]["id"]
                    for uid in humans:
                        await post(
                            "space",
                            uid,
                            action="answer",
                            space_id=space_id,
                            accept=True,
                            transition=transition(uid),
                        )
                    old_aid, old_epoch, old_result = None, None, None

                    for round_index in range(2):
                        current = await post("status")
                        revision = current["lobby"]["revision"]

                        async def lobby(action, uid="alice", **fields):
                            nonlocal revision
                            result = await post(
                                "lobby", uid, action=action, expected_revision=revision, **fields
                            )
                            revision = result["lobby"]["revision"]
                            return result

                        await lobby(
                            "configure",
                            configuration={
                                "module": ref,
                                "player_count": human_count,
                                "config": {"bots": bots, "early_percent": None},
                                "spectator_mode": spectator_mode,
                                "game_master": None,
                            },
                        )
                        if round_index == 1:
                            # All intents are fresh; accepting the old rematch is
                            # not permission to select the observer as a player.
                            lobby_view = await post("lobby", observer, action="view")
                            assert lobby_view["lobby"]["my_intent"] == "undecided"
                        for uid in humans:
                            await lobby("intent", uid, intent="play")
                        await lobby("select", selected=[p.public_id(uid) for uid in humans])
                        await lobby("promote")
                        current = await post("status")
                        preparing = next(
                            s
                            for s in current["session_page"]["sessions"]
                            if s["module"]["module_id"] == MODULE
                            and s["lifecycle"] == "configuring"
                        )
                        aid = preparing["activity_id"]
                        assert aid and aid != old_aid
                        record = world.record(aid)
                        assert record["lifecycle"] == "configuring"
                        assert not any(seat["ready"] for seat in record["seats"])
                        assert tuple(seat["uid"] for seat in record["seats"]) == humans
                        for uid in humans:
                            await post(
                                "intent",
                                uid,
                                command={
                                    "request_id": uuid4().hex,
                                    "activity_id": aid,
                                    "expected_revision": world.record(aid)["revision"],
                                    "action": "ready",
                                },
                            )
                        assert world.record(aid)["lifecycle"] == "ready"
                        await peers["alice"].send(
                            {
                                "type": PREFIX + "start",
                                "activity_id": aid,
                                "revision": world.record(aid)["revision"],
                                "request_id": uuid4().hex,
                            }
                        )
                        first = await snapshot("alice", aid)
                        epoch = first["epoch"]
                        assert epoch != old_epoch
                        assert first["role"] == "player" and first["seat"] == 0
                        # The room recovery timer must not wait for activity.update
                        # while the game uses the dedicated realtime snapshot stream.
                        playing = runtime.snapshot("friday", "alice", connections["alice"])
                        assert playing["activity_runtime"]["space"]["activity_id"] == aid
                        assert playing["activity_runtime"]["live_views"] is False
                        assert len(first["projection"]["boats"]) == boat_count
                        assert [b["bot"] for b in first["projection"]["boats"]] == [
                            None
                        ] * human_count + bots
                        for uid in humans[1:]:
                            await peers[uid].send({"type": PREFIX + "attach", "activity_id": aid})
                        for seat, uid in enumerate(humans[1:], 1):
                            frame = await snapshot(uid, aid)
                            assert frame["epoch"] == epoch and frame["seat"] == seat
                            assert frame["role"] == "player"
                        assert world.record(aid)["state_revision"] is None
                        assert all(
                            world.store.records[p.lock_key(uid)]["activity_id"] == aid
                            for uid in humans
                        )
                        assert world.store.records.get(
                            p.lock_key(observer), {"activity_id": None}
                        ) == {"activity_id": None}

                        def steering(activity_id, match_epoch, seq):
                            return {
                                "type": PREFIX + "input",
                                "activity_id": activity_id,
                                "epoch": match_epoch,
                                "seq": seq,
                                "payload": {"heading": 4.125, "boost": False},
                            }

                        if old_aid is not None:
                            stale = await client.post(
                                "/sameplace/admin/captains_stop",
                                headers={"Authorization": "alice"},
                                json={
                                    "slug": "friday",
                                    "activity_id": old_aid,
                                    "epoch": old_epoch,
                                    "request_id": uuid4().hex,
                                },
                            )
                            assert stale.status_code == 409, stale.text
                            assert stale.json()["detail"] == "STALE_VERSION"
                            await peers["alice"].send(steering(old_aid, old_epoch, 50))
                            await expect_error(peers["alice"], "STALE_FENCE")
                        for uid in humans:
                            await peers[uid].send(steering(aid, epoch, 1))
                        for uid in humans:
                            accepted = await snapshot(uid, aid, lambda f: f.get("ack") == 1)
                            assert accepted["tick"] >= first["tick"]

                        # ROOM01C: chat uses the existing membership fence, not the
                        # game epoch. It must not reset the active game controller.
                        location, alice_chat = chat_scope("alice")
                        bob_location, bob_chat = chat_scope("bob")
                        assert location == bob_location == space_id
                        if round_index == 0:
                            observer_location, observer_chat = chat_scope(observer)
                            assert observer_location == "lounge"
                            outside = runtime.snapshot("friday", observer, connections[observer])
                            assert outside["activity_runtime"]["live_views"] is True
                            await chat("page", "alice", original_alice_chat, expected=409)
                            await chat(
                                "send",
                                "alice",
                                alice_chat,
                                request_id=uuid4().hex,
                                text=child_message,
                            )
                            outside = await chat("page", observer, observer_chat)
                            assert not any(m["text"] == child_message for m in outside["messages"])
                            await chat("page", observer, alice_chat, expected=403)
                        inside = await chat("page", "bob", bob_chat)
                        assert [m["text"] for m in inside["messages"]] == [child_message]

                        if round_index == 0:
                            # Late acceptance of the invitation after start is observation only.
                            # ROOM01E: the original proof is from the lounge.
                            admission = transition(observer)
                            fields = dict(
                                action="answer",
                                space_id=space_id,
                                accept=True,
                                transition=admission,
                            )
                            await post("space", observer, **fields)
                            replay = await post("space", observer, **fields)
                            assert replay == {"space": None, "transition_replayed": True}
                            changed = await post(
                                "space", observer, expected=409, **{**fields, "accept": False}
                            )
                            assert changed["detail"] == "REQUEST_CONFLICT"
                            stale = {**admission, "request_id": uuid4().hex}
                            denied = await post(
                                "space",
                                observer,
                                expected=409,
                                action="leave",
                                space_id=space_id,
                                transition=stale,
                            )
                            assert denied["detail"] == "RETRY_REALTIME"
                            assert chat_scope(observer)[0] == space_id
                        observer_location, current_observer_chat = chat_scope(observer)
                        assert observer_location == space_id
                        if round_index == 0:
                            await chat("page", observer, observer_chat, expected=409)
                        inside = await chat("page", observer, current_observer_chat)
                        assert [m["text"] for m in inside["messages"]] == [child_message]
                        await peers[observer].send({"type": PREFIX + "attach", "activity_id": aid})
                        watching = await snapshot(observer, aid)
                        assert watching["role"] == "spectator" and watching["epoch"] == epoch
                        assert "seat" not in watching and "generation" not in watching
                        assert len(watching["projection"]["boats"]) == boat_count
                        assert ("owners" in watching["projection"]) == (
                            spectator_mode == "public_board"
                        )
                        await peers[observer].send(steering(aid, epoch, 1))
                        await expect_error(peers[observer], "ACCESS_DENIED")
                        assert len(world.record(aid)["seats"]) == human_count

                        if round_index == 0:
                            await verify_multitab_media(app, hub, world, peers, aid)
                            # Media ownership changes must not require a new
                            # gameplay controller, generation or input sequence.
                            # As in RealtimeChannel, steer only after a live
                            # snapshot when the room revision has changed.
                            live = await snapshot("bob", aid)
                            assert live["epoch"] == epoch and live["seat"] == 1
                            assert live["ack"] == 1
                            await peers["bob"].send(steering(aid, epoch, 2))
                            still_running = await snapshot("bob", aid, lambda f: f.get("ack") == 2)
                            assert still_running["epoch"] == epoch
                            assert still_running["seat"] == 1
                            # Stall only Bob's optional snapshot sends. The other
                            # socket must still receive control and new game data.
                            old_bob = peers["bob"]
                            old_connection = connections["bob"]
                            old_seat = deepcopy(world.record(aid)["seats"][1])
                            old_bob.stall.clear()
                            try:
                                await asyncio.wait_for(old_bob.blocked.wait(), 3)
                                await peers["alice"].send(steering(aid, epoch, 2))
                                await peers["alice"].send({"type": "ping"})
                                await peers["alice"].until(lambda f: f["type"] == "pong")
                                advanced = await snapshot("alice", aid, lambda f: f.get("ack") == 2)
                                assert advanced["tick"] > first["tick"]
                            finally:
                                old_bob.stall.set()
                            await old_bob.close()

                            # Reconnect through the real socket admission and rebind
                            # transaction, not a direct mutation of the controller.
                            peers["bob"] = Peer(app, hub, "bob")
                            connections["bob"] = await peers["bob"].connect()
                            assert connections["bob"] != old_connection
                            await peers["bob"].send({"type": PREFIX + "attach", "activity_id": aid})
                            rebound = await snapshot("bob", aid)
                            assert rebound["epoch"] == epoch and rebound["seat"] == 1
                            assert rebound["generation"] == old_seat["generation"] + 1
                            assert rebound["ack"] == -1
                            assert rebound["tick"] >= advanced["tick"]
                            current_seat = world.record(aid)["seats"][1]
                            assert current_seat["seat_id"] == old_seat["seat_id"]
                            assert current_seat["connection"] == connections["bob"]
                            assert world.store.records[p.lock_key("bob")] == p.lock_value(
                                world.record(aid), current_seat
                            )
                            assert world.record(aid)["lifecycle"] == "running"
                            await peers["bob"].send(steering(aid, epoch, 1))
                            resumed = await snapshot("bob", aid, lambda f: f.get("ack") == 1)
                            assert resumed["generation"] == rebound["generation"]
                            assert len(resumed["projection"]["boats"]) == boat_count

                        if profile is not None and round_index == 1:
                            await profile.window("game", peers, humans, (aid, epoch))

                        finish_requested.set()
                        # Wait for the existing scheduler to commit the result and clear the cursor.
                        await peers["alice"].until(
                            lambda f: (
                                f["type"] == PREFIX + "unavailable"
                                and f["activity_id"] == aid
                                and f["code"] == "SESSION_TERMINAL"
                            ),
                            timeout=10,
                        )
                        assert world.record(aid)["lifecycle"] == "completed"
                        terminal = runtime.snapshot("friday", "alice", connections["alice"])
                        assert terminal["activity_runtime"]["live_views"] is True
                        saved = deepcopy(world.store.records["activity_result_" + aid])
                        assert all(
                            world.store.records[p.lock_key(uid)] == {"activity_id": None}
                            for uid in humans
                        )
                        for uid in ("alice", observer):
                            result = await post("result", uid, activity_id=aid)
                            expected = json.loads(saved["result_json"])
                            assert "chart" in expected
                            if uid == observer and spectator_mode == "public_summary":
                                del expected["chart"]
                            assert result["result"] == expected
                            assert len(result["result"]["players"]) == boat_count
                            assert result["result"]["category"] == (
                                "mixed" if bots else "human_only"
                            )
                        if old_aid is not None:
                            assert world.store.records["activity_result_" + old_aid] == old_result
                        assert not any(
                            key.startswith("activity_rank_") for key in world.store.records
                        )
                        old_aid, old_epoch, old_result = aid, epoch, saved
                        if round_index == 0:
                            request = {
                                "space_id": space_id,
                                "expected_activity_id": aid,
                            }
                            denied = await post("space", expected=409, action="restart", **request)
                            assert denied["detail"] == "PLAYERS_NOT_READY"
                            for uid in humans[1:]:
                                await post("space", uid, action="again", **request)
                            # Spectators consent to changing the shared presentation,
                            # not to taking a playing seat in the next round.
                            denied = await post("space", expected=409, action="restart", **request)
                            assert denied["detail"] == "PLAYERS_NOT_READY"
                            await post("space", observer, action="again", **request)
                            restarted = await post("space", action="restart", **request)
                            assert restarted["space"]["id"] == space_id
                            assert restarted["space"]["activity_id"] is None
                            assert not restarted["space"]["rematch"]
                            assert observer not in {seat["uid"] for seat in record["seats"]}
                        else:
                            # A committed leave may be retried after the source
                            # changed; it must never return the old projection.
                            exit_proof = transition(observer)
                            await post(
                                "space",
                                observer,
                                action="leave",
                                space_id=space_id,
                                transition=exit_proof,
                            )
                            assert chat_scope(observer)[0] == "lounge"
                            replay = await post(
                                "space",
                                observer,
                                action="leave",
                                space_id=space_id,
                                transition=exit_proof,
                            )
                            assert replay == {"space": None, "transition_replayed": True}
                            assert chat_scope(observer)[0] == "lounge"
                            await chat("page", observer, current_observer_chat, expected=409)
                finally:
                    for peer in reversed(list(peers.values())):
                        await peer.close()
        assert len([k for k in world.store.records if k.startswith("activity_result_")]) == 2
        assert all(world.store.records[p.lock_key(uid)] == {"activity_id": None} for uid in humans)

    asyncio.run(exercise())
