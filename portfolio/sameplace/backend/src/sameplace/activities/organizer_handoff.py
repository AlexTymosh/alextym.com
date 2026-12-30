"""Server-owned organizer succession; never grants a seat, ACL or location.

The meeting-local tracker uses the existing 90s recovery interval. Only proven
voluntary activity departure bypasses grace. No provider IO or periodic writes.
"""

GRACE_SECONDS = 90
OFFER_SECONDS = 120
MAX_DEPARTURES = 100
DEPUTY_ACTIONS = frozenset({"deputy_propose", "deputy_accept", "deputy_clear", "organizer_claim"})


class DepartureGrace:
    def __init__(self, clock):
        self.clock = clock
        self.deadlines = {}

    def arrive(self, members):
        for uid in members:
            self.deadlines.pop(uid, None)

    def leave(self, uid, *, voluntary=False):
        now = self.clock()
        if voluntary:
            self.deadlines[uid] = now
        else:
            self.deadlines.setdefault(uid, now + GRACE_SECONDS)
        while len(self.deadlines) > MAX_DEPARTURES:
            self.deadlines.pop(next(iter(self.deadlines)))

    def reconcile(self, joined, live):
        self.arrive(joined & live)
        for uid in sorted(joined - live):
            self.leave(uid)

    def confirmed(self, joined):
        now = self.clock()
        return tuple(
            sorted(uid for uid, due in self.deadlines.items() if uid not in joined and now >= due)
        )


def successor(organizer, departed, eligible, deputy=None, claim=None):
    """An accepted, eligible deputy has priority; otherwise require explicit claim.

    A missing or ineligible deputy cannot be silently replaced by an arbitrary
    guest. Eligibility is computed by the caller from fresh ACL/scope/entitlement.
    """
    if organizer not in departed:
        return None
    if deputy != organizer and deputy in eligible:
        return deputy
    if claim != organizer and claim in eligible:
        return claim
    return None
