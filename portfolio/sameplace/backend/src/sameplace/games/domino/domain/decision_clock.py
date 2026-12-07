"""Pure per-decision clock metadata; the Activity Host owns deadlines and writes."""

from copy import deepcopy

from .rulesets import integer, require

PERIOD_MS = 180_000
PENALTY = 10
MAX_TIME = 9_007_199_254_740_991


def target(state):
    turn = state["turn"]
    if state["phase"] in ("opening", "playing") and turn in state["active"]:
        return turn
    return None


def enabled(state):
    # An old frozen rule snapshot has no penalty rule. Never change its digest.
    return (
        state["rules"].get("counter_enabled") is True and state["rules"]["ending"] != "first_winner"
    )


def checked(clock, state):
    if clock is None:
        return None
    require(isinstance(clock, dict) and set(clock) == {"target", "started_at_ms", "counter"})
    require(target(state) is not None and clock["target"] == target(state))
    require(integer(clock["started_at_ms"], 0, MAX_TIME))
    counter = clock["counter"]
    if counter is not None:
        require(enabled(state))
        require(
            isinstance(counter, dict) and set(counter) == {"initiator", "charged", "remaining_ms"}
        )
        require(counter["initiator"] in state["active"] and counter["initiator"] != clock["target"])
        require(integer(counter["charged"], 0, 10**9) and counter["charged"] % PENALTY == 0)
        require(integer(counter["remaining_ms"], 0, PERIOD_MS))
    return clock


def sync(clock, previous, state, now, remaining):
    """Keep budget through draws and unrelated commands; a new decision starts fresh.

    Only one active deadline per table. Module votes suspend that deadline and
    retain its remaining budget. An outer lifecycle pause/restart is host-owned.
    """
    seat = target(state)
    if seat is None:
        return None
    same = (
        clock is not None
        and clock["target"] == seat
        and previous["round"] == state["round"]
        and previous["deal_attempt"] == state["deal_attempt"]
        and previous["phase"] == state["phase"]
        and previous["board"] == state["board"]
    )
    if not same:
        return {"target": seat, "started_at_ms": now, "counter": None}
    result = deepcopy(clock)
    if result["counter"] is not None and remaining is not None:
        require(integer(remaining, 0, PERIOD_MS))
        result["counter"]["remaining_ms"] = remaining
    return checked(result, state)


def actions(clock, state, actor, organizer=False):
    if clock is None or not enabled(state) or state["vote"] or target(state) is None:
        return ()
    if clock["counter"] is None:
        return ("counter_start",) if actor in state["active"] and actor != clock["target"] else ()
    if actor == clock["counter"]["initiator"] or organizer:
        return ("counter_cancel",)
    return ()


def command(clock, state, actor, action, organizer=False):
    require(action in actions(clock, state, actor, organizer))
    result = deepcopy(clock)
    result["counter"] = (
        {"initiator": actor, "charged": 0, "remaining_ms": PERIOD_MS}
        if action == "counter_start"
        else None
    )
    return checked(result, state)


def remaining_ms(clock, state):
    return (
        clock["counter"]["remaining_ms"]
        if clock and clock["counter"] and not state["vote"]
        else None
    )


def expired(clock, state, charge):
    """Host calls exactly once for its expected revision. Never use a browser time.

    charge returns False at the defensive journal/score limit; stop cleanly.
    """
    require(
        clock is not None and enabled(state) and not state["vote"] and clock["counter"] is not None
    )
    result = deepcopy(clock)
    if charge(clock["target"], PENALTY):
        result["counter"]["charged"] += PENALTY
        result["counter"]["remaining_ms"] = PERIOD_MS
    else:
        result["counter"] = None
    return checked(result, state)


def project(clock, remaining):
    if clock is None:
        return {}
    public = {"thinking_started_at_ms": clock["started_at_ms"]}
    if clock["counter"] is not None:
        counter = deepcopy(clock["counter"])
        counter["target"] = clock["target"]
        if remaining is not None:
            counter["remaining_ms"] = remaining
        public["counter"] = counter
    return public
