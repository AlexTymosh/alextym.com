"""Production registry and real admission/HTTP/WS path against a local store.

Only provider/identity are substituted. Publication and room selection changes
are confined to a synthetic room; no live deployment or external storage.
"""

import asyncio
import json
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from sameplace.activities import persistence as p
from sameplace.activities.catalogue import CatalogueService, project
from sameplace.activities.catalogue_models import CatalogueChange, EntryPolicy, LicenceChange
from sameplace.activities.realtime.lifecycle import Terminal
from sameplace.games.registration import production_configuration
from sameplace.rooms import api as room_api
from sameplace.rooms.models import Actor
from sameplace.rooms.service import RoomError
from sameplace.social import api, composition
from sameplace.social.hub import Hub

from test_activity_host import World
from test_realtime_asgi import ORIGIN, PREFIX, Peer

MODULE = "battle_of_captains"


def publish(store, *, availability="room_opt_in", licensing="free"):
    CatalogueService(store).change(
        Actor(uid="alice", platform_owner=True),
        CatalogueChange(
            request_id=uuid4().hex,
            revision=0,
            activity=MODULE,
            policy=EntryPolicy(
                publication="published", availability=availability, licensing=licensing
            ),
        ),
    )


def grant_licence(world, *, uid="alice", platform_owner=True, granted=True):
    CatalogueService(world.store).licence(
        Actor(uid=uid, platform_owner=platform_owner),
        LicenceChange(request_id=uuid4().hex, slug="friday", activity=MODULE, granted=granted),
    )


def opt_in(world):
    key = "room_" + world.store.records["slug_friday"]["id"]

    def write(unit):
        room = unit.get(key)
        room["activities"] = {"included": [MODULE]}
        unit.set(key, room)

    world.store.run(write)


def test_captains_paid_licence_is_admin_only_and_revocable():
    world = World()
    registry, access = production_configuration()
    publish(world.store, licensing="paid")
    opt_in(world)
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
        grant_licence(world, uid="bob", platform_owner=False)
    assert not can_launch()
    grant_licence(world)
    assert can_launch()
    grant_licence(world, granted=False)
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


async def join_media(peers):
    for peer in peers.values():
        await peer.send({"type": "media.join", "scope_protocol": 2})
        await peer.until(lambda f: f["type"] == "media.state" and f["joined"])
    await peers["alice"].until(lambda f: f["type"] == "media.state" and f["peers"])


async def verify_released(peers, world, aid):
    index = world.store.records["activity_index_" + world.record(aid)["room_id"]]
    assert index["active"] is None and aid not in index["unfinished"]
    for uid, peer in peers.items():
        assert world.store.records[p.lock_key(uid)] == {"activity_id": None}
        await peer.send({"type": "ping"})
        await peer.until(lambda f: f["type"] == "pong")
    await peers["bob"].send({"type": "media.tracks", "microphone": True, "camera": True})
    await peers["alice"].until(
        lambda f: (
            f["type"] == "media.state"
            and f["joined"]
            and any(item["id"] == p.public_id("bob") and item["camera"] for item in f["peers"])
        )
    )


async def verify_admin_stop(client, peers, hub, world, first, paused):
    aid, epoch = first["activity_id"], first["epoch"]
    alice = peers["alice"]
    await join_media(peers)
    if paused:
        await asyncio.sleep(0.3)
        await alice.send(
            {"type": PREFIX + "pause", "activity_id": aid, "epoch": epoch, "paused": True}
        )
        await alice.until(lambda f: f["type"] == PREFIX + "snapshot" and f["phase"] == "paused")

    async def admin(action, body, expected=200, uid="alice"):
        response = await client.post(
            "/sameplace/admin/" + action, headers={"Authorization": uid}, json=body
        )
        assert response.status_code == expected, response.text
        assert response.headers["cache-control"] == "no-store"
        return response.json()

    query = {"slug": "friday"}
    await admin("captains_match", query, 403, "bob")
    target = await admin("captains_match", query)
    assert target == {"activity_id": aid, "epoch": epoch}
    stop = {**query, **target, "request_id": uuid4().hex}
    if paused:
        await admin(
            "activity_catalogue",
            {
                "request_id": uuid4().hex,
                "activity": MODULE,
                "revision": 1,
                "policy": {"publication": "disabled"},
            },
        )
        assert await admin("captains_match", query) == target
    else:
        await admin("captains_match", {"slug": "elsewhere"}, 404)
        await admin("captains_stop", {**stop, "platform_owner": True}, 422)
        await admin("captains_stop", {**stop, "slug": "elsewhere"}, 404)
    await admin("captains_stop", stop, 403, "bob")
    for key in ("activity_id", "epoch"):
        await admin("captains_stop", {**stop, key: uuid4().hex}, 409)
    assert world.record(aid)["lifecycle"] == "running"
    assert await admin("captains_stop", stop) == {"stopped": True}
    await alice.until(
        lambda f: f["type"] == PREFIX + "unavailable" and f["code"] == "SESSION_TERMINAL"
    )
    meeting = hub.meetings["friday"]
    assert meeting.realtime_scope is None and not meeting.activity_session_active
    assert meeting.activity_space.joined == {p.public_id(uid) for uid in peers}
    record = world.record(aid)
    assert record["lifecycle"] == "abandoned"
    assert record["realtime_marker"]["terminal"] == Terminal("interrupted").record()
    assert "activity_result_" + aid not in world.store.records
    revision = record["revision"]
    assert await admin("captains_stop", stop) == {"stopped": True}
    await admin("captains_stop", {**stop, "request_id": uuid4().hex}, 409)
    await admin("captains_stop", {**stop, "epoch": uuid4().hex}, 409)
    await admin("captains_match", query, 404)
    assert world.record(aid)["revision"] == revision
    audit_count = sum(
        key.startswith("audit_") and value["action"] == "captains.stop"
        for key, value in world.store.records.items()
    )
    assert audit_count == 1
    await verify_released(peers, world, aid)


async def verify_pilot_drain(client, post, peers, hub, world, space_id, first, scenario):
    """Use the admin policy routes and explicit exits while both room sockets stay open."""
    aid, epoch = first["activity_id"], first["epoch"]
    alice = peers["alice"]
    await join_media(peers)
    # Switching a globally inherited game to opt-in blocks new starts in this room.
    publication = "disabled" if scenario == "disable_paused" else "published"
    fields = {"revision": 1, "policy": {"publication": publication, "availability": "room_opt_in"}}
    meeting = hub.meetings["friday"]
    revision = meeting.room_revision
    for uid, expected in (("bob", 403), ("alice", 200)):
        response = await client.post(
            "/sameplace/admin/activity_catalogue",
            headers={"Authorization": uid},
            json={"request_id": uuid4().hex, "activity": MODULE, **fields},
        )
        assert response.status_code == expected, response.text
        current = await post("status")
        assert (MODULE in {m["module_id"] for m in current["modules"]}) == (uid == "bob")
        assert current["session_page"]["active"]["activity_id"] == aid

    # Wait for renewed authority before steering with the original epoch.
    await alice.until(lambda f: f["type"] == "room.snapshot" and f["room_revision"] > revision)
    await alice.until(lambda f: f["type"] == PREFIX + "snapshot" and f["epoch"] == epoch)
    await alice.send(
        {
            "type": PREFIX + "input",
            "activity_id": aid,
            "epoch": epoch,
            "seq": 2,
            "payload": {"heading": 5, "boost": False},
        }
    )
    await alice.until(
        lambda f: f["type"] == PREFIX + "snapshot" and f["epoch"] == epoch and f["ack"] == 2
    )
    if scenario == "disable_paused":
        await asyncio.sleep(0.3)  # Non-input controls have a 250 ms minimum interval.
        await alice.send(
            {"type": PREFIX + "pause", "activity_id": aid, "epoch": epoch, "paused": True}
        )
        await alice.until(lambda f: f["type"] == PREFIX + "snapshot" and f["phase"] == "paused")

    await post("space", "bob", action="leave", space_id=space_id)
    remaining = await alice.until(
        lambda f: (
            f["type"] == PREFIX + "snapshot" and f["projection"]["boats"][1]["status"] == "dnf"
        )
    )
    assert remaining["phase"] == ("paused" if scenario == "disable_paused" else "running")
    assert world.store.records[p.lock_key("bob")] == {"activity_id": None}
    await post("space", "alice", action="leave", space_id=space_id)
    await alice.until(lambda f: f["type"] == "room.snapshot" and meeting.realtime_scope is None)
    assert not meeting.activity_session_active
    assert meeting.activity_space is None
    record = world.record(aid)
    if scenario == "opt_in_no_bots":
        assert record["lifecycle"] == "completed"
        result = json.loads(world.store.records["activity_result_" + aid]["result_json"])
        assert result["reason"] == "no_survivors" and result["winners"] == []
    else:
        assert record["lifecycle"] == "abandoned"
        assert record["realtime_marker"]["terminal"] == Terminal("interrupted").record()
        assert "activity_result_" + aid not in world.store.records
    await verify_released(peers, world, aid)


@pytest.mark.parametrize(
    ("humans", "scenario"),
    [
        (1, None),
        (2, "bob"),
        (2, "alice"),
        (2, "opt_in"),
        (2, "disable_paused"),
        (2, "opt_in_no_bots"),
        (2, "admin_stop"),
        (2, "admin_stop_paused"),
    ],
)
def test_catalogue_admission_lobby_and_realtime_start(monkeypatch, humans, scenario, caplog):
    exercise_catalogue_launch(monkeypatch, humans, scenario, caplog)


def exercise_catalogue_launch(monkeypatch, humans, scenario, caplog, *, provider=None):
    async def exercise():
        world = World()
        if provider is not None:
            world.store = provider(world.store.records)
        drain = scenario in {"opt_in", "disable_paused", "opt_in_no_bots"}
        admin_stop = scenario in {"admin_stop", "admin_stop_paused"}
        bots = [] if scenario == "opt_in_no_bots" else ["Easy"]
        registry, _ = production_configuration()
        hub = Hub()
        monkeypatch.setattr(composition, "Hub", lambda: hub)
        monkeypatch.setattr(api, "FirestoreStore", lambda *_: world.store)
        monkeypatch.setattr(room_api, "FirestoreStore", lambda *_: world.store)

        def identify(request):
            uid = request.headers.get("authorization")
            if uid not in {"alice", "bob"}:
                raise HTTPException(401, "AUTH_REQUIRED")
            return {"uid": uid, "platform_owner": uid == "alice"}

        app = FastAPI()
        app.include_router(
            composition.make_room_router(
                identify,
                lambda: (None, None),
                lambda: True,
                lambda: True,
                lambda origin: origin == ORIGIN,
                media_enabled=lambda: drain or admin_stop,
                ice_servers=lambda: [],
                media_capacity=lambda: 10,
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
                    if humans == 1 or scenario in {"opt_in", "opt_in_no_bots"}:
                        publish(world.store, availability="global")
                    else:
                        publish(world.store)
                        await post("space", expected=404, **invite)
                        opt_in(world)
                    available = await status()
                    item = next(i for i in available["catalogue"]["items"] if i["id"] == MODULE)
                    assert item["can_launch"] and item["reason"] == "available"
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
                            "config": {"bots": bots},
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
                    assert alice.last_room["activity_runtime"]["live_views"] is False
                    assert len(first["projection"]["boats"]) == humans + len(bots)
                    roster = [b["bot"] for b in first["projection"]["boats"]]
                    assert roster == [None] * humans + bots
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
                    if humans == 1:
                        # Reconnect the only human, with no other socket keeping
                        # a Person alive. The first room frame must agree with chat.
                        await alice.close()
                        alice = peers["alice"] = Peer(app, hub, "alice")
                        connections["alice"] = await alice.connect()
                        restored = alice.last_room
                        assert restored["activity_runtime"]["space"]["activity_id"] == aid
                        assert restored["activity_runtime"]["live_views"] is False
                        assert restored["local_chat"]["location_id"] == space_id
                        assert restored["people"][0]["location"] == "table"
                        await alice.send({"type": PREFIX + "attach", "activity_id": aid})
                        resumed = await alice.until(lambda f: f["type"] == PREFIX + "snapshot")
                        assert resumed["epoch"] == first["epoch"] and resumed["seat"] == 0
                        assert resumed["generation"] == first["generation"] + 1
                    elif admin_stop:
                        await verify_admin_stop(
                            client, peers, hub, world, first, scenario == "admin_stop_paused"
                        )
                        assert "Realtime scheduler failures" not in caplog.text
                    elif drain:
                        await verify_pilot_drain(
                            client, post, peers, hub, world, space_id, first, scenario
                        )
                        await post("space", expected=404, **invite)
                        assert "Realtime scheduler failures" not in caplog.text
                    elif scenario == "alice":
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
                        # A voluntary departure must survive a fresh room socket.
                        await alice.close()
                        alice = peers["alice"] = Peer(app, hub, "alice")
                        connections["alice"] = await alice.connect()
                        returned = alice.last_room
                        assert returned["activity_runtime"]["space"] is None
                        assert returned["local_chat"]["location_id"] == "lounge"
                        person = next(p for p in returned["people"] if p["self"])
                        assert person["location"] == "lounge"
                    elif scenario == "bob":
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
        expected = "completed" if scenario == "opt_in_no_bots" else "abandoned"
        assert world.record(aid)["lifecycle"] == expected
        for uid in peers:
            assert world.store.records[p.lock_key(uid)] == {"activity_id": None}

    asyncio.run(exercise())
