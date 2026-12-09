"""Bounded vote policy for a trusted module's confirmed partial result.

No scoring formula, clock, storage or transport belongs to this policy.
The host calls it inside the existing activity transaction.
"""

VOTE_MS = 120_000
ACTIONS = frozenset({"early_rated_propose", "early_rated_accept", "early_rated_decline"})


def electorate(record):
    retired = set(record.get("retired_seats", ()))
    return [seat for seat in record["seats"] if seat["seat_id"] not in retired]


def binding(record):
    return {
        "activity_id": record["id"],
        "state_revision": record["state_revision"],
        "config_json": record["config_json"],
        "organizer": record["organizer"],
        "meeting_id": record["meeting_id"],
        "process_id": record["process_id"],
        "eligibility": record["eligibility"],
        "deadline_ms": record["deadline_ms"],
        "seats": [
            [s["seat_id"], s["uid"], s["generation"], s["connection"]] for s in electorate(record)
        ],
    }


def supported(module, record):
    return bool(
        module is not None
        and module.manifest().capabilities.rankings
        and callable(getattr(module, "early_rated_result", None))
        and callable(getattr(module, "project_result", None))
        and record["eligibility"] == "human_only"
        and record["lifecycle"] == "running"
        and (
            not getattr(module, "early_rated_requires_idle_deadline", False)
            or record["deadline_ms"] is None
        )
        and electorate(record)
    )


def proposal(record, now, scope_id, result_json, preview):
    return {
        "kind": "early_rated",
        "eligible": [s["uid"] for s in electorate(record)],
        "accepted": [],
        "expires_ms": now + VOTE_MS,
        "revision": record["revision"],
        "scope_id": scope_id,
        "binding": binding(record),
        "result_json": result_json,
        "preview": preview,
    }


def current(record, vote, now, scope_id, *, revision=None):
    return bool(
        vote
        and vote.get("kind") == "early_rated"
        and scope_id
        and vote["scope_id"] == scope_id
        and record["lifecycle"] == "running"
        and vote["expires_ms"] > now
        and (record["deadline_ms"] is None or record["deadline_ms"] > now)
        and vote["revision"] == (record["revision"] if revision is None else revision)
        and vote["binding"] == binding(record)
        and vote["eligible"] == [s["uid"] for s in electorate(record)]
    )


def accept(record, vote, uid):
    """Caller has checked current proposal, exact scope, voter and controller lock."""
    if uid not in vote["eligible"] or uid in vote["accepted"]:
        raise ValueError("Invalid vote")
    vote["accepted"].append(uid)
    vote["revision"] = record["revision"]
    return set(vote["accepted"]) == set(vote["eligible"])
