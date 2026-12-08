"""Room-scoped trophy. The existing room index owns a bounded company cache."""

from . import persistence as p

MAX_COMPANIES = 64
BACKFILL_LIMIT = 20


def company_key(record):
    members = sorted(s["uid"] for s in record["seats"])
    return p.digest(p.canonical([record["room_id"], members]))


def losers(record, result):
    config = p.JSON_OBJECT.validate_json(record["config_json"], strict=True)
    statuses = result.get("statuses", {})
    size = config.get("team_size", 1)
    assignment = config.get("team_assignments", [])
    return [
        p.public_id(seat["uid"])
        for i, seat in enumerate(record["seats"])
        if statuses.get(f"team_{assignment[i] + 1}" if size > 1 else seat["seat_id"]) == "loser"
    ]


def remember(index, record, result, now):
    if record["module"]["module_id"] != "domino":
        return
    # _finish_slot saves this same index in the result transaction. No new document.
    companies = index.setdefault("domino_companies", {})
    companies[company_key(record)] = {"at": now, "losers": losers(record, result)}
    if len(companies) > MAX_COMPANIES:
        for key in sorted(companies, key=lambda k: (companies[k]["at"], k))[:-MAX_COMPANIES]:
            companies.pop(key, None)


def previous(unit, record, index):
    if record["module"]["module_id"] != "domino":
        return []
    key = company_key(record)
    saved = index.get("domino_companies", {}).get(key)
    if saved is not None:
        known = {p.public_id(s["uid"]) for s in record["seats"]}
        return [uid for uid in saved.get("losers", []) if uid in known]
    # Bounded compatibility search for games completed before this feature.
    # Never read another company's result, or scan history during gameplay.
    for activity_id in reversed(index["ids"][-BACKFILL_LIMIT:]):
        if activity_id == record["id"]:
            continue
        past = unit.get("activity_" + activity_id)
        if (
            not past
            or past.get("module", {}).get("module_id") != "domino"
            or not past.get("result_available")
            or company_key(past) != key
        ):
            continue
        result = unit.get("activity_result_" + activity_id)
        if result:
            try:
                found = losers(
                    past, p.JSON_OBJECT.validate_json(result["result_json"], strict=True)
                )
            except (ValueError, KeyError, TypeError, IndexError):
                # Old malformed metadata must not block a new game.
                continue
            companies = index.setdefault("domino_companies", {})
            if len(companies) < MAX_COMPANIES:
                companies[key] = {"at": result.get("completed_ms", 0), "losers": found}
            return found
    return []
