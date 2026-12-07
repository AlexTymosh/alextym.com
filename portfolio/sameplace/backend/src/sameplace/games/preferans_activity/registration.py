"""Trusted built-in modules; publication is a separate persisted policy."""

from ...activities.catalogue import access_for
from ...activities.registry import Registry, Registration
from ...contracts.activity_runtime import PresentationDescriptor
from .table import PreferansTable


def preferans_registration():
    descriptor = PresentationDescriptor(
        presentation_id="preferans_classic",
        mode_id="classic_2d",
        adapter_version="0.2.0",
        host_contract_version=1,
        loader_key="preferans_classic",
        layout_profiles=["three_seat"],
        scene_surfaces=["table"],
    )
    return Registration(PreferansTable(), (descriptor,))


def production_configuration():
    return Registry(
        (preferans_registration(),),
        trusted_loaders=frozenset({"preferans_classic"}),
    ), access_for
