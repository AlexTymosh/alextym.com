"""Meeting-local, revision-fenced Preferans roster and unanimous seat exchange.

Owned by the activity-space lock. No game state, provider I/O or deck transfer.
"""

from time import monotonic


class PredealSeats:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.revision = 0
        self.order = []
        self.dealer = 2
        self.proposal = None

    def reset(self):
        self.order = []
        self.dealer = 2
        self.proposal = None
        self.revision += 1

    def sync(self, joined):
        # A departure invalidates the entire consent scope, not only one vote.
        if self.order and not set(self.order) <= joined:
            self.reset()
        if not self.order and len(joined) == 3:
            self.order = sorted(joined)
            self.revision += 1
        if self.proposal and self.clock() >= self.proposal["expires"]:
            self.proposal = None
            self.revision += 1

    def sync_selected(self, selected, count):
        """Modern variable-size launch only; legacy three-seat sync is unchanged."""
        target = (
            list(selected)
            if type(count) is int
            and 1 <= count <= 10
            and len(selected) == count
            and len(set(selected)) == count
            else []
        )
        if set(target) != set(self.order):
            self.order = target
            self.dealer = 0
            self.proposal = None
            self.revision += 1
        if self.proposal and self.clock() >= self.proposal["expires"]:
            self.proposal = None
            self.revision += 1

    def _check(self, revision):
        if type(revision) is not int or revision != self.revision:
            raise ValueError("STALE_VERSION")

    def select(self, joined, order, revision):
        self._check(revision)
        if self.proposal:
            raise ValueError("VOTE_PENDING")
        if len(order) != 3 or len(set(order)) != 3 or not set(order) <= joined:
            raise ValueError("INVALID_ROSTER")
        # Selecting the same roster cannot bypass an already approved order.
        if set(order) == set(self.order):
            return
        self.order = sorted(order)
        self.dealer = 2
        self.revision += 1

    def configure_dealer(self, dealer):
        if self.proposal:
            raise ValueError("VOTE_PENDING")
        if type(dealer) is not int or dealer not in range(3):
            raise ValueError("INVALID_ROSTER")
        if self.dealer != dealer:
            self.dealer = dealer
            self.revision += 1

    def offer(self, actor, target, revision):
        self._check(revision)
        if self.proposal:
            raise ValueError("VOTE_PENDING")
        if (
            not 2 <= len(self.order) <= 10
            or actor not in self.order
            or target not in self.order
            or actor == target
        ):
            raise ValueError("INVALID_ROSTER")
        self.proposal = {
            "actor": actor,
            "target": target,
            "approved": {actor},
            "expires": self.clock() + 120,
        }
        self.revision += 1

    def vote(self, actor, approve, revision):
        self._check(revision)
        vote = self.proposal
        if not vote or actor not in self.order or type(approve) is not bool:
            raise ValueError("INVALID_ACTIVITY_PHASE")
        if actor in vote["approved"] and (approve or actor != vote["actor"]):
            raise ValueError("INVALID_ACTIVITY_PHASE")
        if not approve:
            self.proposal = None
        else:
            vote["approved"].add(actor)
            if vote["approved"] == set(self.order):
                dealer_id = self.order[self.dealer]
                a, b = self.order.index(vote["actor"]), self.order.index(vote["target"])
                self.order[a], self.order[b] = self.order[b], self.order[a]
                self.dealer = self.order.index(dealer_id)
                self.proposal = None
        self.revision += 1

    def guard_start(self, participants, dealer):
        if self.proposal:
            raise ValueError("VOTE_PENDING")
        if list(participants) != self.order or type(dealer) is not int or dealer != self.dealer:
            raise ValueError("STALE_VERSION")

    def project(self):
        vote = self.proposal
        return {
            "revision": self.revision,
            "order": list(self.order),
            "dealer": self.dealer,
            "proposal": {
                "actor": vote["actor"],
                "target": vote["target"],
                "approved": sorted(vote["approved"]),
            }
            if vote
            else None,
        }
