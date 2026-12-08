"""Validated, JSON-compatible rule snapshots. No external IO."""

from copy import deepcopy

from .tiles import DOUBLES, TILES

OWN = {"own", "others", "worst_own", "worst_all", "worst_others", "difference"}
POSITIVE = {"winner_others", "winner_all", "winner_net", "winner_difference"}


def require(condition):
    if not condition:
        raise ValueError("Invalid domino rules or action")


def integer(value, low, high):
    return type(value) is int and low <= value <= high


def default_rules():
    return {
        "target": 125,
        "counter_enabled": True,
        "ending": "first_loser",
        "team_size": 1,
        "team_assignments": None,
        "direction": "clockwise",
        "deal": "manual",
        "draw_choice": "manual",
        "profiles": {
            str(n): {"hand": k, "draw": mode}
            for n, k, mode in [
                (2, 7, "until"),
                (3, 7, "one"),
                (4, 7, "none"),
                (5, 5, "none"),
                (6, 4, "none"),
            ]
        },
        "opening": "lowest_double",
        "double_order": list(DOUBLES),
        "topology": "central_four",
        "close_doubles": True,
        "max_doubles": 4,
        "redeal_doubles": 5,
        "unanimous_redeal": True,
        "team_valuation": "combined",
        "values": {},
        "combinations": [
            {"tiles": ["0:0"], "mode": "exact", "value": 25, "priority": 0},
            {"tiles": ["6:6"], "mode": "exact", "value": 50, "priority": 0},
            {"tiles": ["0:0", "6:6"], "mode": "exact", "value": 100, "priority": 0},
        ],
        "exit_formula": "own",
        "fish_formula": "own",
        "ties": "split",
        "threshold": 0,
        "threshold_mode": "discard",
        "memory_reset": "never",
        "allow_negative": False,
    }


def validate(config, seats):
    require(isinstance(config, dict) and len(seats) in range(2, 7))
    require(len(set(seats)) == len(seats) and all(isinstance(x, str) for x in seats))
    defaults = default_rules()
    require(set(config) <= set(defaults))
    r = {**defaults, **deepcopy(config)}
    require(integer(r["target"], 1, 1000000))
    require(r["ending"] in ("first_loser", "elimination", "first_winner"))
    require(integer(r["team_size"], 1, 3))
    require(
        (len(seats), r["team_size"])
        in {(2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (4, 2), (6, 2), (6, 3)}
    )
    count = len(seats) // r["team_size"]
    if r["team_assignments"] is None:
        r["team_assignments"] = [i % count for i in range(len(seats))]
    assignment = r["team_assignments"]
    require(isinstance(assignment, list) and len(assignment) == len(seats))
    require(all(integer(x, 0, count - 1) for x in assignment))
    require(all(assignment.count(i) == r["team_size"] for i in range(count)))
    if r["team_size"] == 1:
        require(assignment == list(range(len(seats))))
    require(r["direction"] in ("clockwise", "counterclockwise"))
    require(r["deal"] in ("manual", "auto") and r["draw_choice"] in ("manual", "auto"))
    require(isinstance(r["profiles"], dict) and set(r["profiles"]) == {str(i) for i in range(2, 7)})
    for n, p in r["profiles"].items():
        require(isinstance(p, dict) and set(p) == {"hand", "draw"})
        require(integer(p["hand"], 1, 28 // int(n)) and p["draw"] in ("none", "one", "until"))
    require(r["opening"] in ("lowest_double", "previous_winner", "rotating"))
    require(
        isinstance(r["double_order"], list)
        and len(r["double_order"]) == 7
        and set(r["double_order"]) == set(DOUBLES)
    )
    require(r["topology"] in ("two", "central_four", "all_doubles"))
    require(integer(r["max_doubles"], 1, 4))
    for key in ("close_doubles", "unanimous_redeal", "allow_negative", "counter_enabled"):
        require(type(r[key]) is bool)
    require(integer(r["redeal_doubles"], 0, 7))
    require(r["team_valuation"] in ("combined", "separate"))
    require(isinstance(r["values"], dict) and set(r["values"]) <= set(TILES))
    require(all(integer(v, 0, 10000) for v in r["values"].values()))
    require(isinstance(r["combinations"], list) and len(r["combinations"]) <= 20)
    seen = set()
    included = []
    for c in r["combinations"]:
        require(isinstance(c, dict) and set(c) == {"tiles", "mode", "value", "priority"})
        require(isinstance(c["tiles"], list) and 1 <= len(c["tiles"]) <= 28)
        ts = frozenset(c["tiles"])
        require(len(ts) == len(c["tiles"]) and ts <= set(TILES))
        require(c["mode"] in ("exact", "contains") and integer(c["value"], 0, 10000))
        require(integer(c["priority"], 0, 1000))
        require((c["mode"], ts) not in seen)
        seen.add((c["mode"], ts))
        if c["mode"] == "contains":
            require(
                not any(ts & other and c["priority"] == priority for other, priority in included)
            )
            included.append((ts, c["priority"]))
        c["tiles"] = sorted(ts)
    r["combinations"].sort(key=lambda c: (c["mode"], -c["priority"], c["tiles"]))
    formulas = POSITIVE if r["ending"] == "first_winner" else OWN
    require(r["exit_formula"] in formulas and r["fish_formula"] in formulas)
    require(r["team_size"] == 1 or r["exit_formula"] != "winner_difference")
    require(r["ties"] in ("split", "full"))
    require(integer(r["threshold"], 0, 10000))
    require(r["threshold_mode"] in ("discard", "accumulate", "large"))
    require(r["memory_reset"] in ("never", "win", "zero"))
    return r
