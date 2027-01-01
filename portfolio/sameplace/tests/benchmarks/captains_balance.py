"""Offline seeded Captains balance audit, using the actual domain engine."""

import argparse
import json
from math import ceil
from pathlib import Path
from random import Random
from statistics import median
from time import perf_counter_ns

from sameplace.games.battle_of_captains import game
from sameplace.games.battle_of_captains.maps import tropical

LEVELS = ("Easy", "Normal", "Hard")


def percentile(samples, fraction):
    return sorted(samples)[max(0, ceil(len(samples) * fraction) - 1)]


def run_match(seed, mode, slots, duration):
    roster = [None] + [LEVELS[(index + seed) % 3] for index in range(slots - 1)]
    match = game.create(
        tropical(slots), game.Rules(duration=duration, mode=mode, early_percent=None), roster, seed
    )
    start = [min(base) for base in match.arena.bases]
    gains = [0] * slots
    capture_ticks = [0] * slots
    stranded = [0] * slots
    active_ticks = [0] * slots
    samples = []
    rng = Random(seed ^ 0xB0C04)
    heading = 0
    while not match.finished:
        tick = match.tick
        if tick % 35 == 0:
            heading = rng.randrange(16)
        owners = match.owners.copy()
        revision = match.map_revision
        begin = perf_counter_ns()
        game.advance(match, {0: game.Input(heading, tick % 300 == 0)})
        samples.append((perf_counter_ns() - begin) / 1_000_000)
        if match.map_revision != revision:
            acquired = [0] * slots
            for old, new in zip(owners, match.owners):
                if new >= 0 and old != new:
                    acquired[new] += 1
            for seat, count in enumerate(acquired):
                gains[seat] += count
                capture_ticks[seat] += int(count > 0)
        for boat in match.boats:
            if boat.status != "alive" or match.tick < boat.protection_until:
                continue
            active_ticks[boat.seat] += 1
            cell = match.arena.cell(*boat.position)
            if not boat.path and match.owners[cell] != boat.seat:
                stranded[boat.seat] += 1
    result = game.result(match)
    for player in result["players"]:
        seat = player["seat"]
        player.update(
            base_cell=start[seat],
            acquired_cells=gains[seat],
            capture_ticks=capture_ticks[seat],
            active_ticks=active_ticks[seat],
            stranded_ticks=stranded[seat],
            winner=seat in result["winners"],
        )
    return {
        "seed": seed,
        "mode": mode,
        "slots": slots,
        "duration": duration,
        "result": result,
        "timing_ms": {
            "median": median(samples),
            "p95": percentile(samples, 0.95),
            "p99": percentile(samples, 0.99),
            "max": max(samples),
            "over_budget": sum(value > 1000 / game.HZ for value in samples),
        },
    }


def summarize(matches):
    rows = []
    for slots in sorted({item["slots"] for item in matches}):
        for mode in sorted({item["mode"] for item in matches}):
            for level in LEVELS:
                players = [
                    (player, item["result"]["water"])
                    for item in matches
                    if item["slots"] == slots and item["mode"] == mode
                    for player in item["result"]["players"]
                    if player["bot"] == level
                ]
                if not players:
                    continue
                active = sum(p["active_ticks"] for p, _ in players)
                count = len(players)
                rows.append(
                    {
                        "slots": slots,
                        "mode": mode,
                        "difficulty": level,
                        "boat_matches": count,
                        "wins_including_ties": sum(p["winner"] for p, _ in players),
                        "mean_final_area_percent": sum(100 * p["area"] / w for p, w in players)
                        / count,
                        "mean_capture_ticks": sum(p["capture_ticks"] for p, _ in players) / count,
                        "mean_deaths": sum(p["deaths"] for p, _ in players) / count,
                        "stranded_percent_of_active_ticks": (
                            100 * sum(p["stranded_ticks"] for p, _ in players) / active
                            if active
                            else None
                        ),
                    }
                )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2])
    parser.add_argument("--slots", type=int, nargs="+", choices=[4, 8], default=[4, 8])
    parser.add_argument(
        "--modes", nargs="+", choices=["aggressive", "guest"], default=["aggressive", "guest"]
    )
    parser.add_argument(
        "--duration", type=int, default=120, choices=range(30, 901), metavar="SECONDS"
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    matches = []
    for slots in args.slots:
        for mode in args.modes:
            for seed in args.seeds:
                item = run_match(seed, mode, slots, args.duration)
                matches.append(item)
                print(f"{slots} {mode} seed={seed}: {item['result']['ticks']} ticks", flush=True)
    report = {"matches": matches, "by_mode_and_difficulty": summarize(matches)}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
