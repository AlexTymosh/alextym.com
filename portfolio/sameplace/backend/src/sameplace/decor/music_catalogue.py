"""Bounded ephemeral catalogue domain. Invoke only under the existing Hub lock.

The future adapter must derive Scope from authenticated live membership, not
from client-supplied authority. The injected authorization predicate must be
an in-memory current-scope check, never an I/O operation. No runtime caller yet.
"""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from hashlib import sha256
from time import monotonic
from uuid import uuid4

MAX_TRACKS = 500
MAX_PLAYLISTS = 20
MAX_ENTRIES = 500
PAGE_SIZE = 50
BATCH_BYTES = 32 * 1024
PUBLISHER_BYTES = 256 * 1024
MEETING_BYTES = 2 * 1024 * 1024
GLOBAL_BYTES = 8 * 1024 * 1024
MAX_MEETING_RECORDS = 64
MAX_GLOBAL_RECORDS = 256
STAGE_TTL = 30.0
OPAQUE = re.compile(r"[a-f0-9]{32}\Z")
PATH_PREFIX = re.compile(r"^(?:[a-zA-Z]:[\\/]|[/\\]|file:|blob:|https?:)", re.IGNORECASE)


class CatalogueError(Exception):
    def __init__(self, status: int, code: str):
        self.status = status
        self.code = code
        super().__init__(code)


def check(condition, status=422, code="INVALID_MUSIC_CATALOGUE"):
    if not condition:
        raise CatalogueError(status, code)


def opaque(value):
    return isinstance(value, str) and OPAQUE.fullmatch(value) is not None


def label(value, maximum, *, empty=False):
    check(isinstance(value, str) and len(value) <= maximum)
    check(empty or bool(value.strip()))
    check(not PATH_PREFIX.match(value.strip()))
    check(not any(ord(c) < 32 or 127 <= ord(c) <= 159 or 0xD800 <= ord(c) <= 0xDFFF for c in value))
    return value


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode(
        "utf-8"
    )


@dataclass(frozen=True, slots=True, repr=False)
class Scope:
    meeting_id: str
    location_id: str
    publisher_id: str
    connection_id: str
    membership_id: str

    def __post_init__(self):
        check(
            all(
                opaque(v)
                for v in (
                    self.meeting_id,
                    self.publisher_id,
                    self.connection_id,
                    self.membership_id,
                )
            )
        )
        check(self.location_id in ("lounge", "table", "gossip") or opaque(self.location_id))

    @property
    def key(self):
        return self.meeting_id, self.publisher_id

    @property
    def location(self):
        return self.meeting_id, self.location_id


def track(item):
    check(type(item) is dict and set(item) == {"id", "title", "artist", "duration_ms"})
    check(opaque(item["id"]))
    duration = item["duration_ms"]
    check(duration is None or (type(duration) is int and 0 <= duration <= 3600000))
    return {
        "id": item["id"],
        "title": label(item["title"], 256),
        "artist": label(item["artist"], 128, empty=True),
        "duration_ms": duration,
    }


def playlist(item):
    check(type(item) is dict and set(item) == {"id", "title", "track_ids"})
    check(opaque(item["id"]))
    ids = item["track_ids"]
    check(type(ids) is list and len(ids) <= MAX_ENTRIES and all(opaque(v) for v in ids))
    return {"id": item["id"], "title": label(item["title"], 256), "track_ids": ids.copy()}


@dataclass(frozen=True, slots=True, repr=False)
class ResolvedCollection:
    """Internal selection, not a wire projection; no labels or file references."""

    scope: Scope
    generation: str
    playlist_id: str | None
    entries: tuple[tuple[str, int | None], ...]


@dataclass(frozen=True, slots=True, repr=False)
class Entry:
    scope: Scope
    generation: str
    request_id: str
    expected: str | None
    payload: bytes
    track_count: int = 0
    playlist_count: int = 0

    @property
    def size(self):
        # Charge conservative fixed framing overhead for the bounded proof,
        # generation, request and predecessor fields as well as UTF-8 payload.
        return len(self.payload) + 512


@dataclass(slots=True, repr=False)
class Stage:
    entry: Entry
    deadline: float
    declared_tracks: int
    declared_playlists: int
    next_index: int = 0
    last_hash: bytes = field(default=b"", repr=False)


class MusicCatalogues:
    """One live and one staged revision per meeting/publisher; no durable IO.

    authorize(scope, publishing) must verify current membership and connection.
    For publishing it must also require an eligible active media endpoint.
    The adapter must separately check fresh room ACL and explicit consent,
    request bounds, rate limits and wakeup/invalidation. A proof is not a secret.
    """

    def __init__(self, authorize: Callable[[Scope, bool], bool], clock=monotonic):
        self._authorize = authorize
        self._clock = clock
        self._live: dict[tuple[str, str], Entry] = {}
        self._stages: dict[tuple[str, str], Stage] = {}

    def _require(self, scope, publishing):
        check(
            isinstance(scope, Scope) and self._authorize(scope, publishing), 403, "REALTIME_REVOKED"
        )

    def _expire(self):
        now = self._clock()
        for key, stage in list(self._stages.items()):
            if now >= stage.deadline:
                del self._stages[key]

    def sync(self):
        """Return changed live locations for the adapter's existing wakeups."""
        self._expire()
        changed = set()
        for key, entry in list(self._live.items()):
            if not self._authorize(entry.scope, True):
                changed.add(entry.scope.location)
                del self._live[key]
        for key, stage in list(self._stages.items()):
            if not self._authorize(stage.entry.scope, True):
                del self._stages[key]
        return changed

    def _budget(self, entry):
        # Include both old live and new staged data; staged replacement is atomic.
        entries = [
            *self._live.values(),
            *(s.entry for s in self._stages.values() if s.entry.scope.key != entry.scope.key),
            entry,
        ]
        meeting = [e for e in entries if e.scope.meeting_id == entry.scope.meeting_id]
        publisher = [e for e in meeting if e.scope.key == entry.scope.key]
        check(
            entry.size <= PUBLISHER_BYTES
            and sum(e.size for e in publisher) <= 2 * PUBLISHER_BYTES
            and len(meeting) <= MAX_MEETING_RECORDS
            and len(entries) <= MAX_GLOBAL_RECORDS
            and sum(e.size for e in meeting) <= MEETING_BYTES
            and sum(e.size for e in entries) <= GLOBAL_BYTES,
            409,
            "MUSIC_CATALOGUE_LIMIT",
        )

    def begin(self, scope, expected, request_id, track_count, playlist_count):
        self._require(scope, True)
        self._expire()
        check((expected is None or opaque(expected)) and opaque(request_id))
        check(type(track_count) is int and 0 <= track_count <= MAX_TRACKS)
        check(type(playlist_count) is int and 0 <= playlist_count <= MAX_PLAYLISTS)
        current = self._live.get(scope.key)
        check(current is None or current.scope == scope, 409, "MUSIC_CATALOGUE_CONFLICT")
        if current is not None and current.request_id == request_id:
            check(
                current.expected == expected
                and current.track_count == track_count
                and current.playlist_count == playlist_count,
                409,
                "MUSIC_CATALOGUE_CONFLICT",
            )
            return current.generation
        check(
            (current.generation if current else None) == expected, 409, "MUSIC_CATALOGUE_CONFLICT"
        )
        stage = self._stages.get(scope.key)
        if stage is not None:
            check(
                stage.entry.scope == scope
                and stage.entry.request_id == request_id
                and stage.entry.expected == expected
                and stage.declared_tracks == track_count
                and stage.declared_playlists == playlist_count,
                409,
                "MUSIC_STAGE_BUSY",
            )
            return stage.entry.generation
        entry = Entry(
            scope, uuid4().hex, request_id, expected, encoded({"tracks": [], "playlists": []})
        )
        self._budget(entry)
        self._stages[scope.key] = Stage(
            entry, self._clock() + STAGE_TTL, track_count, playlist_count
        )
        return entry.generation

    def _stage(self, scope, generation):
        self._require(scope, True)
        self._expire()
        check(opaque(generation))
        stage = self._stages.get(scope.key)
        check(
            stage is not None
            and stage.entry.scope == scope
            and stage.entry.generation == generation,
            409,
            "MUSIC_STAGE_STALE",
        )
        return stage

    def append(self, scope, generation, index, kind, items):
        stage = self._stage(scope, generation)
        check(type(index) is int and 0 <= index < MAX_TRACKS + MAX_PLAYLISTS)
        check(
            kind in ("tracks", "playlists") and type(items) is list and 0 < len(items) <= PAGE_SIZE
        )
        parsed = [(track if kind == "tracks" else playlist)(item) for item in items]
        batch = encoded({"generation": generation, "index": index, "kind": kind, "items": parsed})
        check(len(batch) <= BATCH_BYTES, 409, "MUSIC_CATALOGUE_LIMIT")
        fingerprint = sha256(batch).digest()
        if index == stage.next_index - 1:
            check(fingerprint == stage.last_hash, 409, "MUSIC_CATALOGUE_CONFLICT")
            return stage.next_index
        check(index == stage.next_index, 409, "MUSIC_CATALOGUE_CONFLICT")
        document = json.loads(stage.entry.payload)
        values = document[kind] + parsed
        maximum = stage.declared_tracks if kind == "tracks" else stage.declared_playlists
        check(len(values) <= maximum, 409, "MUSIC_CATALOGUE_LIMIT")
        check(len({v["id"] for v in values}) == len(values))
        document[kind] = values
        candidate = replace(
            stage.entry,
            payload=encoded(document),
            track_count=len(document["tracks"]),
            playlist_count=len(document["playlists"]),
        )
        self._budget(candidate)
        stage.entry = candidate
        stage.next_index += 1
        stage.last_hash = fingerprint
        return stage.next_index

    def extension_predecessor(self, scope, generation):
        """Only a strictly additive, exact-scope replacement is eligible.

        Called under the Hub lock immediately before commit. This is not a
        commit or a permission grant; commit still validates the whole stage.
        No previous payload is retained after the replacement.
        """
        stage = self._stage(scope, generation)
        previous = self._live.get(scope.key)
        if (
            previous is None
            or previous.scope != scope
            or previous.generation != stage.entry.expected
        ):
            return None
        old = json.loads(previous.payload)
        new = json.loads(stage.entry.payload)
        if new["tracks"][: len(old["tracks"])] != old["tracks"]:
            return None
        if len(new["playlists"]) < len(old["playlists"]):
            return None
        for before, after in zip(old["playlists"], new["playlists"], strict=False):
            if (
                before["id"] != after["id"]
                or before["title"] != after["title"]
                or after["track_ids"][: len(before["track_ids"])] != before["track_ids"]
            ):
                return None
        if old == new:
            return None
        return previous.generation

    def commit(self, scope, generation):
        self._require(scope, True)
        check(opaque(generation))
        current = self._live.get(scope.key)
        if current is not None and current.scope == scope and current.generation == generation:
            return generation  # Bounded replay: only while this generation is current.
        stage = self._stage(scope, generation)
        check(
            (current.generation if current else None) == stage.entry.expected,
            409,
            "MUSIC_CATALOGUE_CONFLICT",
        )
        check(
            stage.entry.track_count == stage.declared_tracks
            and stage.entry.playlist_count == stage.declared_playlists,
            409,
            "MUSIC_CATALOGUE_INCOMPLETE",
        )
        document = json.loads(stage.entry.payload)
        ids = {item["id"] for item in document["tracks"]}
        check(all(t in ids for p in document["playlists"] for t in p["track_ids"]))
        self._live[scope.key] = stage.entry
        del self._stages[scope.key]
        return generation

    def abort(self, scope, generation):
        self._stage(scope, generation)
        del self._stages[scope.key]

    def revoke(self, scope):
        """Exact-scope cleanup; a stale leave must not remove a newer owner."""
        stage = self._stages.get(scope.key)
        if stage is not None and stage.entry.scope == scope:
            del self._stages[scope.key]
        current = self._live.get(scope.key)
        if current is not None and current.scope == scope:
            del self._live[scope.key]
            return True
        return False

    def publishers(self, viewer):
        self._require(viewer, False)
        result = []
        for entry in self._live.values():
            if entry.scope.location != viewer.location or not self._authorize(entry.scope, True):
                continue
            result.append(
                {
                    "publisher_id": entry.scope.publisher_id,
                    "generation": entry.generation,
                    "track_count": entry.track_count,
                    "playlist_count": entry.playlist_count,
                }
            )
        return result

    def page(self, viewer, publisher_id, generation, kind, offset):
        self._require(viewer, False)
        check(opaque(publisher_id) and opaque(generation))
        check(kind in ("tracks", "playlists") and type(offset) is int and 0 <= offset <= MAX_TRACKS)
        entry = self._live.get((viewer.meeting_id, publisher_id))
        check(
            entry is not None
            and entry.scope.location == viewer.location
            and self._authorize(entry.scope, True),
            404,
            "MUSIC_CATALOGUE_UNAVAILABLE",
        )
        check(entry.generation == generation, 409, "MUSIC_CATALOGUE_CONFLICT")
        values = json.loads(entry.payload)[kind]
        return {
            "generation": generation,
            "items": values[offset : offset + PAGE_SIZE],
            "total": len(values),
        }

    def queue_scope_current(self, scope):
        entry = self._live.get(scope.key)
        return entry is not None and entry.scope == scope and self._authorize(scope, True)

    def queue_tracks(self, scope):
        """Current exact-scope catalogue only; no speculative rejoin."""
        entry = self._live.get(scope.key)
        if entry is None or entry.scope != scope or not self._authorize(scope, True):
            return None
        return entry.generation, json.loads(entry.payload)["tracks"]

    def preview_tracks(self, viewer, collection, ids):
        """Resolve at most six track descriptors under the exact current scope fence."""
        self._require(viewer, False)
        check(len(ids) <= 6 and all(opaque(value) for value in ids))
        check(
            collection.scope.location == viewer.location
            and self.is_current(collection.scope, collection.generation),
            409,
            "MUSIC_CATALOGUE_CONFLICT",
        )
        entry = self._live[collection.scope.key]
        wanted = set(ids)
        result = {
            item["id"]: item for item in json.loads(entry.payload)["tracks"] if item["id"] in wanted
        }
        check(result.keys() == wanted, 409, "MUSIC_CATALOGUE_CONFLICT")
        return result

    def is_current(self, scope, generation):
        """Internal O(1) generation fence for an already resolved selection."""
        entry = self._live.get(scope.key)
        return bool(
            entry is not None
            and entry.scope == scope
            and entry.generation == generation
            and self._authorize(scope, True)
        )

    def resolve(self, viewer, publisher_id, generation, playlist_id):
        """Resolve the complete ordered cassette once, under the same scope fence."""
        self._require(viewer, False)
        check(opaque(publisher_id) and opaque(generation))
        check(playlist_id is None or opaque(playlist_id))
        entry = self._live.get((viewer.meeting_id, publisher_id))
        check(
            entry is not None
            and entry.scope.location == viewer.location
            and self._authorize(entry.scope, True),
            404,
            "MUSIC_CATALOGUE_UNAVAILABLE",
        )
        check(entry.generation == generation, 409, "MUSIC_CATALOGUE_CONFLICT")
        document = json.loads(entry.payload)
        durations = {item["id"]: item["duration_ms"] for item in document["tracks"]}
        if playlist_id is None:
            ids = tuple(durations)
        else:
            selected = next((p for p in document["playlists"] if p["id"] == playlist_id), None)
            check(selected is not None, 404, "MUSIC_CATALOGUE_UNAVAILABLE")
            ids = selected["track_ids"]
        return ResolvedCollection(
            entry.scope, generation, playlist_id, tuple((i, durations[i]) for i in ids)
        )
