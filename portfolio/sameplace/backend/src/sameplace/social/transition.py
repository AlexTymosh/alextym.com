"""Shared transition guard for the legacy social and activity adapters."""

from ..rooms.service import require
from ..rooms.transition_metrics import transition_metrics
from .transition_fence import digest


def check_transition(hub, meeting, uid, family, action, body):
    proof = getattr(body, "transition", None)
    if proof is None:
        return None
    hub.sync_local_chat(meeting)
    person = meeting.people[uid]
    fingerprint = digest(family, action, body.model_dump_json())
    status = person.transitions.inspect(
        proof, meeting.id, person.connections, meeting.local_chat.memberships.get(uid), fingerprint
    )
    if status not in {"new", "replayed"}:
        transition_metrics.guard(family, status)
    require(status != "revoked", 403, "REALTIME_REVOKED")
    require(status != "conflict", 409, "REQUEST_CONFLICT")
    require(status != "stale", 409, "RETRY_REALTIME")
    return status, fingerprint


def commit_transition(person, family, body, checked):
    if checked is not None:
        person.transitions.commit(body.transition.request_id, checked[1])
        transition_metrics.guard(family, "committed")
