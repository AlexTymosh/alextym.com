"""Deterministic coastlines and spawn layouts by total boat count."""

from math import isqrt

from .geometry import Arena


def coast_margin(slots, width, height, y):
    """Symmetric row insets, sampled at cell centres."""
    if slots in (3, 6):
        return width * abs(2 * y + 1 - height) // (4 * height)
    if slots == 5:
        shoulder = (height + 1) // 3
        if y < shoulder:
            return width * (2 * (shoulder - y) - 1) // (4 * shoulder)
        return width * (2 * (y - shoulder) + 1) // (10 * (height - shoulder))
    return 0


def tropical(slots):
    if type(slots) is not int or not 1 <= slots <= 8:
        raise ValueError("slots")
    # Approximate equal area per slot, with a minimum for training/duels.
    size = max(24, 2 * isqrt(180 * slots))
    width, height = (size, size) if slots >= 7 else (size * 13 // 10, size * 4 // 5)
    # Inscribe the spawn ring in world coordinates, before camera tilt.
    # Percentages account for the 13:8 world aspect ratio.
    hexagon = ((36, 12), (64, 12), (77, 50), (64, 88), (36, 88), (23, 50))
    rectangle = ((12, 16), (88, 16), (88, 84), (12, 84))
    octagon = ((50, 8), (90, 10), (92, 50), (90, 90), (50, 92), (10, 90), (8, 50), (10, 10))
    plans = {
        1: ((50, 84),),
        2: ((12, 50), (88, 50)),
        3: hexagon[::2],
        4: rectangle,
        5: ((50, 10), (73, 38), (64, 82), (36, 82), (27, 38)),
        6: hexagon,
        7: octagon[:7],
        8: octagon,
    }
    bases = []
    for u, v in plans[slots]:
        x, y = (width * u + 50) // 100 - 1, (height * v + 50) // 100 - 1
        bases.append(frozenset((y + dy) * width + x + dx for dx in (0, 1) for dy in (0, 1)))
    land = {(height // 2 + dy) * width + width // 2 + dx for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
    for y in range(height):
        for x in range(coast_margin(slots, width, height, y)):
            land.update((y * width + x, (y + 1) * width - 1 - x))
    return Arena(width, height, frozenset(land), tuple(bases))
