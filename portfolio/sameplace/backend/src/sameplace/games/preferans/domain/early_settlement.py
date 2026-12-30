"""Owner-approved open-pool valuation. Read-only; never posts ledger entries."""


def pool_adjusted_pairs(pairs, pool):
    """Each earned pool point is worth five vists against each opponent."""
    if len(pool) != 3 or len(pairs) != 3 or any(len(row) != 3 for row in pairs):
        raise ValueError("Exactly three players required")
    if any(type(n) is not int or n < 0 for n in pool):
        raise ValueError("Invalid pool balances")
    if any(type(n) is not int for row in pairs for n in row):
        raise ValueError("Invalid directed pairwise settlement")
    if any(pairs[i][j] != -pairs[j][i] for i in range(3) for j in range(3)):
        raise ValueError("Invalid directed pairwise settlement")
    return tuple(tuple(pairs[i][j] + 5 * (pool[i] - pool[j]) for j in range(3)) for i in range(3))
