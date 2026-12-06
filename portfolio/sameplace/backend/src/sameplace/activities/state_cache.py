"""Revision-addressed immutable state, used only after fresh durable metadata checks.

A transaction may retry. A session is local to one attempt and publication happens
only after the enclosing Store.run succeeds. Never cache authorization or commands.
"""

from collections import OrderedDict
from threading import Lock

from ..rooms.service import require
from ..rooms.storage_metrics import storage_metrics
from . import persistence as p


class ProjectionStateCache:
    def __init__(self, process_id, max_entries=32, max_bytes=8 * 1024 * 1024):
        if max_entries < 1 or max_bytes < 1:
            raise ValueError("Invalid cache bounds")
        self.process_id = process_id
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self._lock = Lock()
        self._entries = OrderedDict()
        self._bytes = 0

    def key(self, record):
        return (
            self.process_id,
            record["room_id"],
            record["id"],
            record["state_revision"],
            p.canonical(record["module"]),
        )

    def lookup(self, key):
        # Do not mutate global cache during a potentially retried transaction.
        with self._lock:
            return self._entries.get(key)

    def session(self):
        return StateReadSession(self)

    def publish(self, staged):
        with self._lock:
            for key, value in staged.items():
                size = len(value.encode("utf-8"))
                if size > self.max_bytes:
                    continue
                scope = key[:3] + key[4:]
                related = [other for other in self._entries if other[:3] + other[4:] == scope]
                if any(other[3] > key[3] for other in related):
                    # A late transaction cannot replace a more recent state revision.
                    continue
                for other in related:
                    if other[3] < key[3]:
                        self._bytes -= len(self._entries.pop(other).encode("utf-8"))
                old = self._entries.get(key)
                if old is not None:
                    # Equal revisions are immutable. A conflict must not replace them.
                    if old != value:
                        self._bytes -= len(self._entries.pop(key).encode("utf-8"))
                    continue
                self._entries[key] = value
                self._bytes += size
                while len(self._entries) > self.max_entries or self._bytes > self.max_bytes:
                    _, removed = self._entries.popitem(last=False)
                    self._bytes -= len(removed.encode("utf-8"))

    def retire(self, room_id, activity_id):
        with self._lock:
            for key in list(self._entries):
                if key[1:3] == (room_id, activity_id):
                    self._bytes -= len(self._entries.pop(key).encode("utf-8"))

    def clear(self):
        with self._lock:
            self._entries.clear()
            self._bytes = 0

    def size(self):
        with self._lock:
            return len(self._entries), self._bytes


class StateReadSession:
    def __init__(self, cache):
        self.cache = cache
        self.staged = {}

    def read(self, unit, record, module):
        key = self.cache.key(record)
        encoded = self.staged.get(key)
        if encoded is None:
            encoded = self.cache.lookup(key)
        if encoded is None:
            storage_metrics.add("game_projection", "state_cache_misses")
            saved = unit.get("activity_state_" + record["id"])
            require(
                saved and saved["revision"] == record["state_revision"],
                409,
                "ACTIVITY_STATE_UNAVAILABLE",
            )
            encoded = saved["state_json"]
        else:
            storage_metrics.add("game_projection", "state_cache_hits")
        # Decode independently per actor. Never share mutable engine objects.
        state = p.decode_state_json(encoded, record, module)
        self.staged[key] = encoded
        return state
