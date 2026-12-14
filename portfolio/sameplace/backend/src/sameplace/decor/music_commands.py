"""Strict, bounded data-only requests for shared room music."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from ..social.models import LocalChatAccess

Opaque = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Revision = Annotated[int, Field(ge=0, le=9007199254740991)]


class View(LocalChatAccess):
    op: Literal["view"]
    include_upcoming: bool = False
    include_queue: bool = False
    include_queue_scope: bool = False
    include_stop_actor: bool = False
    include_interactions: bool = False


class RadioMetadata(LocalChatAccess):
    op: Literal["radio_metadata"]
    playback_epoch: Opaque
    source_id: Annotated[str, StringConstraints(min_length=1, max_length=48)]


class CataloguePage(LocalChatAccess):
    op: Literal["catalogue_page"]
    publisher_id: Opaque
    generation: Opaque
    kind: Literal["tracks", "playlists"]
    offset: Annotated[int, Field(ge=0, le=500)]


class Consent(LocalChatAccess):
    op: Literal["consent"]
    allowed: bool
    expected: Opaque | None


class Publication(LocalChatAccess):
    consent_generation: Opaque


class Begin(Publication):
    op: Literal["begin"]
    expected: Opaque | None
    request_id: Opaque
    track_count: Annotated[int, Field(ge=0, le=500)]
    playlist_count: Annotated[int, Field(ge=0, le=20)]


class Batch(Publication):
    op: Literal["append"]
    generation: Opaque
    index: Annotated[int, Field(ge=0, lt=520)]
    kind: Literal["tracks", "playlists"]
    items: list[dict] = Field(min_length=1, max_length=50)


class Commit(Publication):
    op: Literal["commit", "abort"]
    generation: Opaque
    preserve_epoch: Opaque | None = None
    enqueue: bool = False


class PlaybackCommand(LocalChatAccess):
    op: Literal["command"]
    request_id: Opaque
    revision: Revision
    action: Literal[
        "select",
        "play",
        "pause",
        "stop",
        "seek",
        "next",
        "previous",
        "shuffle",
        "repeat",
        "queue_select",
        "queue_select_owner",
        "queue_play_next",
        "radio_play",
        "queue_move",
        "queue_remove",
        "queue_add",
        "queue_star",
        "queue_unstar",
        "queue_restore",
    ]
    payload: dict
    include_continuity: bool = False


class Event(Publication):
    op: Literal["event"]
    request_id: Opaque
    revision: Revision
    epoch: Opaque
    generation: Opaque
    action: Literal["ready", "failed", "ended"]


class Restore(Publication):
    op: Literal["restore"]
    epoch: Opaque
    generation: Opaque


class Moderate(LocalChatAccess):
    op: Literal["moderate"]
    target: Opaque
    denied: bool
    request_id: Opaque
    revision: Revision


ReadMusic = Annotated[View | CataloguePage | RadioMetadata, Field(discriminator="op")]
WriteMusic = Annotated[
    Consent | Begin | Batch | Commit | PlaybackCommand | Event | Restore | Moderate,
    Field(discriminator="op"),
]
# Leave space for the envelope around the 32 KiB canonical catalogue batch.
MUSIC_BODY_BYTES = 36 * 1024
