"""Operator-only validation and atomic legacy room migration decisions."""

import hashlib
import json
from copy import deepcopy

from .retirement_migration import ROOM_ID, prepare


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def equal(left, right):
    return canonical(left) == canonical(right)


def load_pairs(plan, backup_bytes, project, database):
    """Authenticate the local backup against the reviewed plan; rederive every delta."""
    if (
        plan.get("project") != project
        or plan.get("database") != database
        or plan.get("scan_complete") is not True
        or plan.get("ready_for_review") is not True
        or plan.get("blockers") != []
        or plan.get("firestore_writes") != 0
        or plan.get("firestore_deletes") != 0
        or hashlib.sha256(backup_bytes).hexdigest() != plan.get("private_backup_sha256")
    ):
        raise ValueError("Plan scope, readiness or backup digest mismatch")
    backup = json.loads(backup_bytes)
    if (
        backup.get("format") != 1
        or backup.get("project") != project
        or backup.get("database") != database
    ):
        raise ValueError("Backup scope mismatch")
    pairs = backup["rooms"]
    changes = plan["changes"]
    if not isinstance(pairs, dict) or not isinstance(changes, list) or not 1 <= len(pairs) <= 50:
        raise ValueError("Invalid migration size")
    ids = [row["room_id"] for row in changes]
    if (
        len(ids) != len(set(ids))
        or not all(isinstance(rid, str) and ROOM_ID.fullmatch(rid) for rid in ids)
        or set(pairs) != {"room_" + rid for rid in ids}
    ):
        raise ValueError("Plan and backup room sets differ")
    before = {key: pair["before"] for key, pair in pairs.items()}
    report, derived = prepare(before, set(ids))
    if (
        not report["ready_for_review"]
        or not equal(report["changes"], changes)
        or not equal(derived, pairs)
        or any(pair["before"]["version"] >= 2**53 - 2 for pair in pairs.values())
    ):
        raise ValueError("Backup contains an unapproved delta or version")
    return pairs


def rollback_record(pair):
    result = deepcopy(pair["before"])
    result["version"] = pair["after"]["version"] + 1
    return result


def decide(records, pairs, mode):
    """Validate a bounded transactional snapshot. Return only exact approved writes."""
    if mode not in {"apply", "rollback", "verify"}:
        raise ValueError("Unknown mode")
    if len(records) >= 5000:
        raise ValueError("Incomplete collection scan")
    if not all(isinstance(record, dict) for record in records.values()):
        raise ValueError("Unexpected record schema")
    states = set()
    for key, pair in pairs.items():
        current = records.get(key)
        if equal(current, pair["before"]):
            states.add("before")
        elif equal(current, pair["after"]):
            states.add("after")
        elif equal(current, rollback_record(pair)):
            states.add("rolled_back")
        else:
            raise ValueError("Room changed since backup; create a fresh plan")
    if len(states) != 1:
        raise ValueError("Mixed migration state; stop for manual review")
    state = states.pop()
    # Reconstruct the original room references in memory only; all other documents
    # remain current. This detects additional retired scenes, covers or rooms.
    original = dict(records)
    original.update({key: pair["before"] for key, pair in pairs.items()})
    report, derived = prepare(original, {key.removeprefix("room_") for key in pairs})
    if not report["ready_for_review"] or not equal(derived, pairs):
        raise ValueError("Current collection differs from reviewed migration scope")
    if mode == "verify":
        return state, {}
    if mode == "apply" and state == "before":
        return "after", {key: deepcopy(pair["after"]) for key, pair in pairs.items()}
    if mode == "rollback" and state == "after":
        return "rolled_back", {key: rollback_record(pair) for key, pair in pairs.items()}
    if (mode == "apply" and state == "after") or (mode == "rollback" and state == "rolled_back"):
        return state, {}
    raise ValueError("Invalid migration transition; create a fresh reviewed plan")
