"""Meeting-scoped shared activity catalogue, not an activity engine."""

from typing import Literal

from ..rooms.models import Command
from ..rooms.service import require


class BookCommand(Command):
    action: Literal["open", "select", "close"]
    activity: Literal["preferans", "domino", "other"] | None = None


def book_command(hub, slug, uid, command, epoch):
    with hub.lock:
        require(epoch == hub.epoch, 409, "RETRY_REALTIME")
        meeting = hub._meeting(slug, uid)
        person = meeting.people[uid]
        fingerprint = "book\0" + command.model_dump_json()
        previous = person.commands.get(command.request_id)
        if previous:
            require(previous[0] == fingerprint, 409, "REQUEST_CONFLICT")
            return previous[1].copy()
        require(
            (command.action == "select") == (command.activity is not None), 422, "INVALID_REQUEST"
        )
        book = meeting.book
        if command.action == "open":
            require(book is None or book["controller"] == uid, 409, "BOOK_OCCUPIED")
            if book is None:
                meeting.book = {"controller": uid, "activity": None, "deadline": hub.clock() + 120}
        else:
            require(book and book["controller"] == uid, 403, "BOOK_CONTROLLER_REQUIRED")
            if command.action == "close":
                meeting.book = None
            else:
                book.update(activity=command.activity, deadline=hub.clock() + 120)
        hub._touch(meeting)
        result = {"ok": True}
        person.commands[command.request_id] = (fingerprint, result.copy())
        if len(person.commands) > 64:
            person.commands.pop(next(iter(person.commands)))
        return result


def project_book(meeting):
    book = meeting.book
    if not book or book["controller"] not in meeting.people:
        return None
    return {
        "controller": meeting.people[book["controller"]].public_id,
        "activity": book["activity"],
    }
