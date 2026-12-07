"""Durable monotone retirement, using the common Activity SDK lock lifecycle.

Only the serialized runtime owner calls this port. No public command, no new
controller identity, no durable physics and no provider calls on steady ticks.
"""

from ...rooms.service import require
from .. import persistence as p
from .host_lifecycle import _current, _module


def persist_retirement(host, fence, humans, bindings, retired, *, allow_terminal=False):
    """Commit a full monotone set of human indices; exact retry is read-only.

    Bindings are the trusted historical RAM bindings. Shared retire_seats owns
    lock release and generation changes, including the organizer exception.
    The result is False only if the exact fence has already been finalized;
    the existing terminal verification path then owns resolution.
    """

    def execute(unit):
        record, index = _current(host, unit, fence)
        marker = record.get("realtime_marker")
        require(
            isinstance(marker, dict) and all(marker.get(k) == v for k, v in fence.marker().items()),
            409,
            "STALE_FENCE",
        )
        if marker.get("terminal") is not None:
            require(allow_terminal, 409, "STALE_FENCE")
            return False
        require(
            marker == {**fence.marker(), "terminal": None}
            and record["lifecycle"] == "running"
            and record.get("state_revision") is None
            and index["active"] == fence.activity_id
            and fence.activity_id in index["unfinished"],
            409,
            "STALE_FENCE",
        )
        module = _module(host, record)
        require(
            getattr(module, "supports_seat_retirement", False) is True,
            409,
            "NOT_SUPPORTED",
        )
        seats = record["seats"]
        by_index = {binding.seat: binding for binding in bindings}
        require(
            tuple(seat["uid"] for seat in seats) == humans
            and len(by_index) == len(bindings) == len(seats)
            and set(by_index) == set(range(len(seats)))
            and isinstance(retired, frozenset)
            and all(type(i) is int and i in by_index for i in retired),
            409,
            "CONTROLLER_STALE",
        )
        previous = set(record.get("retired_seats", []))
        target = {seats[i]["seat_id"] for i in retired}
        require(previous <= target, 409, "CONTROLLER_STALE")
        for i, seat in enumerate(seats):
            if seat["seat_id"] in previous and seat["uid"] != record["organizer"]:
                # The shared SDK already released this lock. A different game
                # can now own it; never read/delete it as part of a retry.
                continue
            binding = by_index[i]
            require(
                seat["connection"] == binding.connection
                and seat["generation"] == binding.generation,
                409,
                "CONTROLLER_STALE",
            )
            p.check_lock(unit, record, seat)
        if previous == target:
            return True
        p.retire_seats(unit, record, tuple(sorted(target)))
        record["revision"] += 1
        p.save_activity(unit, record)
        return True

    return host.store.run(execute)
