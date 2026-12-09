"""Detached public result projection for the saved Captains result schema."""

from copy import deepcopy

from ...activities.ports import ActivityError

RESULT_FIELDS = {"reason", "winners", "ticks", "category", "water", "players"}
PLAYER_FIELDS = {"seat", "bot", "status", "area", "peak", "largest", "deaths", "kills"}


def _count(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def project_result(result):
    """Use only the known public result shape; host owns the viewer ACL.

    Reject unknown fields, nested objects and invalid counters rather than
    copying unexpected saved data into the authorized response.
    """
    if not isinstance(result, dict) or set(result) != RESULT_FIELDS:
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
    return deepcopy(result)
