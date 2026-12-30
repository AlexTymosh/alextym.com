"""Strict social commands; stable machine identifiers are independent of locale."""

from typing import Annotated, Literal
from pydantic import Field, StringConstraints, field_validator
from ..rooms.models import Command, Model, UID
from ..contracts.transition import TransitionProof

PublicID = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Nickname = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Location = Literal["lounge", "table"]


class Privacy(Model):
    show_online: bool = True
    show_room: bool = False
    show_activity: bool = False
    show_last_seen: bool = False
    allow_friend_invites: bool = True
    allow_nonfriend_invites: bool = False
    allow_email_pings: bool = False
    allow_sms_pings: bool = False


Question = Literal[
    "birthday",
    "city",
    "hobbies",
    "sports",
    "travel",
    "music",
    "films",
    "books",
    "food",
    "drinks",
    "dream",
    "motto",
    "quote",
    "memory",
]
Answer = Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]


class Profile(Command):
    nickname: Nickname
    avatar: Literal["initials", "circle", "star", "leaf"] = "initials"
    privacy: Privacy
    directory_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    discoverable: bool = False
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)] = ""

    questionnaire: dict[Question, Answer] | None = Field(default=None, max_length=14)
    # Optional additive preferences: absent/null preserves the existing record.
    salutation: Literal["unset", "pan", "pani"] | None = None
    directory_visibility: Literal["listed", "hidden"] | None = None

    @field_validator("nickname", "directory_name")
    @classmethod
    def safe_nickname(cls, value):
        if any(ord(c) < 32 for c in value):
            raise ValueError("Invalid nickname")
        return value


class Appearance(Model):
    scheme: Literal["green", "blue", "turquoise", "lime"] = "blue"
    mode: Literal["system", "light", "dark"] = "system"
    reduced_effects: bool = False
    revision: int = Field(default=0, ge=0, le=9007199254740991)


class AppearanceUpdate(Model):
    account_uid: UID
    scheme: Literal["green", "blue", "turquoise", "lime"]
    mode: Literal["system", "light", "dark"]
    reduced_effects: bool
    revision: int = Field(ge=0, le=9007199254740991)


class Friend(Command):
    target: PublicID
    action: Literal["request", "accept", "decline", "cancel", "remove", "block", "unblock"]


class Favourite(Command):
    enabled: bool


class ChatSend(Command):
    text: Text

    @field_validator("text")
    @classmethod
    def plain_text(cls, value):
        if any(ord(c) < 32 and c not in "\n\t" for c in value):
            raise ValueError("Invalid control character")
        return value


class ChatPage(Model):
    before: PublicID


class ChatHide(Command):
    message_id: PublicID
    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""


class LocalChatAccess(Model):
    meeting_id: PublicID
    connection_id: PublicID
    membership_id: PublicID


class LocalChatSend(ChatSend, LocalChatAccess):
    pass


class LocalChatHide(ChatHide, LocalChatAccess):
    pass


class Ping(Command):
    recipients: list[PublicID] = Field(min_length=1, max_length=10)
    channel: Literal["internal", "email", "sms"]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]

    @field_validator("recipients")
    @classmethod
    def unique(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Duplicate recipient")
        return value


class TicketRequest(Model):
    origin: Annotated[str, StringConstraints(min_length=8, max_length=250)]


class Proposal(Command):
    transition: TransitionProof | None = None
    location: Literal["lounge", "table", "gossip"]
    role: Literal["visit", "watch", "play"]
    recipients: list[PublicID] = Field(min_length=1, max_length=9)

    @field_validator("recipients")
    @classmethod
    def unique(cls, value):
        if len(value) != len(set(value)):
            raise ValueError("Duplicate recipient")
        return value


class ProposalAnswer(Command):
    transition: TransitionProof | None = None
    proposal_id: PublicID
    accept: bool


class Move(Command):
    transition: TransitionProof | None = None
    location: Location


class GossipRecover(Command):
    transition: TransitionProof
    recovery_id: PublicID


class NoticeRead(Command):
    notice_id: PublicID


class ProposalCancel(Command):
    transition: TransitionProof | None = None
    proposal_id: PublicID
