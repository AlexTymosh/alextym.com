"""Detached public result projection for the saved Captains result schema."""

from copy import deepcopy

from ...activities.ports import ActivityError

RESULT_FIELDS = {"reason", "winners", "ticks", "category", "water", "players"}
PLAYER_FIELDS = {"seat", "bot", "status", "area", "peak", "largest", "deaths", "kills"}


def _count(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def _valid_chart(chart, players, water):
    if not isinstance(chart, dict) or set(chart) != {
        "width",
        "height",
        "owners",
        "protected",
        "poses",
    }:
        return False
    w, h = chart["width"], chart["height"]
    if not all(_count(v) and 4 <= v <= 128 for v in (w, h)):
        return False
    owners, bases, poses = chart["owners"], chart["protected"], chart["poses"]
    if (
        not isinstance(owners, str)
        or not owners.startswith("d1:")
        or len(owners) != w * h + 3
        or not set(owners[3:]) <= set("0123456789"[: len(players) + 2])
        or w * h - owners.count("0") != water
        or not isinstance(bases, list)
        or len(bases) > 32
        or any(not _count(i) or i >= w * h or owners[i + 3] == "0" for i in bases)
        or len(set(bases)) != len(bases)
        or not isinstance(poses, list)
        or len(poses) != len(players)
    ):
        return False
    for player, pose in zip(players, poses, strict=True):
        if owners.count(str(player["seat"] + 2)) != player["area"]:
            return False
        if player["status"] != "alive":
            if pose is not None:
                return False
            continue
        if not isinstance(pose, list) or len(pose) != 3:
            return False
        x, y, heading = pose
        if (
            not _count(x)
            or x >= w * 256
            or not _count(y)
            or y >= h * 256
            or type(heading) not in (int, float)
            or not 0 <= heading < 16
            or heading * 256 % 1
        ):
            return False
    return True


def project_result(result):
    """Use only the known public result shape; host owns the viewer ACL.

    Reject unknown fields, nested objects and invalid counters rather than
    copying unexpected saved data into the authorized response.
    """
    if not isinstance(result, dict) or set(result) - {"chart"} != RESULT_FIELDS:
        raise ActivityError("INVALID_CAPTAINS_RESULT")
    players, winners, water = result["players"], result["winners"], result["water"]
    if (
        result["reason"] not in ("time", "threshold", "no_survivors")
        or result["category"] not in ("training", "mixed", "human_only")
        or not _count(result["ticks"])
        or not _count(water)
        or not 1 <= water <= 128 * 128
        or not isinstance(players, list)
        or not 1 <= len(players) <= 8
        or not isinstance(winners, list)
        or len(winners) > len(players)
        or any(not _count(seat) or seat >= len(players) for seat in winners)
        or len(set(winners)) != len(winners)
    ):
        raise ActivityError("INVALID_CAPTAINS_RESULT")
    for seat, row in enumerate(players):
        if (
            not isinstance(row, dict)
            or set(row) != PLAYER_FIELDS
            or not _count(row["seat"])
            or row["seat"] != seat
            or row["bot"] not in (None, "Easy", "Normal", "Hard")
            or row["status"] not in ("alive", "respawning", "eliminated", "dnf")
            or any(
                not _count(row[field]) for field in ("area", "peak", "largest", "deaths", "kills")
            )
            or any(row[field] > water for field in ("area", "peak", "largest"))
        ):
            raise ActivityError("INVALID_CAPTAINS_RESULT")
    humans = sum(row["bot"] is None for row in players)
    category = "mixed" if humans < len(players) else "training" if humans == 1 else "human_only"
    if not humans or result["category"] != category or sum(row["area"] for row in players) > water:
        raise ActivityError("INVALID_CAPTAINS_RESULT")
    if "chart" in result and not _valid_chart(result["chart"], players, water):
        raise ActivityError("INVALID_CAPTAINS_RESULT")
    return deepcopy(result)
