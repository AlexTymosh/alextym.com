"""Trusted Domino registration; production pilot remains separately gated."""

from ...activities.registry import Registration
from ...contracts.activity_runtime import PresentationDescriptor
from .adapter import DominoActivity


def domino_registration(*, test_only=True):
    module = DominoActivity()
    descriptor = PresentationDescriptor(
        presentation_id="domino_classic",
        mode_id="classic_2d",
        adapter_version="0.1.0",
        host_contract_version=1,
        loader_key="domino_classic",
        layout_profiles=module.manifest().layout_profiles,
        scene_surfaces=["table"],
    )
    return Registration(module, (descriptor,), test_only=test_only)


def test_registration():
    return domino_registration()
