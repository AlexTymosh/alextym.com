"""Real FastAPI decor router with actual playback/lifecycle and synthetic ACL/store.

The host-level integration test separately exercises the actual RoomService,
Hub, identity adapter and composition. No hosted auth or RTP here.
"""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from sameplace.decor import api as decor_api
from sameplace.decor.location_radio import LocationRadio
from sameplace.decor.music_commands import MUSIC_BODY_BYTES
from sameplace.decor.service import DecorService
from sameplace.rooms.rate_limit import RequestLimiter
from sameplace.rooms.service import RoomError
from test_music_lifecycle import Harness, public_id, token

BASE = "/sameplace/rooms/room/decor/"


def proof(scope):
    return {
        "meeting_id": scope.meeting_id,
        "connection_id": scope.connection_id,
        "membership_id": scope.membership_id,
    }


class World:
    def __init__(self, monkeypatch):
        self.h = Harness(monkeypatch)
        self.h.meeting.room_id = "room-id"
        self.h.meeting.local_radio = LocationRadio()
        self.h.hub.epoch = 0
        self.h.hub.version = lambda: self.h.hub.epoch
        self.h.hub.sync_local_chat = lambda meeting: self.h.life.sync()
        self.h.life.registry = lambda: {
            "test_disco": {
                "id": "test_disco",
                "mode": "recorded",
                "duration_ms": 8000,
                "available": True,
            },
            "radio": {"id": "radio", "mode": "live_radio", "duration_ms": None, "available": True},
        }
        self.room = {
            "id": "room-id",
            "owner_uid": "owner",
            "members": {
                uid: {"status": "active", "roles": []} for uid in ("owner", "guest", "other")
            },
        }
        self.reads = 0
        self.decor_reads = 0
        self.race = False
        self.failure = False
        self.observed = []
        self.limiter = RequestLimiter(clock=self.h.hub.clock)
        self.seed = {
            "revision": 0,
            "source_id": "test_disco",
            "playback": "playing",
            "position_ms": 1000,
            "started_at_ms": self.h.hub.wall(),
            "changed_by": None,
        }
        decor = object.__new__(DecorService)
        decor.store = SimpleNamespace(run=self.read)
        decor.rooms = SimpleNamespace(authorized_room=self.authorize)
        decor.registry = self.h.life.registry
        decor._state = self.state
        monkeypatch.setattr(decor_api, "DecorService", lambda _store: decor)
        monkeypatch.setattr(decor_api, "FirestoreStore", lambda _db, _tx: None)
        app = FastAPI()
        app.include_router(
            decor_api.make_decor_router(
                self.identity,
                lambda: (None, None),
                lambda: True,
                self.h.hub,
                SimpleNamespace(remaining=lambda: 0, observe=self.observed.append),
                self.limiter,
            )
        )
        self.client = TestClient(app)

    def read(self, callback):
        self.reads += 1
        result = callback(None)
        if self.race:
            self.h.hub.epoch += 1
        return result

    def authorize(self, _unit, slug, actor):
        # Deliberately synthetic storage and ACL; fresh on every request.
        member = self.room["members"].get(actor.uid, {})
        if slug != "room" or member.get("status") != "active":
            raise RoomError(404, "ROOM_NOT_FOUND")
        return deepcopy(self.room)

    def state(self, _unit, _room, _registry):
        self.decor_reads += 1
        return {"music": {"room": deepcopy(self.seed)}}

    def identity(self, request):
        uid = request.headers.get("authorization")
        if uid not in ("owner", "guest", "other"):
            raise HTTPException(401, "AUTH_REQUIRED")
        return {"uid": uid}

    def post(self, uid, scope, op=None, *, route=None, status=200, **fields):
        route = route or (
            "local_music_v2_page" if op in ("view", "catalogue_page") else "local_music_v2"
        )
        data = {**proof(scope), **fields}
        if op is not None:
            data["op"] = op
        response = self.client.post(BASE + route, headers={"Authorization": uid}, json=data)
        assert response.status_code == status, response.text
        assert response.headers["cache-control"] == "no-store"
        return response.json()

    def view(self, uid="owner", scope=None):
        return self.post(uid, scope or self.h.owner, "view")

    def cmd(self, uid, scope, action, payload=None, *, status=200, revision=None):
        if revision is None:
            revision = self.view(uid, scope)["state"]["revision"]
        return self.post(
            uid,
            scope,
            "command",
            action=action,
            payload=payload or {},
            request_id=token(),
            revision=revision,
            status=status,
        )

    def publication(self, scope=None):
        scope = scope or self.h.owner
        consent = self.post("owner", scope, "consent", allowed=True, expected=None)["generation"]
        request = token()
        gen = self.post(
            "owner",
            scope,
            "begin",
            consent_generation=consent,
            expected=None,
            request_id=request,
            track_count=1,
            playlist_count=0,
        )["generation"]
        item = {"id": "1" * 32, "title": "Song", "artist": "", "duration_ms": 60000}
        self.post(
            "owner",
            scope,
            "append",
            consent_generation=consent,
            generation=gen,
            index=0,
            kind="tracks",
            items=[item],
        )
        self.post("owner", scope, "commit", consent_generation=consent, generation=gen)
        return consent, gen

    def select(self, generation):
        return self.cmd(
            "guest",
            self.h.guest,
            "select",
            {
                "source": {
                    "kind": "personal",
                    "publisher_id": self.h.owner.publisher_id,
                    "generation": generation,
                    "playlist_id": None,
                    "track_id": "1" * 32,
                }
            },
        )


@pytest.fixture
def w(monkeypatch):
    return World(monkeypatch)


def test_flag_off_rejects_new_routes_and_keeps_legacy_radio(w):
    w.h.enabled = False
    w.post("owner", w.h.owner, "view", status=404)
    assert w.reads == 0
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["revision"] == 0 and page["can_dj"]
    assert (
        w.post(
            "owner", w.h.owner, route="local_music", request_id=token(), revision=0, action="pause"
        )["revision"]
        == 1
    )
    assert w.h.life.controllers == {}


def test_takeover_seeds_playing_radio_position_and_single_revision(w):
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["playback"] == "playing"
    view = w.view("guest", w.h.guest)
    assert view["state"]["position_ms"] == 1000
    assert view["state"]["source"]["source_id"] == "test_disco"
    assert page["state"]["revision"] == view["state"]["revision"]
    result = w.cmd("guest", w.h.guest, "pause")
    old = w.post("owner", w.h.owner, route="local_music_page")
    assert old["state"]["revision"] == result["revision"]
    assert old["state"]["playback"] == "paused"
    result = w.post(
        "owner",
        w.h.owner,
        route="local_music",
        request_id=token(),
        revision=result["revision"],
        action="play",
    )
    assert w.view("guest", w.h.guest)["state"]["revision"] == result["revision"]
    assert w.view()["state"]["desired"] == "playing"
    # Existing DJ ACL remains on the legacy route; new route permits the guest.
    w.post(
        "guest",
        w.h.guest,
        route="local_music",
        request_id=token(),
        revision=result["revision"],
        action="stop",
        status=403,
    )


def test_staged_publication_is_invisible_until_commit_and_no_decor_reads(w):
    assert w.view()["consent"] is None
    baseline = w.decor_reads
    scope = w.h.owner
    initial = w.h.life.hint("room", "guest", w.h.guest.connection_id)
    consent = w.post("owner", scope, "consent", allowed=True, expected=None)["generation"]
    gen = w.post(
        "owner",
        scope,
        "begin",
        consent_generation=consent,
        expected=None,
        request_id=token(),
        track_count=1,
        playlist_count=0,
    )["generation"]
    w.post(
        "owner",
        scope,
        "append",
        consent_generation=consent,
        generation=gen,
        index=0,
        kind="tracks",
        items=[{"id": "1" * 32, "title": "Song", "artist": "", "duration_ms": 60000}],
    )
    assert w.h.life.hint("room", "guest", w.h.guest.connection_id) == initial
    w.post(
        "guest",
        w.h.guest,
        "catalogue_page",
        publisher_id=scope.publisher_id,
        generation=gen,
        kind="tracks",
        offset=0,
        status=404,
    )
    before = w.h.meeting.sequence
    w.post("owner", scope, "commit", consent_generation=consent, generation=gen)
    assert w.h.meeting.sequence > before
    before = w.h.meeting.sequence
    w.post("owner", scope, "commit", consent_generation=consent, generation=gen)
    assert w.h.meeting.sequence == before
    assert w.h.life.hint("room", "guest", w.h.guest.connection_id) != initial
    page = w.post(
        "guest",
        w.h.guest,
        "catalogue_page",
        publisher_id=scope.publisher_id,
        generation=gen,
        kind="tracks",
        offset=0,
    )
    assert page["items"][0]["title"] == "Song"
    assert w.decor_reads == baseline
    assert (
        w.view("guest", w.h.guest)["catalogue_version"]
        == w.h.life.hint("room", "guest", w.h.guest.connection_id)["catalogue_version"]
    )


def test_personal_playback_silences_legacy_and_revoke_falls_back(w):
    consent, gen = w.publication()
    w.select(gen)
    view = w.view()
    assert view["state"]["readiness"] == "preparing"
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["playback"] == "stopped" and not page["can_dj"]
    w.post(
        "owner",
        w.h.owner,
        route="local_music",
        request_id=token(),
        revision=page["state"]["revision"],
        action="play",
        status=409,
    )
    w.post(
        "owner",
        w.h.owner,
        "event",
        consent_generation=consent,
        generation=gen,
        revision=view["state"]["revision"],
        epoch=view["state"]["playback_epoch"],
        request_id=token(),
        action="ready",
    )
    assert w.view()["state"]["readiness"] == "ready"
    w.post("owner", w.h.owner, "consent", allowed=False, expected=consent)
    assert w.view()["publishers"] == []
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["source_id"] == "radio" and page["state"]["playback"] == "playing"
    assert w.view()["state"]["revision"] == page["state"]["revision"]
    assert (
        w.post(
            "owner", w.h.owner, "commit", consent_generation=consent, generation=gen, status=403
        )["detail"]
        == "REALTIME_REVOKED"
    )


def test_fresh_identity_membership_epoch_and_room_acl(w):
    w.post("guest", w.h.owner, "view", status=403)
    w.post("nobody", w.h.owner, "view", status=401)
    w.post("owner", w.h.owner, "view", meeting_id=token(), status=409)
    w.post("owner", w.h.owner, "view", membership_id=token(), status=409)
    w.race = True
    w.post("owner", w.h.owner, "view", status=409)
    w.race = False
    w.room["members"]["owner"]["status"] = "blocked"
    w.post("owner", w.h.owner, "view", status=404)
    assert w.h.life.controllers == {}
    assert w.observed == []


def test_passive_and_legacy_endpoint_cannot_publish(w):
    passive = w.h.add("owner", join=False)
    legacy = w.h.add("other", layout=1)
    for uid, scope in (("owner", passive), ("other", legacy)):
        assert not w.view(uid, scope)["can_publish"]
        w.post(uid, scope, "consent", allowed=True, expected=None, status=403)


def test_cross_location_catalogue_and_old_scope_rejected(w):
    _, gen = w.publication()
    old = w.h.guest
    moved = w.h.move(old, "gossip")
    w.post("guest", old, "view", status=409)
    assert w.view("guest", moved)["publishers"] == []
    w.post(
        "guest",
        moved,
        "catalogue_page",
        publisher_id=w.h.owner.publisher_id,
        generation=gen,
        kind="tracks",
        offset=0,
        status=404,
    )


def test_moderation_fresh_acl_and_owner_protection(w):
    scope = w.h.guest
    revision = w.view("guest", scope)["state"]["revision"]
    w.post(
        "guest",
        scope,
        "moderate",
        target=w.h.owner.publisher_id,
        denied=True,
        request_id=token(),
        revision=revision,
        status=403,
    )
    w.room["members"]["guest"]["roles"] = ["moderator"]
    w.post(
        "guest",
        scope,
        "moderate",
        target=w.h.owner.publisher_id,
        denied=True,
        request_id=token(),
        revision=revision,
        status=403,
    )
    w.post(
        "owner",
        w.h.owner,
        "moderate",
        target=scope.publisher_id,
        denied=True,
        request_id=token(),
        revision=revision,
    )
    assert not w.view("guest", scope)["state"]["can_control"]
    w.cmd("guest", scope, "pause", status=403)
    # Denial affects control, not publication rights.
    assert w.view("guest", scope)["can_publish"]
    w.post("guest", scope, "consent", allowed=True, expected=None)
    w.room["members"]["guest"]["roles"] = []
    assert not w.view("guest", scope)["can_moderate"]


def test_recovery_restore_requires_new_consent_and_generation(w):
    _, gen = w.publication()
    w.select(gen)
    old = w.h.owner
    w.h.media.disconnect("room", "owner", old.connection_id, transient=True)
    del w.h.meeting.people["owner"]
    del w.h.meeting.local_chat.memberships["owner"]
    w.h.life.sync()
    waiting = w.view("guest", w.h.guest)["state"]
    assert waiting["readiness"] == "recovering"
    new = w.h.add("owner")
    consent, gen2 = w.publication(new)
    w.post(
        "owner",
        new,
        "restore",
        consent_generation=consent,
        epoch=token(),
        generation=gen2,
        status=409,
    )
    w.post(
        "owner",
        new,
        "restore",
        consent_generation=consent,
        epoch=waiting["playback_epoch"],
        generation=gen2,
    )
    assert w.view("owner", new)["state"]["readiness"] == "preparing"


def test_disable_while_personal_never_revives_previous_radio(w):
    _, gen = w.publication()
    w.select(gen)
    w.h.enabled = False
    w.h.life.sync()
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["playback"] == "stopped"
    assert w.h.life.controllers == {}
    w.h.enabled = True
    assert w.view()["state"]["desired"] == "stopped"


def test_empty_transient_channel_rebind_stops_and_preserves_denial(w):
    moved = w.h.move(w.h.guest, "gossip")
    w.view("guest", moved)
    w.cmd("guest", moved, "play")
    old = w.h.life.controllers[moved.location]
    old.denied.add(public_id("other"))
    del w.h.meeting.local_chat.channels["gossip"]
    w.h.meeting.local_radio.sync(w.h.meeting.local_chat)
    returned = w.h.move(moved, "lounge")
    w.h.meeting.local_chat.channels["gossip"] = {}
    fresh = w.h.move(returned, "gossip")
    assert w.view("guest", fresh)["state"]["desired"] == "stopped"
    assert old.denied == {public_id("other")}


@pytest.mark.parametrize(
    "bad",
    [
        {"op": "bad"},
        {"op": "consent", "allowed": "true", "expected": None},
        {"op": "consent", "allowed": True, "expected": None, "handle": "PRIVATE"},
        {
            "op": "begin",
            "consent_generation": "a" * 32,
            "expected": None,
            "request_id": "b" * 32,
            "track_count": 501,
            "playlist_count": 0,
        },
    ],
)
def test_invalid_envelopes_have_stable_private_errors(w, bad):
    response = w.client.post(
        BASE + "local_music_v2",
        headers={"Authorization": "owner"},
        json={**proof(w.h.owner), **bad},
    )
    assert response.status_code == 422
    assert response.json() == {"detail": "INVALID_REQUEST"}
    assert not w.h.life.consents


def test_raw_bytes_content_type_method_and_existing_limit(w):
    url = BASE + "local_music_v2"
    headers = {"Authorization": "owner", "Content-Type": "application/json"}
    result = w.client.post(url, headers=headers, content=b" " * (MUSIC_BODY_BYTES + 1))
    assert result.status_code == 413 and result.json() == {"detail": "REQUEST_TOO_LARGE"}
    assert w.reads == 0
    assert w.client.post(url, headers={"Authorization": "owner"}, content="raw").status_code == 415
    assert w.client.get(url, headers=headers).status_code == 405
    for route in ("local_music", "local_music_v2_page"):
        old = w.client.post(BASE + route, headers=headers, content=b" " * 16385)
        assert old.status_code == 413


def test_publication_batch_over_legacy_limit_and_exact_consent(w):
    scope = w.h.owner
    consent = w.post("owner", scope, "consent", allowed=True, expected=None)["generation"]
    gen = w.post(
        "owner",
        scope,
        "begin",
        consent_generation=consent,
        expected=None,
        request_id=token(),
        track_count=40,
        playlist_count=0,
    )["generation"]
    items = [
        {"id": f"{i:032x}", "title": "a" * 256, "artist": "b" * 128, "duration_ms": 1000}
        for i in range(40)
    ]
    w.post(
        "owner",
        scope,
        "append",
        consent_generation=token(),
        generation=gen,
        index=0,
        kind="tracks",
        items=items,
        status=409,
    )
    assert (
        w.post(
            "owner",
            scope,
            "append",
            consent_generation=consent,
            generation=gen,
            index=0,
            kind="tracks",
            items=items,
        )["next_index"]
        == 1
    )
    w.post("owner", scope, "commit", consent_generation=consent, generation=gen)
    assert w.view()["publishers"][0]["track_count"] == 40


def test_publication_survives_normal_write_saturation(w):
    for _ in range(30):
        assert w.limiter.allow("owner")
    assert w.cmd("owner", w.h.owner, "pause", status=429)["detail"] == "RATE_LIMIT"
    _, generation = w.publication()
    page = w.view()
    assert page["can_publish"]
    assert page["publishers"][0]["generation"] == generation
    assert not w.limiter.allow("owner")


def test_publication_budget_is_independent_bounded_and_renewed(w):
    consent, generation = w.publication()
    # Four successful publication requests plus 56 idempotent enables.
    for _ in range(56):
        assert w.post("owner", w.h.owner, "consent", allowed=True, expected=consent) == {
            "generation": consent
        }
    reads = w.reads
    assert (
        w.post("owner", w.h.owner, "consent", allowed=True, expected=consent, status=429)["detail"]
        == "RATE_LIMIT"
    )
    assert w.reads == reads
    # Exhaustion of publication must not starve control, view, another user,
    # or privacy withdrawal. The old publication remains usable until revoked.
    w.cmd("owner", w.h.owner, "pause")
    assert w.view()["publishers"][0]["generation"] == generation
    w.post("guest", w.h.guest, "consent", allowed=True, expected=None)
    revoked = w.post("owner", w.h.owner, "consent", allowed=False, expected=consent)["generation"]
    assert all(p["publisher_id"] != w.h.owner.publisher_id for p in w.view()["publishers"])
    w.post("owner", w.h.owner, "consent", allowed=True, expected=revoked, status=429)
    boundary = (w.h.hub.now // 60 + 1) * 60
    w.h.hub.now = boundary - 0.001
    w.post("owner", w.h.owner, "consent", allowed=True, expected=revoked, status=429)
    w.h.hub.now = boundary
    fresh = w.post("owner", w.h.owner, "consent", allowed=True, expected=revoked)["generation"]
    assert fresh != revoked
    assert w.view()["consent"] == {"generation": fresh, "allowed": True}


def test_withdrawal_has_bounded_lane_when_normal_writes_are_exhausted(w):
    consent, generation = w.publication()
    w.select(generation)
    for _ in range(30):
        w.limiter.allow("owner")
    assert not w.limiter.allow("owner")
    for _ in range(56):
        w.post("owner", w.h.owner, "consent", allowed=True, expected=consent)
    w.post("owner", w.h.owner, "consent", allowed=True, expected=consent, status=429)
    revoked = w.post("owner", w.h.owner, "consent", allowed=False, expected=consent)["generation"]
    assert w.view()["publishers"] == []
    assert w.view()["consent"] == {"generation": revoked, "allowed": False}
    for _ in range(29):
        assert (
            w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked)["generation"]
            == revoked
        )
    w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked, status=429)
    w.post("owner", w.h.owner, "consent", allowed=True, expected=revoked, status=429)
    # All lanes must use the injected clock. A real wall-clock minute rollover
    # must not replenish the budget while the authoritative clock is unchanged.
    boundary = (w.h.hub.now // 60 + 1) * 60
    w.h.hub.now = boundary - 0.001
    w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked, status=429)
    w.h.hub.now = boundary
    assert (
        w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked)["generation"]
        == revoked
    )
    for _ in range(29):
        w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked)
    w.post("owner", w.h.owner, "consent", allowed=False, expected=revoked, status=429)


def test_takeover_preserves_prior_radio_but_fences_old_receipts(w):
    w.h.enabled = False
    scope = w.h.owner
    req = token()
    first = w.post("owner", scope, route="local_music", request_id=req, revision=0, action="pause")
    assert first["revision"] == 1
    w.h.enabled = True
    v = w.view()
    assert v["state"]["desired"] == "paused" and v["state"]["revision"] > first["revision"]
    w.post(
        "owner", scope, route="local_music", request_id=req, revision=0, action="pause", status=409
    )
    assert not w.h.meeting.local_radio.receipts


def test_legacy_projection_updates_at_recovery_deadline(w):
    _, gen = w.publication()
    w.select(gen)
    w.h.media.disconnect("room", "owner", w.h.owner.connection_id, transient=True)
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["playback"] == "stopped"
    w.h.hub.now += 30
    w.h.life.sync()
    page = w.post("owner", w.h.owner, route="local_music_page")
    assert page["state"]["source_id"] == "radio" and page["state"]["playback"] == "playing"


def test_read_write_routes_cannot_bypass_limits_or_publish_private_fields(w):
    scope = w.h.owner
    w.post(
        "owner",
        scope,
        "consent",
        route="local_music_v2_page",
        allowed=True,
        expected=None,
        status=422,
    )
    consent = w.post("owner", scope, "consent", allowed=True, expected=None)["generation"]
    gen = w.post(
        "owner",
        scope,
        "begin",
        consent_generation=consent,
        expected=None,
        request_id=token(),
        track_count=1,
        playlist_count=0,
    )["generation"]
    item = {
        "id": "1" * 32,
        "title": "Song",
        "artist": "",
        "duration_ms": 60000,
        "path": "PRIVATE_FILE_PATH",
    }
    result = w.post(
        "owner",
        scope,
        "append",
        consent_generation=consent,
        generation=gen,
        index=0,
        kind="tracks",
        items=[item],
        status=422,
    )
    assert "PRIVATE_FILE_PATH" not in str(result)
    assert w.view()["publishers"] == []


def test_new_shared_location_prefers_roks_over_recorded_and_other_live_sources(w):
    w.seed.update(playback="stopped", position_ms=0, started_at_ms=0)
    registry = w.h.life.registry()
    registry["radio_roks"] = {
        "id": "radio_roks",
        "mode": "live_radio",
        "duration_ms": None,
        "available": True,
        "url": "https://example.invalid/test-only",
    }
    w.h.life.registry = lambda: registry
    view = w.view()
    assert view["state"]["source"] == {"kind": "radio", "source_id": "radio_roks"}
    assert view["state"]["desired"] == "playing"
    w.cmd("guest", w.h.guest, "stop")
    assert w.view()["state"]["desired"] == "stopped"


def test_stop_actor_is_opt_in_scoped_and_cleared_on_play(w):
    assert "stopped_by" not in w.view()
    assert w.post("owner", w.h.owner, "view", include_stop_actor=True)["stopped_by"] is None
    w.cmd("guest", w.h.guest, "stop")
    assert "stopped_by" not in w.view()
    view = w.post("owner", w.h.owner, "view", include_stop_actor=True)
    assert view["state"]["desired"] == "stopped"
    assert view["stopped_by"] == public_id("guest")
    w.cmd("owner", w.h.owner, "repeat", {"mode": "all"})
    assert (
        w.post("owner", w.h.owner, "view", include_stop_actor=True)["stopped_by"]
        == view["stopped_by"]
    )
    w.cmd("owner", w.h.owner, "play")
    assert w.post("owner", w.h.owner, "view", include_stop_actor=True)["stopped_by"] is None
    w.cmd("guest", w.h.guest, "pause")
    assert w.post("owner", w.h.owner, "view", include_stop_actor=True)["stopped_by"] is None
    w.cmd("guest", w.h.guest, "stop")
    moved = w.h.move(w.h.guest, "gossip")
    assert w.post("owner", w.h.owner, "view", include_stop_actor=True)["stopped_by"] is None
    assert w.post("guest", moved, "view", include_stop_actor=True)["stopped_by"] is None


def test_preview_is_opt_in_and_keeps_legacy_view_shape(w):
    legacy = w.view()
    assert "playback_preview" not in legacy
    modern = w.post("owner", w.h.owner, "view", include_upcoming=True)
    assert modern.pop("playback_preview") is None
    assert modern.keys() == legacy.keys()
    assert modern["state"]["revision"] == legacy["state"]["revision"]


@pytest.mark.parametrize("preserve", [False, True])
def test_append_commit_opt_in_and_replay(w, preserve):
    consent, generation = w.publication()
    w.select(generation)
    before = w.view()["state"]
    w.post(
        "owner",
        w.h.owner,
        "event",
        consent_generation=consent,
        generation=generation,
        revision=before["revision"],
        epoch=before["playback_epoch"],
        request_id=token(),
        action="ready",
    )
    before = w.view()["state"]
    new = w.post(
        "owner",
        w.h.owner,
        "begin",
        consent_generation=consent,
        expected=generation,
        request_id=token(),
        track_count=2,
        playlist_count=0,
    )["generation"]
    w.post(
        "owner",
        w.h.owner,
        "append",
        consent_generation=consent,
        generation=new,
        index=0,
        kind="tracks",
        items=[
            {"id": "1" * 32, "title": "Song", "artist": "", "duration_ms": 60000},
            {"id": "2" * 32, "title": "Next", "artist": "", "duration_ms": 60000},
        ],
    )
    fields = {"consent_generation": consent, "generation": new}
    if preserve:
        fields["preserve_epoch"] = before["playback_epoch"]
    assert w.post("owner", w.h.owner, "commit", **fields) == {"generation": new}
    after = w.view()["state"]
    if preserve:
        assert after["source"]["kind"] == "personal"
        assert after["source"]["generation"] == new
        assert after["playback_epoch"] == before["playback_epoch"]
        assert after["readiness"] == "ready"
        preview = w.post("owner", w.h.owner, "view", include_upcoming=True)["playback_preview"]
        assert preview["next"][0]["track"]["title"] == "Next"
    else:
        assert after["source"]["kind"] == "radio"
    assert w.post("owner", w.h.owner, "commit", **fields) == {"generation": new}
    assert w.view()["state"]["revision"] == after["revision"]
    w.post("owner", w.h.owner, "consent", allowed=False, expected=consent)
    assert w.view()["publishers"] == []
    assert w.view()["state"]["source"]["kind"] == "radio"


def test_interactive_music_view_budget_is_independent_and_bounded(w):
    scope = w.h.owner
    for _ in range(60):
        assert w.view()["membership_id"] == scope.membership_id
    assert w.post("owner", scope, "view", status=429)["detail"] == "RATE_LIMIT"
    assert w.view("guest", w.h.guest)["membership_id"] == w.h.guest.membership_id
    # State-read saturation does not consume the normal write budget.
    assert w.limiter.allow("owner")


def test_decoder_event_survives_normal_write_saturation(w):
    consent, generation = w.publication()
    w.select(generation)
    state = w.view()["state"]
    for _ in range(30):
        w.limiter.allow("owner")
    assert not w.limiter.allow("owner")
    result = w.post(
        "owner",
        w.h.owner,
        "event",
        consent_generation=consent,
        request_id=token(),
        revision=state["revision"],
        epoch=state["playback_epoch"],
        generation=generation,
        action="ready",
    )
    assert result["revision"] > state["revision"]
    assert w.view()["state"]["readiness"] == "ready"
    w.cmd("owner", w.h.owner, "pause", status=429)
    assert w.post("owner", w.h.owner, "consent", allowed=True, expected=consent) == {
        "generation": consent
    }
    revoked = w.post("owner", w.h.owner, "consent", allowed=False, expected=consent)
    assert w.view()["consent"]["generation"] == revoked["generation"]
    assert not w.view()["publishers"]


def test_configurable_request_limiter_retains_per_user_global_and_window_bounds():
    now = [0.0]
    limiter = RequestLimiter(clock=lambda: now[0], per_user=2, global_limit=3)
    assert limiter.allow("one")
    assert limiter.allow("one")
    assert not limiter.allow("one")
    assert limiter.allow("two")
    assert not limiter.allow("three")
    now[0] = 60.0
    assert limiter.allow("three")
    # Default policy is unchanged for all existing callers.
    default = RequestLimiter(clock=lambda: 0.0)
    assert all(default.allow("one") for _ in range(30))
    assert not default.allow("one")


def test_m10_radio_metadata_scope_no_playback_mutation(w, monkeypatch):
    from sameplace.decor import music_service

    url = "https://online.radioroks.ua/RadioROKS"
    sources = w.h.life.registry()
    sources["radio_roks"] = {
        "id": "radio_roks",
        "mode": "live_radio",
        "available": True,
        "duration_ms": None,
        "url": url,
    }
    w.h.life.registry = lambda: sources
    w.cmd("owner", w.h.owner, "radio_play", {"source_id": "radio_roks"})
    before = w.view("guest", w.h.guest)["state"]
    calls = []

    def fetch(selected):
        assert selected == url
        # CPython RLock used by the fixture: the network must run outside Hub.lock.
        assert not w.h.hub.lock._is_owned()
        calls.append(selected)
        return "Artist - Song", "https://static.radioroks.ua/art/cover.jpg"

    monkeypatch.setattr(music_service.cache, "get", fetch)
    fields = dict(playback_epoch=before["playback_epoch"], source_id="radio_roks")
    decor_reads = w.decor_reads
    value = w.post("guest", w.h.guest, "radio_metadata", route="local_music_v2_page", **fields)
    assert value == {
        "membership_id": w.h.guest.membership_id,
        **fields,
        "supported": True,
        "title": "Artist - Song",
        "artwork_url": "https://static.radioroks.ua/art/cover.jpg",
    }
    assert w.decor_reads == decor_reads
    after = w.view("guest", w.h.guest)["state"]
    assert (
        after["revision"] == before["revision"]
        and after["playback_epoch"] == before["playback_epoch"]
    )
    w.post(
        "guest",
        w.h.guest,
        "radio_metadata",
        route="local_music_v2_page",
        status=409,
        playback_epoch=token(),
        source_id="radio_roks",
    )
    assert calls == [url]
    w.cmd("owner", w.h.owner, "stop")
    w.post("guest", w.h.guest, "radio_metadata", route="local_music_v2_page", status=409, **fields)
    assert calls == [url]


def test_m09_command_ack_proves_only_the_unchanged_ready_epoch(w):
    consent, generation = w.publication()
    w.select(generation)
    view = w.view()
    w.post(
        "owner",
        w.h.owner,
        "event",
        consent_generation=consent,
        generation=generation,
        revision=view["state"]["revision"],
        epoch=view["state"]["playback_epoch"],
        request_id=token(),
        action="ready",
    )
    viewer = w.h.guest
    before = w.view("guest", viewer)
    command = dict(
        action="repeat",
        payload={"mode": "all"},
        request_id=token(),
        revision=before["state"]["revision"],
        include_continuity=True,
    )
    result = w.post("guest", viewer, "command", **command)
    assert result["revision"] == command["revision"] + 1
    assert result["continuity"] == {
        "membership_id": viewer.membership_id,
        "catalogue_version": before["catalogue_version"],
        "revision": result["revision"],
        "epoch": before["state"]["playback_epoch"],
        "own_playlist_id": None,
    }
    assert w.post("guest", viewer, "command", **command) == {"revision": result["revision"]}
    paused = w.post(
        "guest",
        viewer,
        "command",
        action="pause",
        payload={},
        request_id=token(),
        revision=result["revision"],
        include_continuity=True,
    )
    assert "continuity" not in paused
    assert w.view("guest", viewer)["state"]["desired"] == "paused"
