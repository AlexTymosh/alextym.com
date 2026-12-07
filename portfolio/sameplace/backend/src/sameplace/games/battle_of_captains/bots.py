"""Bounded deterministic baseline bots, using public board and the same controls."""

from random import Random

from .geometry import HEADINGS, LAND, UNIT


def choose_inputs(match):
    # Lazy import avoids coupling the public domain types to agent implementation.
    from .game import Input

    result = {}
    for boat in match.boats:
        if boat.bot is None or boat.status != "alive":
            continue
        interval = {"Easy": 15, "Normal": 9, "Hard": 6}[boat.bot]
        if match.tick % interval:
            continue
        rng = Random((match.seed << 20) ^ (match.tick << 4) ^ boat.seat)
        x, y = boat.position
        own = [i for i, owner in enumerate(match.owners) if owner == boat.seat]
        target = min(
            own,
            key=lambda c: (match.arena.center(c)[0] - x) ** 2 + (match.arena.center(c)[1] - y) ** 2,
        )
        tx, ty = match.arena.center(target)
        limit = {"Easy": 5, "Normal": 9, "Hard": 13}[boat.bot]
        returning = len(boat.path) >= limit or boat.suspended
        if boat.suspended and boat.path:
            tx, ty = match.arena.center(boat.path[-1])
        scores = []
        for heading, (dx, dy) in enumerate(HEADINGS):
            cell = match.arena.cell(x + dx, y + dy)
            if cell is None or match.owners[cell] == LAND:
                scores.append((-(10**12), heading))
                continue
            score = (
                rng.randrange(128)
                - min((heading - boat.heading) % 16, (boat.heading - heading) % 16) * 12
            )
            if returning:
                score += ((tx - x) * dx + (ty - y) * dy) // UNIT
            elif match.owners[cell] != boat.seat:
                score += 100
            if cell in boat.path and not returning:
                score -= 250
            if (
                boat.bot == "Hard"
                and not returning
                and any(cell in b.path for b in match.boats if b.seat != boat.seat)
            ):
                score += 500
            scores.append((score, heading))
        _, heading = max(scores)
        result[boat.seat] = Input(
            heading, boat.bot == "Hard" and returning and rng.randrange(4) == 0
        )
    return result
