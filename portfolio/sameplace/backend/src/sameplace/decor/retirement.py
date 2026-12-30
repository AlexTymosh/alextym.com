"""Retired built-in IDs remain readable; prevent selecting them for new records."""

RETIRED_INTERIORS = frozenset(
    {"film_strip", "gaming_club", "umbrellas", "cars", "art_gallery", "memory_wall"}
)
RETIRED_LAYOUTS = frozenset(
    {"film_strip", "gaming_club", "umbrellas", "cars", "gallery", "polaroid"}
)


def interior_allowed(interior, previous=None):
    return interior not in RETIRED_INTERIORS or interior == previous


def scene_allowed(scene, previous=None):
    """Grandfather each unchanged retired field, not the entire scene."""
    previous = previous or {}
    return interior_allowed(scene.get("background"), previous.get("background")) and (
        scene.get("layout", "table") not in RETIRED_LAYOUTS
        or scene.get("layout", "table") == previous.get("layout", "table")
    )
