"""Explicit server-side gate for the private DOM02 pilot, off by default.

The gate is independent of saved publication and room settings. Environment is
process-owned; changing it requires normal backend restart/redeployment.
"""

from os import environ


def domino_pilot_enabled():
    return environ.get("SAMEPLACE_DOMINO_PILOT_ENABLED") == "true"
