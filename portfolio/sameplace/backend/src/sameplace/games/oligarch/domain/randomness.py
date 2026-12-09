"""Deterministic domain-separated server randomness, with no client entropy authority."""

from hashlib import sha256
from random import Random

from .edition import identifier
from .money import integer, require


def generator(seed, purpose, ordinal):
    require(isinstance(seed, str) and 1 <= len(seed) <= 256, "INVALID_SEED")
    identifier(purpose)
    integer(ordinal)
    data = f"oligarch_v1\0{purpose}\0{ordinal}\0{seed}".encode("utf-8")
    return Random(int.from_bytes(sha256(data).digest(), "big"))


def dice(seed, ordinal):
    rng = generator(seed, "dice", ordinal)
    return rng.randint(1, 6), rng.randint(1, 6)


def shuffle(values, seed, purpose, ordinal=0):
    result = list(values)
    generator(seed, purpose, ordinal).shuffle(result)
    return tuple(result)
