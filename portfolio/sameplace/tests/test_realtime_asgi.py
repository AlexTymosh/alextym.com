"""Actual ASGI room WebSocket, trusted test registry and MemoryStore only.

No provider, browser or network throughput claim. The ASGI peer can deliberately
stall its own game sends while other clients continue on the same router.
"""

import asyncio
import json
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from sameplace.activities import persistence as p
from sameplace.activities.registry import Registry
from sameplace.activities.runtime import ActivityRuntime
from sameplace.activities.spaces import ActivitySpace
from sameplace.games.battle_of_captains_activity.module import LOADER, candidate_registration
from sameplace.rooms import child_rooms
from sameplace.rooms.quota import QuotaCircuit
from sameplace.rooms.rate_limit import RequestLimiter
from sameplace.social import api
from sameplace.social.hub import Hub

from test_activity_host import World

ORIGIN = "https://example.invalid"
PREFIX = "activity.realtime."


class Peer:
    def __init__(self, app, hub, uid):
        self.app, self.hub, self.uid = app, hub, uid
        self.inbox = asyncio.Queue()
        self.outbox = asyncio.Queue()
        self.stall = asyncio.Event()
        self.stall.set()
        self.blocked = asyncio.Event()
        self.task = None

    async def _send(self, message):
        if message["type"] == "websocket.send" and not self.stall.is_set():
            if json.loads(message["text"]).get("type") == PREFIX + "snapshot":
                self.blocked.set()
                await self.stall.wait()
        await self.outbox.put(message)

    async def connect(self):
        path = "/sameplace/realtime"
        scope = {
            "type": "websocket",
            "asgi": {"version": "3.0", "spec_version": "2.4"},
            "http_version": "1.1",
            "scheme": "wss",
            "path": path,
            "raw_path": path.encode(),
            "root_path": "",
            "query_string": b"",
            "headers": [(b"origin", ORIGIN.encode())],
            "client": ("127.0.0.1", 10000),
            "server": ("example.invalid", 443),
            "subprotocols": [],
            "state": {},
        }
        # A real single-use Hub ticket, with synthetic identity credentials.
        secret = self.hub.issue(self.uid, "friday", ORIGIN, self.uid)
        await self.inbox.put({"type": "websocket.connect"})
        self.task = asyncio.create_task(self.app(scope, self.inbox.get, self._send))
        accepted = await asyncio.wait_for(self.outbox.get(), 5)
        assert accepted["type"] == "websocket.accept", accepted
        await self.send({"type": "auth", "ticket": secret})
        snapshot = await self.until(lambda f: f["type"] == "room.snapshot")
        return snapshot["activity_runtime"]["connection_id"]

    async def send(self, frame):
        await self.inbox.put({"type": "websocket.receive", "text": json.dumps(frame)})

    async def until(self, predicate, timeout=5):
        async def read():
            while True:
                msg = await self.outbox.get()
                assert msg["type"] == "websocket.send", msg
                frame = json.loads(msg["text"])
                if frame["type"] == "room.snapshot":
                    self.last_room = frame
                if frame["type"] in {"error", PREFIX + "error"}:
                    raise AssertionError(frame)
                if predicate(frame):
                    return frame

        return await asyncio.wait_for(read(), timeout)

    async def close(self):
        self.stall.set()
        if self.task is not None:
            await self.inbox.put({"type": "websocket.disconnect", "code": 1000})
            try:
                await asyncio.wait_for(self.task, 5)
            finally:
                self.task = None


def test_two_real_asgi_peers_reconnect_and_slow_receiver(monkeypatch):
    async def exercise():
        w = World()
        registration = candidate_registration()
        w.module = registration.module
        registry = Registry((registration,), trusted_loaders=frozenset({LOADER}), test_mode=True)
        hub = Hub()
        runtime = ActivityRuntime(hub, registry, w.access, targeted=True, spaces=True)
        host = runtime.host(w.store)
        # Inject only the storage adapter and identity; all admission, host,
        # scheduler, socket reader and sender code below is the actual SDK.
        monkeypatch.setattr(api, "FirestoreStore", lambda *_: w.store)

        def identify(request):
            uid = request.headers.get("authorization")
            if uid not in {"alice", "bob"}:
                raise HTTPException(401, "AUTH_REQUIRED")
            return {"uid": uid, "platform_owner": False}

        app = FastAPI()
        router = api.make_social_router(
            identify,
            lambda: (None, None),
            lambda: True,
            lambda: True,
            lambda origin: origin == ORIGIN,
            hub,
            QuotaCircuit(),
            RequestLimiter(),
            media_enabled=lambda: False,
            activity_runtime=runtime,
        )
        app.include_router(router)
        alice, bob = Peer(app, hub, "alice"), Peer(app, hub, "bob")
        returned = Peer(app, hub, "bob")
        async with app.router.lifespan_context(app):
            try:
                a_conn = await alice.connect()
                b_conn = await bob.connect()
                request = w.create_request().model_copy(update={"config": {"bots": ["Easy"]}})
                child = uuid4().hex
                rid = w.store.records["slug_friday"]["id"]
                w.store.run(
                    lambda u: child_rooms.create(
                        u,
                        rid,
                        child,
                        request.module.model_dump(mode="json"),
                        p.public_id("alice"),
                        request.participants,
                        True,
                    )
                )
                with hub.lock:
                    meeting = hub.meetings["friday"]
                    space = ActivitySpace(
                        meeting.id,
                        request.module,
                        p.public_id("alice"),
                        [p.public_id("bob")],
                        True,
                        clock=hub.clock,
                        space_id=child,
                    )
                    space.answer(p.public_id("bob"), True)
                    meeting.activity_space = space
                proof = runtime.presence.capture("friday", "alice", a_conn)
                aid = host.create(w.actor("alice"), "friday", request, proof, start=True)[
                    "activity_id"
                ]
                with hub.lock:
                    space.activity_id = aid
                    meeting.activity_revision += 1
                    hub._touch(meeting)
                from sameplace.activities.session_models import SessionIntent

                for uid, conn in (("alice", a_conn), ("bob", b_conn)):
                    proof = runtime.presence.capture("friday", uid, conn)
                    host.lifecycle(
                        w.actor(uid),
                        "friday",
                        SessionIntent(
                            request_id=uuid4().hex,
                            activity_id=aid,
                            expected_revision=w.record(aid)["revision"],
                            action="ready",
                        ),
                        proof,
                    )
                await alice.send(
                    {
                        "type": PREFIX + "start",
                        "activity_id": aid,
                        "revision": w.record(aid)["revision"],
                        "request_id": uuid4().hex,
                    }
                )
                first = await alice.until(lambda f: f["type"] == PREFIX + "snapshot")
                assert first["seat"] == 0
                await bob.send({"type": PREFIX + "attach", "activity_id": aid})
                second = await bob.until(lambda f: f["type"] == PREFIX + "snapshot")
                assert second["seat"] == 1 and second["epoch"] == first["epoch"]
                bob.stall.clear()
                await asyncio.wait_for(bob.blocked.wait(), 3)
                await alice.send(
                    {
                        "type": PREFIX + "input",
                        "activity_id": aid,
                        "epoch": first["epoch"],
                        "seq": 1,
                        "payload": {"heading": 5, "boost": False},
                    }
                )
                await alice.send({"type": "ping"})
                await alice.until(lambda f: f["type"] == "pong")
                advanced = await alice.until(
                    lambda f: f["type"] == PREFIX + "snapshot" and f["ack"] == 1
                )
                assert advanced["tick"] > first["tick"]
                bob.stall.set()
                await bob.close()
                new_conn = await returned.connect()
                assert new_conn != b_conn
                restored = returned.last_room
                assert restored["activity_runtime"]["space"]["state"] == "joined"
                assert restored["local_chat"]["location_id"] == child
                assert restored["media_scope"]["location_id"] == child
                assert next(p for p in restored["people"] if p["self"])["location"] == "table"
                assert restored["activity_runtime"]["live_views"] is False
                await returned.send({"type": PREFIX + "attach", "activity_id": aid})
                new = await returned.until(lambda f: f["type"] == PREFIX + "snapshot")
                assert new["seat"] == 1 and new["generation"] == second["generation"] + 1
                assert new["epoch"] == first["epoch"]
                assert w.record(aid)["lifecycle"] == "running"
            finally:
                for peer in (returned, bob, alice):
                    await peer.close()
        assert w.record(aid)["lifecycle"] == "abandoned"
        assert "activity_result_" + aid not in w.store.records
        for uid in ("alice", "bob"):
            assert w.store.records[p.lock_key(uid)] == {"activity_id": None}

    asyncio.run(exercise())
