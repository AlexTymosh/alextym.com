"""Provisional deterministic map geometry, not final presentation or balance."""

from math import isqrt

from .geometry import Arena


def tropical(slots):
    if type(slots) is not int or not 1 <= slots <= 8:
        raise ValueError("slots")
    # Approximate equal area per slot, with a minimum for training/duels.
    width = max(24, 2 * isqrt(180 * slots))
    height = width
    left, right = 3, width - 5
    middle = width // 2 - 1
    top, bottom = 3, height - 5
    centers = (
        (middle, top),
        (right, top),
        (right, middle),
        (right, bottom),
        (middle, bottom),
        (left, bottom),
        (left, middle),
        (left, top),
    )
    plans = {
        1: (4,),
        2: (2, 6),
        3: (0, 3, 5),
        4: (1, 3, 5, 7),
        5: (0, 2, 3, 5, 6),
        6: (0, 1, 3, 4, 5, 7),
        7: (0, 1, 2, 3, 4, 5, 6),
        8: tuple(range(8)),
    }
    bases = []
    for index in plans[slots]:
        x, y = centers[index]
        bases.append(frozenset((y + dy) * width + x + dx for dx in (0, 1) for dy in (0, 1)))
    land = frozenset((middle + dy) * width + middle + dx for dx in (-1, 0, 1) for dy in (-1, 0, 1))
    return Arena(width, height, land, tuple(bases))
