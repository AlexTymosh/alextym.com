"""Trusted immutable edition registration; publication is a separate catalogue policy."""

from ...activities.registry import Registration
from ...contracts.activity_runtime import PresentationDescriptor
from ..oligarch.editions.reviewed import installed_editions
from ..oligarch.editions.zaporizhzhia import edition
from .adapter import OligarchActivity
from .codec import EditionCatalog


def default_config():
    ed = edition()
    return {
        "edition_id": ed.id,
        "edition_version": ed.version,
        "edition_digest": ed.digest,
        "multiplier": 100,
        "full_group_with_mortgage": True,
        "count_mortgaged_network": True,
        "auction_ms": 15_000,
        "express_ms": None,
    }


def _registration(catalog, *, test_only):
    module = OligarchActivity(catalog)
    descriptor = PresentationDescriptor(
        presentation_id="oligarch_classic",
        mode_id="classic_2d",
        adapter_version="0.1.0",
        host_contract_version=1,
        loader_key="oligarch_classic",
        layout_profiles=module.manifest().layout_profiles,
        scene_surfaces=["table"],
    )
    return Registration(module, (descriptor,), test_only=test_only, available_for_new=not test_only)


def test_registration(catalog):
    # Synthetic/test editions stay isolated, including when a production factory exists.
    return _registration(catalog, test_only=True)


def oligarch_registration():
    # Only reviewed developer-owned data; no request-derived edition or dynamic loader.
    # The draft edition must stay unpublished until the separate pilot gates pass.
    return _registration(EditionCatalog(installed_editions()), test_only=False)
