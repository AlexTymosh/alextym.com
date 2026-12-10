"""Account directory is metadata-only; existing live lifecycle remains authoritative."""

from copy import deepcopy
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from sameplace.activities import persistence as p
from sameplace.activities.api import make_activity_router
from sameplace.activities.unfinished import ROOM_PAGE_SIZE, unfinished_page
from sameplace.rooms import child_rooms
from sameplace.rooms.service import RoomError, room_key, user_key
from test_activity_host import World

REF = {
    "module_id": "preferans",
    "module_version": "0.2.0",
    "contract_version": 1,
    "state_schema_version": 1,
    "rules_schema_version": 1,
}


def seed():
    w = World()
    room = w.store.records[room_key("a" * 32)]
    room["name"] = "Friday"
    w.store.records[room_key("b" * 32)]["name"] = "Sunday"
    for uid in ("alice", "bob", "carol"):
        w.store.records[user_key(uid)] = {"rooms": ["a" * 32, "b" * 32]}
    rid = room["id"]
    aid = "1" * 32
    w.store.records["activity_" + aid] = {
        "id": aid,
        "room_id": rid,
        "schema_version": 1,
        "module": REF.copy(),
        "organizer": "alice",
        "lifecycle": "paused",
        "seats": [],
        "private": "must not appear",
    }
    w.store.records["activity_index_" + rid] = {
        "schema_version": 1,
        "ids": [aid],
        "unfinished": [aid],
        "active": None,
        "revision": 1,
    }
    for cid, activity_id in [("2" * 32, aid), ("3" * 32, None)]:
        w.store.run(
            lambda unit: child_rooms.create(
                unit,
                rid,
                cid,
                REF.copy(),
                p.public_id("alice"),
                [p.public_id("alice")],
                True,
                activity_id,
            )
        )
    return w, room, aid


def test_metadata_only_no_writes_and_no_owner_override():
    w, room, aid = seed()
    before = deepcopy(w.store.records)
    page = unfinished_page(w.host, w.actor("alice"))
    assert page == {
        "groups": [
            {
                "room_id": room["id"],
                "slug": "friday",
                "name": "Friday",
                "games": [
                    {
                        "space_id": "2" * 32,
                        "activity_id": aid,
                        "module_id": "preferans",
                        "phase": "paused",
                    },
                    {
                        "space_id": "3" * 32,
                        "activity_id": None,
                        "module_id": "preferans",
                        "phase": "configuring",
                    },
                ],
            }
        ],
        "next_offset": None,
    }
    assert unfinished_page(w.host, w.actor("bob"))["groups"] == []
    assert unfinished_page(w.host, w.actor("carol"))["groups"] == []
    assert unfinished_page(w.host, w.actor("outsider"))["groups"] == []
    assert w.store.records == before


def test_entitlement_membership_terminal_and_child_grant():
    w, room, aid = seed()
    w.denied.add("alice")
    assert unfinished_page(w.host, w.actor("alice"))["groups"] == []
    w.denied.clear()
    room["members"]["alice"]["status"] = "removed"
    assert unfinished_page(w.host, w.actor("alice"))["groups"] == []
    room["members"]["alice"]["status"] = "active"
    record = w.store.records["activity_" + aid]
    record["lifecycle"] = "completed"
    assert len(unfinished_page(w.host, w.actor("alice"))["groups"][0]["games"]) == 1
    record["lifecycle"] = "paused"
    w.store.records[child_rooms.key(room["id"])]["rooms"]["2" * 32]["grants"] = []
    assert len(unfinished_page(w.host, w.actor("alice"))["groups"][0]["games"]) == 1
    room["status"] = "archived"
    assert unfinished_page(w.host, w.actor("alice"))["groups"] == []


def test_room_owner_does_not_inherit_another_activity_organizer_authority():
    w, room, aid = seed()
    record = w.store.records["activity_" + aid]
    record["organizer"] = "bob"
    child = w.store.records[child_rooms.key(room["id"])]["rooms"]["2" * 32]
    child["owner"] = p.public_id("bob")
    child["grants"].append(p.public_id("bob"))
    assert all(
        game["activity_id"] is None
        for game in unfinished_page(w.host, w.actor("alice"))["groups"][0]["games"]
    )
    assert unfinished_page(w.host, w.actor("bob"))["groups"][0]["games"][0]["activity_id"] == aid


class ReadTrackingRecords(dict):
    def __init__(self, records):
        super().__init__(records)
        self.reads = []

    def get(self, key, default=None):
        self.reads.append(key)
        return super().get(key, default)


def test_legacy_and_bounded_page_without_history_scan():
    w, room, aid = seed()
    # The pre-child session is recoverable through the same legacy room helper.
    del w.store.records[child_rooms.key(room["id"])]["rooms"]["2" * 32]
    assert unfinished_page(w.host, w.actor("alice"))["groups"][0]["games"][0]["space_id"] == aid
    index = w.store.records[user_key("alice")]
    index["rooms"] = [format(i, "032x") for i in range(10)] + [room["id"]]
    tracked = ReadTrackingRecords(w.store.records)
    w.store.records = tracked
    assert unfinished_page(w.host, w.actor("alice"))["next_offset"] == ROOM_PAGE_SIZE
    assert len([key for key in tracked.reads if key.startswith("room_")]) == ROOM_PAGE_SIZE
    assert unfinished_page(w.host, w.actor("alice"), 8)["groups"][0]["slug"] == "friday"
    assert unfinished_page(w.host, w.actor("alice"), 8)["next_offset"] is None
    assert not any(
        key.startswith(("activity_state_", "activity_result_", "activity_notebook_"))
        for key in tracked.reads
    )
    for invalid in [-1, 101, True, "0"]:
        with pytest.raises(RoomError):
            unfinished_page(w.host, w.actor("alice"), invalid)


def test_private_route_needs_auth_but_not_live_proof():
    w, _, _ = seed()
    app = FastAPI()

    def actor(request: Request):
        if request.headers.get("x-fixture") != "owner":
            raise HTTPException(401, "AUTH_REQUIRED")
        return w.actor("alice")

    app.include_router(
        make_activity_router(
            actor,
            lambda: w.host,
            None,
            enabled=lambda: True,
            after_commit=lambda *_: pytest.fail("read must not publish"),
            runtime=SimpleNamespace(spaces=True),
        )
    )
    client = TestClient(app)
    route = "/sameplace/activity/unfinished"
    assert client.post(route, json={"offset": 0}).status_code == 401
    headers = {"x-fixture": "owner"}
    response = client.post(route, json={"offset": 0}, headers=headers)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"
    assert "must not appear" not in response.text
    assert client.post(route, json={"offset": 0, "uid": "bob"}, headers=headers).status_code == 422
