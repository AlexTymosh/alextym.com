"""Queue ordering, revocation, ownership identity and capacity."""

from sameplace.decor.music_queue import MAX_QUEUE, MusicQueue


def test_append_interleaved_and_move():
    q = MusicQueue()
    q.sync("a", ["1", "2"])
    q.sync("b", ["3"])
    first, second, third = q.entries
    q.move(second, None)
    assert q.entries == [first, third, second]
    q.sync("a", ["1", "2", "4"])
    assert [r.track_id for r in q.entries] == ["1", "3", "2", "4"]


def test_remove_is_not_reversed_by_refresh():
    q = MusicQueue()
    q.sync("a", ["1", "2"])
    q.remove(q.entries[0])
    assert not q.sync("a", ["1", "2"])
    assert [r.track_id for r in q.entries] == ["2"]
    assert q.add("a", "1")
    assert not q.add("a", "1")


def test_exact_membership_revocation_and_recovery():
    q = MusicQueue()
    q.sync("old", ["1", "2"])
    q.sync("other", ["3"])
    old = q.entries[0]
    q.prune(lambda scope: scope == "other", preserve=old.id)
    assert [r.track_id for r in q.entries] == ["1", "3"]
    q.sync("new", ["1", "2"])
    q.rebind(old.id, "new")
    assert [(r.scope, r.track_id) for r in q.entries] == [
        ("new", "1"),
        ("other", "3"),
        ("new", "2"),
    ]
    q.prune(lambda scope: scope == "other")
    assert [r.track_id for r in q.entries] == ["3"]


def test_repeat_publication_does_not_duplicate_existing_row():
    q = MusicQueue()
    q.sync("owner", ["1", "1", "2"])
    first = list(q.entries)
    q.seen.clear()
    assert not q.sync("owner", ["1", "2", "2"])
    assert q.entries == first


def test_capacity():
    q = MusicQueue()
    q.sync("a", [str(i) for i in range(MAX_QUEUE + 1)])
    assert len(q.entries) == MAX_QUEUE
    assert not q.add("b", "x")
    q.remove(q.entries[0])
    assert q.add("b", "x")
    assert len(q.entries) == MAX_QUEUE
