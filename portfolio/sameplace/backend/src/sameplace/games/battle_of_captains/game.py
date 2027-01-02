"""Authoritative deterministic fixed-step domain, independent of the SDK."""

from dataclasses import dataclass, field
from random import Random

from .geometry import (
    HEADINGS,
    LAND,
    NEUTRAL,
    UNIT,
    Arena,
    capture_candidates,
    course_vector,
    crossings,
    slide,
    swept_near,
)

HZ = 30
SUBSTEPS = 8
RADIUS = 64


@dataclass(frozen=True)
class Rules:
    duration: int = 120
    early_percent: int | None = 50
    mode: str = "aggressive"
    lives: int | None = None
    speed: int = 82  # nearest whole fixed unit to 85% of 96

    def __post_init__(self):
        if type(self.duration) is not int or not 30 <= self.duration <= 900:
            raise ValueError("duration")
        if self.early_percent is not None and (
            type(self.early_percent) is not int or not 1 <= self.early_percent <= 99
        ):
            raise ValueError("early percent")
        if self.mode not in ("aggressive", "guest"):
            raise ValueError("mode")
        if self.lives is not None and (type(self.lives) is not int or not 1 <= self.lives <= 10):
            raise ValueError("lives")
        if type(self.speed) is not int or not 32 <= self.speed <= 256:
            raise ValueError("speed")


@dataclass(frozen=True)
class Input:
    heading: float
    boost: bool = False

    def __post_init__(self):
        if (
            type(self.heading) not in (int, float)
            or not 0 <= self.heading < len(HEADINGS)
            or self.heading * UNIT % 1
        ):
            raise ValueError("heading")
        if type(self.boost) is not bool:
            raise ValueError("boost")


@dataclass
class Boat:
    seat: int
    position: tuple[int, int]
    heading: float
    desired: float
    bot: str | None = None
    status: str = "alive"
    remaining: int | None = None
    anchor: int | None = None
    path: list[int] = field(default_factory=list)
    suspended: bool = False
    protection_until: int = 0
    respawn_at: int = 0
    boost_until: int = 0
    cooldown_until: int = 0
    deaths: int = 0
    kills: int = 0
    peak: int = 0
    largest: int = 0

    def clear_net(self):
        self.anchor = None
        self.path.clear()
        self.suspended = False


@dataclass
class Match:
    arena: Arena
    rules: Rules
    owners: list[int]
    boats: list[Boat]
    seed: int
    tick: int = 0
    paused: bool = False
    finished: bool = False
    winners: tuple[int, ...] = ()
    reason: str | None = None
    map_revision: int = 0

    def areas(self):
        counts = [0] * len(self.boats)
        for owner in self.owners:
            if owner >= 0:
                counts[owner] += 1
        return counts

    @property
    def category(self):
        if len(self.boats) == 1:
            return "training"
        return "mixed" if any(b.bot for b in self.boats) else "human_only"


def create(arena, rules, roster, seed):
    if (
        len(roster) != len(arena.bases)
        or not any(b is None for b in roster)
        or any(b not in (None, "Easy", "Normal", "Hard") for b in roster)
    ):
        raise ValueError("roster")
    if type(seed) is not int:
        raise ValueError("seed")
    if rules.early_percent is not None and (
        100 * (arena.water_count - sum(map(len, arena.bases[1:])))
        <= rules.early_percent * arena.water_count
    ):
        raise ValueError("unreachable early win threshold")
    owners = [LAND if i in arena.land else NEUTRAL for i in range(arena.size)]
    # Stable seed-based assignment of base positions, preserving seat IDs.
    order = list(range(len(roster)))
    Random(seed).shuffle(order)
    arena = Arena(arena.width, arena.height, arena.land, tuple(arena.bases[i] for i in order))
    boats = []
    for seat, (base, bot) in enumerate(zip(arena.bases, roster)):
        for cell in base:
            owners[cell] = seat
        pos = arena.center(min(base))
        dx, dy = arena.width * UNIT // 2 - pos[0], arena.height * UNIT // 2 - pos[1]
        heading = max(range(len(HEADINGS)), key=lambda h: dx * HEADINGS[h][0] + dy * HEADINGS[h][1])
        boats.append(Boat(seat, pos, heading, heading, bot, remaining=rules.lives, peak=len(base)))
    return Match(arena, rules, owners, boats, seed)


def _immune(match, boat):
    return match.tick < boat.protection_until


def _blocked_net(match, seat, cell):
    owner = match.owners[cell]
    return owner != seat and (
        cell in match.arena.protected or (match.rules.mode == "guest" and owner != NEUTRAL)
    )


def _kill(match, boat):
    boat.deaths += 1
    boat.clear_net()
    boat.boost_until = 0
    if boat.remaining is not None:
        boat.remaining -= 1
    if boat.remaining == 0:
        boat.status = "eliminated"
    else:
        boat.status = "respawning"
        boat.respawn_at = match.tick + 5 * HZ


def _entry(match, boat, old, cell):
    """Update one continuous net; return a pending closure, never mutate ownership."""
    if _immune(match, boat):
        boat.clear_net()
        return None
    seat = boat.seat
    own = match.owners[cell] == seat
    if boat.suspended:
        if boat.path and cell == boat.path[-1]:
            boat.suspended = False
            return None
        if not _blocked_net(match, seat, cell):
            boat.clear_net()
        return None
    if own:
        closure = (boat.anchor, tuple(boat.path), cell) if boat.anchor is not None else None
        boat.clear_net()
        return closure
    if _blocked_net(match, seat, cell):
        if boat.path:
            boat.suspended = True
        else:
            boat.clear_net()
        return None
    if boat.anchor is None:
        if match.owners[old] == seat:
            boat.anchor = old
        else:
            return None
    if cell in boat.path:
        del boat.path[boat.path.index(cell) + 1 :]
    else:
        boat.path.append(cell)
    return None


def resolve_entries(match, entries):
    """Simultaneous cell entries at one exact substep time; cuts precede closure.

    Entries: (seat, previous cell, new cell); supplied only by trusted simulation.
    """
    if match.finished:
        return False
    active = [
        (match.boats[s], old, cell) for s, old, cell in entries if match.boats[s].status == "alive"
    ]
    nets = {}
    for b in match.boats:
        if b.status == "alive":
            for c in b.path:
                nets.setdefault(c, set()).add(b.seat)
    hits = {}
    for boat, _, cell in active:
        if not _immune(match, boat):
            for victim in nets.get(cell, set()) - {boat.seat}:
                if not _immune(match, match.boats[victim]):
                    hits.setdefault(victim, set()).add(boat.seat)
    for victim, attackers in hits.items():
        # Exact multi-attacker tie earns no individual kill credit; one death only.
        if len(attackers) == 1:
            match.boats[next(iter(attackers))].kills += 1
        _kill(match, match.boats[victim])
    claims = {}
    laid = {}
    for boat, old, cell in active:
        if boat.status != "alive":
            continue
        closure = _entry(match, boat, old, cell)
        if boat.path and not boat.suspended and boat.path[-1] == cell:
            laid.setdefault(cell, set()).add(boat.seat)
        if closure is not None:
            anchor, path, end = closure
            claims[boat.seat] = capture_candidates(
                match.arena, match.owners, boat.seat, anchor, path, end, match.rules.mode
            )
    # Same-time placement of two new nets into the same discrete cell.
    for seats in laid.values():
        if len(seats) > 1:
            for seat in seats:
                if len(seats) == 2:
                    match.boats[seat].kills += 1
                _kill(match, match.boats[seat])
    counts = {}
    for seat, cells in claims.items():
        for cell in cells:
            counts.setdefault(cell, []).append(seat)
    gained = {}
    for cell, seats in counts.items():
        if len(seats) == 1:
            seat = seats[0]
            if match.owners[cell] != seat:
                match.owners[cell] = seat
                gained[seat] = gained.get(seat, 0) + 1
    if gained:
        match.map_revision += 1
        areas = match.areas()
        for boat in match.boats:
            boat.peak = max(boat.peak, areas[boat.seat])
            boat.largest = max(boat.largest, gained.get(boat.seat, 0))
            if boat.anchor is not None and (
                match.owners[boat.anchor] != boat.seat
                or any(
                    match.owners[c] == boat.seat or _blocked_net(match, boat.seat, c)
                    for c in boat.path
                )
            ):
                boat.clear_net()
    return bool(gained)


def _finish(match, reason, candidates):
    areas = match.areas()
    if candidates:
        best = max((areas[b.seat], b.kills) for b in candidates)
        match.winners = tuple(b.seat for b in candidates if (areas[b.seat], b.kills) == best)
    match.finished = True
    match.reason = reason


def _check_finish(match, *, deadline=False):
    if match.finished:
        return
    candidates = [b for b in match.boats if b.status in ("alive", "respawning")]
    if not candidates:
        _finish(match, "no_survivors", [])
    elif match.rules.early_percent is not None and match.category != "training":
        areas = match.areas()
        winners = [
            b
            for b in candidates
            if 100 * areas[b.seat] > match.rules.early_percent * match.arena.water_count
        ]
        if winners:
            _finish(match, "threshold", winners)
    if deadline and not match.finished:
        _finish(match, "time", candidates)


def _near(a, b):
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 < (2 * RADIUS) ** 2


def _respawn(match, boat):
    occupied = [b.position for b in match.boats if b.status == "alive"]
    nets = {c for b in match.boats for c in b.path}
    base = match.arena.bases[boat.seat]
    origin = match.arena.center(min(base))
    candidates = [i for i, owner in enumerate(match.owners) if owner == boat.seat]

    def priority(cell):
        x, y = match.arena.center(cell)
        return (cell not in base, abs(x - origin[0]) + abs(y - origin[1]), cell)

    for cell in sorted(candidates, key=priority):
        pos = match.arena.center(cell)
        if cell not in nets and not any(_near(pos, p) for p in occupied):
            boat.position = pos
            boat.status = "alive"
            boat.protection_until = match.tick + 3 * HZ
            boat.boost_until = 0
            return
    # Never overlap a boat or teleport through obstacles. Retry next tick.


def retire(match, seat):
    """Trusted runtime DNF event. Real-time grace is owned by BOC02/03."""
    if match.finished:
        return
    boat = match.boats[seat]
    if boat.status not in ("alive", "respawning"):
        return
    boat.status = "dnf"
    boat.clear_net()
    changed = False
    for i, owner in enumerate(match.owners):
        if owner == seat:
            match.owners[i] = NEUTRAL
            changed = True
    if changed:
        match.map_revision += 1
    _check_finish(match)


def _turn(current, target):
    # 8.4375 degrees per tick, with no overshoot on short turns.
    circle = len(HEADINGS)
    diff = (target - current) % circle
    if diff > circle / 2:
        diff -= circle
    return (current + max(-0.375, min(0.375, diff))) % circle


def _trunc(n, d):
    return n // d if n >= 0 else -((-n) // d)


def _colliding(old, moves):
    seats = sorted(old)
    collisions = set()
    for index, seat in enumerate(seats):
        for other in seats[index + 1 :]:
            if swept_near(old[seat], moves[seat], old[other], moves[other], 2 * RADIUS):
                collisions.update((seat, other))
    return collisions


def _advance_motion(match, old, moves):
    """Resolve a collision-free segment in exact cell-entry order."""
    events = {}
    occupied_cells = {seat: match.arena.cell(*pos) for seat, pos in old.items()}
    for seat, pos in old.items():
        prev = occupied_cells[seat]
        previous_when = None
        wave = 0
        for when, cell in crossings(match.arena, pos, moves[seat]):
            wave = wave + 1 if when == previous_when else 0
            events.setdefault((when, wave), []).append((seat, prev, cell))
            previous_when = when
            prev = cell
    for key in sorted(events):
        entries = events[key]
        for seat, _, cell in entries:
            if match.boats[seat].status == "alive":
                occupied_cells[seat] = cell
        resolve_entries(match, entries)
        _check_finish(match)
        if match.finished:
            # Freeze surviving boats at the terminal event, not at the end of
            # the segment (which may contain unprocessed crossings).
            when, _ = key
            for seat, pos in old.items():
                boat = match.boats[seat]
                if boat.status != "alive":
                    continue
                cell = occupied_cells[seat]
                cx, cy = cell % match.arena.width, cell // match.arena.width
                x, y = (
                    a + _trunc((b - a) * when.numerator, when.denominator)
                    for a, b in zip(pos, moves[seat])
                )
                boat.position = (
                    max(cx * UNIT, min((cx + 1) * UNIT - 1, x)),
                    max(cy * UNIT, min((cy + 1) * UNIT - 1, y)),
                )
            return
    for seat, pos in moves.items():
        if match.boats[seat].status == "alive":
            match.boats[seat].position = pos


def _resolve_motion(match, old, moves):
    """Fast path for ordinary motion; refine potential contact to one fixed unit.

    In a contact segment, preserve earlier net crossings before rejecting the
    first unsafe quantum. Reverse each blocked boat once and stop its motion
    for the remainder of this segment. At a quantum tie, collision wins.
    No continuous impulse solver is claimed; contact order has one-unit spatial
    precision and discrete corner traversal still follows geometry.crossings.
    """
    if not _colliding(old, moves):
        _advance_motion(match, old, moves)
        return
    quanta = max(
        1,
        max(abs(b - a) for seat, pos in old.items() for a, b in zip(pos, moves[seat])),
    )
    blocked = set()
    for quantum in range(1, quanta + 1):
        current = {
            seat: match.boats[seat].position for seat in old if match.boats[seat].status == "alive"
        }
        proposed = {}
        for seat, pos in current.items():
            if seat in blocked:
                proposed[seat] = pos
                continue
            delta = tuple(
                _trunc((b - a) * quantum, quanta) - _trunc((b - a) * (quantum - 1), quanta)
                for a, b in zip(old[seat], moves[seat])
            )
            proposed[seat] = slide(match.arena, pos, delta)
        # Reject all new contacts symmetrically. A rejected motion can
        # cause another contact, so iterate until all movers are safe.
        while True:
            added = _colliding(current, proposed) - blocked
            if not added:
                break
            blocked.update(added)
            for seat in added:
                proposed[seat] = current[seat]
                boat = match.boats[seat]
                boat.heading = (boat.heading + len(HEADINGS) // 2) % len(HEADINGS)
                boat.desired = boat.heading
        _advance_motion(match, current, proposed)
        if match.finished:
            return


def advance(match, inputs=None):
    """Advance precisely one game tick, with no wall clock or I/O."""
    if match.finished or match.paused:
        return
    inputs = {} if inputs is None else dict(inputs)
    if any(
        type(s) is not int
        or not 0 <= s < len(match.boats)
        or not isinstance(v, Input)
        or match.boats[s].bot is not None
        for s, v in inputs.items()
    ):
        raise ValueError("invalid human input")
    from .bots import choose_inputs

    inputs.update(choose_inputs(match))
    for boat in match.boats:
        if boat.status == "respawning" and match.tick >= boat.respawn_at:
            _respawn(match, boat)
        if boat.status != "alive":
            continue
        command = inputs.get(boat.seat)
        if command is not None:
            boat.desired = command.heading
            if command.boost and match.tick >= boat.cooldown_until and not _immune(match, boat):
                boat.boost_until = match.tick + 2 * HZ
                boat.cooldown_until = match.tick + 10 * HZ
        boat.heading = _turn(boat.heading, boat.desired)
    for step in range(SUBSTEPS):
        alive = [b for b in match.boats if b.status == "alive"]
        old = {b.seat: b.position for b in alive}
        moves = {}
        for b in alive:
            speed = match.rules.speed * (3 if match.tick < b.boost_until else 2)
            hx, hy = course_vector(b.heading)
            d = 2 * UNIT * SUBSTEPS
            delta = tuple(
                _trunc(v * speed * (step + 1), d) - _trunc(v * speed * step, d) for v in (hx, hy)
            )
            moves[b.seat] = slide(match.arena, b.position, delta)
        _resolve_motion(match, old, moves)
        if match.finished:
            break
    match.tick += 1
    _check_finish(match, deadline=match.tick >= match.rules.duration * HZ)


def result(match):
    if not match.finished:
        raise ValueError("match not finished")
    areas = match.areas()
    return {
        "reason": match.reason,
        "winners": list(match.winners),
        "ticks": match.tick,
        "category": match.category,
        "water": match.arena.water_count,
        "players": [
            {
                "seat": b.seat,
                "bot": b.bot,
                "status": b.status,
                "area": areas[b.seat],
                "peak": b.peak,
                "largest": b.largest,
                "deaths": b.deaths,
                "kills": b.kills,
            }
            for b in match.boats
        ],
    }


def project(match):
    """Detached logical public view; transport authorization is not a domain duty."""
    areas = match.areas()
    return {
        "tick": match.tick,
        "remaining_ticks": max(0, match.rules.duration * HZ - match.tick),
        "paused": match.paused,
        "finished": match.finished,
        "map_revision": match.map_revision,
        "width": match.arena.width,
        "height": match.arena.height,
        "owners": list(match.owners),
        "protected": sorted(match.arena.protected),
        "boats": [
            {
                "seat": b.seat,
                "bot": b.bot,
                "status": b.status,
                "position": list(b.position) if b.status == "alive" else None,
                "heading": b.heading,
                "area": areas[b.seat],
                "path": list(b.path),
                "anchor": b.anchor,
                "suspended": b.suspended,
                "remaining_lives": b.remaining,
                "protected_ticks": max(0, b.protection_until - match.tick),
                "respawn_ticks": max(0, b.respawn_at - match.tick)
                if b.status == "respawning"
                else 0,
                "boost_ticks": max(0, b.boost_until - match.tick),
                "cooldown_ticks": max(0, b.cooldown_until - match.tick),
                "kills": b.kills,
                "deaths": b.deaths,
            }
            for b in match.boats
        ],
    }
