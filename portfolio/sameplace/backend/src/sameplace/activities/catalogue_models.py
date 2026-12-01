"""Bounded data policy; independent of engine registration and room transport."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

ActivityId = Literal["preferans", "domino", "chess", "quests", "watch_tv"]
RequestId = Annotated[
    str, StringConstraints(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9-]+$")
]


class PolicyModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RoomActivities(PolicyModel):
    inherit_global: bool = True
    included: list[ActivityId] = Field(default_factory=list, max_length=5)
    excluded: list[ActivityId] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def validate_sets(self):
        if (
            len(set(self.included)) != len(self.included)
            or len(set(self.excluded)) != len(self.excluded)
            or set(self.included) & set(self.excluded)
        ):
            raise ValueError("Invalid activity selection")
        return self


class EntryPolicy(PolicyModel):
    availability: Literal["global", "room_opt_in"] = "room_opt_in"
    licensing: Literal["free", "paid"] = "free"
    publication: Literal["published", "coming_soon", "disabled"] = "coming_soon"


class CatalogueChange(PolicyModel):
    request_id: RequestId
    revision: int = Field(ge=0)
    activity: ActivityId
    policy: EntryPolicy


class LicenceChange(PolicyModel):
    request_id: RequestId
    slug: (
        Annotated[
            str,
            StringConstraints(min_length=3, max_length=48, pattern=r"^[a-z0-9][a-z0-9-]*[a-z0-9]$"),
        ]
        | None
    ) = None
    uid: (
        Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[^/\x00-\x1f]+$")]
        | None
    ) = None
    activity: ActivityId
    granted: bool

    @model_validator(mode="after")
    def subject(self):
        if (self.slug is None) == (self.uid is None):
            raise ValueError("Exactly one licence subject required")
        return self
