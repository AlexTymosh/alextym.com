"""Bounded, location-owned references to live catalogue entries.

No paths, file bytes, metadata copies, storage reads, or timers. Call under Hub.lock.
"""

from dataclasses import dataclass
from uuid import uuid4

MAX_QUEUE = 200
MAX_VOTERS = 64
UNDO_SECONDS = 10.0


@dataclass(frozen=True, slots=True)
class QueueEntry:
    id: str
    scope: object
    track_id: str


@dataclass(frozen=True, slots=True)
class RemovedRow:
    row: QueueEntry
    actor: object
    deadline: float
    before: str | None
    after: str | None


class MusicQueue:
    def __init__(self):
        self.entries: list[QueueEntry] = []
        self.seen: dict[object, set[str]] = {}
        self.stars: dict[str, set[object]] = {}
        self.removed: dict[str, RemovedRow] = {}

    def find(self, identifier):
        return next((row for row in self.entries if row.id == identifier), None)

    def sync(self, scope, track_ids, *, enqueue=True):
        """Append newly published tracks; a catalogue refresh never undoes removal."""
        before = tuple(self.entries)
        ids = set(track_ids)
        self.entries = [row for row in self.entries if row.scope != scope or row.track_id in ids]
        seen = self.seen.setdefault(scope, set())
        seen.intersection_update(ids)
        seen.update(row.track_id for row in self.entries if row.scope == scope)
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

    def prune_interactions(self, authorize, now):
        self.removed = {
            key: value
            for key, value in self.removed.items()
            if now < value.deadline
            and authorize(value.actor, False)
            and authorize(value.row.scope, True)
            and not any(
                (row.scope, row.track_id) == (value.row.scope, value.row.track_id)
                for row in self.entries
            )
        }
        present = {row.id for row in self.entries}
        retained = present | set(self.removed)
        before = {key: frozenset(value) for key, value in self.stars.items() if key in present}
        self.stars = {
            key: {actor for actor in voters if authorize(actor, False)}
            for key, voters in self.stars.items()
            if key in retained
        }
        self.stars = {key: voters for key, voters in self.stars.items() if voters}
        after = {key: frozenset(value) for key, value in self.stars.items() if key in present}
        return before != after

    def star(self, row, actor, enabled):
        voters = self.stars.setdefault(row.id, set())
        voters.difference_update(
            {previous for previous in voters if previous.publisher_id == actor.publisher_id}
        )
        if enabled:
            if len(voters) >= MAX_VOTERS and actor not in voters:
                return False
            voters.add(actor)
        else:
            voters.discard(actor)
        if not voters:
            self.stars.pop(row.id, None)
        return True

    def remember_removal(self, row, actor, now):
        index = self.entries.index(row)
        self.removed[row.id] = RemovedRow(
            row,
            actor,
            now + UNDO_SECONDS,
            self.entries[index + 1].id if index + 1 < len(self.entries) else None,
            self.entries[index - 1].id if index else None,
        )
        while len(self.removed) > MAX_QUEUE:
            self.removed.pop(next(iter(self.removed)))
        self.remove(row)

    def restore(self, identifier, actor, now):
        item = self.removed.get(identifier)
        if item is None or item.actor != actor or now >= item.deadline:
            return False
        row = item.row
        if len(self.entries) >= MAX_QUEUE or any(
            current.id == row.id or (current.scope, current.track_id) == (row.scope, row.track_id)
            for current in self.entries
        ):
            return False
        before = self.find(item.before)
        after = self.find(item.after)
        index = (
            self.entries.index(before)
            if before
            else self.entries.index(after) + 1
            if after
            else len(self.entries)
        )
        self.entries.insert(index, row)
        self.seen.setdefault(row.scope, set()).add(row.track_id)
        del self.removed[identifier]
        return True

    def interactions(self, actor, row_ids, now, wall):
        rows = set(row_ids)
        counts = {key: len(voters) for key, voters in self.stars.items() if key in rows}
        mine = [
            key
            for key, voters in self.stars.items()
            if key in rows and any(voter.publisher_id == actor.publisher_id for voter in voters)
        ]
        undo = [
            {"id": key, "expires_ms": wall + max(0, int((value.deadline - now) * 1000))}
            for key, value in self.removed.items()
            if value.actor == actor and now < value.deadline
        ]
        return {"counts": counts, "mine": mine, "undo": undo[-10:]}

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
