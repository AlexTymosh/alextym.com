"""One authoritative candidate playback state per live location.

All calls (including maintenance) must run under the existing Hub lock. The
future adapter derives Scope from current authorization and owns the lifecycle,
radio seed/legacy projection, feature gate, request validation and wakeups.
No HTTP, database, background timer, media side effects or production caller.
"""

from dataclasses import dataclass, replace
from hashlib import sha256
from time import monotonic, time
from uuid import uuid4

from ..rooms.music_metrics import music_metrics
from .music_catalogue import CatalogueError, ResolvedCollection, Scope, encoded, opaque
from .music_queue import MusicQueue
from .location_radio import preferred_live_radio

RECOVERY_SECONDS = 30.0
PREPARING_SECONDS = 30.0
MAX_RECEIPTS = 256
MAX_DENIALS = 120
MAX_POSITION_MS = 3600000
MAX_REVISION = 9007199254740991


class PlaybackError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code
        super().__init__(code)


def require(ok, status=422, code="INVALID_MUSIC_COMMAND"):
    if not ok:
        raise PlaybackError(status, code)


def strict_position(value):
    return type(value) is int and 0 <= value <= MAX_POSITION_MS


@dataclass(frozen=True, slots=True, repr=False)
class Playback:
    revision: int = 0
    epoch: str = ""
    radio: str | None = None
    personal: ResolvedCollection | None = None
    cursor: int = 0
    order: tuple[int, ...] = ()
    desired: str = "stopped"
    readiness: str = "idle"
    position_ms: int = 0
    anchor: float = 0.0
    deadline: float | None = None
    recovery: bool = False
    shuffle: bool = False
    repeat: str = "all"
    last_radio: str | None = None
    queue_entry: str | None = None
    queue_order: tuple[str, ...] = ()
    queue_owner: str | None = None
    queue_next: str | None = None
    stopped_by: str | None = None


class LocationPlayback:
    """Domain-only, bounded per location. No client-supplied scope authority.

    authorize(scope, publishing) and moderator(scope) are trusted in-memory
    checks, refreshed by the adapter from ACL and endpoint/membership state.
    catalogue is the single Hub-owned MusicCatalogues registry. Loss and restore
    are internal lifecycle operations, not direct unguarded client commands.
    """

    def __init__(
        self,
        location,
        catalogue,
        authorize,
        moderator,
        registry,
        clock=monotonic,
        wall=lambda: int(time() * 1000),
    ):
        self.location = location
        self.catalogue = catalogue
        self.authorize = authorize
        self.moderator = moderator
        self.registry = registry
        self.clock = clock
        self.wall = wall
        self.state = Playback(epoch=uuid4().hex)
        self.queue = MusicQueue()
        self.denied: set[str] = set()
        self.receipts: dict[tuple[str, str], tuple[Scope, bytes, int]] = {}

    def _scope(self, scope, publishing=False):
        require(
            isinstance(scope, Scope)
            and scope.location == self.location
            and self.authorize(scope, publishing),
            403,
            "REALTIME_REVOKED",
        )

    def _receipt(self, scope, request_id, revision, action, payload):
        require(opaque(request_id) and type(revision) is int and 0 <= revision <= MAX_REVISION)
        fingerprint = sha256(encoded([revision, action, payload])).digest()
        key = (scope.publisher_id, request_id)
        old = self.receipts.get(key)
        if old is not None:
            require(old[:2] == (scope, fingerprint), 409, "REQUEST_CONFLICT")
            return key, fingerprint, old[2]
        require(revision == self.state.revision, 409, "MUSIC_CONFLICT")
        return key, fingerprint, None

    def _commit(self, value, *, fallback_reason=None):
        before = self.state
        self.state = replace(value, revision=before.revision + 1)
        music_metrics.transition(before, self.state, self.clock(), fallback_reason)
        return self.state.revision

    def _record(self, scope, receipt, value, *, fallback_reason=None):
        key, fingerprint, old = receipt
        if old is not None:
            return old
        revision = self._commit(value, fallback_reason=fallback_reason)
        self.receipts[key] = (scope, fingerprint, revision)
        while len(self.receipts) > MAX_RECEIPTS:
            self.receipts.pop(next(iter(self.receipts)))
        return revision

    def _radio(self, identifier):
        source = self.registry().get(identifier, {})
        if source.get("available") and source.get("mode") in ("recorded", "live_radio"):
            return source
        return None

    def _duration(self, state):
        if state.personal is not None:
            return state.personal.entries[state.cursor][1]
        source = self._radio(state.radio)
        if source is not None and source["mode"] == "recorded":
            return source.get("duration_ms")
        return None

    def _position(self, state):
        pos = state.position_ms
        if state.desired == "playing" and state.readiness == "ready":
            pos += max(0, int((self.clock() - state.anchor) * 1000))
        duration = self._duration(state)
        if state.radio is not None:
            return pos % duration if duration else 0
        if state.personal is None:
            return 0
        return min(pos, duration if duration is not None else MAX_POSITION_MS)

    def _restart(self, state, desired, position, *, deadline=None, recovery=False):
        now = self.clock()
        personal = state.personal is not None and desired == "playing"
        return replace(
            state,
            epoch=uuid4().hex,
            desired=desired,
            readiness="preparing" if personal else "ready" if desired == "playing" else "idle",
            position_ms=position,
            anchor=now,
            deadline=(deadline if deadline is not None else now + PREPARING_SECONDS)
            if personal
            else None,
            recovery=recovery and personal,
            stopped_by=None,
        )

    def _fallback(self, state, lost_scope=None):
        if state.queue_entry is not None and state.desired == "playing":
            return self._queue_advance(state, 1, failure=True, lost_scope=lost_scope)
        return self._radio_fallback(state)

    def _radio_fallback(self, state):
        registry = self.registry()
        available = [
            k for k, v in registry.items() if v.get("available") and v.get("mode") == "live_radio"
        ]
        radio = (
            state.last_radio if state.last_radio in available else preferred_live_radio(registry)
        )
        desired = state.desired if radio is not None else "stopped"
        candidate = replace(
            state,
            radio=radio,
            personal=None,
            cursor=0,
            order=(),
            last_radio=radio,
            queue_entry=None,
            queue_order=(),
            queue_owner=None,
            queue_next=None,
        )
        return self._restart(candidate, desired, 0)

    def _queue_catalogue(self, scope):
        if scope.location != self.location:
            return None
        return self.catalogue.queue_tracks(scope)

    def sync_queue(self, scope, *, enqueue=True):
        self._scope(scope, True)
        current = self._queue_catalogue(scope)
        if current is not None and self.queue.sync(
            scope, [t["id"] for t in current[1]], enqueue=enqueue
        ):
            self._commit(self.state)

    def queue_view(self, scope, *, extended=False, interactions=False):
        self._scope(scope)
        current = {}
        rows = []
        for row in self.queue.entries:
            if row.scope not in current:
                result = self._queue_catalogue(row.scope)
                current[row.scope] = (
                    (result[0], {t["id"]: t for t in result[1]}) if result else None
                )
            result = current[row.scope]
            if result and row.track_id in result[1]:
                rows.append(
                    {
                        "id": row.id,
                        "publisher_id": row.scope.publisher_id,
                        "generation": result[0],
                        "track": result[1][row.track_id],
                    }
                )
        result = {
            "current_id": self.state.queue_entry
            if any(row["id"] == self.state.queue_entry for row in rows)
            else None,
            "entries": rows,
        }
        if extended:
            result["owner_id"] = self.state.queue_owner if self.state.queue_entry else None
            result["next_id"] = (
                self.state.queue_next
                if any(row["id"] == self.state.queue_next for row in rows)
                else None
            )
        if interactions:
            result["interactions"] = self.queue.interactions(
                scope, [row["id"] for row in rows], self.clock(), self.wall()
            )
        return result

    def _queue_candidate(self, s, row, desired=None):
        current = self._queue_catalogue(row.scope)
        require(current is not None, 409, "SOURCE_UNAVAILABLE")
        collection = self._resolve(row.scope, row.scope.publisher_id, current[0], None)
        cursor = next(
            (i for i, entry in enumerate(collection.entries) if entry[0] == row.track_id), None
        )
        require(cursor is not None, 409, "SOURCE_UNAVAILABLE")
        value = replace(
            s,
            personal=collection,
            radio=None,
            cursor=cursor,
            order=tuple(range(len(collection.entries))),
            queue_entry=row.id,
            queue_next=None,
        )
        return self._restart(value, desired or s.desired, 0)

    def _queue_sequence(self, s):
        rows = [
            row
            for row in self.queue.entries
            if s.queue_owner is None or row.scope.publisher_id == s.queue_owner
        ]
        if not s.shuffle:
            return list(rows)
        by_id = {row.id: row for row in rows}
        ordered = [by_id.pop(identifier) for identifier in s.queue_order if identifier in by_id]
        return ordered + list(by_id.values())

    def _shuffle_queue(self, selected, owner=None):
        ids = [
            row.id
            for row in self.queue.entries
            if row.id != selected and (owner is None or row.scope.publisher_id == owner)
        ]
        seed = uuid4().hex
        ids.sort(key=lambda identifier: sha256(f"{seed}:{identifier}".encode()).digest())
        return (selected, *ids) if selected is not None else tuple(ids)

    def _queue_advance(self, s, direction, *, ended=False, failure=False, lost_scope=None):
        if direction > 0 and s.queue_next is not None:
            target = self.queue.find(s.queue_next)
            s = replace(s, queue_next=None)
            if target is not None and target.id != s.queue_entry and target.scope != lost_scope:
                try:
                    owner = s.queue_owner
                    if owner is not None and target.scope.publisher_id != owner:
                        owner = None
                    candidate = self._queue_candidate(replace(s, queue_owner=owner), target)
                    return replace(
                        candidate,
                        queue_order=self._shuffle_queue(target.id, owner) if s.shuffle else (),
                    )
                except PlaybackError:
                    pass
        rows = self._queue_sequence(s)
        index = next((i for i, row in enumerate(rows) if row.id == s.queue_entry), None)
        if index is None:
            return self._radio_fallback(s)
        if ended and s.repeat == "one" and not failure:
            try:
                return self._queue_candidate(s, rows[index])
            except PlaybackError:
                pass
        indices = list(range(index + direction, len(rows) if direction > 0 else -1, direction))
        if s.repeat == "all":
            indices += (
                list(range(0, index + 1))
                if direction > 0
                else list(range(len(rows) - 1, index - 1, -1))
            )
        elif direction < 0 and not indices and not failure:
            indices = [index]
        for i in indices:
            if (failure and rows[i].id == s.queue_entry) or rows[i].scope == lost_scope:
                continue
            try:
                return self._queue_candidate(s, rows[i])
            except PlaybackError:
                continue
        return self._radio_fallback(s)

    def _queue_command(self, scope, action, payload):
        s = self.state
        if action == "queue_add":
            self._scope(scope, True)
            current = self._queue_catalogue(scope)
            require(
                current is not None and any(t["id"] == payload["track_id"] for t in current[1]),
                409,
                "SOURCE_UNAVAILABLE",
            )
            require(
                not any(
                    row.scope == scope and row.track_id == payload["track_id"]
                    for row in self.queue.entries
                ),
                409,
                "MUSIC_QUEUE_DUPLICATE",
            )
            require(self.queue.add(scope, payload["track_id"]), 409, "MUSIC_QUEUE_LIMIT")
            return s
        if action == "queue_restore":
            item = self.queue.removed.get(payload["id"])
            require(
                item is not None and item.actor == scope and self.clock() < item.deadline,
                409,
                "MUSIC_UNDO_EXPIRED",
            )
            current = self._queue_catalogue(item.row.scope)
            require(
                current is not None and any(t["id"] == item.row.track_id for t in current[1]),
                409,
                "SOURCE_UNAVAILABLE",
            )
            require(item.row.scope == scope or self.moderator(scope), 403, "ACCESS_DENIED")
            require(self.queue.restore(payload["id"], scope, self.clock()), 409, "MUSIC_CONFLICT")
            return s
        row = self.queue.find(payload["id"])
        require(
            row is not None and self._queue_catalogue(row.scope) is not None,
            409,
            "SOURCE_UNAVAILABLE",
        )
        if action in ("queue_star", "queue_unstar"):
            current = self._queue_catalogue(row.scope)
            require(
                current is not None and any(t["id"] == row.track_id for t in current[1]),
                409,
                "SOURCE_UNAVAILABLE",
            )
            require(self.queue.star(row, scope, action == "queue_star"), 409, "MUSIC_QUEUE_LIMIT")
            return s
        if action in ("queue_select", "queue_select_owner"):
            owner = row.scope.publisher_id if action == "queue_select_owner" else None
            candidate = self._queue_candidate(replace(s, queue_owner=owner), row, "playing")
            return replace(
                candidate, queue_order=self._shuffle_queue(row.id, owner) if s.shuffle else ()
            )
        if action == "queue_play_next":
            require(s.queue_entry is not None and row.id != s.queue_entry, 409, "MUSIC_CONFLICT")
            return replace(s, queue_next=row.id)
        if action == "queue_move":
            before = self.queue.find(payload["before"]) if payload["before"] is not None else None
            require(
                payload["before"] is None or before is not None and before != row,
                409,
                "MUSIC_CONFLICT",
            )
            self.queue.move(row, before)
            return s
        require(row.scope == scope or self.moderator(scope), 403, "ACCESS_DENIED")
        value = self._queue_advance(s, 1, failure=True) if s.queue_entry == row.id else s
        self.queue.remember_removal(row, scope, self.clock())
        if value.queue_next == row.id:
            value = replace(value, queue_next=None)
        return value

    def _resolve(self, viewer, publisher, generation, playlist_id):
        try:
            result = self.catalogue.resolve(viewer, publisher, generation, playlist_id)
        except CatalogueError as error:
            raise PlaybackError(error.status, error.code) from error
        require(
            result.scope.location == self.location and bool(result.entries),
            409,
            "SOURCE_UNAVAILABLE",
        )
        return result

    def _current(self, state):
        collection = state.personal
        return collection is not None and self.catalogue.is_current(
            collection.scope, collection.generation
        )

    def adopt_extension(self, scope, predecessor, generation, epoch):
        """Keep the exact ready source alive after a verified additive commit.

        The adapter must obtain predecessor from extension_predecessor before
        committing under the same Hub lock. Never use this for recovery or
        arbitrary catalogue replacement. Commands/events keep their existing
        revision and generation fences.
        """
        s = self.state
        old = s.personal
        if (
            old is None
            or predecessor is None
            or old.scope != scope
            or old.generation != predecessor
            or generation == predecessor
            or s.epoch != epoch
            or s.desired != "playing"
            or s.readiness != "ready"
            or s.recovery
            or s.deadline is not None
            or not self.authorize(scope, True)
        ):
            return False
        try:
            collection = self._resolve(scope, scope.publisher_id, generation, old.playlist_id)
        except PlaybackError:
            return False
        if collection.scope != scope or collection.entries[: len(old.entries)] != old.entries:
            return False
        # Keep every previously selected position, including duplicate entries.
        # In shuffle mode the existing randomized sequence remains unchanged;
        # newly appended entries are visited after that sequence.
        order = s.order + tuple(range(len(old.entries), len(collection.entries)))
        self._commit(replace(s, personal=collection, order=order))
        return True

    def maintain(self):
        """Run on the existing bounded maintenance and before every projection.

        Adapter must deliver known transient loss before cleanup/projection; an
        unknown stale source is fail-closed, never granted speculative recovery.
        """
        s = self.state
        expired = s.deadline is not None and self.clock() >= s.deadline
        invalid = s.personal is not None and s.readiness != "recovering" and not self._current(s)
        unavailable_radio = s.radio is not None and self._radio(s.radio) is None
        if expired or invalid or unavailable_radio:
            reason = "deadline" if expired else "stale_source" if invalid else "radio_unavailable"
            self._commit(self._fallback(s), fallback_reason=reason)
        preserve = self.state.queue_entry if self.state.readiness == "recovering" else None
        changed = self.queue.prune(self.catalogue.queue_scope_current, preserve)
        changed = self.queue.prune_interactions(self.authorize, self.clock()) or changed
        if changed and not (expired or invalid or unavailable_radio):
            self._commit(self.state)
        return expired or invalid or unavailable_radio or changed

    def view(self, scope):
        self._scope(scope)
        self.maintain()
        s = self.state
        now = self.wall()
        if s.personal is not None:
            p = s.personal
            source = {
                "kind": "personal",
                "publisher_id": p.scope.publisher_id,
                "generation": p.generation,
                "playlist_id": p.playlist_id,
                "track_id": p.entries[s.cursor][0],
                "entry_index": s.cursor,
            }
        elif s.radio is not None:
            source = {"kind": "radio", "source_id": s.radio}
        else:
            source = {"kind": "none"}
        return {
            "revision": s.revision,
            "playback_epoch": s.epoch,
            "source": source,
            "desired": s.desired,
            "readiness": s.readiness,
            "position_ms": self._position(s),
            "server_now_ms": now,
            "deadline_ms": None
            if s.deadline is None
            else now + max(0, int((s.deadline - self.clock()) * 1000)),
            "recovering": s.recovery,
            "shuffle": s.shuffle,
            "repeat": s.repeat,
            "can_control": scope.publisher_id not in self.denied,
        }

    def preview(self, scope):
        """Read-only bounded projection of the real automatic advancement order."""
        self._scope(scope)
        s = self.state
        collection = s.personal
        if collection is None or s.readiness == "recovering" or not self._current(s):
            return None
        index = s.order.index(s.cursor)
        if s.queue_entry is not None and s.repeat != "one":
            upcoming = ()
        elif s.repeat == "one":
            upcoming = (s.cursor,)
        elif s.repeat == "all":
            count = len(s.order)
            upcoming = tuple(s.order[(index + i) % count] for i in range(1, min(5, count) + 1))
        else:
            upcoming = s.order[index + 1 : index + 6]
        positions = (s.cursor, *upcoming)
        ids = [collection.entries[i][0] for i in positions]
        try:
            tracks = self.catalogue.preview_tracks(scope, collection, ids)
        except CatalogueError as error:
            raise PlaybackError(error.status, error.code) from error
        rows = [
            {"index": i, "track": tracks[identifier]}
            for i, identifier in zip(positions, ids, strict=True)
        ]
        return {"current": rows[0], "next": rows[1:]}

    @staticmethod
    def _order(collection, cursor, shuffle, seed):
        indices = tuple(range(len(collection.entries)))
        if not shuffle:
            return indices
        rest = sorted(
            (i for i in indices if i != cursor),
            key=lambda i: sha256(f"{seed}:{i}".encode()).digest(),
        )
        return (cursor, *rest)

    def _select(self, scope, source):
        s = replace(self.state, queue_entry=None, queue_order=(), queue_owner=None, queue_next=None)
        require(type(source) is dict)
        if source.get("kind") == "radio":
            require(set(source) == {"kind", "source_id"})
            identifier = source["source_id"]
            require(isinstance(identifier, str) and 0 < len(identifier) <= 48)
            radio = self._radio(identifier)
            require(radio is not None, 409, "SOURCE_UNAVAILABLE")
            last = identifier if radio["mode"] == "live_radio" else s.last_radio
            candidate = replace(
                s, radio=identifier, personal=None, cursor=0, order=(), last_radio=last
            )
        else:
            require(
                source.get("kind") == "personal"
                and set(source) == {"kind", "publisher_id", "generation", "playlist_id", "track_id"}
            )
            require(
                opaque(source["publisher_id"])
                and opaque(source["generation"])
                and (source["playlist_id"] is None or opaque(source["playlist_id"]))
                and opaque(source["track_id"])
            )
            collection = self._resolve(
                scope, source["publisher_id"], source["generation"], source["playlist_id"]
            )
            cursor = next(
                (i for i, v in enumerate(collection.entries) if v[0] == source["track_id"]), None
            )
            require(cursor is not None, 404, "SOURCE_UNAVAILABLE")
            order = self._order(collection, cursor, s.shuffle, uuid4().hex)
            candidate = replace(s, personal=collection, radio=None, cursor=cursor, order=order)
        return self._restart(candidate, s.desired, 0)

    def _advance(self, s, direction, *, ended=False):
        if s.queue_entry is not None:
            return self._queue_advance(s, direction, ended=ended)
        require(s.personal is not None and self._current(s), 409, "SOURCE_UNAVAILABLE")
        index = s.order.index(s.cursor)
        target = index if ended and s.repeat == "one" else index + direction
        if target >= len(s.order):
            if s.repeat == "all":
                target = 0
            else:
                return self._restart(s, "stopped", 0)
        elif target < 0:
            target = len(s.order) - 1 if s.repeat == "all" else 0
        return self._restart(replace(s, cursor=s.order[target]), s.desired, 0)

    def command(self, scope, request_id, revision, action, payload):
        self._scope(scope)
        require(type(payload) is dict and isinstance(action, str))
        require(
            action in ("queue_star", "queue_unstar") or scope.publisher_id not in self.denied,
            403,
            "ACCESS_DENIED",
        )
        expected = {
            "select": {"source"},
            "queue_select": {"id"},
            "queue_select_owner": {"id"},
            "queue_play_next": {"id"},
            "radio_play": {"source_id"},
            "queue_remove": {"id"},
            "queue_move": {"id", "before"},
            "queue_add": {"track_id"},
            "queue_star": {"id"},
            "queue_unstar": {"id"},
            "queue_restore": {"id"},
            "seek": {"position_ms"},
            "shuffle": {"enabled"},
            "repeat": {"mode"},
            "play": set(),
            "pause": set(),
            "stop": set(),
            "next": set(),
            "previous": set(),
        }
        require(action in expected and set(payload) == expected[action])
        # Strictly validate bounded payload before hashing or recording it.
        if action == "select":
            source = payload["source"]
            require(
                type(source) is dict
                and len(source) <= 5
                and all(
                    isinstance(k, str)
                    and k.isascii()
                    and len(k) <= 32
                    and (v is None or isinstance(v, str) and v.isascii() and len(v) <= 48)
                    for k, v in source.items()
                )
            )
        elif action.startswith("queue_"):
            require(all(opaque(v) or k == "before" and v is None for k, v in payload.items()))
        elif action == "radio_play":
            identifier = payload["source_id"]
            require(
                isinstance(identifier, str) and identifier.isascii() and 0 < len(identifier) <= 48
            )
        elif action == "seek":
            require(strict_position(payload["position_ms"]))
        elif action == "shuffle":
            require(type(payload["enabled"]) is bool)
        elif action == "repeat":
            require(payload["mode"] in ("off", "one", "all"))
        self.maintain()
        receipt = self._receipt(scope, request_id, revision, action, payload)
        if receipt[2] is not None:
            return receipt[2]
        s = self.state
        fallback_reason = None
        if action.startswith("queue_"):
            value = self._queue_command(scope, action, payload)
        elif action == "select":
            value = self._select(scope, payload["source"])
        elif action == "radio_play":
            selected = self._select(scope, {"kind": "radio", "source_id": payload["source_id"]})
            value = self._restart(selected, "playing", 0)
        elif action == "play":
            require(
                s.personal is not None or self._radio(s.radio) is not None,
                409,
                "SOURCE_UNAVAILABLE",
            )
            value = s if s.desired == "playing" else self._restart(s, "playing", s.position_ms)
        elif action in ("pause", "stop"):
            desired = "paused" if action == "pause" else "stopped"
            value = self._restart(s, desired, self._position(s) if desired == "paused" else 0)
            if s.personal is not None and not self._current(s):
                value = self._fallback(value)
                fallback_reason = "inactive"
        elif action == "seek":
            pos = payload["position_ms"]
            duration = self._duration(s)
            require(
                s.readiness != "recovering"
                and (s.personal is not None or duration)
                and (duration is None or pos < duration),
                409,
                "INVALID_SEEK",
            )
            value = self._restart(s, s.desired, pos)
        elif action in ("next", "previous"):
            value = self._advance(s, 1 if action == "next" else -1)
        elif action == "shuffle":
            enabled = payload["enabled"]
            order = s.order
            if s.personal is not None and enabled != s.shuffle:
                order = self._order(s.personal, s.cursor, enabled, uuid4().hex)
            queue_order = (
                self._shuffle_queue(s.queue_entry, s.queue_owner)
                if enabled and enabled != s.shuffle
                else s.queue_order
                if enabled
                else ()
            )
            value = replace(s, shuffle=enabled, order=order, queue_order=queue_order)
        else:
            value = replace(s, repeat=payload["mode"])
        if action == "stop":
            value = replace(value, stopped_by=scope.publisher_id)
        return self._record(scope, receipt, value, fallback_reason=fallback_reason)

    def event(self, scope, request_id, revision, epoch, generation, action):
        self._scope(scope, True)
        require(opaque(epoch) and opaque(generation) and action in ("ready", "failed", "ended"))
        self.maintain()
        receipt = self._receipt(
            scope,
            request_id,
            revision,
            "event:" + action,
            {"epoch": epoch, "generation": generation},
        )
        if receipt[2] is not None:
            return receipt[2]
        s = self.state
        require(
            s.personal is not None
            and s.personal.scope == scope
            and s.personal.generation == generation
            and s.epoch == epoch
            and s.desired == "playing"
            and s.readiness in ("preparing", "ready"),
            409,
            "MUSIC_EVENT_STALE",
        )
        if action == "ready":
            require(s.readiness == "preparing", 409, "MUSIC_EVENT_STALE")
            value = replace(
                s, readiness="ready", anchor=self.clock(), deadline=None, recovery=False
            )
        elif action == "ended":
            require(s.readiness == "ready", 409, "MUSIC_EVENT_STALE")
            value = self._advance(s, 1, ended=True)
        else:
            value = self._fallback(s)
        return self._record(
            scope,
            receipt,
            value,
            fallback_reason="publisher_failed" if action == "failed" else None,
        )

    def loss(self, scope, generation, *, transient, explicit_departure=False):
        """Trusted lifecycle notification for the exact selected publication."""
        s = self.state
        if s.personal is None or s.personal.scope != scope or s.personal.generation != generation:
            return False
        if explicit_departure and not transient:
            # A deliberate endpoint exit is not a natural end or decoder failure.
            # Keep the remaining queue available, but never auto-select its next owner.
            self._commit(self._radio_fallback(s), fallback_reason="explicit_loss")
        elif s.deadline is not None and self.clock() >= s.deadline:
            self._commit(self._fallback(s, lost_scope=scope), fallback_reason="deadline")
        elif transient and s.desired == "playing":
            if s.readiness == "recovering":
                return False
            deadline = s.deadline if s.recovery else self.clock() + RECOVERY_SECONDS
            self._commit(
                replace(
                    s,
                    readiness="recovering",
                    epoch=uuid4().hex,
                    position_ms=self._position(s),
                    deadline=deadline,
                    recovery=True,
                )
            )
        else:
            self._commit(self._fallback(s, lost_scope=scope), fallback_reason="explicit_loss")
        return True

    def restore(self, scope, generation, epoch):
        """Trusted republish/rejoin adapter; no automatic stale resurrection."""
        self._scope(scope, True)
        self.maintain()
        s = self.state
        old = s.personal
        require(
            s.readiness == "recovering"
            and old is not None
            and s.epoch == epoch
            and scope.publisher_id == old.scope.publisher_id
            and generation != old.generation,
            409,
            "MUSIC_EVENT_STALE",
        )
        collection = self._resolve(scope, scope.publisher_id, generation, old.playlist_id)
        require(
            collection.scope == scope and collection.entries == old.entries,
            409,
            "SOURCE_UNAVAILABLE",
        )
        if s.queue_entry is not None:
            self.queue.rebind(s.queue_entry, scope)
        value = self._restart(
            replace(s, personal=collection),
            "playing",
            s.position_ms,
            deadline=s.deadline,
            recovery=True,
        )
        return self._commit(value)

    def moderate(self, scope, target, denied, request_id, revision):
        self._scope(scope)
        require(self.moderator(scope), 403, "ACCESS_DENIED")
        self._scope(target)
        require(type(denied) is bool)
        self.maintain()
        receipt = self._receipt(
            scope,
            request_id,
            revision,
            "moderate",
            {"target": target.publisher_id, "denied": denied},
        )
        if receipt[2] is not None:
            return receipt[2]
        if denied:
            require(
                target.publisher_id in self.denied or len(self.denied) < MAX_DENIALS,
                409,
                "MUSIC_CONTROL_LIMIT",
            )
            self.denied.add(target.publisher_id)
        else:
            self.denied.discard(target.publisher_id)
        return self._record(scope, receipt, self.state)
