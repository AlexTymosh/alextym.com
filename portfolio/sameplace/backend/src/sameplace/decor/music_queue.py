"""Bounded, location-owned references to live catalogue entries.

No paths, file bytes, metadata copies, storage reads, or timers. Call under Hub.lock.
"""

from dataclasses import dataclass
from uuid import uuid4

MAX_QUEUE = 200


@dataclass(frozen=True, slots=True)
class QueueEntry:
    id: str
    scope: object
    track_id: str


class MusicQueue:
    def __init__(self):
        self.entries: list[QueueEntry] = []
        self.seen: dict[object, set[str]] = {}

    def find(self, identifier):
        return next((row for row in self.entries if row.id == identifier), None)

    def sync(self, scope, track_ids, *, enqueue=True):
        """Append newly published tracks; a catalogue refresh never undoes removal."""
        before = tuple(self.entries)
        ids = set(track_ids)
        self.entries = [row for row in self.entries if row.scope != scope or row.track_id in ids]
        seen = self.seen.setdefault(scope, set())
        seen.intersection_update(ids)
        for track_id in track_ids if enqueue else ():
            if track_id not in seen and len(self.entries) < MAX_QUEUE:
                self.entries.append(QueueEntry(uuid4().hex, scope, track_id))
                seen.add(track_id)
        return before != tuple(self.entries)

    def prune(self, current, preserve=None):
        before = tuple(self.entries)
        live = {scope for scope in self.seen if current(scope)}
        self.entries = [row for row in self.entries if row.scope in live or row.id == preserve]
        self.seen = {scope: ids for scope, ids in self.seen.items() if scope in live}
        return before != tuple(self.entries)

    def move(self, row, before):
        self.entries.remove(row)
        index = self.entries.index(before) if before is not None else len(self.entries)
        self.entries.insert(index, row)

    def remove(self, row):
        self.entries.remove(row)

    def add(self, scope, track_id):
        if len(self.entries) >= MAX_QUEUE or any(
            row.scope == scope and row.track_id == track_id for row in self.entries
        ):
            return False
        self.entries.append(QueueEntry(uuid4().hex, scope, track_id))
        self.seen.setdefault(scope, set()).add(track_id)
        return True

    def rebind(self, identifier, scope):
        row = self.find(identifier)
        if row is None:
            return
        self.entries = [
            QueueEntry(row.id, scope, row.track_id) if item == row else item
            for item in self.entries
            if item == row or (item.scope, item.track_id) != (scope, row.track_id)
        ]
        self.seen.setdefault(scope, set()).add(row.track_id)
