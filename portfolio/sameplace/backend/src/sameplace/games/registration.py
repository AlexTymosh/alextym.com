"""Production activity composition, separate from individual module packages."""

from .preferans_activity.registration import production_configuration as preferans_configuration


def production_configuration():
    # Domino stays test-only until its trusted frontend loader and acceptance gates exist.
    return preferans_configuration()
