"""Canonical double-six tile identifiers and deterministic server-side shuffle."""

from hashlib import sha256
from random import Random

TILES = tuple(f"{a}:{b}" for a in range(7) for b in range(a, 7))
DOUBLES = tuple(f"{a}:{a}" for a in (1, 2, 3, 4, 5, 6, 0))


def pips(tile):
    if tile not in TILES:
        raise ValueError("Invalid tile")
    return tuple(map(int, tile.split(":")))


def shuffled(values, seed, purpose):
    # Host supplies independent entropy pinned outside retryable transactions.
    rng = Random(int.from_bytes(sha256(f"{purpose}\0{seed}".encode()).digest(), "big"))
    result = list(values)
    rng.shuffle(result)
    return result
