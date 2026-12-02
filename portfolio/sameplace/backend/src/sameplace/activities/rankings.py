"""Module-owned additive ranking metrics, committed with an immutable result.

No cross-game scoring formula. Exact module/config family by default; actual
Preferans/Domino scoring and public ranking policy belong to their modules.
"""

from ..rooms.service import require
from . import persistence as p

MAX_METRICS = 16
MAX_SAFE_INTEGER = 9007199254740991


def family(record, module=None):
    config = record["config_json"]
    if callable(getattr(module, "ranking_config", None)):
        config = p.checked_json(
            module.ranking_config(p.JSON_OBJECT.validate_json(config, strict=True))
        )
    return p.digest(p.canonical(record["module"]) + "\0" + config)


def apply_rankings(unit, record, module, result):
    if not module.manifest().capabilities.rankings or record["eligibility"] != "human_only":
        return None
    seats = {seat["seat_id"]: seat["uid"] for seat in record["seats"]}
    deltas = module.ranking_delta(result, tuple(seats))
    require(isinstance(deltas, dict) and set(deltas) == set(seats), 503, "INVALID_RANKING_DELTA")
    ranking_family = family(record, module)
    for seat_id, metrics in deltas.items():
        require(
            isinstance(metrics, dict) and 1 <= len(metrics) <= MAX_METRICS,
            503,
            "INVALID_RANKING_DELTA",
        )
        require(
            all(
                isinstance(key, str)
                and key.isascii()
                and 1 <= len(key) <= 64
                and key.replace("_", "").isalnum()
                and type(value) is int
                and abs(value) <= MAX_SAFE_INTEGER
                for key, value in metrics.items()
            ),
            503,
            "INVALID_RANKING_DELTA",
        )
        for scope in (record["room_id"], "global"):
            key = "activity_rank_" + p.digest(scope + "\0" + ranking_family + "\0" + seats[seat_id])
            row = unit.get(key) or {"schema_version": 1, "games": 0, "metrics": {}}
            require(
                not row["metrics"] or set(row["metrics"]) == set(metrics),
                503,
                "INVALID_RANKING_DELTA",
            )
            row["games"] += 1
            for metric, delta in metrics.items():
                value = row["metrics"].get(metric, 0) + delta
                require(abs(value) <= MAX_SAFE_INTEGER, 503, "RANKING_LIMIT")
                row["metrics"][metric] = value
            require(row["games"] <= MAX_SAFE_INTEGER, 503, "RANKING_LIMIT")
            unit.set(key, row)
    return ranking_family


def table_rankings(unit, record, module):
    """Read the existing room totals for the current roster and rule family.

    This is deliberately not a global leaderboard. Only three bounded document
    reads for Preferans, and no recomputation, writes or background polling.
    """
    require(module.manifest().capabilities.rankings, 404, "ACTIVITY_NOT_FOUND")
    ranking_family = family(record, module)
    rows = []
    for seat in record["seats"]:
        key = "activity_rank_" + p.digest(
            record["room_id"] + "\0" + ranking_family + "\0" + seat["uid"]
        )
        row = unit.get(key) or {"games": 0, "metrics": {}}
        require(
            type(row["games"]) is int and 0 <= row["games"] <= MAX_SAFE_INTEGER,
            503,
            "INVALID_RANKING_DELTA",
        )
        metrics = {}
        for metric in ("gold", "silver", "third", "net_vists", "technical_losses"):
            value = row["metrics"].get(metric, 0)
            require(
                type(value) is int and abs(value) <= MAX_SAFE_INTEGER, 503, "INVALID_RANKING_DELTA"
            )
            metrics[metric] = value
        rows.append({"participant_id": p.public_id(seat["uid"]), "games": row["games"], **metrics})
    return {"scope": "room_current_table", "family": ranking_family, "rows": rows}
