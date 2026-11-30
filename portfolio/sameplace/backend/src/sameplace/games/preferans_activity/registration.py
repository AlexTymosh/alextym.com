"""Explicit private preview registration. No default activation or new service."""

import os
import re

from ...activities.registry import Access, Registry, Registration
from ...contracts.activity_runtime import PresentationDescriptor
from ...rooms.service import member


def preview_configuration(realtime_enabled):
    if os.getenv("SAMEPLACE_PREFERANS_PREVIEW_ENABLED") != "true" or not realtime_enabled():
        return None, None
    raw = os.getenv("SAMEPLACE_PREFERANS_PREVIEW_ROOMS", "")
    slugs = frozenset(value.strip() for value in raw.split(",") if value.strip())
    if (
        not slugs
        or len(slugs) > 5
        or any(not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,63}", slug) for slug in slugs)
    ):
        return None, None
    from .table import PreferansTable

    candidate = PreferansTable()
    descriptor = PresentationDescriptor(
        presentation_id="preferans_classic",
        mode_id="classic_2d",
        adapter_version="0.2.0",
        host_contract_version=1,
        loader_key="preferans_classic",
        layout_profiles=["three_seat"],
        scene_surfaces=["table"],
    )
    registry = Registry(
        (Registration(candidate, (descriptor,)),), trusted_loaders=frozenset({"preferans_classic"})
    )

    def access(unit, room, uid, ref):
        # Existing site grants and authenticated Room Core membership are checked by the host.
        # Explicit room allowlist supplies the separate module activation and room entitlement.
        active = bool(member(room, uid))
        entitled = (
            room.get("status") == "active"
            and room.get("slug") in slugs
            and ref.module_id == "preferans"
        )
        return Access(active, entitled, entitled, False)

    return registry, access
