"""Reward-choice policy derived from the frozen legacy settlement projection."""

from dataclasses import replace

from ...activities.ports import ActivityError
from ..preferans.domain.game import EndReason
from ..preferans.domain.history import placement_outcome
from ..preferans.domain.reward_routing import blocked_players, passout_options, priority_targets
from ..preferans.domain.scoring import RewardRoute, settle_game
from ..preferans.domain.settlement import final_hill_vists, net_results, pairwise_results


def options(session):
    game, score = session.game, session.score
    result = {
        "regular_choice": False,
        "passout_defaults": ["pool"] * 3,
        "passout_pending": [],
        "passout_choices": [[], [], []],
    }
    if game.is_passout:
        result.update(passout_options(score, game, session.choices))
    elif game.contract and game.declarer is not None and not game.is_misere:
        seat = game.declarer
        level = game.contract.level
        won = game.end_reason in (EndReason.ALL_PASSED, EndReason.HALF_VIST) or (
            level is not None
            and game.end_reason in (EndReason.PLAYED, EndReason.ALL_MINE_ACCEPTED)
            and game.tricks_won[seat] >= level
        )
        _, denied = priority_targets(
            score.pool, score.target, seat, blocked_players(game, score.ruleset.rules)
        )
        result["regular_choice"] = bool(
            won and score.pool[seat] >= score.target and score.hill[seat] > 0 and not denied
        )
    return result


def finish(session, route=None):
    """Settle only after every real choice is made; no synthetic choice or silent fallback."""
    game = session.game
    choices = options(session)
    if choices["passout_pending"]:
        return session
    if choices["regular_choice"] and route is None:
        return session
    if route is not None and (not choices["regular_choice"] or route not in ("pool", "hill_first")):
        raise ActivityError("ILLEGAL_ACTION")
    score = settle_game(
        session.score,
        game,
        f"round-{session.round_no}",
        regular_route=RewardRoute(route or "pool"),
        passout_routes=tuple(RewardRoute(r) for r in choices["passout_defaults"]),
        expected_version=session.score.version,
    )
    return replace(
        session, score=score, phase="final_review" if score.closed else "between", choices={}
    )


def public_score(score):
    return {
        "pool": list(score.pool),
        "hill": list(score.hill),
        "vists": [list(r) for r in score.vists],
        "target": score.target,
        "passout_level": score.passout_level,
        "closed": score.closed,
        "ruleset_hash": score.ruleset.sha256,
        "settled_rounds": score.version,
    }


def result_preview(session):
    score = session.score
    if not score.closed:
        raise ActivityError("ILLEGAL_ACTION")
    pairs = pairwise_results(score)
    net = net_results(score)
    return {
        "rounds": score.version,
        "score": public_score(score),
        "pairs": [list(row) for row in pairs],
        "net": list(net),
        "final_hill_vists": list(final_hill_vists(score)),
        **placement_outcome(net, pairs=pairs),
    }
