"""Private discovery and explicit recipient-bound invitation contracts."""

from typing import Annotated, Literal
from pydantic import Field, StringConstraints, field_validator
from ..rooms.models import Command, Model
from .models import PublicID


class Search(Model):
    query: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]

    offset: int = Field(default=0, ge=0, le=200)
    include_contacts: bool = False

    @field_validator("query")
    @classmethod
    def safe_query(cls, value):
        if any(ord(c) < 32 for c in value):
            raise ValueError("Invalid search")
        return value


class ContactRooms(Model):
    target: PublicID


class Contact(Command):
    target: PublicID
    circle: Literal["friend", "colleague", "acquaintance"] = "friend"
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    photo_link: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2048)] = ""
    hide_show_online: bool = False
    hide_show_room: bool = False
    hide_show_last_seen: bool = False
    hide_allow_friend_invites: bool = False

    @field_validator("photo_link")
    @classmethod
    def safe_photo_link(cls, value):
        from urllib.parse import urlsplit

        if not value:
            return value
        url = urlsplit(value)
        if (
            url.scheme != "https"
            or url.netloc not in {"photos.google.com", "photos.app.goo.gl"}
            or not url.path
        ):
            raise ValueError("Expected Google Photos HTTPS link")
        return value


class InviteFriend(Command):
    target: PublicID


class AnswerInvite(Command):
    invitation_id: PublicID
    accept: bool
