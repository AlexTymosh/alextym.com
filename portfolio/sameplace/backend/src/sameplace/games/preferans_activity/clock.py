"""Module timers use the host's remaining active-time budget, not wall-clock downtime."""

from ...activities.ports import ActivityError

NEXT_DEAL_MS = 5000


def active(controls):
    clocks = [(name, controls.get(name)) for name in ("timer", "vote", "next_deal")]
    found = [(name, value) for name, value in clocks if value is not None]
    if len(found) > 1:
        raise ActivityError("INVALID_PREFERANS_CLOCK")
    return found[0] if found else (None, None)


def rebase(controls, now, remaining):
    """Host supplies remaining time after pause/restart; no private timestamps from client."""
    _, item = active(controls)
    if item is None:
        return
    deadline = item.get("deadline_ms")
    if type(deadline) is not int:
        raise ActivityError("INVALID_PREFERANS_CLOCK")
    overlay = controls.get("shared_overlay")
    if overlay is not None:
        remaining = overlay["remaining_ms"]
    elif remaining is None:
        remaining = max(0, deadline - now)
    if type(remaining) is not int or not 0 <= remaining <= 600_000:
        raise ActivityError("INVALID_PREFERANS_CLOCK")
    item["deadline_ms"] = now + remaining


def remaining_ms(controls, now):
    if controls.get("shared_overlay") is not None:
        return None
    _, item = active(controls)
    return None if item is None else max(0, item["deadline_ms"] - now)


def start_next(controls, now):
    if active(controls)[0] is not None:
        raise ActivityError("INVALID_PREFERANS_CLOCK")
    controls["next_deal"] = {"deadline_ms": now + NEXT_DEAL_MS}


def clear(controls):
    controls.pop("shared_overlay", None)
    for key in ("timer", "vote", "candidate", "next_deal"):
        controls[key] = None
