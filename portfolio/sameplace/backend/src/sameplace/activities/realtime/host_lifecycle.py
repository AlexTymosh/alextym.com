"""Internal durable realtime port using ActivityHost's existing records and locks.

Not registered in the HTTP/WS composition. The future serialized owner must
supply fresh server-captured authorization and bind its prepared RAM state to
StartPlan. Never construct a plan, proof or fence from an untrusted frame.
"""

from dataclasses import dataclass
import json
from typing import Callable

from ...contracts.activity_runtime import ModuleRef
from ...rooms import child_rooms
from ...rooms.service import require
from .. import persistence as p
from .lifecycle import (
    Fence,
    Terminal,
    encode_result,
    mark_started,
    mark_terminal,
    recover_interrupted,
)


def _signature(record):
    return p.digest(
        p.canonical(
            {
                name: record.get(name)
                for name in (
                    "id",
                    "room_id",
                    "meeting_id",
                    "process_id",
                    "module",
                    "config_json",
                    "seats",
                    "game_master",
                    "organizer",
                    "spectator_mode",
                    "eligibility",
                )
            }
        )
    )


@dataclass(frozen=True)
class StartPlan:
    """Immutable fingerprint of the authorized ready record used to prepare RAM."""

    scope_id: str
    revision: int
    signature: str
    eligibility: str = "human_only"

    @classmethod
    def from_record(cls, record, scope_id):
        require(record.get("lifecycle") == "ready", 409, "PLAYERS_NOT_READY")
        require(isinstance(scope_id, str) and 0 < len(scope_id) <= 128, 409, "RETRY_REALTIME")
        return cls(scope_id, record["revision"], _signature(record), record["eligibility"])


def _epoch(host, unit):
    # This port never opts out of the production process fence, even when a
    # synthetic ActivityHost has enforce_epoch=False for tabletop tests.
    require(
        unit.get(p.RUNTIME_GENERATION_KEY) == {"process_id": host.process_id},
        409,
        "ACTIVITY_RUNTIME_FENCED",
    )


def _current(host, unit, fence):
    _epoch(host, unit)
    require(fence.process_id == host.process_id, 409, "ACTIVITY_RUNTIME_FENCED")
    record = p.activity(unit, fence.room_id, fence.activity_id)
    index = p.index(unit, fence.room_id)
    return record, index


def _module(host, record):
    module = host.registry.resolve_saved(ModuleRef.model_validate(record["module"]))
    manifest = module.manifest()
    # Explicitly opt in, not merely because the manifest enum says realtime.
    # Ranking remains deferred: the current host writes global ranking rows.
    require(
        manifest.kind == "realtime"
        and getattr(module, "supports_realtime_lifecycle", False) is True
        and not manifest.capabilities.rankings,
        409,
        "NOT_SUPPORTED",
    )
    return module


def _finish_slot(host, unit, record, index, terminal, now, *, increment_revision=True):
    require(record["lifecycle"] == "running", 409, "INVALID_ACTIVITY_PHASE")
    require(record.get("state_revision") is None, 409, "INVALID_ACTIVITY_PHASE")
    key = "activity_result_" + record["id"]
    require(unit.get(key) is None, 409, "RESULT_ALREADY_EXISTS")
    if increment_revision:
        record["revision"] += 1
    if terminal.phase == "completed":
        module = _module(host, record)
        result = json.loads(terminal.result_json)
        if callable(getattr(module, "realtime_category", None)):
            require(result.get("category") == record["eligibility"], 409, "TERMINAL_CONFLICT")
        host._complete(unit, record, index, result, now, module)
    else:
        host._finish_slot(unit, record, index, True)
        record.update(
            lifecycle="abandoned",
            result_available=False,
            pending_result=None,
            deadline_ms=None,
            remaining_ms=None,
            vote=None,
            transfer=None,
            review=[],
            previous_phase=None,
            pause_reason="realtime_interrupted",
        )


def interrupt_marked(host, unit, record, index, now):
    """Existing host transaction, with revision already incremented by caller."""
    marker = record["realtime_marker"]
    require(isinstance(marker, dict), 409, "STALE_FENCE")
    fence = Fence(
        **{
            name: marker.get(name)
            for name in (
                "activity_id",
                "room_id",
                "meeting_id",
                "process_id",
                "epoch",
                "request_id",
            )
        }
    )
    terminal = Terminal("interrupted")
    changed = mark_terminal(
        record,
        index,
        fence,
        terminal,
        lambda: _finish_slot(host, unit, record, index, terminal, now, increment_revision=False),
    )
    _verify_result(unit, record, terminal)
    return changed


def _verify_result(unit, record, terminal):
    """Check the actual durable result on exact terminal replay, not just a marker."""
    saved = unit.get("activity_result_" + record["id"])
    if terminal.phase == "interrupted":
        require(saved is None, 409, "TERMINAL_CONFLICT")
        return
    require(
        isinstance(saved, dict)
        and saved.get("activity_id") == record["id"]
        and saved.get("module") == record["module"]
        and saved.get("revision") == record["revision"]
        and saved.get("eligibility") == record["eligibility"],
        409,
        "TERMINAL_CONFLICT",
    )
    require(
        encode_result(json.loads(saved["result_json"])) == terminal.result_json,
        409,
        "TERMINAL_CONFLICT",
    )


class HostLifecyclePort:
    """DurableLifecycle implementation for one prepared start, internal only.

    `authorize` supplies (actor, slug, fresh MeetingProof) on each begin attempt.
    Terminal calls are trusted runtime operations, not requests by a player.
    This checkpoint deliberately does not wire any production caller.
    """

    def __init__(self, host, fence: Fence, plan: StartPlan, authorize: Callable):
        self.host = host
        self.fence = fence
        self.plan = plan
        self.authorize = authorize

    def _check(self, fence):
        require(fence == self.fence, 409, "STALE_FENCE")

    def begin(self, fence):
        self._check(fence)
        host = self.host
        actor, slug, proof = self.authorize()
        proof.require_activity(actor.uid, fence.activity_id)

        def execute(unit):
            record, index = _current(host, unit, fence)
            room = host.rooms.authorized_room(unit, slug, actor)
            host._present(room, actor, proof)
            require(
                room["id"] == fence.room_id
                and proof.meeting_id == fence.meeting_id
                and proof.scope_id == self.plan.scope_id
                and proof.scope_activity == fence.activity_id
                and proof.scope_members is not None,
                409,
                "RETRY_REALTIME",
            )
            require(host._organizer(room, record, actor.uid), 403, "ACCESS_DENIED")
            module = _module(host, record)
            ref = ModuleRef.model_validate(record["module"])
            host.registry.activate(ref, host._access(unit, room, actor.uid, ref))
            require(record.get("game_master") is None, 409, "NOT_SUPPORTED")
            # The ready record uses the legacy default human_only. A reviewed
            # realtime module may classify its virtual roster at committed start.
            # Normalize only this field for the retry fingerprint; separately
            # verify the actual field for the current phase.
            category = self.plan.eligibility
            classify = getattr(module, "realtime_category", None)
            if callable(classify):
                category = classify(
                    p.JSON_OBJECT.validate_json(record["config_json"], strict=True),
                    tuple(s["seat_id"] for s in record["seats"]),
                )
            require(category in {"human_only", "mixed", "training"}, 409, "INVALID_CONFIG")
            started = record.get("realtime_marker") is not None
            require(
                record["eligibility"] == (category if started else self.plan.eligibility)
                and _signature({**record, "eligibility": self.plan.eligibility})
                == self.plan.signature,
                409,
                "STALE_VERSION",
            )
            child = child_rooms.find(unit, room["id"], self.plan.scope_id)
            uids = {actor.uid, record["organizer"], *(s["uid"] for s in record["seats"])}
            require(
                child
                and child["activity_id"] == record["id"]
                and child_rooms.primary(child) == record["module"]
                and {p.public_id(uid) for uid in uids} <= set(child["grants"]),
                403,
                "ACCESS_DENIED",
            )
            for uid in uids:
                require(host._access(unit, room, uid, ref).allows_new(), 404, "ACTIVITY_NOT_FOUND")
            host._ready(record, proof, room, unit)
            require(
                record["meeting_id"] == fence.meeting_id
                and record["process_id"] == fence.process_id,
                409,
                "STALE_FENCE",
            )
            if record.get("realtime_marker") is not None:
                require(record["revision"] == self.plan.revision + 1, 409, "STALE_VERSION")
                mark_started(record, index, fence)
                for seat in p.controllers(record):
                    p.check_lock(unit, record, seat)
                return
            require(
                record["revision"] == self.plan.revision
                and record["lifecycle"] == "ready"
                and index["active"] == record["id"],
                409,
                "STALE_VERSION",
            )
            # No old lock stealing or tabletop pause. Explicit recovery comes first.
            p.claim(unit, record)
            record["revision"] += 1
            record["lifecycle"] = "running"
            record["eligibility"] = category
            mark_started(record, index, fence)
            p.save_index(unit, room["id"], index)
            p.save_activity(unit, record)

        self.host.store.run(execute)

    def finish(self, fence, terminal):
        self._check(fence)
        host = self.host
        now = host.now()

        def execute(unit):
            record, index = _current(host, unit, fence)
            changed = mark_terminal(
                record,
                index,
                fence,
                terminal,
                lambda: _finish_slot(host, unit, record, index, terminal, now),
            )
            _verify_result(unit, record, terminal)
            if changed:
                p.save_activity(unit, record)

        host.store.run(execute)

    def cancel_start(self, fence):
        self._check(fence)
        host = self.host
        terminal = Terminal("interrupted")
        now = host.now()

        def execute(unit):
            record, index = _current(host, unit, fence)
            if record.get("realtime_marker") is None:
                # A failed start must not abandon a configuring/ready lobby or
                # release locks of another activity. No write on this branch.
                require(record["lifecycle"] in {"ready", "configuring"}, 409, "STALE_FENCE")
                return
            changed = mark_terminal(
                record,
                index,
                fence,
                terminal,
                lambda: _finish_slot(host, unit, record, index, terminal, now),
            )
            _verify_result(unit, record, terminal)
            if changed:
                p.save_activity(unit, record)

        host.store.run(execute)


def recover_old_process(host, fence):
    """Explicit server-only old-epoch recovery; no engine recreation or rank."""
    terminal = Terminal("interrupted")
    now = host.now()

    def execute(unit):
        _epoch(host, unit)
        record = p.activity(unit, fence.room_id, fence.activity_id)
        index = p.index(unit, fence.room_id)
        changed = recover_interrupted(
            record,
            index,
            fence,
            host.process_id,
            lambda: _finish_slot(host, unit, record, index, terminal, now),
        )
        if changed:
            _verify_result(unit, record, terminal)
            p.save_activity(unit, record)
        else:
            # A previous completion must remain verifiable after process replacement.
            saved_terminal = record["realtime_marker"]["terminal"]
            if saved_terminal["phase"] == "completed":
                saved = unit.get("activity_result_" + record["id"])
                require(isinstance(saved, dict), 409, "TERMINAL_CONFLICT")
                actual = Terminal("completed", encode_result(json.loads(saved["result_json"])))
                require(actual.record() == saved_terminal, 409, "TERMINAL_CONFLICT")
                _verify_result(unit, record, actual)
            else:
                _verify_result(unit, record, terminal)
        return changed

    return host.store.run(execute)
