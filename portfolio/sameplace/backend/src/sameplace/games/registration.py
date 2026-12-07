"""Production activity composition, separate from individual module packages."""

from ..activities.catalogue import access_for
from ..activities.domino_pilot import domino_pilot_enabled
from ..activities.registry import Registry
from .domino_activity.registration import domino_registration
from .preferans_activity.registration import (
    preferans_registration,
    production_configuration as preferans_configuration,
)


def production_configuration():
    if not domino_pilot_enabled():
        return preferans_configuration()
    return Registry(
        (preferans_registration(), domino_registration(test_only=False)),
        trusted_loaders=frozenset({"preferans_classic", "domino_classic"}),
    ), access_for
