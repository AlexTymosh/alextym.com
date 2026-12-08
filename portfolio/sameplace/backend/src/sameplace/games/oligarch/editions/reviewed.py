"""Static reviewed packages only. No mutable library lookup from the game engine."""

import json

from ._reviewed import PACKAGES_JSON
from .authoring import reviewed
from .zaporizhzhia import edition


def reviewed_entries():
    return reviewed(json.loads(PACKAGES_JSON), edition())


def installed_editions():
    return (edition(), *(ed for ed, _, _ in reviewed_entries()))
