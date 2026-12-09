"""Pure preparation of a seat handoff; does not authorize or replace controllers.

The shared host must first establish a safe paused boundary, consent, identity
and room access. This helper is not a player command; only the trusted adapter calls it.
"""

from dataclasses import replace

from ..oligarch.domain import clocks
from ..oligarch.domain.money import integer, require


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


def prepare_checkpoint(edition, timed, seat_id, *, now_ms, remaining_ms):
    """Host-authorized handoff at the saved pause/checkpoint, without rebasing.

    Technical interruption leaves the snapshot unpaused. Its logical anchor is
    still the last proven active instant. Only resume_from_checkpoint may rebase
    that anchor. A voluntary pause already has elapsed active time frozen.
    """
    clocks.validate(edition, timed)
    # Calculate the budget at the snapshot, not the wall time of a vote.
    integer(now_ms, timed.anchor_ms)
    if remaining_ms is not None:
        integer(remaining_ms, 0, clocks.MAX_EXPRESS_MS)
    running = replace(timed, paused=False)
    budget = clocks.remaining_ms(running, running.anchor_ms)
    require(budget == remaining_ms, "CLOCK_CONTEXT_MISMATCH")
    require(budget != 0, "UNSAFE_HANDOFF")
    frozen = replace(timed, paused=True)
    prepared = prepare(edition, frozen, seat_id)
    # Keep the stored pause mode and anchor unchanged. The host still owns the
    # paused lifecycle and must not issue module commands before resume.
    return clocks.validate(edition, replace(timed, game=prepared.game))
