"""Bounded static cover references; no media, URLs or renderer dependencies."""

from typing import get_args

from .models import Interior

COVER_ASSETS = frozenset(get_args(Interior))


def read_cover(value):
    """Fail closed on unknown/corrupt records, including future asset IDs after rollback."""
    if not isinstance(value, dict):
        return None
    asset, revision = value.get("asset"), value.get("revision")
    if (
        not isinstance(asset, str)
        or asset not in COVER_ASSETS
        or type(revision) is not int
        or not 1 <= revision <= 2**53 - 1
    ):
        return None
    return {"asset": asset, "revision": revision}


def published_cover(scene, revision):
    """Special layered presenters override their background asset in the live scene."""
    asset = scene.background
    if scene.layout in {"gazebo_v19", "memory_wall_v11"}:
        asset = scene.layout
    return read_cover({"asset": asset, "revision": revision})
