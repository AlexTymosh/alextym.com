"""Meeting-local activity admission, independent of game configuration and seats."""

from time import monotonic
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from ..contracts.activity import Contract
from ..contracts.transition import TransitionProof
from ..contracts.activity_runtime import ModuleRef, OpaqueId, Revision
from .predeal import PredealSeats
from ..rooms.service import require
from .lobby import NextGameLobby
from .session_models import LobbyConfiguration
from .organizer_handoff import DepartureGrace
from .social_locations import joined_space, live_spaces

INVITATION_TTL = 120


class SpaceRequest(Contract):
    connection_id: OpaqueId
    transition: TransitionProof | None = None
    action: Literal[
        "invite",
        "answer",
        "leave",
        "watch",
        "close",
        "retire_drafts",
        "join",
        "setup",
        "again",
        "next_intent",
        "restart",
        "seat_roster",
        "seat_swap_offer",
        "seat_swap_vote",
        "finish_leave",
        "finish_exit",
    ]
    space_id: OpaqueId | None = None
    module: ModuleRef | None = None
    recipients: Annotated[list[OpaqueId], Field(max_length=10)] | None = None
    isolate: bool | None = None
    accept: bool | None = None
    resume_id: OpaqueId | None = None
    existing_only: bool = False
    target_binding: Literal["unbound"] | OpaqueId | None = None
    draft_ids: Annotated[list[OpaqueId], Field(min_length=1, max_length=12)] | None = None
    configuration: LobbyConfiguration | None = None
    expected_activity_id: OpaqueId | None = None
    seat_revision: Revision | None = None
    seat_roster: Annotated[list[OpaqueId], Field(min_length=3, max_length=3)] | None = None
    seat_target: OpaqueId | None = None
    participation: Literal["play", "watch"] | None = None
    launch_revision: Revision | None = None

    @model_validator(mode="after")
    def fields(self) -> Self:
        if self.transition is not None and (
            self.transition.connection_id != self.connection_id
            or self.action
            not in {
                "invite",
                "join",
                "answer",
                "leave",
                "close",
                "finish_leave",
                "finish_exit",
                "retire_drafts",
            }
        ):
            raise ValueError("Invalid transition proof")
        if self.action == "retire_drafts":
            if (
                self.transition is None
                or self.transition.location_id != "lounge"
                or not self.draft_ids
                or len(set(self.draft_ids)) != len(self.draft_ids)
                or self.model_fields_set - {"connection_id", "transition", "action", "draft_ids"}
            ):
                raise ValueError("Invalid empty draft retirement")
            return self
        if self.draft_ids is not None:
            raise ValueError("Draft selection requires retirement")
        if self.target_binding is not None and (
            self.action != "join"
            or not self.existing_only
            or self.transition is None
            or self.transition.location_id != "lounge"
        ):
            raise ValueError("Target binding requires guarded lounge admission")
        if self.existing_only and self.action != "join":
            raise ValueError("Existing-only admission requires join")
        if (self.participation is None) != (self.launch_revision is None) or (
            self.participation is not None and (self.action != "answer" or self.accept is not True)
        ):
            raise ValueError("Role and launch revision require invitation acceptance")
        seat_action = self.action in {"seat_roster", "seat_swap_offer", "seat_swap_vote"}
        if (
            seat_action != (self.seat_revision is not None)
            or ((self.action == "seat_roster") != (self.seat_roster is not None))
            or ((self.action == "seat_swap_offer") != (self.seat_target is not None))
        ):
            raise ValueError("Invalid seat action")
        if self.action == "invite":
            if (
                self.space_id is not None
                or self.module is None
                or self.recipients is None
                or (not self.recipients and self.resume_id is not None)
                or self.isolate is None
                or self.accept is not None
                or (
                    self.configuration is not None
                    and (self.resume_id is not None or self.configuration.module != self.module)
                )
                or (
                    self.expected_activity_id is not None
                    and (
                        self.configuration is None
                        or self.resume_id is not None
                        or self.transition is None
                    )
                )
                or len(set(self.recipients)) != len(self.recipients)
            ):
                raise ValueError("Invalid space invitation")
        elif (
            self.space_id is None
            or self.module is not None
            or self.recipients is not None
            or self.isolate is not None
            or self.resume_id is not None
            or (
                (self.action in {"answer", "seat_swap_vote", "next_intent"})
                != (self.accept is not None)
            )
            or ((self.action == "setup") != (self.configuration is not None))
            or (
                (self.action in {"again", "next_intent", "restart", "finish_leave", "finish_exit"})
                != (self.expected_activity_id is not None)
            )
        ):
            raise ValueError("Invalid space action")
        return self


class ActivitySpace:
    """Owned by Hub.lock. Lobby's separate lock protects its transaction handoff.

    A space ID is not a session ID. Membership never implies a game seat.
    A space can prepare a new session or reopen an existing saved session.
    """

    def __init__(
        self,
        meeting_id,
        module,
        sender,
        recipients,
        isolate,
        *,
        clock=monotonic,
        activity_id=None,
        space_id=None,
        sender_pending=False,
    ):
        self.id = space_id or uuid4().hex
        self.module = module
        self.sender = sender
        self.invited = set(recipients) - {sender}
        self.joined = set() if sender_pending else {sender}
        if sender_pending:
            self.invited.add(sender)
        self.require_sender_confirmation = sender_pending
        self.declined = set()
        self.invitation_ids = self.invited | {sender}
        self.invitation_names = {}
        self.setup_generation = 0
        self.expired = set()
        self.setup = None
        self.rematch = set()
        self.finish_choices = {}
        self.watchers = set()
        # Compatibility field remains readable; it cannot enable shared AV.
        self.isolate = True  # legacy isolate argument is intentionally ignored
        self.activity_id = activity_id
        self.clock = clock
        self.deadline = clock() + INVITATION_TTL
        self.lobby = NextGameLobby(meeting_id, clock=clock)
        self.busy = False
        self.predeal = PredealSeats(clock)
        self.departures = DepartureGrace(clock)
        self.reported_departures = ()
        self.deputy = None
        self.deputy_offer = None

    def confirmed_departures(self):
        confirmed = set(self.departures.confirmed(self.joined))
        # The invited organizer may explicitly decline or let the invitation
        # expire without entering. Do not treat waiting for their arrival as leave.
        if (
            self.activity_id is None
            and self.sender not in self.joined
            and self.sender not in self.departures.deadlines
            and (
                self.sender in self.declined
                or self.sender in self.expired
                or (self.sender in self.invitation_ids and self.clock() >= self.deadline)
            )
        ):
            confirmed.add(self.sender)
        return tuple(sorted(confirmed))

    def handoff_preparation(self, target):
        # Called by the runtime only after fresh organizer ACL/scope checks.
        self.sender = target
        self.require_sender_confirmation = True
        self.deputy = None
        self.deputy_offer = None
        self.declined.update(self.invited)
        self.invited.clear()
        self.lobby.revision += 1

    def sync_predeal(self):
        before = list(self.predeal.order)
        members = (
            set(self.lobby.selected) & self.joined if self.lobby.invitation_flow else self.joined
        )
        if self.module.module_id != "preferans":
            if self.lobby.invitation_flow:
                config = self.lobby.proposal["roster"] if self.lobby.proposal else None
                self.predeal.sync_selected(
                    [uid for uid in self.lobby.selected if uid in members],
                    config.player_count if config else 0,
                )
            return
        self.predeal.sync(members)
        if (
            self.lobby.invitation_flow
            and self.predeal.order
            and self.predeal.order != before
            and self.lobby.published_config
        ):
            self.predeal.configure_dealer(self.lobby.published_config.config.get("dealer", 2))

    def reconcile_launch_members(self):
        if self.lobby.invitation_flow and not self.activity_id:
            with self.lobby.lock:
                self.lobby.reconcile(
                    tuple(g for uid, g in self.lobby.people.items() if uid in self.joined),
                    active_game=False,
                )

    def record_finish_choice(self, person, name, action):
        # Bounded, meeting-local acknowledgement of an explicit accepted action.
        if person not in self.finish_choices and len(self.finish_choices) >= 10:
            self.finish_choices.pop(next(iter(self.finish_choices)))
        self.finish_choices[person] = {"id": person, "name": name[:160], "action": action}

    @property
    def preparing_in_lounge(self):
        """Compatibility accessor: admitted people enter their room immediately."""
        return False

    def pending(self, person):
        return person in self.invited and self.clock() < self.deadline

    def answer(self, person, accept):
        require(not self.busy, 409, "LOBBY_PROMOTING")
        if (accept and person in self.joined) or (not accept and person in self.declined):
            return
        require(self.pending(person), 404, "LOBBY_NOT_FOUND")
        self.invited.remove(person)
        (self.joined if accept else self.declined).add(person)

    def leave(self, person):
        require(not self.busy, 409, "LOBBY_PROMOTING")
        require(person in self.joined, 404, "LOBBY_NOT_FOUND")
        self.joined.remove(person)
        self.departures.leave(person, voluntary=True)
        self.watchers.discard(person)
        self.rematch.discard(person)
        self.reconcile_launch_members()

    def reconcile(self, live):
        if self.busy:
            return
        self.departures.reconcile(self.joined, live)
        self.joined.intersection_update(live)
        self.invited.intersection_update(live)
        self.watchers.intersection_update(self.joined)
        self.rematch.intersection_update(self.joined)
        self.reconcile_launch_members()
        if self.activity_id is None and (
            self.module.module_id == "preferans" or self.lobby.invitation_flow
        ):
            self.sync_predeal()
        if self.clock() >= self.deadline:
            self.expired.update(self.invited)
            self.invited.clear()

    def invitation_statuses(self):
        return [
            {
                "id": pid,
                "name": self.invitation_names.get(pid, ""),
                "status": (
                    "joined"
                    if pid in self.joined
                    else "declined"
                    if pid in self.declined
                    else "pending"
                    if pid in self.invited
                    else "expired"
                    if pid in self.expired
                    else "left"
                ),
            }
            for pid in sorted(self.invitation_ids | self.joined)
        ]

    def project(self, person, sender_name):
        if person not in self.joined and not self.pending(person):
            return None
        return {
            "id": self.id,
            "module": self.module.model_dump(mode="json"),
            "sender": sender_name,
            **({"organizer_id": self.sender} if self.require_sender_confirmation else {}),
            "state": "joined" if person in self.joined else "invited",
            "activity_id": self.activity_id,
            "isolate": self.isolate,
            "watching": person in self.watchers,
            "members": sorted(self.joined) if person in self.joined else [],
            **(
                {
                    "launch_protocol": True,
                    "launch_revision": self.lobby.conditions_revision,
                    "invitation_config": self.lobby.published_config.model_dump(mode="json")
                    if self.lobby.published_config is not None
                    else None,
                    "invitation_seconds": max(
                        0, min(INVITATION_TTL, int(self.deadline - self.clock() + 0.999))
                    ),
                }
                if self.lobby.invitation_flow
                else {}
            ),
            **(
                {
                    "invitation_statuses": self.invitation_statuses(),
                    "setup": self.setup,
                    "setup_generation": self.setup_generation,
                    "rematch": sorted(self.rematch),
                    **(
                        {"finish_choices": list(self.finish_choices.values())}
                        if self.finish_choices
                        else {}
                    ),
                    **(
                        {"predeal": self.predeal.project()}
                        if self.module.module_id == "preferans" and self.activity_id is None
                        else {}
                    ),
                    **(
                        {"launch_seating": self.predeal.project()}
                        if self.module.module_id != "preferans"
                        and self.lobby.invitation_flow
                        and self.activity_id is None
                        else {}
                    ),
                }
                if person in self.joined
                else {}
            ),
        }


def sync_joined_locations(space, people):
    """Keep presence/media location separate from the consent roster."""
    space.departures.arrive(space.joined)
    for person in people:
        sync_joined_location(space, person)


def sync_joined_location(space, person):
    """Project existing admission without joining a space or claiming a controller."""
    if person.public_id in space.joined:
        person.location = "lounge" if space.preparing_in_lounge else "table"
        person.role = "watch" if person.public_id in space.watchers else "visit"


def space_members(meeting, space=None):
    # Default deliberately means the single gameplay focus, for maintenance.
    if space is None:
        space = getattr(meeting, "activity_space", None)
    return {
        uid
        for uid, person in meeting.people.items()
        if space is not None and person.public_id in space.joined
    }


def channel(meeting, uid):
    """Stable channel key; legacy table location never grants space membership."""
    person = meeting.people[uid]
    space = joined_space(meeting, person.public_id)
    if space is not None:
        return "lounge" if space.preparing_in_lounge else space.id
    if live_spaces(meeting):
        return "gossip" if person.location == "gossip" else "lounge"
    return person.location


def isolated(meeting):
    return bool(
        any(space.isolate and not space.preparing_in_lounge for space in live_spaces(meeting))
        or getattr(meeting, "activity_isolated", False)
    )
