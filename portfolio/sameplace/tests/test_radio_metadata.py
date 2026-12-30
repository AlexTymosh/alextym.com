"""Bounded ICY probing and cache tests; no external network."""

from io import BytesIO
from threading import Event, Thread

from sameplace.decor.radio_metadata import (
    MetadataCache,
    artwork_url,
    parse_block,
    probe,
    read_icy,
)

ROKS = "https://online.radioroks.ua/RadioROKS"
HIT = "https://online.hitfm.ua/HitFM_HD"
KISS = "https://online.kissfm.ua/KissFM_Ukr"
ART = "https://static.radioroks.ua/art/example.jpg"


def block(text):
    data = text.encode("utf-8")
    length = (len(data) + 15) // 16
    return bytes([length]) + data.ljust(length * 16, b"\0")


class Response(BytesIO):
    status = 200

    def __init__(self, data, interval="8", content="audio/mpeg"):
        super().__init__(data)
        self.headers = {"icy-metaint": interval, "Content-Type": content}

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


def test_read_two_blocks_and_unicode_title():
    data = b"a" * 8 + b"\0" + b"b" * 8 + block("StreamTitle='Queen - Don't Stop Me Now';")
    assert read_icy(Response(data), clock=lambda: 0, deadline=4) == (
        "Queen - Don't Stop Me Now",
        None,
    )
    assert (
        parse_block("StreamTitle='\u041e\u043a\u0435\u0430\u043d';".encode())[0]
        == "\u041e\u043a\u0435\u0430\u043d"
    )


def test_empty_malformed_and_timeout():
    for interval in ("", "0", "65537", "not-an-int", "9" * 100):
        assert read_icy(Response(b"x" * 10, interval), clock=lambda: 0, deadline=4) == (None, None)
    assert read_icy(Response(b"x" * 8 + b"\x01"), clock=lambda: 0, deadline=4) == (None, None)
    assert read_icy(Response(b"x" * 100), clock=lambda: 4, deadline=4) == (None, None)
    for data in (b"\xff", b"StreamTitle='bad\x00title';", b"StreamTitle='https://evil.test';"):
        assert parse_block(data) == (None, None)


def test_artwork_policy():
    assert parse_block(f"StreamTitle='Artist - Song';StreamUrl='{ART}';".encode()) == (
        "Artist - Song",
        ART,
    )
    for url in (
        "http://static.radioroks.ua/a.jpg",
        "https://evil.test/a.jpg",
        ART + "?x=1",
        "https://static.radioroks.ua/a.svg",
        "https://static.radioroks.ua/../a.jpg",
    ):
        assert artwork_url(url) is None
    assert artwork_url(ART) == ART
    assert artwork_url(None) is None


def test_probe_never_follows_redirect_or_custom_host():
    calls = []

    class Connection:
        def __init__(self, host, timeout):
            calls.append((host, timeout))

        def request(self, method, path, headers):
            assert method == "GET" and path == "/RadioROKS"
            assert headers["Icy-MetaData"] == "1"

        def getresponse(self):
            response = Response(b"")
            response.status = 302
            return response

        def close(self):
            calls.append("closed")

    assert probe("https://evil.test/stream", connection_factory=Connection) == (None, None)
    assert not calls
    assert probe(ROKS, connection_factory=Connection) == (None, None)
    assert calls == [("online.radioroks.ua", 2.0), "closed"]


def test_cache_ttl_failure_and_fixed_keys():
    now = [0.0]
    calls = []

    def fetch(url):
        calls.append(url)
        return ("Song", None) if url == ROKS else (None, None)

    cache = MetadataCache(fetch, lambda: now[0])
    assert cache.get(ROKS) == ("Song", None)
    assert cache.get(ROKS) == ("Song", None)
    assert cache.get(HIT) == (None, None)
    now[0] = 46
    assert cache.get(ROKS) == ("Song", None)
    assert cache.get(HIT) == (None, None)
    assert cache.get("https://evil.test") == (None, None)
    assert calls == [ROKS, HIT, ROKS]
    now[0] = 91
    cache.get(HIT)
    assert calls[-1] == HIT and len(calls) == 4


def test_cache_singleflight_and_concurrency_cap():
    release = Event()
    started = {ROKS: Event(), HIT: Event()}
    calls = []

    def fetch(url):
        calls.append(url)
        started[url].set()
        assert release.wait(3)
        return "Song", None

    cache = MetadataCache(fetch)
    threads = [Thread(target=cache.get, args=(url,)) for url in (ROKS, HIT)]
    try:
        for thread in threads:
            thread.start()
        assert all(event.wait(2) for event in started.values())
        assert cache.get(ROKS) == (None, None)
        assert cache.get(KISS) == (None, None)
        assert sorted(calls) == sorted([ROKS, HIT])
    finally:
        release.set()
        for thread in threads:
            thread.join(3)
    assert cache.get(ROKS) == ("Song", None)
