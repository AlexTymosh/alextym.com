"""Immutable state cache; it has no authority or command persistence responsibility."""

import json
from copy import deepcopy

import pytest
from sameplace.activities.state_cache import ProjectionStateCache
from sameplace.rooms.service import RoomError


class Module:
    def decode(self, value, version):
        assert version == 1
        return value


class Unit:
    def __init__(self, record, data):
        self.calls = 0
        self.record = record
        self.data = data

    def get(self, key):
        assert key == "activity_state_" + self.record["id"]
        self.calls += 1
        return deepcopy(self.data)


def record(rev=1, room="room-a", aid="game-a"):
    return {
        "id": aid,
        "room_id": room,
        "state_revision": rev,
        "module": {"module_id": "fixture", "state_schema_version": 1},
    }


def saved(rev=1, value=1):
    return {"revision": rev, "state_json": json.dumps({"hands": {"alice": [value], "bob": [9]}})}


def test_read_once_and_decode_independently_for_each_projection():
    cache = ProjectionStateCache("process")
    r = record()
    unit = Unit(r, saved())
    session = cache.session()
    first = session.read(unit, r, Module())
    first["hands"]["alice"].append(99)
    assert session.read(unit, r, Module())["hands"]["alice"] == [1]
    assert unit.calls == 1
    assert cache.size() == (0, 0)  # nothing published during transaction
    cache.publish(session.staged)
    assert cache.session().read(unit, r, Module())["hands"]["alice"] == [1]
    assert unit.calls == 1


def test_aborted_attempt_never_seeds_next_transaction():
    cache = ProjectionStateCache("process")
    r = record()
    unit = Unit(r, saved(value=1))
    cache.session().read(unit, r, Module())  # transaction abort, no publish
    unit.data = saved(value=2)
    committed = cache.session()
    assert committed.read(unit, r, Module())["hands"]["alice"] == [2]
    cache.publish(committed.staged)
    assert unit.calls == 2


def test_version_and_room_are_isolated():
    cache = ProjectionStateCache("p")
    for rev, room, value in [(1, "a", 1), (2, "a", 2), (2, "b", 3)]:
        r = record(rev, room=room)
        u = Unit(r, saved(rev, value))
        session = cache.session()
        assert session.read(u, r, Module())["hands"]["alice"] == [value]
        cache.publish(session.staged)
        assert u.calls == 1
    assert ProjectionStateCache("different-process").size() == (0, 0)


def test_wrong_revision_is_rejected_not_cached():
    cache = ProjectionStateCache("p")
    r = record(2)
    with pytest.raises(RoomError, match="ACTIVITY_STATE_UNAVAILABLE"):
        cache.session().read(Unit(r, saved(1)), r, Module())
    assert cache.size() == (0, 0)


def test_bounded_bytes_entries_and_clear():
    cache = ProjectionStateCache("p", max_entries=2, max_bytes=200)
    for i in range(20):
        r = record(i, aid=str(i))
        s = cache.session()
        s.read(Unit(r, saved(i)), r, Module())
        cache.publish(s.staged)
        assert cache.size()[0] <= 2 and cache.size()[1] <= 200
    cache.clear()
    assert cache.size() == (0, 0)


def test_late_publication_cannot_evict_new_revision_and_retirement_clears():
    cache = ProjectionStateCache("p")
    r1, r2 = record(1), record(2)
    older, newer = cache.session(), cache.session()
    older.read(Unit(r1, saved(1)), r1, Module())
    newer.read(Unit(r2, saved(2)), r2, Module())
    cache.publish(newer.staged)
    cache.publish(older.staged)
    assert cache.lookup(cache.key(r1)) is None
    assert cache.lookup(cache.key(r2)) is not None
    assert cache.size()[0] == 1
    cache.retire(r2["room_id"], r2["id"])
    assert cache.size() == (0, 0)
