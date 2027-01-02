"""Internal Captains adapter for the generic realtime kernel; not registered."""

from ...activities.realtime.runtime import Binding, RuntimeErrorCode, Session
from ..battle_of_captains import game
from .ownership_wire import encode_owners


class CaptainsEngine:
    def validate(self, value: game.Input) -> game.Input:
        if not isinstance(value, game.Input):
            raise ValueError("INVALID_INPUT")
        return game.Input(value.heading, value.boost)

    def decode_input(self, payload: dict) -> game.Input:
        if set(payload) != {"heading", "boost"}:
            raise RuntimeErrorCode("INVALID_INPUT")
        try:
            return game.Input(payload["heading"], payload["boost"])
        except (TypeError, ValueError) as exc:
            raise RuntimeErrorCode("INVALID_INPUT") from exc

    def project_for(self, state: game.Match, role: str, detail) -> dict:
        if role == "player" or (role == "spectator" and detail == "public_board"):
            view = game.project(state)
            view["owners"] = encode_owners(view["owners"])
            return view
        if role == "spectator" and detail == "public_summary":
            return {
                "tick": state.tick,
                "remaining_ticks": max(0, state.rules.duration * game.HZ - state.tick),
                "areas": list(state.areas()),
                "boats": [
                    {"seat": boat.seat, "status": boat.status, "kills": boat.kills}
                    for boat in state.boats
                ],
            }
        raise RuntimeErrorCode("ACCESS_DENIED")

    def merge(self, previous: game.Input | None, latest: game.Input) -> game.Input:
        return game.Input(latest.heading, latest.boost or bool(previous and previous.boost))

    def advance(self, state: game.Match, inputs: dict[int, game.Input]):
        game.advance(state, inputs)

    def retire(self, state: game.Match, seat: int):
        game.retire(state, seat)

    def retired_humans(self, state: game.Match) -> tuple[int, ...]:
        return tuple(
            boat.seat
            for boat in state.boats
            if boat.bot is None and boat.status in ("eliminated", "dnf")
        )

    def finished(self, state: game.Match) -> bool:
        return state.finished

    def project(self, state: game.Match) -> dict:
        return game.project(state)

    def result(self, state: game.Match) -> dict:
        result = game.result(state)
        # Single bounded public end position. No identities, seed or input log.
        result["chart"] = {
            "width": state.arena.width,
            "height": state.arena.height,
            "owners": "d1:" + "".join(str(owner + 2) for owner in state.owners),
            "protected": sorted(state.arena.protected),
            "poses": [
                [*boat.position, boat.heading] if boat.status == "alive" else None
                for boat in state.boats
            ],
        }
        return result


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
