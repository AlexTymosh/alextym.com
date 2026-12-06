"""Bounded records in the existing server-only transactional Store; no provider IO here."""

import hashlib
import json

from pydantic import JsonValue, TypeAdapter

from ..contracts.activity_runtime import bounded_json
from ..rooms.service import require

RUNTIME_GENERATION_KEY = "activity_runtime_generation_v1"
MAX_SESSIONS = 200
MAX_UNFINISHED = 10
MAX_RECEIPTS = 128
MAX_STATE_BYTES = 256 * 1024
MAX_METADATA_BYTES = 256 * 1024
JSON_OBJECT = TypeAdapter(dict[str, JsonValue])
MAX_EVENTS = 32
ACTIVE = frozenset({"configuring", "ready", "running", "final_review"})
PLAYING = frozenset({"running", "final_review"})
TERMINAL = frozenset({"completed", "abandoned", "archived"})


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    )


def checked_json(value, *, max_nodes=1024, max_text=8192, max_bytes=None):
    result = JSON_OBJECT.validate_python(value, strict=True)
    bounded_json(result, max_nodes=max_nodes, max_text=max_text)
    encoded = canonical(result)
    require(
        len(encoded.encode("utf-8")) <= (max_bytes or max_text * 2), 503, "ACTIVITY_STATE_LIMIT"
    )
    return encoded


def fingerprint(command):
    value = command.model_dump(mode="json")
    # Keep v1 receipts valid when the new optional fields are omitted.
    for field in ("game_master", "seat_id"):
        if value.get(field) is None:
            value.pop(field, None)
    if isinstance(value.get("roster"), dict) and value["roster"].get("game_master") is None:
        value["roster"].pop("game_master", None)
    return digest(canonical(value))


def public_id(uid):
    # Same derivation as social.service.public_id; avoid a dependency on social orchestration.
    return digest("sameplace-public-v1\0" + uid)[:32]


def index(unit, room_id):
    return unit.get("activity_index_" + room_id) or {
        "schema_version": 1,
        "active": None,
        "ids": [],
        "unfinished": [],
        "revision": 0,
    }


def save_index(unit, room_id, record):
    record["revision"] += 1
    unit.set("activity_index_" + room_id, record)


def activity(unit, room_id, activity_id):
    record = unit.get("activity_" + activity_id)
    require(record and record["room_id"] == room_id, 404, "ACTIVITY_NOT_FOUND")
    require(record["schema_version"] == 1, 409, "ACTIVITY_VERSION_UNAVAILABLE")
    return record


def lock_key(uid):
    return "activity_seat_" + digest(uid)


def lock_value(record, seat):
    return {
        "activity_id": record["id"],
        "seat_id": seat["seat_id"],
        "generation": seat["generation"],
    }


def controllers(record):
    master = record.get("game_master")
    return [*record["seats"], master] if master else record["seats"]


def claim(unit, record):
    for seat in controllers(record):
        old = unit.get(lock_key(seat["uid"]))
        require(not old or old.get("activity_id") is None, 409, "ACTIVE_SEAT_OCCUPIED")
    for seat in controllers(record):
        unit.set(lock_key(seat["uid"]), lock_value(record, seat))


def check_lock(unit, record, seat):
    require(unit.get(lock_key(seat["uid"])) == lock_value(record, seat), 409, "CONTROLLER_STALE")


def release(unit, record):
    # Never release a lock belonging to a newer controller or a different game.
    for seat in controllers(record):
        check_lock(unit, record, seat)
    for seat in controllers(record):
        unit.set(lock_key(seat["uid"]), {"activity_id": None})


def read_state(unit, record, module):
    saved = unit.get("activity_state_" + record["id"])
    require(
        saved and saved["revision"] == record["state_revision"], 409, "ACTIVITY_STATE_UNAVAILABLE"
    )
    return decode_state_json(saved["state_json"], record, module)


def decode_state_json(encoded, record, module):
    return module.decode(
        JSON_OBJECT.validate_json(encoded, strict=True),
        record["module"]["state_schema_version"],
    )


def write_state(unit, record, module, state):
    value = module.encode(state)
    require(isinstance(value, dict), 503, "INVALID_MODULE_STATE")
    encoded = checked_json(
        value, max_nodes=16384, max_text=MAX_STATE_BYTES, max_bytes=MAX_STATE_BYTES
    )
    record["state_revision"] = record["revision"]
    unit.set(
        "activity_state_" + record["id"], {"revision": record["revision"], "state_json": encoded}
    )


def receipt(record, actor_uid, command):
    key = digest(actor_uid + "\0" + command.request_id)
    prior = record["receipts"].get(key)
    if prior:
        require(prior["fingerprint"] == fingerprint(command), 409, "REQUEST_CONFLICT")
        return prior["response"].copy()
    return None


def record_receipt(record, actor_uid, command):
    key = digest(actor_uid + "\0" + command.request_id)
    response = {
        "activity_id": record["id"],
        "request_id": command.request_id,
        "revision": record["revision"],
        "status": "committed",
    }
    record["receipts"][key] = {"fingerprint": fingerprint(command), "response": response}
    # Firestore map order is not an insertion-order contract. Sort by revision.
    if len(record["receipts"]) > MAX_RECEIPTS:
        oldest = min(
            record["receipts"], key=lambda k: record["receipts"][k]["response"]["revision"]
        )
        del record["receipts"][oldest]
    return response


def save_activity(unit, record):
    # Firestore cannot store directly nested arrays; module-owned values are encoded JSON.
    require(
        len(canonical(record).encode("utf-8")) <= MAX_METADATA_BYTES, 503, "ACTIVITY_STATE_LIMIT"
    )
    unit.set("activity_" + record["id"], record)
