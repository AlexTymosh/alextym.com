"""Real project Hub and AssistantService, synthetic identities and no paid provider."""

import json
from uuid import uuid4

from sameplace.activities import persistence as p
from sameplace.activities.registry import Access, Registry, module_ref
from sameplace.activities.runtime import ActivityRuntime, LobbyRequest
from sameplace.activities.session_models import CreateSession, SessionIntent
from sameplace.assistant.context import bytes_len
from sameplace.assistant.models import NameConsent
from sameplace.social.hub import Hub

from test_activity_host import PausableModule, World
from test_activity_sdk_contract import LOADERS, entry
from test_sameplace_sp059 import ask, fixture, grant_presence


def test_actual_hub_four_guests_and_next_party():
    world = World()
    hub = Hub(clock=lambda: 10.0, wall=lambda: world.clock)
    runtime = ActivityRuntime(hub, world.registry, world.access)
    host = runtime.host(world.store)
    host.now = lambda: world.clock
    links = {}
    slug = "friday"

    def admit(uid):
        origin = "https://fixture.invalid"
        ticket = hub.consume(hub.issue(uid, slug, origin, "synthetic"), origin)
        access = {
            "room": {"id": "a" * 32, "slug": slug, "status": "active", "capacity": 4},
            "limits": {"active_rooms": 4, "active_participants": 10, "capacity_ceiling": 4},
            "profile": {
                "public_id": p.public_id(uid),
                "nickname": uid,
                "avatar": "initials",
                "privacy": {"show_online": False, "show_last_seen": False},
            },
        }
        links[uid] = hub.admit(ticket, access, hub.version())

    def proof(uid):
        return runtime.presence.capture(slug, uid, links[uid])

    def intent(aid, uid, action):
        cmd = SessionIntent(
            request_id=uuid4().hex,
            activity_id=aid,
            expected_revision=world.record(aid)["revision"],
            action=action,
        )
        return host.lifecycle(world.actor(uid), slug, cmd, proof(uid))

    def lobby(uid, action, **kwargs):
        return runtime.lobby_action(
            host,
            world.actor(uid),
            slug,
            proof(uid),
            LobbyRequest(connection_id=links[uid], action=action, **kwargs),
        )["lobby"]

    for uid in ("alice", "bob", "carol"):
        admit(uid)
    aid = host.create(world.actor("alice"), slug, world.create_request(), proof("alice"))[
        "activity_id"
    ]
    for uid in ("alice", "bob"):
        intent(aid, uid, "ready")
    intent(aid, "alice", "start")
    lobby("alice", "view")
    admit("dave")
    observer = host.view(world.actor("dave"), slug, aid, proof("dave"))
    assert observer.role == "spectator" and not observer.actions and "private" not in observer.view
    state = lobby("alice", "view")
    assert any(row["id"] == p.public_id("dave") for row in state["arrivals"])
    state = lobby("alice", "propose", expected_revision=state["revision"])
    configuration = {
        "module": world.create_request().module.model_dump(),
        "config": {"limit": 2},
        "player_count": 2,
        "spectator_mode": "public_summary",
    }
    state = lobby(
        "alice", "configure", expected_revision=state["revision"], configuration=configuration
    )
    for uid in ("alice", "dave"):
        state = lobby(uid, "intent", expected_revision=state["revision"], intent="play")
    state = lobby(
        "alice",
        "select",
        expected_revision=state["revision"],
        selected=[p.public_id("alice"), p.public_id("dave")],
    )
    for uid in ("alice", "bob"):
        host.command(world.actor(uid), slug, world.move_request(aid, uid), proof(uid))
    assert world.record(aid)["lifecycle"] == "completed"
    lobby("alice", "promote", expected_revision=state["revision"])
    next_id = world.store.records["activity_index_" + "a" * 32]["active"]
    assert next_id != aid and {s["uid"] for s in world.record(next_id)["seats"]} == {
        "alice",
        "dave",
    }
    assert all(not s["ready"] for s in world.record(next_id)["seats"])
    assert set(hub.meetings[slug].people) == set(links)


def test_actual_assistant_service_active_context_consent_and_budget():
    owner, guest, store, hub, helper, calls = fixture()
    slug = "demo-room"
    for actor in (owner, guest):
        hub.meetings[slug].people[actor.uid].public_id = p.public_id(actor.uid)
    module = PausableModule()
    registry = Registry((entry(module, test_only=True),), trusted_loaders=LOADERS, test_mode=True)
    runtime = ActivityRuntime(
        hub, registry, lambda unit, room, uid, ref: Access(True, True, True, False)
    )
    host = runtime.host(store)
    helper.activity_context = runtime.assistant_context
    ref = module_ref(module.manifest())

    def proof(actor):
        return runtime.presence.capture(slug, actor.uid, actor.uid)

    created = host.create(
        owner,
        slug,
        CreateSession(
            request_id=uuid4().hex,
            module=ref,
            config={"limit": 2},
            participants=[p.public_id(owner.uid), p.public_id(guest.uid)],
            spectator_mode="public_summary",
        ),
        proof(owner),
    )
    aid = created["activity_id"]
    revision = created["revision"]
    for actor, action in ((owner, "ready"), (guest, "ready"), (owner, "start")):
        receipt = host.lifecycle(
            actor,
            slug,
            SessionIntent(
                request_id=uuid4().hex, activity_id=aid, expected_revision=revision, action=action
            ),
            proof(actor),
        )
        revision = receipt["revision"]
    ask(helper, owner, "Rules?")
    data = json.loads(calls[-1].context)
    assert data["active_game"]["activity_id"] == aid
    assert data["active_game"]["rules"] and "private" not in data["active_game"]["public_summary"]
    assert "Guest name" not in calls[-1].context
    helper.consent(guest, slug, NameConsent(request_id=uuid4().hex, enabled=True))
    ask(helper, owner)
    assert "Guest name" not in calls[-1].context
    grant_presence(helper, guest)
    ask(helper, owner)
    assert "Guest name" in calls[-1].context
    assert json.loads(calls[-1].context)["active_game"]["activity_id"] == aid
    helper.consent(guest, slug, NameConsent(request_id=uuid4().hex, enabled=False))
    ask(helper, owner)
    assert "Guest name" not in calls[-1].context and not calls[-1].history
    last = calls[-1]
    assert bytes_len(last.system) + bytes_len(last.context) + bytes_len(last.question) <= 7600 - 384
