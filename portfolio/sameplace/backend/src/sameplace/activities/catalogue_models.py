"""Bounded data policy; independent of engine registration and room transport."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .module_catalog import MAX_ACTIVITIES, MODULES

# Syntax is stable across releases. Known-ID checks happen on mutations, not reads
# of saved rooms (a newer version may have added IDs before a rollback).
ActivityId = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$", max_length=64)]
RequestId = Annotated[
    str, StringConstraints(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9-]+$")
]
# Plain catalogue copy, not executable metadata or an access policy.
DescriptionText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]
AvailabilityReason = Literal[
    "not_implemented",
    "not_published",
    "disabled",
    "not_in_room",
    "licence_required",
    "runtime_unavailable",
    "available",
]


class PolicyModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class RoomActivities(PolicyModel):
    inherit_global: bool = True
    included: list[ActivityId] = Field(default_factory=list, max_length=MAX_ACTIVITIES)
    excluded: list[ActivityId] = Field(default_factory=list, max_length=MAX_ACTIVITIES)

    @model_validator(mode="after")
    def validate_sets(self):
        if (
            len(set(self.included)) != len(self.included)
            or len(set(self.excluded)) != len(self.excluded)
            or set(self.included) & set(self.excluded)
            or len(self.included) + len(self.excluded) > MAX_ACTIVITIES
        ):
            raise ValueError("Invalid activity selection")
        return self

    def known_selection(self, previous=None):
        existing = set(previous.included + previous.excluded) if previous else set()
        return set(self.included + self.excluded) <= set(MODULES) | existing


class EntryPolicy(PolicyModel):
    availability: Literal["global", "room_opt_in"] = "room_opt_in"
    licensing: Literal["free", "paid"] = "free"
    publication: Literal["published", "coming_soon", "disabled"] = "coming_soon"


class CatalogueItem(PolicyModel):
    id: ActivityId
    category: Literal["games", "quests", "watch_tv"]
    label: str
    availability: Literal["global", "room_opt_in"]
    licensing: Literal["free", "paid"]
    publication: Literal["published", "coming_soon", "disabled"]
    implemented: bool
    enabled: bool | None
    entitled: bool
    can_launch: bool
    # Additive fields, optional for older backend / newer frontend deploys.
    description_key: str | None = None
    description_text: DescriptionText | None = None
    reason: AvailabilityReason | None = None


class ActivityCatalogue(PolicyModel):
    revision: int = Field(ge=0)
    items: list[CatalogueItem] = Field(max_length=MAX_ACTIVITIES)


class CatalogueChange(PolicyModel):
    request_id: RequestId
    revision: int = Field(ge=0)
    activity: ActivityId
    policy: EntryPolicy
    # Omitted means preserve existing copy; explicit null restores the registry default.
    description_text: DescriptionText | None = None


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
