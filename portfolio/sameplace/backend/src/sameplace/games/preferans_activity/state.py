"""Private versioned session snapshot. The extracted rule engine is unchanged."""

import hashlib
import hmac
import json
import re
from dataclasses import asdict, dataclass, replace

from ...activities.ports import ActivityError, State
from ..preferans import codec
from ..preferans.domain.cards import deal, shuffled_deck
from ..preferans.domain.game import GameState, Phase, start_game
from ..preferans.domain.ledger import ScoreState
from ..preferans.domain.rulesets import Ruleset

# Match the SDK's durable-state byte limit; never truncate an accounting ledger.
MAX_BYTES = 256 * 1024
FIELDS = frozenset(
    {
        "pool_target",
        "regular_costs",
        "misere_cost",
        "passout_costs",
        "half_vist_award",
        "trick_vist_multiplier",
        "consolation_multiplier",
        "help_vists_per_point",
        "surplus_vists_per_opponent",
        "hill_vist_numerator",
        "hill_vist_denominator",
    }
)
SEAT = re.compile(r"[a-z][a-z0-9_]{0,63}")
PHASES = {"ready", "playing", "settlement", "between", "final_review"}


def fail(code="INVALID_PREFERANS_STATE"):
    raise ActivityError(code)


def canonical(value):
    return json.dumps(
        value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False
    )


def parameters(rules):
    values = asdict(rules)
    return {
        key: list(values[key]) if isinstance(values[key], tuple) else values[key]
        for key in sorted(FIELDS)
    }


def validate_config(config, seats):
    if (
        len(seats) != 3
        or any(not isinstance(s, str) or not SEAT.fullmatch(s) for s in seats)
        or len(set(seats)) != 3
    ):
        fail("INVALID_PREFERANS_ROSTER")
    if not isinstance(config, dict) or set(config) - {"dealer", "parameters"}:
        fail("INVALID_PREFERANS_CONFIG")
    dealer = config.get("dealer", 2)
    if type(dealer) is not int or dealer not in range(3):
        fail("INVALID_PREFERANS_CONFIG")
    defaults = parameters(Ruleset())
    raw = config.get("parameters", {})
    if not isinstance(raw, dict) or set(raw) - FIELDS:
        fail("INVALID_PREFERANS_CONFIG")
    values = {**defaults, **raw}
    for key, value in values.items():
        if key in ("regular_costs", "passout_costs"):
            if not isinstance(value, list) or len(value) != len(defaults[key]):
                fail("INVALID_PREFERANS_CONFIG")
            numbers = value
        else:
            numbers = [value]
        limit = 40 if key == "pool_target" else 100
        if any(type(n) is not int or not 1 <= n <= limit for n in numbers):
            fail("INVALID_PREFERANS_CONFIG")
    # Legacy initial game start only accepts even pool targets in [2, 40].
    if values["pool_target"] % 2:
        fail("INVALID_PREFERANS_CONFIG")
    for key in ("regular_costs", "passout_costs"):
        if any(a >= b for a, b in zip(values[key], values[key][1:])):
            fail("INVALID_PREFERANS_CONFIG")
    if values["help_vists_per_point"] != 2 * values["surplus_vists_per_opponent"]:
        fail("INVALID_PREFERANS_CONFIG")
    return {
        "dealer": dealer,
        "parameters": {k: list(v) if isinstance(v, list) else v for k, v in values.items()},
    }


def rules_for(config):
    values = config["parameters"]
    identifier = "zaporizhzhia-classic" if values == parameters(Ruleset()) else "room-custom"
    return Ruleset(
        identifier=identifier,
        **{k: tuple(v) if isinstance(v, list) else v for k, v in values.items()},
    )


class SeededShuffle:
    """Retry-stable Fisher-Yates with a private, server-generated 256-bit key.

    Each new deal gets a fresh host seed. The seed is never persisted or projected.
    Rejection sampling avoids modulo bias. The same shuffler can drive the frozen
    oracle in differential tests without importing it in production.
    """

    def __init__(self, seed):
        if not isinstance(seed, str) or not re.fullmatch(r"[a-f0-9]{64}", seed):
            fail("INVALID_PREFERANS_SEED")
        self.key = bytes.fromhex(seed)
        self.counter = 0

    def shuffle(self, cards):
        for i in range(len(cards) - 1, 0, -1):
            size = i + 1
            ceiling = (1 << 256) - ((1 << 256) % size)
            while True:
                data = b"sameplace-preferans-deal-v1\0" + self.counter.to_bytes(8, "big")
                self.counter += 1
                value = int.from_bytes(hmac.digest(self.key, data, hashlib.sha256), "big")
                if value < ceiling:
                    break
            j = value % size
            cards[i], cards[j] = cards[j], cards[i]


@dataclass(frozen=True)
class Session:
    config: State
    seats: tuple[str, ...]
    round_no: int
    phase: str
    game: GameState | None
    score: ScoreState
    choices: dict[str, str]

    def next_deal(self, seed):
        if self.phase not in {"ready", "between"} or self.score.closed:
            fail("ILLEGAL_ACTION")
        dealer = self.config["dealer"] if self.game is None else (self.game.dealer + 1) % 3
        game = start_game(
            deal(shuffled_deck(SeededShuffle(seed)), dealer), self.score.passout_level
        )
        return replace(self, phase="playing", game=game, round_no=self.round_no + 1, choices={})


def pack(session):
    # The old codec is deeper than the host's public JSON depth limit. Keep two
    # explicit opaque server-only JSON values, not nested Firestore arrays.
    state = {
        "version": 1,
        "config": session.config,
        "seats": list(session.seats),
        "round_no": session.round_no,
        "phase": session.phase,
        "game_json": canonical(codec.encode(session.game)),
        "score_json": canonical(codec.encode(session.score)),
        "choices": dict(session.choices),
    }
    if len(canonical(state).encode("utf-8")) > MAX_BYTES:
        fail("ACTIVITY_STATE_LIMIT")
    return state


def unpack(state):
    if not isinstance(state, dict) or set(state) != {
        "version",
        "config",
        "seats",
        "round_no",
        "phase",
        "game_json",
        "score_json",
        "choices",
    }:
        fail()
    if type(state["version"]) is not int or state["version"] != 1:
        fail("ACTIVITY_VERSION_UNAVAILABLE")
    if (
        not isinstance(state["seats"], list)
        or not isinstance(state["phase"], str)
        or state["phase"] not in PHASES
    ):
        fail()
    if type(state["round_no"]) is not int or not 0 <= state["round_no"] <= 9007199254740991:
        fail()
    if not all(isinstance(state[k], str) for k in ("game_json", "score_json")):
        fail()
    try:
        if len(canonical(state).encode("utf-8")) > MAX_BYTES:
            fail("ACTIVITY_STATE_LIMIT")
        config = validate_config(state["config"], tuple(state["seats"]))
        if config != state["config"]:
            fail()
        game = codec.decode(json.loads(state["game_json"]))
        score = codec.decode(json.loads(state["score_json"]))
        if not isinstance(score, ScoreState) or score.ruleset.rules != rules_for(config):
            fail()
        phase = state["phase"]
        number = state["round_no"]
        choices = state["choices"]
        if not isinstance(choices, dict) or any(
            k not in {"0", "1", "2"} or v not in ("hill_first", "help") for k, v in choices.items()
        ):
            fail()
        if phase == "ready":
            if game is not None or number != 0 or score.version != 0 or score.closed:
                fail()
        else:
            if (
                not isinstance(game, GameState)
                or number < 1
                or game.dealer != (config["dealer"] + number - 1) % 3
            ):
                fail()
            settled = phase in {"between", "final_review"}
            if score.version != number - int(not settled) or score.closed != (
                phase == "final_review"
            ):
                fail()
            if (game.phase == Phase.FINISHED) != (phase != "playing"):
                fail()
            if not settled and game.passout_level != score.passout_level:
                fail()
        if choices and (phase != "settlement" or not game.is_passout):
            fail()
    except ActivityError:
        raise
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, OverflowError) as exc:
        raise ActivityError("INVALID_PREFERANS_STATE") from exc
    return Session(config, tuple(state["seats"]), number, phase, game, score, dict(choices))
