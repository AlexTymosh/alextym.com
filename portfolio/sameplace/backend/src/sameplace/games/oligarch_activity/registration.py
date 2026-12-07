"""Explicitly disabled test registration. No production catalogue entry."""

from ...activities.registry import Registration
from ...contracts.activity_runtime import PresentationDescriptor
from .adapter import OligarchActivity


def test_registration(catalog):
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
    # Direct contract tests only. Do not activate via ActivityHost before technical
    # pause/resume, saved ACL, edition limits and renderer/locale gates are complete.
    return Registration(module, (descriptor,), test_only=True, available_for_new=False)
