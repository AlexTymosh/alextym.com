"""Isolated catalogue domain tests; no authentication/HTTP/RTC simulation."""

from dataclasses import replace
from uuid import uuid4

import pytest
from sameplace.decor import music_catalogue as m


def scope(meeting=None, location="lounge"):
    return m.Scope(meeting or uuid4().hex, location, uuid4().hex, uuid4().hex, uuid4().hex)


def track(i=1, **overrides):
    return {"id": f"{i:032x}", "title": "Song", "artist": "", "duration_ms": 9000, **overrides}


def playlist(*ids):
    return {"id": uuid4().hex, "title": "Cassette", "track_ids": list(ids)}


@pytest.fixture
def env():
    active = set()
    publishers = set()
    clock = [0.0]
    c = m.MusicCatalogues(
        lambda p, write: p in active and (not write or p in publishers), lambda: clock[0]
    )
    a = scope()
    b = scope(a.meeting_id)
    active.update([a, b])
    publishers.add(a)
    return c, a, b, active, publishers, clock


def begin(c, a, tracks=1, playlists=0, expected=None, request=None):
    return c.begin(a, expected, request or uuid4().hex, tracks, playlists)


def publish(c, a, items=None, expected=None):
    items = [track()] if items is None else items
    g = begin(c, a, len(items), expected=expected)
    for i in range(0, len(items), m.PAGE_SIZE):
        c.append(a, g, i // m.PAGE_SIZE, "tracks", items[i : i + m.PAGE_SIZE])
    return c.commit(a, g)


def error(code, fn, *args):
    with pytest.raises(m.CatalogueError) as exc:
        fn(*args)
    assert exc.value.code == code


def test_staging_is_invisible_and_complete_commit_is_atomic(env):
    c, a, b, *_ = env
    g = publish(c, a)
    s = begin(c, a, 2, 1, expected=g)
    c.append(a, s, 0, "tracks", [track(2)])
    error("MUSIC_CATALOGUE_INCOMPLETE", c.commit, a, s)
    assert c.publishers(b)[0]["generation"] == g
    c.append(a, s, 1, "playlists", [playlist(track(2)["id"], track(2)["id"])])
    c.append(a, s, 2, "tracks", [track(3)])
    assert c.commit(a, s) == s
    assert c.publishers(b) == [
        {"publisher_id": a.publisher_id, "generation": s, "track_count": 2, "playlist_count": 1}
    ]
    error("MUSIC_CATALOGUE_CONFLICT", c.page, b, a.publisher_id, g, "tracks", 0)
    page = c.page(b, a.publisher_id, s, "playlists", 0)
    assert page["items"][0]["track_ids"] == [track(2)["id"]] * 2


def test_exact_replay_and_conflicting_replay(env):
    c, a, _, *_ = env
    r = uuid4().hex
    g = begin(c, a, request=r)
    assert begin(c, a, request=r) == g
    error("MUSIC_STAGE_BUSY", begin, c, a)
    assert c.append(a, g, 0, "tracks", [track()]) == 1
    assert c.append(a, g, 0, "tracks", [track()]) == 1
    error("MUSIC_CATALOGUE_CONFLICT", c.append, a, g, 0, "tracks", [track(2)])
    assert c.commit(a, g) == c.commit(a, g) == g
    assert begin(c, a, request=r) == g
    error("MUSIC_CATALOGUE_CONFLICT", c.begin, a, None, r, 0, 0)


def test_expired_stage_cannot_replace_live(env):
    c, a, b, _, _, clock = env
    g = publish(c, a)
    s = begin(c, a, expected=g)
    c.append(a, s, 0, "tracks", [track(2)])
    clock[0] = m.STAGE_TTL
    error("MUSIC_STAGE_STALE", c.commit, a, s)
    assert c.publishers(b)[0]["generation"] == g
    assert begin(c, a, expected=g) != s


def test_invalid_playlist_and_duplicate_track_preserve_old_catalogue(env):
    c, a, b, *_ = env
    g = publish(c, a)
    s = begin(c, a, 2, 1, expected=g)
    error("INVALID_MUSIC_CATALOGUE", c.append, a, s, 0, "tracks", [track(), track()])
    c.append(a, s, 0, "tracks", [track(), track(2)])
    c.append(a, s, 1, "playlists", [playlist(track(3)["id"])])
    error("INVALID_MUSIC_CATALOGUE", c.commit, a, s)
    assert c.publishers(b)[0]["generation"] == g
    c.abort(a, s)
    assert begin(c, a, expected=g) != s


@pytest.mark.parametrize(
    "item",
    [
        track(handle={}),
        track(path="C:/secret.mp3"),
        track(audio=b"x"),
        track(url="https://example.invalid/"),
        track(duration_ms=True),
        track(duration_ms=1.5),
        track(duration_ms=3600001),
        track(title=" "),
        track(title="a" * 257),
        track(artist="a" * 129),
        track(title="\x00secret"),
        track(title="\ud800"),
        track(title="C:\\secret.mp3"),
        track(title="/home/secret.mp3"),
        track(title="https://example.invalid/a"),
    ],
)
def test_metadata_rejects_invalid_or_private_fields(env, item):
    c, a, b, *_ = env
    g = begin(c, a)
    error("INVALID_MUSIC_CATALOGUE", c.append, a, g, 0, "tracks", [item])
    assert c.publishers(b) == []
    c.append(a, g, 0, "tracks", [track()])
    c.commit(a, g)


def test_viewer_scope_and_publisher_permission_are_rechecked(env):
    c, a, b, active, publishers, _ = env
    g = publish(c, a)
    other = replace(b, location_id="gossip", membership_id=uuid4().hex)
    other_meeting = scope()
    active.update([other, other_meeting])
    assert c.publishers(other) == c.publishers(other_meeting) == []
    for p in (other, other_meeting):
        error("MUSIC_CATALOGUE_UNAVAILABLE", c.page, p, a.publisher_id, g, "tracks", 0)
    error("REALTIME_REVOKED", begin, c, b)
    publishers.remove(a)
    assert c.publishers(b) == []
    error("MUSIC_CATALOGUE_UNAVAILABLE", c.page, b, a.publisher_id, g, "tracks", 0)
    assert c.sync() == {a.location}
    active.remove(b)
    error("REALTIME_REVOKED", c.publishers, b)


def test_a_b_a_membership_and_connection_fence(env):
    c, a, b, active, publishers, _ = env
    g = publish(c, a)
    s = begin(c, a, expected=g)
    active.remove(a)
    publishers.remove(a)
    new = replace(a, membership_id=uuid4().hex, connection_id=uuid4().hex)
    active.add(new)
    publishers.add(new)
    assert c.sync() == {a.location}
    error("REALTIME_REVOKED", c.commit, a, s)
    error("REALTIME_REVOKED", begin, c, a)
    new_g = publish(c, new)
    assert c.revoke(a) is False
    assert c.publishers(b)[0]["generation"] == new_g
    assert c.revoke(new) is True
    assert c.publishers(b) == []


def test_revoke_removes_staging_and_live(env):
    c, a, b, *_ = env
    g = publish(c, a)
    s = begin(c, a, expected=g)
    assert c.revoke(a) is True
    error("MUSIC_STAGE_STALE", c.commit, a, s)
    assert c.publishers(b) == []


def test_pages_are_bounded_copies(env):
    c, a, b, *_ = env
    items = [track(i) for i in range(51)]
    g = publish(c, a, items)
    items[0]["title"] = "Mutated input"
    page = c.page(b, a.publisher_id, g, "tracks", 0)
    assert len(page["items"]) == 50 and page["total"] == 51
    assert page["items"][0]["title"] == "Song"
    page["items"][0]["title"] = "Mutated output"
    assert c.page(b, a.publisher_id, g, "tracks", 0)["items"][0]["title"] == "Song"
    assert len(c.page(b, a.publisher_id, g, "tracks", 50)["items"]) == 1
    error("INVALID_MUSIC_CATALOGUE", c.page, b, a.publisher_id, g, "tracks", True)


def test_utf8_batch_cap_is_not_character_count(env):
    c, a, _, *_ = env
    g = begin(c, a, 50)
    items = [track(i, title="\U0001f600" * 256, artist="\U0001f600" * 128) for i in range(50)]
    error("MUSIC_CATALOGUE_LIMIT", c.append, a, g, 0, "tracks", items)
    c.append(a, g, 0, "tracks", items[:10])


def test_quota_charges_staged_and_live_and_rejection_is_atomic(env, monkeypatch):
    c, a, b, *_ = env
    g = publish(c, a)
    # Tighten injected test budget; default caps are verified independently.
    monkeypatch.setattr(m, "MEETING_BYTES", 1250)
    s = begin(c, a, expected=g)
    error("MUSIC_CATALOGUE_LIMIT", c.append, a, s, 0, "tracks", [track(title="x" * 256)])
    assert c.publishers(b)[0]["generation"] == g
    c.abort(a, s)
    assert c.publishers(b)[0]["generation"] == g


def test_global_and_meeting_record_caps_include_empty_stages(env, monkeypatch):
    c, a, b, active, publishers, _ = env
    monkeypatch.setattr(m, "MAX_MEETING_RECORDS", 1)
    monkeypatch.setattr(m, "MAX_GLOBAL_RECORDS", 2)
    publishers.add(b)
    s = begin(c, a, 0)
    error("MUSIC_CATALOGUE_LIMIT", begin, c, b, 0)
    other, third = scope(), scope()
    active.update([other, third])
    publishers.update([other, third])
    begin(c, other, 0)
    error("MUSIC_CATALOGUE_LIMIT", begin, c, third, 0)
    c.abort(a, s)
    assert begin(c, b, 0)


def test_default_caps_and_strict_declared_counts(env):
    c, a, _, *_ = env
    assert (m.MAX_TRACKS, m.MAX_PLAYLISTS, m.MAX_ENTRIES, m.PAGE_SIZE) == (500, 20, 500, 50)
    assert (m.BATCH_BYTES, m.PUBLISHER_BYTES, m.MEETING_BYTES, m.GLOBAL_BYTES) == (
        32768,
        262144,
        2097152,
        8388608,
    )
    error("INVALID_MUSIC_CATALOGUE", begin, c, a, True)
    error("INVALID_MUSIC_CATALOGUE", begin, c, a, 501)
    error("INVALID_MUSIC_CATALOGUE", begin, c, a, 0, 21)
    s = begin(c, a, 0, 1)
    error(
        "INVALID_MUSIC_CATALOGUE",
        c.append,
        a,
        s,
        0,
        "playlists",
        [playlist(*[track()["id"]] * 501)],
    )


def test_default_publisher_byte_cap_rejects_large_but_valid_metadata(env):
    c, a, b, *_ = env
    old = publish(c, a)
    s = begin(c, a, 500, expected=old)

    def batch(n):
        return [
            track(i, title="\U0001f600" * 256, artist="\U0001f600" * 128)
            for i in range(n * 10, n * 10 + 10)
        ]

    rejected = False
    for n in range(50):
        try:
            c.append(a, s, n, "tracks", batch(n))
        except m.CatalogueError as exc:
            assert exc.code == "MUSIC_CATALOGUE_LIMIT"
            assert 10 < n < 50
            rejected = True
            break
    assert rejected
    assert c.publishers(b)[0]["generation"] == old
    c.abort(a, s)


def test_global_byte_limit_counts_staged_replacements(env, monkeypatch):
    c, a, _, active, publishers, _ = env
    g = publish(c, a)
    b = scope()
    active.add(b)
    publishers.add(b)
    publish(c, b)
    monkeypatch.setattr(m, "GLOBAL_BYTES", 2000)
    s = begin(c, a, expected=g)
    error("MUSIC_CATALOGUE_LIMIT", c.append, a, s, 0, "tracks", [track(title="x" * 256)])
    c.abort(a, s)
