"""Actual host composition, live room sockets, ACL and data-only music commands.

The identity provider and Firestore are the repository's existing synthetic
fixtures. No hosted authentication, browser, RTP or cloud traffic is used.
"""

from copy import deepcopy
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from sameplace.social.composition import make_room_router
from sameplace.social.service import public_id
from test_sameplace_room_storage import Database, transactional

BASE = "/api/sameplace"
ORIGIN = "https://example.invalid"
DECOR = "/rooms/friday/decor/"


def test_actual_host_shared_music_authority_and_private_catalogue(monkeypatch):
    monkeypatch.setenv("SAMEPLACE_SHARED_MUSIC_ENABLED", "true")
    monkeypatch.setenv("SAMEPLACE_MUSIC_LAYOUT_ENABLED", "true")
    for name in ("DISCO", "ROCK", "RETRO"):
        monkeypatch.delenv(f"SAMEPLACE_RADIO_{name}_URL", raising=False)
        monkeypatch.delenv(f"SAMEPLACE_RADIO_{name}_RIGHTS_VERIFIED", raising=False)
    db = Database()

    def identify(request: Request):
        uid = request.headers.get("authorization")
        if uid not in ("a", "b", "c"):
            raise HTTPException(401, "AUTH_REQUIRED")
        return {"uid": uid, "platform_owner": uid == "a"}

    app = FastAPI()
    app.include_router(
        make_room_router(
            identify,
            lambda: (db, transactional),
            lambda: True,
            lambda: True,
            lambda origin: origin == ORIGIN,
            media_enabled=lambda: True,
            ice_servers=lambda: [],
        ),
        prefix="/api",
    )
    client = TestClient(app)

    def post(path, uid, **payload):
        response = client.post(BASE + path, headers={"Authorization": uid}, json=payload)
        assert response.status_code == 200, response.text
        return response.json()

    def get_frame(ws, kind, predicate=lambda value: True):
        for _ in range(15):
            frame = ws.receive_json()
            if frame["type"] == kind and predicate(frame):
                return frame
        raise AssertionError(f"No {kind} frame")

    def enter(ws, uid):
        ticket = post("/rooms/friday/ticket", uid, origin=ORIGIN)["ticket"]
        ws.send_json({"type": "auth", "ticket": ticket})
        snap = get_frame(ws, "room.snapshot")
        assert snap["shared_music"]["protocol"] == 1
        assert len(snap["shared_music"]["catalogue_version"]) == 64
        get_frame(ws, "media.state")
        ws.send_json({"type": "media.join", "scope_protocol": 2, "track_layout_version": 2})
        get_frame(ws, "media.state", lambda v: v["joined"])
        return {
            "meeting_id": snap["meeting_id"],
            "connection_id": snap["local_chat"]["connection_id"],
            "membership_id": snap["local_chat"]["membership_id"],
        }

    def shared(uid, proof, op, status=200, **fields):
        route = "local_music_v2_page" if op in ("view", "catalogue_page") else "local_music_v2"
        response = client.post(
            BASE + DECOR + route, headers={"Authorization": uid}, json={**proof, "op": op, **fields}
        )
        assert response.status_code == status, response.text
        assert response.headers["cache-control"] == "no-store"
        return response.json()

    post("/rooms", "a", request_id=uuid4().hex, slug="friday", name="Music test", capacity=2)
    invitation = post(
        "/rooms/friday/invite",
        "a",
        request_id=uuid4().hex,
        version=1,
        target_kind="uid",
        target="b",
    )
    post("/redeem", "b", request_id=uuid4().hex, token=invitation["invitation_token"])
    with client.websocket_connect(BASE + "/realtime", headers={"Origin": ORIGIN}) as a:
        own = enter(a, "a")
        with client.websocket_connect(BASE + "/realtime", headers={"Origin": ORIGIN}) as b:
            guest = enter(b, "b")
            before = deepcopy(db.records)
            v = shared("b", guest, "view")
            assert v["can_publish"] and not v["can_moderate"] and v["state"]["can_control"]
            assert v["state"]["source"] == {"kind": "none"}
            assert v["state"]["desired"] == "stopped"
            # This test deliberately uses a recorded fixture, never the live default.
            shared(
                "b",
                guest,
                "command",
                request_id=uuid4().hex,
                revision=v["state"]["revision"],
                action="select",
                payload={"source": {"kind": "radio", "source_id": "test_disco"}},
            )
            v = shared("b", guest, "view")
            shared(
                "b",
                guest,
                "command",
                request_id=uuid4().hex,
                revision=v["state"]["revision"],
                action="play",
                payload={},
            )
            c = shared("a", own, "consent", allowed=True, expected=None)["generation"]
            gen = shared(
                "a",
                own,
                "begin",
                consent_generation=c,
                expected=None,
                request_id=uuid4().hex,
                track_count=1,
                playlist_count=0,
            )["generation"]
            tid = uuid4().hex
            shared(
                "a",
                own,
                "append",
                consent_generation=c,
                generation=gen,
                index=0,
                kind="tracks",
                items=[{"id": tid, "title": "Synthetic song", "artist": "", "duration_ms": 60000}],
            )
            shared(
                "b",
                guest,
                "catalogue_page",
                publisher_id=public_id("a"),
                generation=gen,
                kind="tracks",
                offset=0,
                status=404,
            )
            shared("a", own, "commit", consent_generation=c, generation=gen)
            v = shared("b", guest, "view")
            assert v["publishers"][0]["generation"] == gen
            assert "Synthetic song" not in str(v)
            page = shared(
                "b",
                guest,
                "catalogue_page",
                publisher_id=public_id("a"),
                generation=gen,
                kind="tracks",
                offset=0,
            )
            assert page["items"][0]["title"] == "Synthetic song"
            shared(
                "b",
                guest,
                "command",
                request_id=uuid4().hex,
                revision=v["state"]["revision"],
                action="select",
                payload={
                    "source": {
                        "kind": "personal",
                        "publisher_id": public_id("a"),
                        "generation": gen,
                        "playlist_id": None,
                        "track_id": tid,
                    }
                },
            )
            v = shared("a", own, "view")
            assert v["state"]["readiness"] == "preparing"
            old = post(DECOR + "local_music_page", "a", **own)
            assert old["state"]["playback"] == "stopped" and not old["can_dj"]
            attempted = client.post(
                BASE + DECOR + "local_music",
                headers={"Authorization": "a"},
                json={
                    **own,
                    "request_id": uuid4().hex,
                    "revision": old["state"]["revision"],
                    "action": "play",
                },
            )
            assert attempted.status_code == 409
            shared(
                "a",
                own,
                "event",
                request_id=uuid4().hex,
                revision=v["state"]["revision"],
                consent_generation=c,
                generation=gen,
                epoch=v["state"]["playback_epoch"],
                action="ready",
            )
            assert shared("b", guest, "view")["state"]["readiness"] == "ready"
            shared("a", own, "consent", allowed=False, expected=c)
            v = shared("b", guest, "view")
            assert v["publishers"] == [] and v["state"]["source"] == {"kind": "none"}
            assert post(DECOR + "local_music_page", "a", **own)["state"]["playback"] == "stopped"
            shared("b", {**guest, "membership_id": uuid4().hex}, "view", status=409)
            blocked = client.post(
                BASE + DECOR + "local_music_v2_page",
                headers={"Authorization": "c"},
                json={**own, "op": "view"},
            )
            assert blocked.status_code in (403, 404)
            assert "Synthetic song" not in blocked.text
            assert db.records == before
