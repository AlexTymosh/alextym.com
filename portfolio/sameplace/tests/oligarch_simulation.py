"""Deterministic headless match runner, using actual timed domain commands."""

import argparse
import json
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from random import Random

from oligarch_fixtures import country, zaporizhzhia

from sameplace.games.oligarch.domain import clocks as c
from sameplace.games.oligarch.domain import economy as e
from sameplace.games.oligarch.domain import market as m
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import ratio, scale


def group(edition, game, asset):
    cell = edition.cell(asset.cell)
    return (
        tuple(game.economy.asset(x.id) for x in edition.group(cell.group))
        if cell.group
        else (asset,)
    )


def choose(edition, game, rng, aggressive):
    """Illustrative policy, not a production bot or human-behavior model."""
    k = game.economy.policy.multiplier
    phase = game.phase
    if phase == "initial_order":
        rolled = {seat for seat, _ in game.order_rolls}
        return next(s for s in game.candidates if s not in rolled), "order_roll", {}
    if phase == "auction":
        a = game.auction
        options = []
        for seat in game.active:
            if "auction_bid" not in m.auction_actions(edition, game, seat):
                continue
            minimum = m.minimum_bid(game)
            cash = m.available(game, seat)
            if a.kind == "property":
                price = scale(edition.cell(a.cell).price, k)
                ceiling = min(cash, price * (110 if aggressive else 80) // 100)
                if minimum <= ceiling:
                    options.append(
                        (seat, "auction_bid", {"amount": min(ceiling // k * k, minimum + 10 * k)})
                    )
            else:
                for cell in m.build_targets(edition, game, seat, a.kind, minimum):
                    price = scale(edition.cell(cell).build_cost, k)
                    amount = max(minimum, price)
                    if amount <= min(cash, price * 12 // 10):
                        options.append((seat, "auction_bid", {"amount": amount, "cell_id": cell}))
        return rng.choice(options) if options else None
    if phase == "debt_resolution":
        debt = game.obligations[0]
        seat = debt.debtor
        if game.economy.account(seat).cash >= debt.amount:
            return seat, "debt_pay", {}
        owned = [a for a in game.economy.assets if a.owner == seat]
        for a in owned:
            if (
                not a.mortgaged
                and not any(x.level for x in group(edition, game, a))
                and e.mortgage_value(edition, game.economy, a.cell)
            ):
                return seat, "mortgage", {"cell_id": a.cell}
        for a in owned:
            if a.level:
                return seat, "liquidate_group", {"cell_id": a.cell}
        return seat, "declare_bankruptcy", {}
    seat = game.current
    cash = game.economy.account(seat).cash
    if phase == "await_jail_choice":
        held = game.player(seat).held
        if held:
            return seat, "jail_card", {"card_id": held[0]}
        if cash >= 5 * scale(edition.jail_fee, k) and rng.random() < 0.3:
            return seat, "jail_pay", {}
        return seat, "jail_roll", {}
    if phase == "purchase_choice":
        cell = edition.cells[game.player(seat).position]
        action = (
            "buy"
            if cash >= scale(cell.price, k) and rng.random() < (0.95 if aggressive else 0.75)
            else "decline_purchase"
        )
        return seat, action, {}
    if phase == "end_turn":
        reserve = (100 if aggressive else 350) * k
        for a in game.economy.assets:
            if (
                a.owner == seat
                and a.mortgaged
                and cash
                >= reserve
                + ratio(e.mortgage_value(edition, game.economy, a.cell), 11, 10, round_up=True)
            ):
                return seat, "redeem", {"cell_id": a.cell}
        for kind in ("ordinary", "final"):
            for cell in m.build_targets(edition, game, seat, kind):
                if cash >= reserve + scale(edition.cell(cell).build_cost, k):
                    return seat, "build", {"cell_id": cell}
        return seat, "end_turn", {}
    if phase == "await_roll":
        return seat, "roll", {}
    raise AssertionError(f"Unhandled phase: {phase}")


def trade_command(edition, game, aggressive):
    """Try a single mutually consented group-completion sale per turn."""
    seat = game.current
    k = game.economy.policy.multiplier
    cash = game.economy.account(seat).cash
    reserve = (100 if aggressive else 350) * k
    for cell in edition.cells:
        if cell.kind != "property":
            continue
        asset = game.economy.asset(cell.id)
        members = group(edition, game, asset)
        if asset.owner in (None, seat) or any(a.level or a.mortgaged for a in members):
            continue
        if sum(a.owner == seat for a in members) != len(members) - 1:
            continue
        price = 2 * scale(cell.price, k)
        if cash < reserve + price:
            continue
        return (
            seat,
            "trade_propose",
            {
                "recipient": asset.owner,
                "give": {"cash": price, "assets": [], "cards": []},
                "receive": {
                    "cash": 0,
                    "assets": [{"cell": cell.id, "mortgaged": False, "redeem": False}],
                    "cards": [],
                },
                "counter_id": None,
            },
        )
    return None


def simulate(
    index, max_commands=2000, express_ms=1_800_000, trades=False, *, edition_override=None
):
    rng = Random(index)
    edition = (
        edition_override
        if edition_override is not None
        else (zaporizhzhia if index % 2 == 0 else country)()
    )
    seats = tuple(f"p{i}" for i in range(2 + (index // 2) % 5))
    mode = "classic" if (index // 10) % 2 == 0 else "express"
    aggressive = (index // 20) % 2 == 0
    state = c.create(
        edition,
        seats,
        e.Policy(100, bool(index % 3), bool(index % 4)),
        f"match:{index}",
        now_ms=0,
        express_ms=express_ms if mode == "express" else None,
    )
    now = count = peak_state = peak_page = 0
    pages = []
    actions = Counter()
    command = None
    offered_turn = None
    try:
        while count < max_commands and state.game.phase != "completed":
            now += rng.randint(5000, 12000)
            deadline = c.next_deadline(state)
            if deadline and now >= deadline.wall_ms:
                command = ("scheduler", deadline.kind, {})
                out = c.expire(edition, state, deadline, now_ms=now)
            else:
                game = state.game
                command = None
                if trades and game.phase == "end_turn":
                    # The policy accepts only the current proposed sale, before
                    # any unrelated action. The engine checks all terms again.
                    if game.offers:
                        offer = game.offers[-1]
                        command = (offer.recipient, "trade_accept", {"offer_id": offer.id})
                    elif offered_turn != game.turn:
                        offered_turn = game.turn
                        command = trade_command(edition, game, aggressive)
                if command is None:
                    command = choose(edition, game, rng, aggressive)
                if command is None:
                    # No affordable bids: dispatch the earliest trusted deadline.
                    # Express may expire before the open auction is settled.
                    assert game.phase == "auction" and deadline is not None, (
                        "No policy command outside a scheduled auction"
                    )
                    now = deadline.wall_ms
                    command = ("scheduler", deadline.kind, {})
                    out = c.expire(edition, state, deadline, now_ms=now)
                else:
                    seat, action, payload = command
                    out = c.apply(
                        edition, state, seat, action, payload, seed=f"{index}:{count}", now_ms=now
                    )
            state = out.state
            pages.extend(out.pages)
            actions[command[1]] += 1
            count += 1
            if count % 64 == 0 or out.pages or state.game.phase == "completed":
                peak_state = max(
                    peak_state, len(json.dumps(asdict(state), separators=(",", ":")).encode())
                )
                peak_page = max(
                    [peak_page]
                    + [
                        len(json.dumps(asdict(p), separators=(",", ":")).encode())
                        for p in out.pages
                    ]
                )
        assert reconcile(edition, state.game.economy, tuple(pages))
        outcome = "completed" if state.game.phase == "completed" else "capped"
        error = None
    except Exception as exc:
        outcome = "error"
        error = {
            "type": type(exc).__name__,
            "message": str(exc),
            "phase": state.game.phase,
            "command": command,
            "turn": state.game.turn,
        }
    return {
        "seed": index,
        "edition": edition.id,
        "seats": len(seats),
        "mode": mode,
        "strategy": "aggressive" if aggressive else "conservative",
        "outcome": outcome,
        "error": error,
        "commands": count,
        "turns": state.game.turn,
        "journal": state.game.economy.count,
        "retired": len(state.game.retired),
        "result_kind": state.game.result_kind,
        "winner": state.game.winner,
        "peak_state_bytes_sampled": peak_state,
        "peak_page_bytes": peak_page,
        "actions": dict(actions),
    }


def _job(args):
    return simulate(*args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matches", type=int, default=40)
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--max-commands", type=int, default=2000)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--express-ms", type=int, default=1_800_000)
    parser.add_argument("--trades", action="store_true")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    if args.matches < 1 or args.start < 0 or args.max_commands < 1 or args.workers < 1:
        parser.error("positive matches, commands, workers and nonnegative start required")
    started = time.monotonic()
    tasks = (
        (i, args.max_commands, args.express_ms, args.trades)
        for i in range(args.start, args.start + args.matches)
    )
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        rows = []
        for row in pool.map(_job, tasks):
            rows.append(row)
            if len(rows) % 100 == 0:
                print(f"Completed samples: {len(rows)}/{args.matches}", flush=True)
    report = {
        "settings": vars(args),
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "outcomes": dict(Counter(row["outcome"] for row in rows)),
        "matches": rows,
    }
    with open(args.output, "w", encoding="utf-8") as target:
        json.dump(report, target, indent=2)
    print(json.dumps({k: v for k, v in report.items() if k != "matches"}, indent=2))
    for row in rows:
        if row["error"]:
            print(row["seed"], row["error"])
    return int(any(row["error"] for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())
