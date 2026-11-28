"""Private discovery and explicit recipient-bound invitation contracts."""

from typing import Annotated
from pydantic import StringConstraints, field_validator
from ..rooms.models import Command, Model
from .models import PublicID


class Search(Model):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=254)]

    @field_validator("query")
    @classmethod
    def safe_query(cls, value):
        if any(ord(c) < 32 for c in value):
            raise ValueError("Invalid search")
        return value


class InviteFriend(Command):
    target: PublicID


class AnswerInvite(Command):
    invitation_id: PublicID
    accept: bool
