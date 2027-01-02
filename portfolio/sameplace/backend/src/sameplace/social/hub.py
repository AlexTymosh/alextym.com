"""Bounded single-process meeting hub. No provider, network or database access.

All methods synchronize on one lock. A ticket is consumed once, then fresh
identity and room authorization must precede admission. A process restart
loses presence only, never durable room, chat or game data.
"""

from dataclasses import dataclass, field
from threading import RLock
from time import monotonic, time
from uuid import uuid4
from secrets import token_urlsafe
from copy import deepcopy
from ..rooms.service import require
from ..experience.book import project_book
from .wakeup import Wakeups
from .local_chat import LocalChat
from .gossip_recovery import GossipRecovery
from .transition_fence import TransitionLedger, classify_location
from .transition import check_transition, commit_transition
from ..rooms.transition_metrics import transition_metrics
from ..decor.location_radio import LocationRadio

TICKET_SECONDS = 25
LEASE_SECONDS = 90
GRACE_SECONDS = 90
AUTH_SECONDS = 60
MAX_TICKETS = 128
MAX_CONNECTIONS = 120
MAX_TABS = 2
MAX_PROPOSALS = 8


@dataclass(repr=False)
class Ticket:
    uid: str
    slug: str
    origin: str
    authorization: str
    expires: float


@dataclass
class Person:
    public_id: str
    nickname: str
    avatar: str
    location: str = "lounge"
    role: str = "visit"
    connections: dict[str, float] = field(default_factory=dict)
    commands: dict[str, tuple[str, dict]] = field(default_factory=dict)
    transitions: TransitionLedger = field(default_factory=TransitionLedger, repr=False)
    assistant_name_consent: bool = False
    assistant_presence_consent: bool = False
    assistant_profile_consent: bool = False
    assistant_experience_consent: bool = False
    quality_reports: dict[str, tuple[float, bool]] = field(default_factory=dict)

    @property
    def network_bad(self) -> bool:
        return any(bad for _, bad in self.quality_reports.values())


@dataclass
class Meeting:
    room_id: str
    id: str = field(default_factory=lambda: uuid4().hex)
    people: dict[str, Person] = field(default_factory=dict)
    proposals: dict[str, dict] = field(default_factory=dict)
    idle_at: float | None = None
    sequence: int = 0
    chat_revision: int = 0
    room_revision: int = 0
    book: dict | None = None
    activity_revision: int = 0
    assistant_revision: int = 0
    activity_isolated: bool = False
    activity_session_active: bool = False
    activity_lobby: object | None = None
    activity_space: object | None = None
    retained_activity_spaces: dict = field(default_factory=dict, repr=False)
    activity_space_mutating: bool = False
    activity_sync_key: tuple | None = None
    activity_sync_busy: bool = False
    activity_due_ms: int | None = None
    activity_due_owner: str | None = None
    activity_retry_after: float = 0.0
    activity_hints: object | None = None
    local_chat: LocalChat = field(default_factory=LocalChat, repr=False)
    gossip_recovery: GossipRecovery = field(default_factory=GossipRecovery, repr=False)
    local_radio: LocationRadio = field(default_factory=LocationRadio, repr=False)


class Hub:
    def __init__(self, clock=monotonic, wall=lambda: int(time() * 1000)):
        self.clock = clock
        self.wall = wall
        self.lock = RLock()
        self.tickets: dict[str, Ticket] = {}
        self.meetings: dict[str, Meeting] = {}
        self.epoch = 0
        self.inbox_revision: dict[str, int] = {}
        self.last_seen: dict[str, int] = {}
        self.public_last_seen: set[str] = set()
        self.handshakes = 0
        self.media_observer = None
        self.music_lifecycle = None
        self.capacity_edits: set[str] = set()
        self.wakeups = Wakeups()

    def sync_local_chat(self, meeting, *, handoff_uid=None):
        from ..activities.spaces import channel

        locations = {uid: channel(meeting, uid) for uid in meeting.people}
        # Capture only an explicit authorized move, never maintenance/reconnect.
        # The Room SDK port may omit the optional music integration.
        music = getattr(self, "music_lifecycle", None)
        capture = getattr(music, "capture_radio_handoff", None)
        previous_actor = meeting.local_chat.memberships.get(handoff_uid)
        candidate = (
            capture(meeting, locations, handoff_uid)
            if handoff_uid is not None and capture is not None
            else None
        )
        for uid, location in locations.items():
            previous = meeting.local_chat.memberships.get(uid)
            if previous is not None and previous[0] != location:
                transition_metrics.move(classify_location(previous[0]), classify_location(location))
        meeting.gossip_recovery.sync(locations, self.clock())
        meeting.local_chat.sync(locations)
        meeting.local_radio.sync(meeting.local_chat)
        if music is not None:
            if candidate is not None:
                music.remember_radio_handoff(meeting, handoff_uid, candidate)
            complete = getattr(music, "complete_handoff_move", None)
            if handoff_uid is not None and complete is not None:
                complete(meeting, handoff_uid, previous_actor)
            music.sync()

    def _touch(self, meeting, *, handoff_uid=None):
        if handoff_uid is None:
            self.sync_local_chat(meeting)
        else:
            self.sync_local_chat(meeting, handoff_uid=handoff_uid)
        meeting.sequence += 1
        self.wakeups.notify(meeting.id)
        if self.media_observer is not None:
            self.media_observer(meeting)

    def _refresh_connection_media(self, meeting):
        """A surviving tab keeps presence, not a departed tab's media endpoint."""
        if self.media_observer is not None and self.media_observer(meeting):
            self.wakeups.notify(meeting.id)

    def _cleanup(self):
        now = self.clock()
        if self.music_lifecycle is not None:
            self.music_lifecycle.expire_connections(now)
        for key in list(self.tickets):
            if self.tickets[key].expires <= now:
                del self.tickets[key]
        for slug, meeting in list(self.meetings.items()):
            if meeting.book and meeting.book["deadline"] <= now:
                meeting.book = None
                self._touch(meeting)
            for uid, person in list(meeting.people.items()):
                previous_quality = person.network_bad
                previous_connections = len(person.connections)
                for connection, expiry in list(person.connections.items()):
                    if expiry <= now:
                        del person.connections[connection]
                        person.quality_reports.pop(connection, None)
                if not person.connections:
                    self._remove(meeting, uid, recover_gossip=True)
                elif previous_quality != person.network_bad:
                    self._touch(meeting)
                elif len(person.connections) != previous_connections:
                    self._refresh_connection_media(meeting)
            for proposal in meeting.proposals.values():
                if proposal["deadline"] <= now:
                    for target, status in proposal["responses"].items():
                        if status == "pending":
                            proposal["responses"][target] = "expired"
                            self._touch(meeting)
            if (
                not meeting.people
                and meeting.idle_at is not None
                and now - meeting.idle_at >= GRACE_SECONDS
            ):
                del self.meetings[slug]
        if self.music_lifecycle is not None:
            self.music_lifecycle.sync()

    def _remove(self, meeting, uid, *, recover_gossip=False):
        person = meeting.people.pop(uid)
        if recover_gossip and person.location == "gossip":
            meeting.gossip_recovery.disconnect(uid, self.clock())
        else:
            meeting.gossip_recovery.revoke(uid)
        if meeting.book and meeting.book["controller"] == uid:
            meeting.book = None
        for proposal in meeting.proposals.values():
            if proposal["sender"] == person.public_id:
                for target, status in proposal["responses"].items():
                    if status == "pending":
                        proposal["responses"][target] = "cancelled"
            elif proposal["responses"].get(person.public_id) == "pending":
                proposal["responses"][person.public_id] = "expired"
        if uid in self.public_last_seen:
            self.last_seen[uid] = self.wall()
            self.public_last_seen.discard(uid)
            if len(self.last_seen) > 512:
                self.last_seen.pop(next(iter(self.last_seen)))
        self._touch(meeting)
        if not meeting.people:
            meeting.idle_at = self.clock()

    def begin_handshake(self):
        with self.lock:
            if self.handshakes >= 32:
                return False
            self.handshakes += 1
            return True

    def end_handshake(self):
        with self.lock:
            self.handshakes -= 1

    def version(self):
        with self.lock:
            return self.epoch

    def issue(self, uid, slug, origin, authorization):
        with self.lock:
            self._cleanup()
            require(len(self.tickets) < MAX_TICKETS, 429, "REALTIME_BUSY")
            require(sum(t.uid == uid for t in self.tickets.values()) < 4, 429, "REALTIME_BUSY")
            token = token_urlsafe(32)
            self.tickets[token] = Ticket(
                uid, slug, origin, authorization, self.clock() + TICKET_SECONDS
            )
            return token

    def consume(self, token, origin):
        with self.lock:
            self._cleanup()
            ticket = self.tickets.get(token)
            require(ticket is not None and ticket.origin == origin, 403, "TICKET_INVALID")
            del self.tickets[token]
            return ticket

    def admit(self, ticket, access, epoch):
        with self.lock:
            self._cleanup()
            require(epoch == self.epoch, 409, "RETRY_REALTIME")
            slug, uid = ticket.slug, ticket.uid
            require(slug not in self.capacity_edits, 409, "RETRY_REALTIME")
            room, limits, profile = access["room"], access["limits"], access["profile"]
            require(room["slug"] == slug and room["status"] == "active", 404, "ROOM_NOT_FOUND")
            require(
                not any(uid in m.people for key, m in self.meetings.items() if key != slug),
                409,
                "OTHER_MEETING",
            )
            meeting = self.meetings.get(slug)
            existing = meeting.people.get(uid) if meeting else None
            active = [m for m in self.meetings.values() if m.people]
            require(
                sum(len(p.connections) for m in active for p in m.people.values())
                < MAX_CONNECTIONS,
                429,
                "REALTIME_BUSY",
            )
            if existing:
                require(len(existing.connections) < MAX_TABS, 409, "TAB_LIMIT")
            else:
                require(
                    not (meeting is None or not meeting.people)
                    or len(active) < limits["active_rooms"],
                    409,
                    "WAIT_CAPACITY",
                )
                require(
                    sum(len(m.people) for m in active) < limits["active_participants"],
                    409,
                    "WAIT_CAPACITY",
                )
                require(
                    (len(meeting.people) if meeting else 0)
                    < min(room["capacity"], limits["capacity_ceiling"]),
                    409,
                    "WAIT_CAPACITY",
                )
                # Bound grace entries even if many distinct rooms are visited rapidly.
                if meeting is None:
                    require(len(self.meetings) < 100, 429, "REALTIME_BUSY")
                    meeting = self.meetings[slug] = Meeting(room["id"])
                person = Person(profile["public_id"], profile["nickname"], profile["avatar"])
                # A dropped last socket removes Person, but a running realtime
                # match retains joined players. Restore presence before publishing.
                scope = getattr(meeting, "realtime_scope", None)
                space = meeting.activity_space
                if (
                    scope
                    and space
                    and space.activity_id == scope[0]
                    and person.public_id in scope[1]
                ):
                    from ..activities.spaces import sync_joined_location

                    sync_joined_location(space, person)
                meeting.people[uid] = person
                if profile["privacy"]["show_online"] and profile["privacy"]["show_last_seen"]:
                    self.public_last_seen.add(uid)
                self._touch(meeting)
            person = meeting.people[uid]
            connection = uuid4().hex
            person.connections[connection] = self.clock() + LEASE_SECONDS
            meeting.idle_at = None
            return connection

    def fence(self, slug=None):
        with self.lock:
            self.epoch += 1
            if slug in self.meetings:
                self.meetings[slug].room_revision += 1
                self._touch(self.meetings[slug])

    def invalidate(self, slug=None, uid=None):
        """Core changes fence concurrent admission and invalidate affected leases."""
        with self.lock:
            self.epoch += 1
            for key, ticket in list(self.tickets.items()):
                if (slug is None or ticket.slug == slug) and (uid is None or ticket.uid == uid):
                    del self.tickets[key]
            for key, meeting in self.meetings.items():
                if slug is None or key == slug:
                    if self.music_lifecycle is not None:
                        self.music_lifecycle.invalidate(meeting, uid)
                    meeting.room_revision += 1
                    if uid is None:
                        meeting.gossip_recovery.clear()
                    else:
                        meeting.gossip_recovery.revoke(uid)
                    self._touch(meeting)
                    for user in list(meeting.people):
                        if uid is None or user == uid:
                            self._remove(meeting, user)

    def leave(self, slug, uid, connection, *, transient=False):
        with self.lock:
            meeting = self.meetings.get(slug)
            person = meeting.people.get(uid) if meeting else None
            if person and connection in person.connections:
                if self.music_lifecycle is not None:
                    self.music_lifecycle.connection_lost(
                        meeting, uid, connection, transient=transient
                    )
                    if not transient and len(person.connections) == 1:
                        self.music_lifecycle.invalidate(meeting, uid, explicit_departure=True)
                previous_quality = person.network_bad
                del person.connections[connection]
                person.quality_reports.pop(connection, None)
                if not person.connections:
                    self._remove(meeting, uid, recover_gossip=True)
                elif previous_quality != person.network_bad:
                    self._touch(meeting)
                else:
                    self._refresh_connection_media(meeting)

    def alive(self, slug, uid, connection):
        with self.lock:
            self._cleanup()
            meeting = self.meetings.get(slug)
            return bool(
                meeting and uid in meeting.people and connection in meeting.people[uid].connections
            )

    def ping(self, slug, uid, connection, network_bad=None):
        with self.lock:
            if not self.alive(slug, uid, connection):
                return False
            meeting = self.meetings[slug]
            person = meeting.people[uid]
            now = self.clock()
            person.connections[connection] = now + LEASE_SECONDS
            previous = person.quality_reports.get(connection)
            if type(network_bad) is bool and (previous is None or now - previous[0] >= 10):
                before = person.network_bad
                person.quality_reports[connection] = (now, network_bad)
                if before != person.network_bad:
                    # Presence only: do not advance activity revision or access storage.
                    meeting.sequence += 1
                    self.wakeups.notify(meeting.id)
            return True

    def in_room(self, slug, uid):
        with self.lock:
            self._cleanup()
            meeting = self.meetings.get(slug)
            return bool(meeting and uid in meeting.people)

    def profile_changed(self, uid, profile):
        with self.lock:
            # Never retain a timestamp of a formerly hidden visit when privacy is re-enabled.
            self.last_seen.pop(uid, None)
            self.public_last_seen.discard(uid)
            for meeting in self.meetings.values():
                if uid in meeting.people:
                    person = meeting.people[uid]
                    person.nickname, person.avatar = profile["nickname"], profile["avatar"]
                    self._touch(meeting)

    def presence(self, uid):
        with self.lock:
            self._cleanup()
            for slug, meeting in self.meetings.items():
                if uid in meeting.people:
                    return slug, None
            return None, self.last_seen.get(uid)

    def chat_changed(self, slug):
        with self.lock:
            if slug in self.meetings:
                meeting = self.meetings[slug]
                meeting.chat_revision += 1
                self._touch(meeting)

    def notify(self, uids):
        with self.lock:
            targets = set(uids)
            for uid in targets:
                self.inbox_revision[uid] = self.inbox_revision.get(uid, 0) + 1
            while len(self.inbox_revision) > 512:
                self.inbox_revision.pop(next(iter(self.inbox_revision)))
            for meeting in self.meetings.values():
                if targets.intersection(meeting.people):
                    self.wakeups.notify(meeting.id)

    def snapshot(self, slug, uid, connection):
        with self.lock:
            require(self.alive(slug, uid, connection), 403, "REALTIME_REVOKED")
            meeting = self.meetings[slug]
            from ..media.scope import project_media_scope

            self.sync_local_chat(meeting)
            music = getattr(self, "music_lifecycle", None)
            hint = (
                music.hint(slug, uid, connection) if music is not None and music.active() else None
            )
            return {
                **(
                    {
                        "shared_music": hint,
                        "shared_music_queue": 1,
                        "shared_music_continuity": music.continuity_hint(
                            slug, uid, connection, hint["catalogue_version"]
                        ),
                    }
                    if hint is not None
                    else {}
                ),
                "protocol_version": 1,
                "type": "room.snapshot",
                "media_scope": project_media_scope(meeting, uid),
                "local_chat": meeting.local_chat.metadata(uid, connection),
                "gossip_recovery": meeting.gossip_recovery.metadata(
                    uid, meeting.local_chat.memberships[uid][0], self.clock()
                ),
                "local_radio_revision": meeting.local_radio.revision(
                    meeting.local_chat.memberships[uid][0]
                ),
                "quality_reporting": True,
                "room_id": meeting.room_id,
                "meeting_id": meeting.id,
                "sequence": meeting.sequence,
                "chat_revision": meeting.chat_revision,
                "room_revision": meeting.room_revision,
                "inbox_revision": self.inbox_revision.get(uid, 0),
                "server_now_ms": self.wall(),
                "book": project_book(meeting),
                "assistant_name_consent": meeting.people[uid].assistant_name_consent,
                "assistant_revision": meeting.assistant_revision,
                "assistant_consents": {
                    key: getattr(meeting.people[uid], f"assistant_{key}_consent")
                    for key in ("presence", "name", "profile", "experience")
                },
                "people": [
                    {
                        "id": p.public_id,
                        "nickname": p.nickname,
                        "avatar": p.avatar,
                        "location": p.location,
                        "role": p.role,
                        "self": key == uid,
                        **({"network_bad": True} if p.network_bad else {}),
                    }
                    for key, p in meeting.people.items()
                ],
                "proposals": [
                    {k: deepcopy(v) for k, v in p.items() if k not in {"deadline", "request_id"}}
                    for p in meeting.proposals.values()
                    if p["location"] != "gossip"
                    or p["sender"] == meeting.people[uid].public_id
                    or meeting.people[uid].public_id in p["responses"]
                ],
            }

    def _meeting(self, slug, uid):
        self._cleanup()
        require(self.in_room(slug, uid), 409, "JOIN_MEETING_REQUIRED")
        return self.meetings[slug]

    def assistant_context(self, slug, uid):
        with self.lock:
            meeting = self._meeting(slug, uid)
            memberships = meeting.local_chat.memberships
            scope = memberships.get(uid)
            location = meeting.people[uid].location
            require(scope is not None and location in {"lounge", "table"}, 409, "RETRY_REALTIME")
            local = {
                key: person
                for key, person in meeting.people.items()
                if memberships.get(key, (None, None))[0] == scope[0] and person.location == location
            }
            return {
                "meeting_id": meeting.id,
                "room_id": meeting.room_id,
                "location": location,
                "scope": scope,
                "assistant_revision": meeting.assistant_revision,
                "activity": meeting.book.get("activity") if meeting.book else None,
                "activity_space_member": bool(
                    location == "table"
                    and meeting.activity_space
                    and meeting.people[uid].public_id in meeting.activity_space.joined
                ),
                # Internal authority data only; never serialize it into the provider context.
                "present_uids": tuple(sorted(meeting.people)),
                "people": tuple(
                    sorted(
                        (key, person.nickname, person.assistant_name_consent)
                        for key, person in local.items()
                    )
                ),
                "consents": {
                    key: {
                        field: getattr(person, f"assistant_{field}_consent")
                        for field in ("presence", "name", "profile", "experience")
                    }
                    for key, person in local.items()
                },
                "membership_ids": {key: memberships[key][1] for key in local},
            }

    def assistant_consent(self, slug, uid, enabled, kind="name", meeting_id=None):
        require(kind in {"presence", "name", "profile", "experience"}, 422, "INVALID_REQUEST")
        with self.lock:
            meeting = self._meeting(slug, uid)
            require(
                meeting_id == meeting.id or (meeting_id is None and kind == "name"),
                409,
                "RETRY_REALTIME",
            )
            person = meeting.people[uid]
            field = f"assistant_{kind}_consent"
            changed = getattr(person, field) != enabled
            setattr(person, field, enabled)
            if changed:
                meeting.assistant_revision += 1
                self._touch(meeting)
            return meeting.id, changed

    def location_command(self, slug, uid, action, command):
        with self.lock:
            meeting = self._meeting(slug, uid)
            person = meeting.people[uid]
            transition = getattr(command, "transition", None)
            require(
                transition is None or transition.request_id == command.request_id,
                422,
                "INVALID_REQUEST",
            )
            checked = check_transition(self, meeting, uid, "social", action, command)
            if checked is not None and checked[0] == "replayed":
                transition_metrics.guard("social", "replayed")
                # No stale projection. The original social result contains only a receipt.
                old = person.commands.get(command.request_id)
                return deepcopy(old[1]) if old else {"ok": True, "transition_replayed": True}
            fingerprint = action + "\0" + command.model_dump_json()
            receipt = person.commands.get(command.request_id)
            if receipt:
                require(receipt[0] == fingerprint, 409, "REQUEST_CONFLICT")
                return deepcopy(receipt[1])
            handler = {
                "propose": self.propose,
                "answer": self.answer,
                "cancel": self.cancel,
                "move": self.move,
                "recover_gossip": self.recover_gossip,
            }[action]
            result = handler(slug, uid, command)
            if action != "recover_gossip" and uid in meeting.gossip_recovery.departed:
                meeting.gossip_recovery.forget_return(uid)
                self._touch(meeting)
            person.commands[command.request_id] = (fingerprint, deepcopy(result))
            commit_transition(person, "social", command, checked)
            if len(person.commands) > 64:
                person.commands.pop(next(iter(person.commands)))
            return result

    def propose(self, slug, uid, command):
        with self.lock:
            meeting = self._meeting(slug, uid)
            sender = meeting.people[uid].public_id
            for proposal in meeting.proposals.values():
                if proposal["sender"] == sender and proposal["request_id"] == command.request_id:
                    require(
                        proposal["location"] == command.location
                        and proposal["role"] == command.role
                        and set(proposal["responses"])
                        == (
                            set(command.recipients)
                            | ({sender} if command.location == "gossip" else set())
                        ),
                        409,
                        "REQUEST_CONFLICT",
                    )
                    return {"id": proposal["id"]}
            if command.location == "gossip":
                from .gossip import check_proposal

                check_proposal(meeting, meeting.people[uid], command)
            known = {p.public_id for key, p in meeting.people.items() if key != uid}
            require(set(command.recipients) <= known, 409, "INVALID_MEMBER")
            for key in list(meeting.proposals):
                if all(s != "pending" for s in meeting.proposals[key]["responses"].values()):
                    del meeting.proposals[key]
            require(len(meeting.proposals) < MAX_PROPOSALS, 409, "PROPOSAL_LIMIT")
            identifier = uuid4().hex
            meeting.proposals[identifier] = {
                "id": identifier,
                "sender": sender,
                "location": command.location,
                "role": command.role,
                "request_id": command.request_id,
                "deadline": self.clock() + 120,
                "expires_at_ms": self.wall() + 120000,
                "responses": {
                    p: "pending"
                    for p in set(command.recipients)
                    | ({sender} if command.location == "gossip" else set())
                },
            }
            self._touch(meeting)
            return {"id": identifier}

    def answer(self, slug, uid, command):
        with self.lock:
            meeting = self._meeting(slug, uid)
            person = meeting.people[uid]
            proposal = meeting.proposals.get(command.proposal_id)
            require(proposal and person.public_id in proposal["responses"], 404, "PROPOSAL_INVALID")
            answer = "accepted" if command.accept else "declined"
            previous = proposal["responses"][person.public_id]
            require(previous in {"pending", answer}, 409, "PROPOSAL_INVALID")
            if previous == "pending":
                from .gossip import in_game

                if command.accept:
                    require(
                        not in_game(meeting, person),
                        409,
                        "ACTIVITY_SLOT_OCCUPIED",
                    )
                if command.accept and proposal["location"] == "gossip":
                    from .gossip import accept

                    require(
                        meeting.gossip_recovery.accepts(proposal["id"]), 409, "PROPOSAL_INVALID"
                    )
                    accept(meeting, person, proposal)
                    meeting.gossip_recovery.enter(uid, proposal["id"])
                elif command.accept and person.location == "gossip":
                    from .gossip import cancel_departing

                    cancel_departing(meeting, person)
                proposal["responses"][person.public_id] = answer
                if command.accept:
                    person.location = proposal["location"]
                    # This is a visit preference, not an allocated game seat.
                    person.role = "watch" if proposal["role"] == "watch" else "visit"
                self._touch(meeting, handoff_uid=uid if command.accept else None)
            return {"status": answer}

    def cancel(self, slug, uid, command):
        with self.lock:
            meeting = self._meeting(slug, uid)
            proposal = meeting.proposals.get(command.proposal_id)
            require(
                proposal and proposal["sender"] == meeting.people[uid].public_id,
                404,
                "PROPOSAL_INVALID",
            )
            for key, value in proposal["responses"].items():
                if value == "pending":
                    proposal["responses"][key] = "cancelled"
            self._touch(meeting)
            return {"ok": True}

    def recover_gossip(self, slug, uid, command):
        from .gossip import eligible

        with self.lock:
            meeting = self._meeting(slug, uid)
            person = meeting.people[uid]
            proof = command.transition
            require(
                proof is not None
                and proof.location_id == "lounge"
                and eligible(meeting, person)
                and not meeting.activity_space_mutating,
                409,
                "RETRY_REALTIME",
            )
            space = meeting.activity_space
            require(not space or not space.pending(person.public_id), 409, "PROPOSAL_INVALID")
            require(
                not any(
                    p["responses"].get(person.public_id) == "pending"
                    for p in meeting.proposals.values()
                ),
                409,
                "PROPOSAL_INVALID",
            )
            self.sync_local_chat(meeting)
            require(
                any(p.location == "gossip" for p in meeting.people.values())
                and meeting.gossip_recovery.recover(uid, command.recovery_id, self.clock()),
                409,
                "PROPOSAL_INVALID",
            )
            person.location, person.role = "gossip", "visit"
            self._touch(meeting)
            return {"ok": True}

    def move(self, slug, uid, command):
        with self.lock:
            meeting = self._meeting(slug, uid)
            person = meeting.people[uid]
            from .gossip import in_game

            require(not in_game(meeting, person), 409, "ACTIVITY_SLOT_OCCUPIED")
            require(command.location != "gossip", 403, "ACCESS_DENIED")
            if person.location != command.location:
                from .gossip import cancel_departing

                cancel_departing(meeting, person)
                person.location, person.role = command.location, "visit"
                self._touch(meeting, handoff_uid=uid)
            return {"ok": True}
