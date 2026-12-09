"""Production registry and real admission/HTTP/WS path against MemoryStore.

Only provider/identity are substituted. Publication and room selection changes
are confined to a synthetic room; no live deployment or external storage.
"""

import asyncio
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from sameplace.activities import persistence as p
from sameplace.activities.catalogue import CatalogueService, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy, LicenceChange
from sameplace.activities.runtime import ActivityRuntime
from sameplace.games.registration import production_configuration
from sameplace.rooms.models import Actor
from sameplace.rooms.quota import QuotaCircuit
from sameplace.rooms.rate_limit import RequestLimiter
from sameplace.rooms.service import RoomError
from sameplace.social import api
from sameplace.social.hub import Hub

from test_activity_host import World
from test_realtime_asgi import ORIGIN, PREFIX, Peer

MODULE = "battle_of_captains"


def publish(store):
    CatalogueService(store).change(
        Actor(uid="alice", platform_owner=True),
        CatalogueChange(
            request_id=uuid4().hex,
            revision=0,
            activity=MODULE,
            policy=EntryPolicy(publication="published", availability="room_opt_in"),
        ),
    )


def grant_pilot(world, *, uid="alice", platform_owner=True, granted=True):
    CatalogueService(world.store).licence(
        Actor(uid=uid, platform_owner=platform_owner),
        LicenceChange(request_id=uuid4().hex, slug="friday", activity=MODULE, granted=granted),
    )


def opt_in(world, *, grant=True):
    key = "room_" + world.store.records["slug_friday"]["id"]

    def write(unit):
        room = unit.get(key)
        room["activities"] = {"included": [MODULE]}
        unit.set(key, room)

    world.store.run(write)
    if grant:
        grant_pilot(world)


def test_captains_pilot_grant_is_admin_only_and_revocable():
    world = World()
    registry, access = production_configuration()
    publish(world.store)
    opt_in(world, grant=False)
    key = "room_" + world.store.records["slug_friday"]["id"]

    def can_launch():
        def read(unit):
            room = unit.get(key)
            item = next(row for row in project(unit, room)["items"] if row["id"] == MODULE)
            manifest = next(
                (
                    m
                    for m in registry.catalogue(lambda ref: access(unit, room, "alice", ref))
                    if m.module_id == MODULE
                ),
                None,
            )
            assert bool(manifest) == item["can_launch"]
            return item["can_launch"]

        return world.store.run(read)

    assert not can_launch()
    with pytest.raises(RoomError):
        grant_pilot(world, uid="bob", platform_owner=False)
    assert not can_launch()
    grant_pilot(world)
    assert can_launch()
    grant_pilot(world, granted=False)
    assert not can_launch()


def test_captains_installed_but_not_published_or_enabled_by_default():
    world = World()
    registry, access = production_configuration()
    assert registry.has_realtime_modules
    room = world.store.records["room_" + world.store.records["slug_friday"]["id"]]

    def verify(unit):
        item = next(row for row in project(unit, room)["items"] if row["id"] == MODULE)
        assert item["implemented"]
        assert item["publication"] == "coming_soon"
        assert item["availability"] == "room_opt_in"
        assert not item["enabled"] and not item["can_launch"]
        assert MODULE not in {
            manifest.module_id
            for manifest in registry.catalogue(lambda ref: access(unit, room, "alice", ref))
        }

    world.store.run(verify)


@pytest.mark.parametrize(("humans", "departure"), [(1, None), (2, "bob"), (2, "alice")])
def test_catalogue_admission_lobby_and_realtime_start(monkeypatch, humans, departure):
    async def exercise():
        world = World()
        registry, access = production_configuration()
        hub = Hub()
        runtime = ActivityRuntime(hub, registry, access, targeted=True, spaces=True)
        monkeypatch.setattr(api, "FirestoreStore", lambda *_: world.store)

        def identify(request):
            uid = request.headers.get("authorization")
            if uid not in {"alice", "bob"}:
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
                media_enabled=lambda: False,
                activity_runtime=runtime,
            )
        )
        alice, bob = Peer(app, hub, "alice"), Peer(app, hub, "bob")
        peers = {"alice": alice}
        if humans == 2:
            peers["bob"] = bob
        # The module reference is read from the actual installed registry, not a
        # client-supplied factory, loader or permissions override.
        from sameplace.activities.registry import Access, module_ref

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
                    connections = {uid: await peer.connect() for uid, peer in peers.items()}

                    async def post(path, uid="alice", *, expected=200, **body):
                        response = await client.post(
                            "/sameplace/rooms/friday/activity/" + path,
                            headers={"Authorization": uid},
                            json={"connection_id": connections[uid], **body},
                        )
                        assert response.status_code == expected, response.text
                        return response.json()

                    async def status(uid="alice"):
                        return await post("status", uid)

                    async def lobby(action, uid="alice", **fields):
                        current = await status(uid)
                        return await post(
                            "lobby",
                            uid,
                            action=action,
                            expected_revision=current["lobby"]["revision"],
                            **fields,
                        )

                    recipients = [p.public_id("bob")] if humans == 2 else []
                    invite = {
                        "action": "invite",
                        "module": ref,
                        "recipients": recipients,
                        "isolate": True,
                    }
                    before = await status()
                    assert MODULE not in {m["module_id"] for m in before["modules"]}
                    await post("space", expected=404, **invite)
                    publish(world.store)
                    await post("space", expected=404, **invite)
                    opt_in(world, grant=False)
                    await post("space", expected=404, **invite)
                    grant_pilot(world)
                    available = await status()
                    assert MODULE in {m["module_id"] for m in available["modules"]}
                    # Empty invitation remains unavailable to tabletop modules.
                    if humans == 1:
                        other = next(
                            m
                            for m in registry.catalogue(lambda _: Access(True, True, True, False))
                            if m.module_id == "preferans"
                        )
                        await post(
                            "space",
                            expected=422,
                            **{**invite, "module": module_ref(other).model_dump(mode="json")},
                        )
                    result = await post("space", **invite)
                    space_id = result["space"]["id"]
                    for uid in peers:
                        await post("space", uid, action="answer", space_id=space_id, accept=True)
                    await lobby(
                        "configure",
                        configuration={
                            "module": ref,
                            "player_count": humans,
                            "config": {"bots": ["Easy"]},
                            "spectator_mode": "public_board",
                            "game_master": None,
                        },
                    )
                    for uid in peers:
                        await lobby("intent", uid, intent="play")
                    await lobby("select", selected=[p.public_id(uid) for uid in peers])
                    await lobby("promote")
                    current = await status()
                    session = next(
                        s
                        for s in current["session_page"]["sessions"]
                        if s["module"]["module_id"] == MODULE
                    )
                    aid = session["activity_id"]
                    assert session["lifecycle"] == "configuring"
                    assert not any(seat["ready"] for seat in session["seats"])
                    for uid in peers:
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
                    current = await status()
                    session = next(
                        s for s in current["session_page"]["sessions"] if s["activity_id"] == aid
                    )
                    assert session["lifecycle"] == "ready"
                    await alice.send(
                        {
                            "type": PREFIX + "start",
                            "activity_id": aid,
                            "revision": session["revision"],
                            "request_id": uuid4().hex,
                        }
                    )
                    first = await alice.until(lambda f: f["type"] == PREFIX + "snapshot")
                    assert first["role"] == "player" and first["seat"] == 0
                    assert len(first["projection"]["boats"]) == humans + 1
                    assert first["projection"]["boats"][-1]["bot"] == "Easy"
                    if humans == 2:
                        await bob.send({"type": PREFIX + "attach", "activity_id": aid})
                        second = await bob.until(lambda f: f["type"] == PREFIX + "snapshot")
                        assert second["epoch"] == first["epoch"] and second["seat"] == 1
                    current = await status()
                    assert current["session_page"]["active"]["activity_id"] == aid
                    assert current["session_page"]["active"]["lifecycle"] == "running"
                    assert world.record(aid)["state_revision"] is None
                    await alice.send(
                        {
                            "type": PREFIX + "input",
                            "activity_id": aid,
                            "epoch": first["epoch"],
                            "seq": 1,
                            "payload": {"heading": 4, "boost": False},
                        }
                    )
                    advanced = await alice.until(
                        lambda f: f["type"] == PREFIX + "snapshot" and f["ack"] == 1
                    )
                    assert advanced["tick"] > first["tick"]
                    if departure == "alice":
                        # Exercise the production catalogue, real room API, socket
                        # cursor and durable organizer transfer without a provider.
                        # Non-input controls have a 250 ms minimum interval.
                        await asyncio.sleep(0.3)
                        await alice.send(
                            {
                                "type": PREFIX + "pause",
                                "activity_id": aid,
                                "epoch": first["epoch"],
                                "paused": True,
                            }
                        )
                        await alice.until(
                            lambda f: f["type"] == PREFIX + "snapshot" and f["phase"] == "paused"
                        )
                        await post("space", "alice", action="leave", space_id=space_id)
                        transferred = await bob.until(
                            lambda f: (
                                f["type"] == PREFIX + "snapshot"
                                and f["phase"] == "paused"
                                and f["projection"]["boats"][0]["status"] == "dnf"
                                and world.record(aid)["organizer"] == "bob"
                            )
                        )
                        assert transferred["epoch"] == first["epoch"]
                        assert transferred["seat"] == 1
                        assert world.store.records[p.lock_key("alice")] == {"activity_id": None}
                        await bob.send(
                            {
                                "type": PREFIX + "pause",
                                "activity_id": aid,
                                "epoch": first["epoch"],
                                "paused": False,
                            }
                        )
                        resumed = await bob.until(
                            lambda f: (
                                f["type"] == PREFIX + "snapshot"
                                and f["phase"] == "running"
                                and f["tick"] > transferred["tick"]
                            )
                        )
                        assert resumed["epoch"] == first["epoch"]
                        assert world.record(aid)["lifecycle"] == "running"
                    elif departure == "bob":
                        # The existing room API commits explicit departure. A
                        # quick return to the same room does not restore control.
                        await post("space", "bob", action="leave", space_id=space_id)
                        await post("space", "bob", action="join", space_id=space_id)
                        retired = await alice.until(
                            lambda f: (
                                f["type"] == PREFIX + "snapshot"
                                and f["projection"]["boats"][1]["status"] == "dnf"
                            )
                        )
                        assert retired["epoch"] == first["epoch"]
                        assert retired["projection"]["boats"][0]["bot"] is None
                        assert world.store.records[p.lock_key("bob")] == {"activity_id": None}
                finally:
                    for peer in reversed(list(peers.values())):
                        await peer.close()
        assert world.record(aid)["lifecycle"] == "abandoned"
        for uid in peers:
            assert world.store.records[p.lock_key(uid)] == {"activity_id": None}

    asyncio.run(exercise())
