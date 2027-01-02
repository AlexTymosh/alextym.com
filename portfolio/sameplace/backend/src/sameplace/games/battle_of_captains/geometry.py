"""Integer-grid ownership and fixed-point movement helpers."""

from collections import deque
from dataclasses import dataclass
from fractions import Fraction
from functools import cached_property
from math import isqrt

NEUTRAL = -1
LAND = -2
UNIT = 256
# Clockwise from east, scaled by 256. No platform-dependent trigonometry.
HEADINGS = (
    (256, 0),
    (237, 98),
    (181, 181),
    (98, 237),
    (0, 256),
    (-98, 237),
    (-181, 181),
    (-237, 98),
    (-256, 0),
    (-237, -98),
    (-181, -181),
    (-98, -237),
    (0, -256),
    (98, -237),
    (181, -181),
    (237, -98),
)


def course_vector(heading):
    """Interpolate compass sectors and normalise using integer arithmetic."""
    sector = int(heading)
    fraction = int((heading - sector) * UNIT)
    if not fraction:
        return HEADINGS[sector]
    a, b = HEADINGS[sector], HEADINGS[(sector + 1) % len(HEADINGS)]
    x, y = (u * (UNIT - fraction) + v * fraction for u, v in zip(a, b, strict=True))
    length = isqrt(x * x + y * y)
    return round(x * UNIT / length), round(y * UNIT / length)


@dataclass(frozen=True)
class Arena:
    width: int
    height: int
    land: frozenset[int]
    bases: tuple[frozenset[int], ...]

    def __post_init__(self):
        if not (4 <= self.width <= 128 and 4 <= self.height <= 128):
            raise ValueError("arena dimensions")
        if not 1 <= len(self.bases) <= 8:
            raise ValueError("base count")
        seen = set(self.land)
        if not seen <= set(range(self.size)):
            raise ValueError("land out of range")
        for base in self.bases:
            if not base or len(base) != len(self.bases[0]) or seen & base:
                raise ValueError("invalid base")
            if not base <= set(range(self.size)):
                raise ValueError("base out of range")
            seen.update(base)
        if len(seen) >= self.size:
            raise ValueError("no neutral water")
        water = set(range(self.size)) - self.land
        if len(flood(self, water, [min(water)])) != len(water):
            raise ValueError("disconnected water")
        for base in self.bases:
            if len(flood(self, base, [min(base)])) != len(base):
                raise ValueError("disconnected base")

    @property
    def size(self):
        return self.width * self.height

    @property
    def water_count(self):
        return self.size - len(self.land)

    @cached_property
    def protected(self):
        return frozenset().union(*self.bases)

    def index(self, x, y):
        if 0 <= x < self.width and 0 <= y < self.height:
            return y * self.width + x
        return None

    def cell(self, x, y):
        return self.index(x // UNIT, y // UNIT)

    def center(self, cell):
        return ((cell % self.width) * UNIT + UNIT // 2, (cell // self.width) * UNIT + UNIT // 2)

    @cached_property
    def adjacency(self):
        result = []
        for cell in range(self.size):
            x, y = cell % self.width, cell // self.width
            neighbors = []
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                other = self.index(x + dx, y + dy)
                if other is not None:
                    neighbors.append(other)
            result.append(tuple(neighbors))
        return tuple(result)

    def neighbors(self, cell):
        return self.adjacency[cell]

    @cached_property
    def coastline(self):
        # Inland islands cannot turn an enclosed pocket into exterior water.
        border = {i for i in range(self.size) if len(self.neighbors(i)) < 4}
        outside = flood(self, set(self.land), border)
        return border | {n for i in outside for n in self.neighbors(i) if n not in self.land}

    def edge(self, cell):
        return cell in self.coastline


def flood(arena, allowed, seeds):
    visited = set(seeds) & allowed
    queue = deque(visited)
    while queue:
        for other in arena.neighbors(queue.popleft()):
            if other in allowed and other not in visited:
                visited.add(other)
                queue.append(other)
    return visited


def capture_candidates(arena, owners, seat, anchor, path, end, mode):
    """Only new pockets cut off from exterior, plus their continuous closing trail.

    Four-connected water; land/owned cells are walls. Foreign bases/ownership
    remain traversable for topology, but are filtered from claims as required.
    Old enclosed pockets never become claims. No new pocket => no capture.
    For edge splits retain all equally largest exterior components (provisional).
    """
    if not path or len(set(path)) != len(path) or owners[anchor] != seat or owners[end] != seat:
        return set()
    chain = (anchor, *path, end)
    if any(b not in arena.neighbors(a) for a, b in zip(chain, chain[1:])):
        return set()
    if any(owners[c] == LAND or owners[c] == seat for c in path):
        return set()
    protected = arena.protected
    if any(c in protected or (mode == "guest" and owners[c] != NEUTRAL) for c in path):
        return set()
    outside = {i for i, o in enumerate(owners) if o not in (LAND, seat)}
    # The contiguous path belongs to exactly one original open component.
    before = flood(arena, outside, [path[0]])
    if not any(arena.edge(i) for i in before):
        return set()  # already enclosed, not newly captured
    remaining = before - set(path)
    pockets = []
    exterior = []
    while remaining:
        component = flood(arena, remaining, [next(iter(remaining))])
        remaining.difference_update(component)
        if any(arena.edge(i) for i in component):
            exterior.append(component)
        else:
            pockets.append(component)
    # If a path cuts the board against its outer boundary, keep the largest
    # outside component(s). Equal-largest areas remain neutral/unchanged.
    # This provisional tie convention avoids arbitrary coordinate priority.
    largest = max(map(len, exterior), default=0)
    pockets.extend(component for component in exterior if len(component) < largest)
    enclosed = set().union(*pockets)
    if not enclosed:
        return set()
    claims = (enclosed | set(path)) - protected
    if mode == "guest":
        claims = {i for i in claims if owners[i] == NEUTRAL}
    return claims


def crossings(arena, old, new):
    """List exact fractions and cardinal cell entries along a short segment.

    Corner ties resolve x then y; callers bound displacement below one cell.
    """
    x, y = old
    nx, ny = new
    cx, cy = x // UNIT, y // UNIT
    events = []
    for axis, a, b in ((0, x, nx), (1, y, ny)):
        if a // UNIT == b // UNIT:
            continue
        direction = 1 if b > a else -1
        boundary = (a // UNIT + (direction > 0)) * UNIT
        events.append((Fraction(boundary - a, b - a), axis, direction))
    result = []
    for t, axis, direction in sorted(events):
        if axis == 0:
            cx += direction
        else:
            cy += direction
        result.append((t, arena.index(cx, cy)))
    return result


def slide(arena, old, delta):
    """Try full motion, then tangential components; never enter blocked cells."""
    dx, dy = delta
    x, y = old
    for nx, ny in ((x + dx, y + dy), (x + dx, y), (x, y + dy), old):
        cells = [c for _, c in crossings(arena, old, (nx, ny))]
        if all(c is not None and c not in arena.land for c in cells):
            return nx, ny
    return old


def swept_near(a, end_a, b, end_b, distance):
    """Exact relative-segment distance, without square roots or floats."""
    rx, ry = a[0] - b[0], a[1] - b[1]
    dx = end_a[0] - a[0] - end_b[0] + b[0]
    dy = end_a[1] - a[1] - end_b[1] + b[1]
    squared = rx * rx + ry * ry
    length = dx * dx + dy * dy
    dot = rx * dx + ry * dy
    bound = distance * distance
    if not length or dot >= 0:
        return squared < bound
    if -dot >= length:
        return (rx + dx) ** 2 + (ry + dy) ** 2 < bound
    return squared * length - dot * dot < bound * length
