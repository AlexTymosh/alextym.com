"""Compact, self-contained Captains ownership grid (no delta dependency)."""

from itertools import groupby


MAX_CELLS = 128 * 128


def encode_owners(owners):
    """Encode -2..7 as 0..9, choosing the shorter of dense and run-length forms."""
    if not 1 <= len(owners) <= MAX_CELLS:
        raise ValueError("ownership size")
    digits = "".join(chr(50 + owner) for owner in owners)
    if not digits.isascii() or not digits.isdecimal():
        raise ValueError("ownership value")
    runs = ",".join(f"{digit}:{len(list(group))}" for digit, group in groupby(digits))
    return "r1:" + runs if len(runs) < len(digits) else "d1:" + digits
