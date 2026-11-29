"""Reserve external calls durably before invoking a host-owned adapter.

No prompt, answer, email address or message is persisted by this module.
Reservations are intentionally not refunded on an ambiguous provider failure.
"""

from hashlib import sha256
from time import time
from typing import Annotated

from pydantic import StringConstraints

from ..rooms.models import Command
from ..rooms.service import RoomError, RoomService, require, user
from ..social.directory_policy import eligible

DAY_MS = 86_400_000
LIMITS = {"assistant": (5, 30), "creator": (1, 10)}


class ShortQuestion(Command):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class CreatorRequest(Command):
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def reserve(unit, kind, uid, request_id, now_ms, *, limits=None):
    per_user, total = limits or LIMITS[kind]
    key = "experience_quota_" + kind
    day = now_ms // DAY_MS
    record = unit.get(key) or {"day": day, "total": 0, "users": {}, "requests": []}
    if record["day"] < day:
        record = {"day": day, "total": 0, "users": {}, "requests": []}
    require(record["day"] == day, 503, "QUOTA_UNAVAILABLE")
    actor = sha256(uid.encode()).hexdigest()
    request = sha256((uid + "\0" + request_id).encode()).hexdigest()
    require(request not in record["requests"], 409, "REQUEST_ALREADY_RESERVED")
    require(
        record["users"].get(actor, 0) < per_user and record["total"] < total, 429, "DAILY_LIMIT"
    )
    record["users"][actor] = record["users"].get(actor, 0) + 1
    record["total"] += 1
    record["requests"].append(request)
    unit.set(key, record)


class ExperienceActions:
    def __init__(self, store, directory_access, *, assistant=None, creator_mail=None, now=None):
        self.store = store
        self.access = directory_access
        self.assistant = assistant
        self.creator_mail = creator_mail
        self.now = now or (lambda: int(time() * 1000))
        self.rooms = RoomService(store, self.now)

    def ask(self, actor, slug, command):
        require(self.assistant is not None, 503, "ASSISTANT_DISABLED")

        def authorize(unit):
            self.rooms.authorized_room(unit, slug, actor)
            reserve(unit, "assistant", actor.uid, command.request_id, self.now())

        self.store.run(authorize)
        try:
            answer = self.assistant(command.question)
            if not isinstance(answer, str) or not answer.strip():
                raise ValueError("Empty provider result")
        except Exception as exc:
            raise RoomError(503, "ASSISTANT_UNAVAILABLE") from exc
        return {"answer": answer.strip()[:1200]}

    def request_creator(self, actor, command):
        require(self.creator_mail is not None, 503, "CREATOR_MAIL_DISABLED")
        require(bool(actor.verified_email), 403, "VERIFIED_EMAIL_REQUIRED")

        def authorize(unit):
            require(eligible(unit, actor.uid, self.access, actor.platform_owner))
            require(
                not actor.platform_owner and not user(unit, actor.uid)["approved"],
                409,
                "ALREADY_CREATOR",
            )
            reserve(unit, "creator", actor.uid, command.request_id, self.now())

        self.store.run(authorize)
        try:
            self.creator_mail(actor.verified_email, actor.uid, command.message)
        except Exception as exc:
            raise RoomError(503, "CREATOR_MAIL_UNAVAILABLE") from exc
        return {"submitted": True}
