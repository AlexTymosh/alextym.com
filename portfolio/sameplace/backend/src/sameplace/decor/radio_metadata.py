"""Best-effort public ICY metadata. Never a playback or audio proxy."""

import http.client
import re
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

# Exact operator-reviewed destinations, not arbitrary registry URLs or redirects.
STREAMS = frozenset(
    {
        "https://online.radioroks.ua/RadioROKS",
        "https://online.radioroks.ua/RadioROKS_HD",
        "https://online.radioroks.ua/RadioROKS_ClassicRock",
        "https://online.radioroks.ua/RadioROKS_ClassicRock_HD",
        "https://online.hitfm.ua/HitFM_HD",
        "https://online.kissfm.ua/KissFM_Ukr",
        "https://online.melodiafm.ua/MelodiaFM_Disco_Live",
        "https://stream.laut.fm/retro-radio",
        "https://stream.laut.fm/italo-disco",
    }
)
ART_HOSTS = frozenset(
    {
        "static.radioroks.ua",
        "www.radioroks.ua",
        "static.hitfm.ua",
        "www.hitfm.ua",
        "static.kissfm.ua",
        "www.kissfm.ua",
        "static.melodiafm.ua",
        "www.melodiafm.ua",
    }
)
MAX_INTERVAL = 65536
MAX_BLOCK = 255 * 16
MAX_BYTES = 2 * (MAX_INTERVAL + MAX_BLOCK + 1)
TIMEOUT = 4.0
GOOD_TTL = 45.0
EMPTY_TTL = 90.0


def artwork_url(value):
    if not isinstance(value, str) or len(value) > 512:
        return None
    try:
        url = urlsplit(value)
        if (
            url.scheme == "https"
            and url.netloc in ART_HOSTS
            and not url.query
            and not url.fragment
            and re.fullmatch(r"/[a-zA-Z0-9_./-]+\.(?:jpg|jpeg|png|webp)", url.path, re.I)
            and ".." not in url.path.split("/")
        ):
            return value
    except ValueError:
        pass
    return None


def parse_block(block):
    if len(block) > MAX_BLOCK:
        return None, None
    try:
        text = block.rstrip(b"\0").decode("utf-8")
    except UnicodeDecodeError:
        # Do not guess legacy encodings and display corrupt text.
        return None, None
    title = re.search(r"(?:^|;)\s*StreamTitle='(.*?)';", text, re.I | re.S)
    art = re.search(r"(?:^|;)\s*StreamUrl='(.*?)';", text, re.I | re.S)
    value = title.group(1).strip() if title else ""
    if (
        not value
        or len(value) > 256
        or re.search(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", value)
        or re.match(r"(?:[a-z]:[\\/]|[/\\]|(?:file|blob|https?):)", value, re.I)
    ):
        value = None
    return value, artwork_url(art.group(1)) if art else None


def read_icy(response, *, clock=monotonic, deadline):
    """Read up to two metadata blocks, with a byte and elapsed-time budget."""
    raw = response.getheader("icy-metaint", "")
    if not raw.isascii() or not raw.isdecimal() or len(raw) > 5:
        return None, None
    interval = int(raw)
    if not 1 <= interval <= MAX_INTERVAL:
        return None, None
    budget = MAX_BYTES

    def read_exact(size):
        nonlocal budget
        result = bytearray()
        while len(result) < size:
            if clock() >= deadline or budget <= 0:
                return None
            part = response.read1(min(size - len(result), budget, 4096))
            if not part:
                return None
            budget -= len(part)
            result.extend(part)
        return bytes(result) if clock() < deadline else None

    for _ in range(2):
        if read_exact(interval) is None:
            break
        length = read_exact(1)
        if length is None:
            break
        if not length[0]:
            continue
        block = read_exact(length[0] * 16)
        if block is None:
            break
        title, art = parse_block(block)
        if title or art:
            return title, art
    return None, None


def probe(url, *, connection_factory=http.client.HTTPSConnection, clock=monotonic):
    if url not in STREAMS:
        return None, None
    parsed = urlsplit(url)
    deadline = clock() + TIMEOUT
    connection = None
    try:
        connection = connection_factory(parsed.hostname, timeout=2.0)
        connection.request(
            "GET",
            parsed.path,
            headers={
                "Icy-MetaData": "1",
                "Accept": "audio/*",
                "Accept-Encoding": "identity",
                "Connection": "close",
                "User-Agent": "SamePlace-RadioMetadata/1",
            },
        )
        with connection.getresponse() as response:
            if response.status != 200 or clock() >= deadline:
                return None, None
            content = response.getheader("Content-Type", "").split(";", 1)[0].strip().lower()
            if content not in {"audio/mpeg", "audio/aac", "audio/aacp", "audio/mp3", "audio/ogg"}:
                return None, None
            if response.getheader("Content-Encoding", "identity").lower() != "identity":
                return None, None
            return read_icy(response, clock=clock, deadline=deadline)
    except (OSError, http.client.HTTPException, ValueError):
        return None, None
    finally:
        if connection is not None:
            connection.close()


class MetadataCache:
    """A fixed-size process-local cache; two concurrent network probes at most."""

    def __init__(self, fetch=probe, clock=monotonic):
        self.fetch = fetch
        self.clock = clock
        self.lock = Lock()
        self.inflight = set()
        self.entries = {}

    def get(self, url):
        if url not in STREAMS:
            return None, None
        with self.lock:
            entry = self.entries.get(url)
            if entry and self.clock() < entry[0]:
                return entry[1]
            if url in self.inflight or len(self.inflight) >= 2:
                return None, None
            self.inflight.add(url)
        result = (None, None)
        try:
            result = self.fetch(url)
        except (OSError, http.client.HTTPException, ValueError):
            pass
        finally:
            with self.lock:
                self.entries[url] = (
                    self.clock() + (GOOD_TTL if any(result) else EMPTY_TTL),
                    result,
                )
                self.inflight.discard(url)
        return result


cache = MetadataCache()
