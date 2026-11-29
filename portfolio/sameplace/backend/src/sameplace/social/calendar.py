"""Private, bounded calendar V1 and explicit game skills. No scheduler or provider."""

from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, StringConstraints, field_validator, model_validator

from ..rooms.models import Command, Slug
from ..rooms.service import RoomService, hash_value, member, require, room_key
from .company import visible
from .directory_policy import eligible
from .models import PublicID
from .service import blocked, profile, save

DAY = 86400000
MAX_EVENTS = 60
Game = Literal["preferans", "domino", "chess", "checkers", "backgammon", "poker"]
Skill = Literal["learn", "amateur", "professional"]
Answer = Literal["accepted", "declined", "maybe"]


class Skills(Command):
    skills: dict[Game, Skill] = Field(max_length=6)


class CreateEvent(Command):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    starts_at_ms: int = Field(ge=0)
    ends_at_ms: int = Field(ge=0)
    room_slug: Slug | None = None
    recipients: list[PublicID] = Field(max_length=10)

    @field_validator("recipients")
    @classmethod
    def distinct(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Duplicate recipient")
        return value

    @model_validator(mode="after")
    def duration(self):
        if not 0 < self.ends_at_ms - self.starts_at_ms <= 7 * DAY:
            raise ValueError("Invalid duration")
        return self


class EventAnswer(Command):
    event_id: PublicID
    answer: Answer


class CancelEvent(Command):
    event_id: PublicID


class CalendarService:
    def __init__(self, store, access, now=None):
        self.store, self.access = store, access
        self.rooms = RoomService(store, now)
        self.now = self.rooms.now

    def _allowed(self, unit, actor):
        require(eligible(unit, actor.uid, self.access, actor.platform_owner))

    @staticmethod
    def _index(unit, uid):
        return unit.get("calendar_index_" + hash_value(uid)) or {"schema_version": 1, "events": {}}

    @staticmethod
    def _key(event_id):
        return "calendar_event_" + event_id

    def _event(self, unit, actor, event_id):
        self._allowed(unit, actor)
        event = unit.get(self._key(event_id))
        require(
            event and (event["owner"] == actor.uid or actor.uid in event["answers"]),
            404,
            "EVENT_NOT_FOUND",
        )
        if event["owner"] != actor.uid:
            require(
                not blocked(profile(unit, actor.uid), profile(unit, event["owner"])),
                404,
                "EVENT_NOT_FOUND",
            )
        return event

    def _view(self, unit, actor, event):
        owner = event["owner"] == actor.uid
        organizer = profile(unit, event["owner"])
        result = {
            key: event[key]
            for key in ("id", "title", "description", "starts_at_ms", "ends_at_ms", "cancelled")
        }
        result.update(
            owner=owner,
            organizer=organizer.get("directory_name") or organizer["nickname"],
            answer="organizer" if owner else event["answers"][actor.uid],
        )
        if owner:
            result["responses"] = [
                {
                    "public_id": profile(unit, uid)["public_id"],
                    "name": profile(unit, uid).get("directory_name")
                    or profile(unit, uid)["nickname"],
                    "answer": status,
                }
                for uid, status in event["answers"].items()
            ]
        # Event attendance is NOT room admission. Only active room members get the room link.
        room = unit.get(room_key(event["room_id"])) if event.get("room_id") else None
        result["room"] = (
            {"slug": room["slug"], "name": room["name"]}
            if room and room["status"] == "active" and member(room, actor.uid)
            else None
        )
        return result

    def list(self, actor):
        now = self.now()

        def read(unit):
            self._allowed(unit, actor)
            events = []
            for event_id, expiry in self._index(unit, actor.uid)["events"].items():
                if expiry <= now:
                    continue
                item = unit.get(self._key(event_id))
                if not item or (item["owner"] != actor.uid and actor.uid not in item["answers"]):
                    continue
                if item["owner"] != actor.uid and blocked(
                    profile(unit, actor.uid), profile(unit, item["owner"])
                ):
                    continue
                events.append(self._view(unit, actor, item))
            return {"events": sorted(events, key=lambda item: (item["starts_at_ms"], item["id"]))}

        return self.store.run(read)

    def create(self, actor, command):
        event_id = uuid4().hex

        def execute(unit, now, previous):
            self._allowed(unit, actor)
            if previous:
                return self._view(unit, actor, self._event(unit, actor, previous["subject"])), False
            require(now <= command.starts_at_ms <= now + 366 * DAY, 409, "EVENT_TIME")
            own = profile(unit, actor.uid)
            invited = {}
            for public_id in command.recipients:
                mapping = unit.get("public_" + public_id)
                require(mapping and mapping["uid"] != actor.uid, 404, "PROFILE_NOT_FOUND")
                uid = mapping["uid"]
                other = profile(unit, uid)
                require(
                    eligible(unit, uid, self.access)
                    and not blocked(own, other)
                    and own["friends"].get(uid) == other["friends"].get(actor.uid) == "accepted"
                    and visible(other, actor.uid, "allow_friend_invites"),
                    403,
                    "NOTIFICATION_CONSENT",
                )
                invited[uid] = "pending"
            room_id = (
                self.rooms.authorized_room(unit, command.room_slug, actor)["id"]
                if command.room_slug
                else None
            )
            event = {
                "schema_version": 1,
                "id": event_id,
                "owner": actor.uid,
                "title": command.title,
                "description": command.description,
                "starts_at_ms": command.starts_at_ms,
                "ends_at_ms": command.ends_at_ms,
                "room_id": room_id,
                "answers": invited,
                "cancelled": False,
            }
            for uid in [actor.uid, *invited]:
                index = self._index(unit, uid)
                index["events"] = {
                    key: expiry for key, expiry in index["events"].items() if expiry > now
                }
                require(len(index["events"]) < MAX_EVENTS, 409, "EVENT_LIMIT")
                index["events"][event_id] = command.ends_at_ms + 30 * DAY
                unit.set("calendar_index_" + hash_value(uid), index)
            unit.set(self._key(event_id), event)
            return self._view(unit, actor, event), True

        return self.rooms.execute_command(actor, "calendar.create", actor.uid, command, execute)

    def answer(self, actor, command):
        def execute(unit, now, previous):
            event = self._event(unit, actor, command.event_id)
            require(actor.uid in event["answers"], 403, "ACCESS_DENIED")
            if previous:
                return self._view(unit, actor, event), False
            require(not event["cancelled"] and now < event["ends_at_ms"], 409, "EVENT_CLOSED")
            event["answers"][actor.uid] = command.answer
            unit.set(self._key(event["id"]), event)
            return self._view(unit, actor, event), True

        return self.rooms.execute_command(
            actor, "calendar.answer", command.event_id, command, execute
        )

    def cancel(self, actor, command):
        def execute(unit, now, previous):
            event = self._event(unit, actor, command.event_id)
            require(event["owner"] == actor.uid)
            changed = not event["cancelled"] and not previous
            if changed:
                event["cancelled"] = True
                unit.set(self._key(event["id"]), event)
            return self._view(unit, actor, event), changed

        return self.rooms.execute_command(
            actor, "calendar.cancel", command.event_id, command, execute
        )

    def skills(self, actor, command=None):
        def read(unit):
            self._allowed(unit, actor)
            return {"skills": profile(unit, actor.uid).get("skills", {})}

        if command is None:
            return self.store.run(read)

        def execute(unit, now, previous):
            self._allowed(unit, actor)
            person = profile(unit, actor.uid)
            if previous:
                return {"skills": person.get("skills", {})}, False
            person["skills"] = command.skills
            save(unit, person)
            return {"skills": person["skills"]}, True

        return self.rooms.execute_command(actor, "profile.skills", actor.uid, command, execute)
