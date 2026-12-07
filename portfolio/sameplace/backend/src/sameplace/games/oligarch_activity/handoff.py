"""Pure preparation of a seat handoff; does not authorize or replace controllers.

The shared host must first establish a safe paused boundary, consent, identity
and room access. This helper is not exposed as a command or manifest capability.
"""

from dataclasses import replace

from ..oligarch.domain import clocks
from ..oligarch.domain.money import require


SAFE_PHASES = frozenset({"await_roll", "await_jail_choice", "end_turn"})


def prepare(edition, timed, seat_id):
    """Preserve the entire position, clearing only predecessor-private offers."""
    clocks.validate(edition, timed)
    game = timed.game
    require(
        timed.paused
        and seat_id in game.active
        and game.phase in SAFE_PHASES
        and not game.stop_after_turn
        and timed.counter is None,
        "UNSAFE_HANDOFF",
    )
    # Offers are private to the original controller, unlike the seat's held
    # release cards (a transferable game asset). Never reset offer IDs.
    offers = tuple(o for o in game.offers if seat_id not in (o.sender, o.recipient))
    return clocks.validate(edition, replace(timed, game=replace(game, offers=offers)))
