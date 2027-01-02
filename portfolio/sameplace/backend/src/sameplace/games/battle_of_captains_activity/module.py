"""Captains module metadata and the pure construction seam for realtime sessions.

The ordinary tabletop commands deliberately fail closed. Publication is governed
by the shared catalogue; the owner must use the realtime start path.
"""

from dataclasses import asdict
from functools import lru_cache

from ...activities.ports import ActivityError
from ...activities.realtime.runtime import Binding
from ...activities.registry import Registration
from ...contracts.activity import ActivityManifest
from ...contracts.activity_runtime import PresentationDescriptor
from ..battle_of_captains import game
from ..battle_of_captains.maps import tropical
from .results import project_result
from .runtime_adapter import create_session

LOADER = "captains_classic"
DEFAULTS = asdict(game.Rules())
DIFFICULTIES = ("Easy", "Normal", "Hard")


@lru_cache(maxsize=8)
def _area_limits(slots):
    arena = tropical(slots)
    return arena.water_count, sum(map(len, arena.bases[1:]))


class CaptainsActivity:
    supports_realtime_lifecycle = True
    supports_seat_retirement = True
    requires_explicit_ready = True

    def manifest(self):
        return ActivityManifest.model_validate(
            {
                "module_id": "battle_of_captains",
                "module_version": "0.1.0",
                "contract_version": 1,
                "state_schema_version": 1,
                "rules_schema_version": 1,
                "display_name_key": "activities.battle_of_captains.name",
                "kind": "realtime",
                # This is the current SDK's human roster count, not total boats.
                "players": {"min": 1, "max": 8, "allowed": list(range(1, 9))},
                "roles": {"game_master": "none"},
                "capabilities": {
                    "pause": True,
                    "resume": True,
                    "spectators": True,
                    "bots": True,
                    "replace_controller": False,
                    "rankings": False,
                    "hidden_information": False,
                    "reconnect": True,
                },
                "spectator_modes": ["social_only", "public_summary", "public_board"],
                "layout_profiles": ["captains_board"],
                "supported_locales": ["ru"],
                "supported_scene_surfaces": ["table"],
                "rules_schema_ref": "battle_of_captains.rules.v1",
                "ui_entrypoint_key": LOADER,
            }
        )

    def validate_config(self, config, seats):
        try:
            if not isinstance(config, dict) or set(config) - (set(DEFAULTS) | {"bots"}):
                raise ValueError("config keys")
            if not 1 <= len(seats) <= 8 or len(set(seats)) != len(seats):
                raise ValueError("human seats")
            if any(not isinstance(s, str) or not s for s in seats):
                raise ValueError("human seat ID")
            bots = config.get("bots", [])
            if (
                not isinstance(bots, list)
                or len(seats) + len(bots) > 8
                or any(type(b) is not str or b not in DIFFICULTIES for b in bots)
            ):
                raise ValueError("bots")
            rules = game.Rules(**{**DEFAULTS, **{k: v for k, v in config.items() if k != "bots"}})
            # Check the actual map's threshold feasibility before ready/start.
            water, reserved = _area_limits(len(seats) + len(bots))
            if rules.early_percent is not None and (
                100 * (water - reserved) <= rules.early_percent * water
            ):
                raise ValueError("unreachable threshold")
            return {**asdict(rules), "bots": list(bots)}
        except (ValueError, TypeError) as exc:
            raise ActivityError("INVALID_CONFIG") from exc

    def realtime_category(self, config, seats):
        value = self.validate_config(config, seats)
        if value["bots"]:
            return "mixed"
        return "training" if len(seats) == 1 else "human_only"

    def create_realtime_session(self, config, seats, activity_id, epoch, seed, now_ns):
        """Trusted durable seats in stable order; no UID for any virtual boat."""
        value = self.validate_config(config, tuple(s["seat_id"] for s in seats))
        bots = value.pop("bots")
        roster = [None] * len(seats) + bots
        state = game.create(tropical(len(roster)), game.Rules(**value), roster, seed)
        bindings = tuple(
            Binding(i, seat["connection"], seat["generation"]) for i, seat in enumerate(seats)
        )
        return create_session(activity_id, epoch, state, bindings, now_ns)

    def project_result(self, result):
        return project_result(result)

    def project_result_summary(self, result):
        summary = project_result(result)
        summary.pop("chart", None)
        return summary

    def rule_excerpt(self, config):
        return (
            "\u0412\u043e\u0437\u0432\u0440\u0430\u0449\u0430\u0439\u0441\u044f \u0432 \u0441\u0432\u043e\u044e \u0430\u043a\u0432\u0430\u0442\u043e\u0440\u0438\u044e, \u0447\u0442\u043e\u0431\u044b \u0437\u0430\u043c\u043a\u043d\u0443\u0442\u044c \u0441\u0435\u0442\u044c \u0438 \u0437\u0430\u0445\u0432\u0430\u0442\u0438\u0442\u044c \u0442\u0435\u0440\u0440\u0438\u0442\u043e\u0440\u0438\u044e. "
            "\u0427\u0443\u0436\u0430\u044f \u043d\u0435\u0437\u0430\u043c\u043a\u043d\u0443\u0442\u0430\u044f \u0441\u0435\u0442\u044c \u0443\u044f\u0437\u0432\u0438\u043c\u0430; \u0437\u0430\u0449\u0438\u0449\u0451\u043d\u043d\u044b\u0435 \u0431\u0430\u0437\u044b \u043d\u0435 \u0437\u0430\u0445\u0432\u0430\u0442\u044b\u0432\u0430\u044e\u0442\u0441\u044f. "
            f"\u0420\u0435\u0436\u0438\u043c: {config['mode']}; \u0432\u0440\u0435\u043c\u044f: {config['duration']} \u0441; "
            f"\u043f\u043e\u0440\u043e\u0433 \u043f\u043e\u0431\u0435\u0434\u044b: {config['early_percent']}."
        )

    def legal_actions(self, state, viewer):
        return ()

    def _tabletop_disabled(self, *args, **kwargs):
        raise ActivityError("REALTIME_RUNTIME_REQUIRED")

    create_state = start = apply_command = project = encode = decode = _tabletop_disabled
    pause = resume = bot_action = _tabletop_disabled


def captains_registration(*, test_only=False):
    """One factory for the static production catalogue and isolated tests."""
    module = CaptainsActivity()
    presentation = PresentationDescriptor(
        presentation_id=LOADER,
        mode_id="classic_2d",
        adapter_version="0.1.0",
        host_contract_version=1,
        loader_key=LOADER,
        layout_profiles=["captains_board"],
        scene_surfaces=["table"],
    )
    return Registration(module, (presentation,), test_only=test_only)


def candidate_registration():
    """Explicit test registry; never changes the production publication policy."""
    return captains_registration(test_only=True)
