"""Ephemeral cues from current authorized player projections only.

The caller owns Hub.lock. No private engine data, provider I/O, game revision
mutation, durable writes or new transport. Cache only already-visible defender
cards, not full projections. Invalidate on room, activity or connection changes.
"""


def card_key(owner, card):
    if (
        type(owner) is not int
        or owner not in range(3)
        or not isinstance(card, dict)
        or set(card) != {"suit", "rank"}
        or card["suit"] not in ("S", "C", "D", "H")
        or type(card["rank"]) is not int
        or not 7 <= card["rank"] <= 14
    ):
        return None
    return owner, card["suit"], card["rank"]


def mark(key):
    owner, suit, rank = key
    return {"owner": owner, "card": {"suit": suit, "rank": rank}}


def eligible(view):
    if (
        not view
        or view.get("role") != "player"
        or view.get("lifecycle") != "running"
        or view.get("module", {}).get("module_id") != "preferans"
    ):
        return None
    d = view.get("view") or {}
    seat, declarer = d.get("my_seat"), d.get("declarer")
    if (
        type(seat) is not int
        or seat not in range(3)
        or type(declarer) is not int
        or declarer not in range(3)
        or seat == declarer
        or d.get("session_phase") != "playing"
        or d.get("phase") not in {"play", "opening_lead"}
        or d.get("is_passout")
        or d.get("claim")
        or d.get("shared_overlay")
    ):
        return None
    controls = d.get("controls") or {}
    if controls.get("paused") or controls.get("undo"):
        return None
    kind = (d.get("contract") or {}).get("kind")
    if kind not in {"misere", "misere_no_widow"} and not (
        kind in {"regular", "ten_no_widow"}
        and d.get("mode") == "open"
        and "vist" in (d.get("defense") or [])
    ):
        return None
    visible = set()
    for owner, cards in [
        (seat, d.get("hand") or []),
        *[(h.get("seat"), h.get("cards") or []) for h in d.get("open_hands", [])],
    ]:
        if owner != declarer:
            for card in cards:
                key = card_key(owner, card)
                if key is not None:
                    visible.add(key)
    if len(visible) > 20:
        return None
    return seat, declarer, view["revision"], visible


class Hints:
    def __init__(self, scope):
        self.scope = scope
        self.players = {}
        self.raised = set()

    def remember(self, uid, view):
        connections = dict(self.scope[6]) if len(self.scope) > 6 else None
        value = (
            eligible(view) if connections is None or len(connections.get(uid, ())) == 1 else None
        )
        if value is None:
            changed = self.players.pop(uid, None) is not None
            if changed:
                self.raised.clear()
            return changed
        if self.players.get(uid) == value:
            return False
        self.players[uid] = value
        self.raised.clear()
        return True

    def shared(self, uid):
        actor = self.players.get(uid)
        if actor is None:
            return None
        seat, declarer, revision, visible = actor
        peers = [
            p
            for other, p in self.players.items()
            if other != uid and p[0] == 3 - seat - declarer and p[1:3] == (declarer, revision)
        ]
        if len(peers) != 1:
            return None
        return revision, visible & peers[0][3]

    def change(self, uid, revision, owner, card, raised):
        shared = self.shared(uid)
        key = card_key(owner, card)
        if (
            shared is None
            or type(revision) is not int
            or revision != shared[0]
            or key not in shared[1]
            or type(raised) is not bool
        ):
            return False
        before = key in self.raised
        if raised:
            self.raised.add(key)
        else:
            self.raised.discard(key)
        return before != raised

    def project(self, uid):
        shared = self.shared(uid)
        if shared is None:
            return None
        return {
            "activity_id": self.scope[2],
            "runtime_revision": self.scope[3],
            "revision": shared[0],
            "cards": [mark(k) for k in sorted(shared[1])],
            "raised": [mark(k) for k in sorted(self.raised & shared[1])],
        }


def store(meeting, epoch):
    space = meeting.activity_space
    if not space or not space.activity_id or meeting.activity_space_mutating:
        meeting.activity_hints = None
        return None
    # Include the actual admitted connection sets: expiry, takeover and leave
    # invalidate hints even before a new activity revision is committed.
    connections = tuple(
        sorted(
            (uid, tuple(sorted(person.connections)))
            for uid, person in meeting.people.items()
            if person.public_id in space.joined
        )
    )
    scope = (
        meeting.id,
        space.id,
        space.activity_id,
        meeting.activity_revision,
        meeting.room_revision,
        epoch,
        connections,
    )
    existing = getattr(meeting, "activity_hints", None)
    if existing is None or existing.scope != scope:
        existing = meeting.activity_hints = Hints(scope)
    return existing


def notify(hub, meeting):
    # Presentation-only snapshot; do not invalidate the engine projection.
    meeting.sequence += 1
    hub.wakeups.notify(meeting.id)


def receive(hub, slug, uid, connection, frame):
    if (
        set(frame)
        != {"type", "activity_id", "runtime_revision", "revision", "owner", "card", "raised"}
        or frame["type"] != "activity.hint"
    ):
        return False
    with hub.lock:
        if not hub.alive(slug, uid, connection):
            return False
        meeting = hub.meetings[slug]
        cache = store(meeting, hub.version())
        if (
            cache is None
            or frame["activity_id"] != cache.scope[2]
            or type(frame["runtime_revision"]) is not int
            or frame["runtime_revision"] != cache.scope[3]
        ):
            return False
        if cache.change(uid, frame["revision"], frame["owner"], frame["card"], frame["raised"]):
            notify(hub, meeting)
            return True
        return False
