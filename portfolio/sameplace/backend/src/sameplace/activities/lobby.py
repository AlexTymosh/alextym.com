"""One bounded next-game proposal per meeting; never an active game or seat lock.

The runtime must supply current authorized presence and organizer permission. The
lobby is process-local and intentionally lost on restart. No provider IO under its lock.
"""

from dataclasses import dataclass
from json import dumps
from threading import RLock
from time import monotonic
from uuid import uuid4

from ..rooms.service import require
from .session_models import CreateSession, LobbyConfiguration, Roster

TTL_SECONDS = 300
MAX_SEEN = 100


@dataclass(frozen=True)
class Guest:
    public_id: str
    display_name: str


class NextGameLobby:
    def __init__(self, meeting_id, *, clock=monotonic):
        self.meeting_id = meeting_id
        self.clock = clock
        self.lock = RLock()
        self.people: dict[str, Guest] = {}
        self.seen: set[str] = set()
        self.arrivals: list[Guest] = []
        self.revision = 0
        self.proposal = None
        self.intents: dict[str, str] = {}
        self.selected: list[str] = []
        self.expires = 0.0
        self.promoting: str | None = None

    def _version(self, expected):
        require(self.promoting is None, 409, "LOBBY_PROMOTING")
        require(expected == self.revision, 409, "STALE_VERSION")

    def _expire(self):
        if self.proposal is not None and self.promoting is None and self.clock() >= self.expires:
            self.proposal = None
            self.intents.clear()
            self.selected.clear()
            self.revision += 1

    def reconcile(self, people: tuple[Guest, ...], *, active_game: bool):
        """Guest list comes from existing meeting admission, not arbitrary client data."""
        with self.lock:
            self._expire()
            require(
                len(people) <= 10 and len({g.public_id for g in people}) == len(people),
                409,
                "INVALID_PRESENCE",
            )
            current = {guest.public_id: guest for guest in people}
            added = set(current) - self.seen
            if active_game:
                for guest in people:
                    if guest.public_id in added and len(self.seen) < MAX_SEEN:
                        self.arrivals.append(
                            Guest(guest.public_id, guest.display_name[:80] or "Guest")
                        )
            for guest in people:
                if len(self.seen) < MAX_SEEN:
                    self.seen.add(guest.public_id)
            self.arrivals = [guest for guest in self.arrivals[-10:] if guest.public_id in current]
            if self.people != current:
                self.people = current
                self.intents = {uid: self.intents.get(uid, "undecided") for uid in current}
                self.selected = [
                    uid for uid in self.selected if uid in current and self.intents[uid] == "play"
                ]
                self.revision += 1

    def propose(
        self,
        participant_id,
        expected,
        *,
        organizer=False,
        roster: Roster | LobbyConfiguration | None = None,
    ):
        with self.lock:
            self._expire()
            self._version(expected)
            require(participant_id in self.people)
            if roster is not None:
                require(organizer)
            if self.proposal is None:
                self.proposal = {"id": uuid4().hex, "initiator": participant_id, "roster": None}
                self.intents = dict.fromkeys(self.people, "undecided")
            if roster is not None:
                # Only an actual configuration change invalidates consent. Canonical
                # JSON preserves type distinctions (e.g. true versus 1) and ignores
                # object key ordering. The version and organizer checks above still apply.
                configuration = (
                    LobbyConfiguration.from_roster(roster) if isinstance(roster, Roster) else roster
                )
                previous = self.proposal["roster"]
                if previous is not None and dumps(
                    previous.model_dump(mode="json"), sort_keys=True
                ) == dumps(configuration.model_dump(mode="json"), sort_keys=True):
                    # Do not extend the proposal lifetime on an unchanged submit.
                    return self.revision
                self.proposal["roster"] = configuration.model_copy(deep=True)
                self.intents = dict.fromkeys(self.people, "undecided")
                self.selected = []
            self.expires = self.clock() + TTL_SECONDS
            self.revision += 1
            return self.revision

    def intent(self, participant_id, expected, intent):
        with self.lock:
            self._expire()
            self._version(expected)
            require(
                self.proposal is not None and participant_id in self.people, 404, "LOBBY_NOT_FOUND"
            )
            require(intent in {"play", "company", "undecided"}, 422, "INVALID_REQUEST")
            self.intents[participant_id] = intent
            if intent != "play" and participant_id in self.selected:
                self.selected.remove(participant_id)
            self.revision += 1
            return self.revision

    def select(self, participant_id, expected, selected, *, organizer):
        with self.lock:
            self._expire()
            self._version(expected)
            require(organizer and participant_id in self.people)
            require(
                self.proposal is not None and self.proposal["roster"] is not None,
                409,
                "LOBBY_NOT_CONFIGURED",
            )
            require(
                len(selected) <= self.proposal["roster"].player_count
                and len(set(selected)) == len(selected)
                and all(
                    self.intents.get(uid) == "play" and uid != self.proposal["roster"].game_master
                    for uid in selected
                ),
                422,
                "INVALID_ROSTER",
            )
            self.selected = list(selected)
            self.revision += 1
            return self.revision

    def snapshot(self, participant_id):
        with self.lock:
            self._expire()
            require(participant_id in self.people)
            return {
                "meeting_id": self.meeting_id,
                "revision": self.revision,
                "proposal_id": self.proposal["id"] if self.proposal else None,
                "people": [
                    {
                        "id": uid,
                        "name": guest.display_name[:80] or "Guest",
                        "intent": self.intents.get(uid, "undecided"),
                        "selected": uid in self.selected,
                    }
                    for uid, guest in self.people.items()
                ],
                "arrivals": [
                    {"id": guest.public_id, "name": guest.display_name} for guest in self.arrivals
                ],
                "configured": bool(self.proposal and self.proposal["roster"] is not None),
                "configuration": self.proposal["roster"].model_dump(mode="json")
                if self.proposal and self.proposal["roster"] is not None
                else None,
                "promoting": self.promoting is not None,
            }

    def promote(self, participant_id, expected, *, organizer, create):
        """Call the host's idempotent create transaction outside the lobby lock.

        Revalidate room membership/entitlement/slot in create. New session still
        requires exact readiness, never auto-starts. The stable proposal ID is
        the create receipt key; failed/lost response can be retried safely.
        """
        with self.lock:
            self._expire()
            self._version(expected)
            require(organizer and participant_id in self.people)
            require(
                self.proposal and self.proposal["roster"] and self.selected,
                409,
                "LOBBY_NOT_CONFIGURED",
            )
            require(
                all(uid in self.people and self.intents[uid] == "play" for uid in self.selected),
                409,
                "PLAYERS_NOT_READY",
            )
            request_id = self.proposal["id"]
            data = self.proposal["roster"].model_dump()
            require(len(self.selected) == data.pop("player_count"), 422, "INVALID_ROSTER")
            require(
                data["game_master"] is None
                or (
                    data["game_master"] in self.people
                    and self.intents.get(data["game_master"]) == "play"
                ),
                409,
                "PLAYERS_NOT_READY",
            )
            data["participants"] = list(self.selected)
            command = CreateSession(request_id=request_id, **data)
            self.promoting = request_id
        try:
            result = create(command)
        except BaseException:
            with self.lock:
                self.promoting = None
            raise
        with self.lock:
            self.promoting = None
            self.proposal = None
            self.selected = []
            self.intents = dict.fromkeys(self.people, "undecided")
            self.arrivals = []
            self.revision += 1
        return result
