"""Last confirmed rules per account/module; not an authorization or readiness cache."""

from . import persistence as p


def fingerprint(record):
    """Content, not technical version. Roster readiness is checked independently."""
    return p.digest(
        p.canonical(
            {
                "module_id": record["module"]["module_id"],
                "config": p.JSON_OBJECT.validate_json(record["config_json"], strict=True),
            }
        )
    )


def _key(uid, record):
    return "activity_rule_ack_" + p.digest(uid + "\0" + record["module"]["module_id"])


def status(unit, uid, record):
    current = fingerprint(record)
    saved = unit.get(_key(uid, record)) or {}
    return {
        "fingerprint": current,
        "previously_confirmed": saved.get("schema_version") == 1
        and saved.get("fingerprint") == current,
    }


def remember(unit, uid, record):
    current = status(unit, uid, record)
    if not current["previously_confirmed"]:
        unit.set(_key(uid, record), {"schema_version": 1, "fingerprint": current["fingerprint"]})
