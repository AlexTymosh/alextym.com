"""Production composition of reviewed activity modules."""

from ..activities.catalogue import access_for
from ..activities.module_catalog import production_registrations
from ..activities.registry import Registry


def production_configuration():
    entries, loaders = production_registrations()
    return Registry(entries, trusted_loaders=loaders), access_for
