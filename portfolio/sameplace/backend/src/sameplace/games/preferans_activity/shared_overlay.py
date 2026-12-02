"""Bounded shared score/trick presentation. No card or identity data in metadata."""

from ...activities.ports import ActivityError

KINDS = ("score_sheet", "last_trick", "discard_replay", "widow")


def validate(value):
    if value is None:
        return
    if (
        not isinstance(value, dict)
        or set(value) != {"id", "kind", "seat", "remaining_ms"}
        or type(value["id"]) is not int
        or not 1 <= value["id"] <= 9007199254740991
        or value["kind"] not in KINDS
        or type(value["seat"]) is not int
        or not 0 <= value["seat"] <= 2
        or (
            value["remaining_ms"] is not None
            and (type(value["remaining_ms"]) is not int or not 0 <= value["remaining_ms"] <= 600000)
        )
    ):
        raise ActivityError("INVALID_PREFERANS_STATE")


def actions(allowed, overlay, *, may_open, last_trick, discard_replay=False, widow=False):
    """Return only existing authorized actions plus bounded presentation commands."""
    if overlay is not None:
        selected = {"overlay_close": [{"id": overlay["id"]}]}
        for action in (
            ("score_adjust", "sheet_discard")
            if overlay["kind"] == "score_sheet"
            else ("play", "sheet_discard")
            if overlay["kind"] == "last_trick"
            else ("sheet_discard",)
        ):
            if action in allowed:
                selected[action] = allowed[action]
        return selected
    if may_open:
        allowed["overlay_open"] = [{"kind": "score_sheet"}]
        if last_trick:
            allowed["overlay_open"].append({"kind": "last_trick"})
        if discard_replay:
            allowed["overlay_open"].append({"kind": "discard_replay"})
        if widow:
            allowed["overlay_open"].append({"kind": "widow"})
    return allowed


def start(control, kind, seat, remaining):
    value = {"id": control["sequence"], "kind": kind, "seat": seat, "remaining_ms": remaining}
    validate(value)
    if control.get("shared_overlay") is not None:
        raise ActivityError("ILLEGAL_ACTION")
    control["shared_overlay"] = value


def close(control, identifier):
    value = control.get("shared_overlay")
    if value is None or type(identifier) is not int or identifier != value["id"]:
        raise ActivityError("ILLEGAL_ACTION")
    del control["shared_overlay"]


def project(value):
    return {key: value[key] for key in ("id", "kind", "seat")} if value is not None else None
