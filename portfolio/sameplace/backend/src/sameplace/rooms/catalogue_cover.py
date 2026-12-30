"""Private, bounded cover snapshots. Only reviewed scene artwork and geometry."""

from typing import get_args

from ..decor.catalog import ASSETS, LIGHTS, SKINS, SURFACES
from .models import Interior

COVER_ASSETS = frozenset(get_args(Interior))
LAYERED = frozenset({"gazebo_v19", "memory_wall_v11"})
# Ambience renders these through SceneCanvas even if an alternative is selected.
THEMED_ART = frozenset(
    {
        "window_house",
        "memory_wall",
        "art_gallery",
        "bar_counter",
        "matrix",
        "cars",
        "umbrellas",
        "gaming_club",
        "film_strip",
    }
)
AMBIENCES = ("original", "cafe", "train", "terrace")


def integer(value, low, high):
    return type(value) is int and low <= value <= high


def one_of(value, choices):
    return isinstance(value, str) and value in choices


def _preview(value, asset):
    """Never project IDs, captions, URLs or unknown nested properties."""
    if asset in LAYERED or not isinstance(value, dict):
        return None
    if not integer(value.get("schema_version"), 1, 1):
        return None
    if not (
        one_of(value.get("lighting"), LIGHTS)
        and one_of(value.get("surface"), SURFACES[asset])
        and one_of(value.get("skin"), SKINS)
        and one_of(value.get("ambience"), AMBIENCES)
        and all(type(value.get(k)) is bool for k in ("themed", "show_surface", "show_stereo"))
        and integer(value.get("opacity"), 0, 100)
    ):
        return None
    color = value.get("background_color")
    if (
        not isinstance(color, str)
        or len(color) != 7
        or color[0] != "#"
        or any(c not in "0123456789abcdefABCDEF" for c in color[1:])
    ):
        return None
    objects = value.get("objects")
    if not isinstance(objects, list) or len(objects) > 16:
        return None
    safe = []
    ranges = {"x": (8, 92), "y": (12, 88), "scale": (50, 150), "rotation": (-180, 180), "z": (0, 9)}
    for item in objects:
        if not isinstance(item, dict):
            return None
        prop = item.get("asset_id")
        if not isinstance(prop, str) or ASSETS.get(prop, {}).get("kind") != "decor":
            return None
        if not all(integer(item.get(k), *limits) for k, limits in ranges.items()):
            return None
        safe.append({"asset_id": prop, **{k: item[k] for k in ranges}})
    return {
        "schema_version": 1,
        "lighting": value["lighting"],
        "surface": value["surface"],
        "skin": value["skin"],
        "ambience": "original" if asset in THEMED_ART else value["ambience"],
        "themed": value["themed"],
        "show_surface": value["show_surface"],
        "show_stereo": value["show_stereo"],
        "opacity": value["opacity"],
        "background_color": color.lower(),
        "objects": sorted(safe, key=lambda item: item["z"]),
    }


def read_cover(value):
    """Accept v1 references, and fall back on corrupt/future optional snapshots."""
    if not isinstance(value, dict):
        return None
    asset, revision = value.get("asset"), value.get("revision")
    if not one_of(asset, COVER_ASSETS) or not integer(revision, 1, 2**53 - 1):
        return None
    result = {"asset": asset, "revision": revision}
    preview = _preview(value.get("preview"), asset)
    if preview is not None:
        result["preview"] = preview
    return result


def published_cover(scene, revision):
    """Cache the safe snapshot in the existing atomic lounge-publish transaction."""
    asset = scene.layout if scene.layout in LAYERED else scene.background
    if asset in LAYERED:
        return read_cover({"asset": asset, "revision": revision})
    # Sort before dropping IDs, so equal-z layering matches the source renderer.
    objects = [
        o.model_dump(exclude={"id"})
        for o in sorted(scene.objects, key=lambda item: (item.z, item.id))
    ]
    return read_cover(
        {
            "asset": asset,
            "revision": revision,
            "preview": {
                "schema_version": 1,
                "lighting": scene.lighting,
                "surface": scene.surface,
                "skin": scene.skin,
                "ambience": scene.ambience,
                "themed": scene.layout != "table",
                "show_surface": scene.show_surface,
                "show_stereo": scene.show_stereo,
                "opacity": scene.opacity,
                "background_color": scene.background_color,
                "objects": objects,
            },
        }
    )
