"""Pure replacement policy; host owns authenticated presence and transactions.

Retirement is monotone. Replacement changes a human controller, not a seat.
No identity, presence, time, or consent authority is taken from a browser.
"""

from dataclasses import dataclass


class HandoffError(ValueError):
    def __init__(self, code, status=409):
        self.code = code
        self.status = status
        super().__init__(code)


def _require(condition, code, status=409):
    if not condition:
        raise HandoffError(code, status)


@dataclass(frozen=True, slots=True)
class HandoffPlan:
    seat_id: str
    outgoing: str
    incoming: str
    organizer: str
    eligible: tuple[str, ...]
    without_outgoing: bool

    def vote_fields(self):
        return {
            "eligible": list(self.eligible),
            "target": self.incoming,
            "seat_id": self.seat_id,
            "outgoing_uid": self.outgoing,
            "organizer_uid": self.organizer,
            "without_outgoing": self.without_outgoing,
        }

    def verify_vote(self, vote):
        # In-flight legacy unanimous votes may survive deployment only when
        # their electorate still exactly matches the current unanimous policy.
        fields = self.vote_fields()
        for key in ("target", "seat_id"):
            _require(vote.get(key) == fields[key], "VOTE_UNAVAILABLE")
        for key in ("outgoing_uid", "organizer_uid", "without_outgoing"):
            if key in vote:
                _require(vote[key] == fields[key], "VOTE_UNAVAILABLE")
            else:
                _require(not self.without_outgoing, "VOTE_UNAVAILABLE")
        eligible = vote.get("eligible", [])
        accepted = vote.get("accepted", [])
        _require(
            len(eligible) == len(self.eligible)
            and set(eligible) == set(self.eligible)
            and len(accepted) == len(self.eligible)
            and set(accepted) == set(self.eligible),
            "VOTE_UNAVAILABLE",
        )


def plan(record, controllers, seat_id, incoming, live, *, allow_absent=False):
    """Recompute at proposal and commit. A returning outgoing player must consent."""
    _require(
        record["lifecycle"] == "paused" and record["previous_phase"] == "running",
        "NOT_SUPPORTED",
    )
    outgoing = next((s for s in record["seats"] if s["seat_id"] == seat_id), None)
    _require(outgoing is not None and bool(incoming), "INVALID_ROSTER", 422)
    _require(seat_id not in record.get("retired_seats", []), "NOT_SUPPORTED")
    uid = outgoing["uid"]
    organizer = record["organizer"]
    # Transfer the administrative role first; replacing an organizer must not
    # strand the game or implicitly assign room administration to a stranger.
    _require(uid != organizer, "NOT_SUPPORTED")
    occupied = {s["uid"] for s in record["seats"]}
    occupied.update(s["uid"] for s in controllers)
    occupied.add(organizer)
    for item in record.get("occupancy", []):
        occupied.update((item["outgoing"], item["incoming"]))
    _require(incoming not in occupied, "INVALID_ROSTER", 422)
    _require(len(record.get("occupancy", [])) < 32, "ACTIVITY_STORAGE_LIMIT")
    voters = tuple(dict.fromkeys([s["uid"] for s in controllers] + [organizer, incoming]))
    _require(uid in voters, "NOT_SUPPORTED")
    absent = not bool(live(uid))
    if absent:
        _require(
            allow_absent is True and record.get("pause_reason") == "participant_unavailable",
            "PLAYERS_NOT_READY",
        )
        voters = tuple(voter for voter in voters if voter != uid)
    _require(all(live(voter) for voter in voters), "PLAYERS_NOT_READY")
    return HandoffPlan(seat_id, uid, incoming, organizer, voters, absent)


def verify_scope(
    handoff, child, *, scope_id, scope_activity, scope_members, activity_id, public_id
):
    """Require existing admission; never turn replacement into an invitation."""
    if child is None:
        _require(
            scope_id is None and scope_activity is None and scope_members is None,
            "ACTIVITY_NOT_FOUND",
            404,
        )
        return
    _require(
        child["activity_id"] == activity_id
        and scope_id == child["id"]
        and scope_activity == activity_id
        and scope_members is not None
        and set(handoff.eligible) <= set(scope_members)
        and {public_id(uid) for uid in (*handoff.eligible, handoff.outgoing)}
        <= set(child["grants"]),
        "ACTIVITY_NOT_FOUND",
        404,
    )
