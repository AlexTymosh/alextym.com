"""Pure shared catalogue policy decision. No persisted authorization cache."""

from dataclasses import dataclass

from .catalogue_models import AvailabilityReason, EntryPolicy, RoomActivities
from .module_catalog import ModuleSpec
from .registry import Access


@dataclass(frozen=True)
class Availability:
    enabled: bool | None
    entitled: bool
    reason: AvailabilityReason | None
    access: Access


def selected(selection: RoomActivities, module_id: str, policy: EntryPolicy) -> bool:
    return module_id not in selection.excluded and (
        module_id in selection.included
        or (selection.inherit_global and policy.availability == "global")
    )


def decide(
    spec: ModuleSpec,
    policy: EntryPolicy,
    selection: RoomActivities | None,
    *,
    active_member: bool = False,
    room_grant: bool = False,
    owner_grant: bool = False,
) -> Availability:
    enabled = selected(selection, spec.module_id, policy) if selection is not None else None
    # A restricted preview is never inherited globally. Require explicit room opt-in.
    if spec.requires_room_grant_for_new and selection is not None:
        enabled = spec.module_id in selection.included
    pilot_granted = not spec.requires_room_grant_for_new or room_grant
    room_entitled = policy.licensing == "free" or room_grant
    user_entitled = policy.licensing == "paid" and owner_grant
    # The catalogue entitlement describes new launches; saved access stays independent.
    entitled = (room_entitled or user_entitled) and (selection is None or pilot_granted)
    # Publication/room selection controls only new starts, never saved decoder access.
    access = Access(
        active_member and spec.runtime_installed,
        spec.runtime_installed,
        room_entitled,
        user_entitled,
        spec.implemented
        and policy.publication == "published"
        and enabled is True
        and pilot_granted,
    )
    reason: AvailabilityReason | None
    if not spec.implemented:
        reason = "not_implemented"
    elif policy.publication == "disabled":
        reason = "disabled"
    elif policy.publication != "published":
        reason = "not_published"
    elif selection is None:
        reason = None  # global catalogue is not a room authorization context
    elif not enabled:
        reason = "not_in_room"
    elif not entitled:
        reason = "licence_required"
    elif not active_member:
        reason = "runtime_unavailable"
    else:
        reason = "available"
    return Availability(enabled, entitled, reason, access)
