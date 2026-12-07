"""Internal Captains adapter for the generic realtime kernel; not registered."""

from ...activities.realtime.runtime import Binding, RuntimeErrorCode, Session
from ..battle_of_captains import game


class CaptainsEngine:
    def validate(self, value: game.Input) -> game.Input:
        if not isinstance(value, game.Input):
            raise ValueError("INVALID_INPUT")
        return game.Input(value.heading, value.boost)

    def merge(self, previous: game.Input | None, latest: game.Input) -> game.Input:
        return game.Input(latest.heading, latest.boost or bool(previous and previous.boost))

    def advance(self, state: game.Match, inputs: dict[int, game.Input]):
        game.advance(state, inputs)

    def retire(self, state: game.Match, seat: int):
        game.retire(state, seat)

    def finished(self, state: game.Match) -> bool:
        return state.finished

    def project(self, state: game.Match) -> dict:
        return game.project(state)

    def result(self, state: game.Match) -> dict:
        return game.result(state)


def create_session(
    activity_id: str,
    epoch: str,
    state: game.Match,
    bindings: tuple[Binding, ...],
    now_ns: int,
) -> Session[game.Match, game.Input]:
    humans = {boat.seat for boat in state.boats if boat.bot is None}
    if {binding.seat for binding in bindings} != humans:
        raise RuntimeErrorCode("INVALID_HUMAN_BINDINGS")
    if state.tick or state.paused or state.finished:
        raise RuntimeErrorCode("INVALID_START")
    return Session(activity_id, epoch, CaptainsEngine(), state, bindings, now_ns, hz=game.HZ)
