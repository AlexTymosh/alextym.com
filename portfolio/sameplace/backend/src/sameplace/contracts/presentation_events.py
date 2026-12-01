"""Versioned presentation contract. Only authorized, committed events may cross it.

This DTO is not an engine state or a command. Transport is deliberately deferred
until SP07.5 connects audience-specific projections and the animation runtime.
"""

from typing import Annotated, Literal

from pydantic import Field, JsonValue, TypeAdapter

from .activity import Contract
from .activity_runtime import OpaqueId, Revision, bounded_json


class PresentationEvent(Contract):
    contract_version: Literal[1] = 1
    activity_id: OpaqueId
    revision: Revision
    ordinal: Annotated[int, Field(ge=0, le=1023)]
    kind: Annotated[str, Field(min_length=1, max_length=64)]
    payload: dict[str, JsonValue]

    def model_post_init(self, context):
        bounded_json(self.payload, max_nodes=128, max_text=1024)


def committed_events(activity_id, rows):
    """Adapt the host's public journal, not module private events or raw state.

    Legacy rows lack stable ordinal metadata; do not replay them. Caller must
    authorize every recipient and select an allowed audience before projection.
    """
    payload_adapter = TypeAdapter(dict[str, JsonValue])

    return tuple(
        PresentationEvent(
            activity_id=activity_id,
            revision=row["revision"],
            ordinal=row["ordinal"],
            kind=row["kind"],
            payload=payload_adapter.validate_json(row["payload_json"], strict=True),
        )
        for row in rows
        if "ordinal" in row
    )
