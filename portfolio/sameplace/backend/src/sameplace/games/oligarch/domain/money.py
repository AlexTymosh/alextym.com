"""Exact integer accounting in base units and scaled game currency."""

MAX_SAFE = 2**53 - 1
# Candidate v1 bounds; not a final Owner-approved ruleset.
MAX_MULTIPLIER = 1000
MAX_BASE = 1_000_000


class RuleError(ValueError):
    """Stable domain error, independent of the transport."""


def require(condition, code="INVALID_RULES"):
    if not condition:
        raise RuleError(code)


def integer(value, low=0, high=MAX_SAFE):
    require(type(value) is int and low <= value <= high, "INVALID_INTEGER")
    return value


def scale(value, multiplier):
    integer(value, 0, MAX_BASE)
    integer(multiplier, 1, MAX_MULTIPLIER)
    return integer(value * multiplier)


def ratio(value, numerator, denominator, *, round_up):
    integer(value)
    integer(numerator, 0, MAX_SAFE)
    integer(denominator, 1, MAX_SAFE)
    require(type(round_up) is bool)
    quotient, remainder = divmod(value * numerator, denominator)
    return integer(quotient + int(round_up and remainder != 0))
