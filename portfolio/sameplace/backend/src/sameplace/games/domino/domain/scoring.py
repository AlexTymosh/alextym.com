"""Integer valuation, allocation, recording threshold and ranking."""

from .tiles import pips


def value(hand, rules):
    remaining = set(hand)
    if not remaining:
        return 0
    for c in rules["combinations"]:
        if c["mode"] == "exact" and remaining == set(c["tiles"]):
            return c["value"]
    result = 0
    for c in sorted(rules["combinations"], key=lambda c: -c["priority"]):
        if c["mode"] == "contains" and set(c["tiles"]) <= remaining:
            result += c["value"]
            remaining.difference_update(c["tiles"])
    return result + sum(rules["values"].get(t, sum(pips(t))) for t in remaining)


def units(state):
    return list(dict.fromkeys(state["teams"][s] for s in state["active"]))


def residuals(state):
    rules = state["rules"]
    out = {}
    for u in units(state):
        hands = [state["hands"][s] for s in state["active"] if state["teams"][s] == u]
        out[u] = (
            value([t for h in hands for t in h], rules)
            if rules["team_valuation"] == "combined"
            else sum(value(h, rules) for h in hands)
        )
    return out


def allocate(rest, winners, formula, ties):
    order = sorted(rest)
    low = min(rest.values())
    high = max(rest.values())
    worst = [u for u in order if rest[u] == high]
    winners = [u for u in order if u in winners]
    total = sum(rest.values())
    others = sum(rest[u] for u in order if u not in winners)
    out = dict.fromkeys(order, 0)

    def distribute(targets, amount):
        if ties == "full":
            for u in targets:
                out[u] = amount
        else:
            q, r = divmod(amount, len(targets))
            for i, u in enumerate(targets):
                out[u] = q + int(i < r)

    if formula == "own":
        return dict(rest)
    if formula == "others":
        return {u: rest[u] if u not in winners else 0 for u in order}
    if formula == "worst_own":
        return {u: rest[u] if u in worst else 0 for u in order}
    if formula == "difference":
        return {u: rest[u] - low for u in order}
    if formula == "worst_all":
        distribute(worst, total)
    elif formula == "worst_others":
        distribute(worst, others)
    elif formula == "winner_others":
        distribute(winners, others)
    elif formula == "winner_all":
        distribute(winners, total)
    elif formula == "winner_net":
        for u in winners:
            out[u] = max(0, others - rest[u])
    elif formula == "winner_difference":
        if any(rest[u] != low for u in winners):
            raise ValueError("Winner difference requires minimum residual")
        distribute(winners, sum(v - low for v in rest.values()))
    else:
        raise ValueError("Unknown scoring formula")
    return out


def record_threshold(amount, memory, opened, rules, won=False):
    q = rules["threshold"]
    if opened or not q:
        return amount, 0, True
    if (rules["memory_reset"] == "win" and won) or (rules["memory_reset"] == "zero" and not amount):
        memory = 0
    mode = rules["threshold_mode"]
    if mode == "discard":
        return (amount, 0, True) if amount >= q else (0, 0, False)
    combined = memory + amount
    if (mode == "accumulate" and combined >= q) or (mode == "large" and amount >= q):
        return combined, 0, True
    return 0, combined, False


def candidate(state):
    active = units(state)
    scores = state["scores"]
    mode = state["rules"]["ending"]
    target = state["rules"]["target"]
    hit = [u for u in active if scores[u] >= target]
    if not hit:
        return None
    if mode == "elimination":
        survivors = [u for u in active if u not in hit]
        if len(survivors) > 1:
            return {"eliminate": hit, "final": False}
        pool = survivors or active
    elif mode == "first_loser":
        pool = [u for u in active if u not in hit]
    else:
        pool = hit
    positive = mode == "first_winner"
    best = (max if positive else min)([scores[u] for u in pool], default=None)
    winners = [u for u in pool if scores[u] == best]
    # A later confirmed elimination wave ranks above any earlier wave.
    wave = state["eliminated"]

    def key(u):
        return (
            -wave.get(u, max(wave.values(), default=0) + 1),
            -scores[u] if positive else scores[u],
        )

    places = {u: 1 + sum(key(v) < key(u) for v in scores) for u in scores}
    statuses = {
        u: (
            "winner"
            if u in winners
            else "loser"
            if mode != "first_loser" or u in hit
            else "survivor"
        )
        for u in scores
    }
    return {
        "final": True,
        "places": places,
        "statuses": statuses,
        "winners": winners,
        "scores": dict(scores),
        "rounds": state["round"],
    }
