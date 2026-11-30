"""Unregistered Preferans ActivityModule: session/deal, scoring and safe views.

Legacy timer/undo/final-correction and punch-choice workflows are not yet mapped.
The candidate is deliberately not included in the production registry.
"""

from dataclasses import replace
from copy import deepcopy

from ...activities.ports import ActivityError, SemanticEvent, Transition
from ...contracts.activity import ActivityManifest
from ..preferans import commands
from ..preferans.domain.game import Phase
from ..preferans.domain.ledger import ScoreState
from . import projection
from .settlement import finish, options, result_preview
from .state import Session, pack, rules_for, unpack, validate_config


class PreferansActivity:
    def manifest(self):
        return ActivityManifest.model_validate(
            {
                "module_id": "preferans",
                "module_version": "0.1.0",
                "contract_version": 1,
                "state_schema_version": 1,
                "rules_schema_version": 1,
                "display_name_key": "activities.preferans.name",
                "kind": "turn_based",
                "players": {"min": 3, "max": 3, "allowed": [3]},
                "roles": {"game_master": "none"},
                "capabilities": {
                    "pause": True,
                    "resume": True,
                    "spectators": True,
                    "bots": False,
                    "replace_controller": False,
                    "rankings": False,
                    "hidden_information": True,
                    "reconnect": True,
                },
                "spectator_modes": ["social_only", "public_summary", "public_board"],
                "layout_profiles": ["three_seat"],
                "supported_locales": ["ru"],
                "supported_scene_surfaces": ["table"],
                "rules_schema_ref": "preferans.zaporizhzhia.v1",
                "ui_entrypoint_key": "preferans_classic",
            }
        )

    def validate_config(self, config, seats):
        return validate_config(config, seats)

    def create_state(self, config, seats, seed):
        config = self.validate_config(config, seats)
        # No cards exist until the host has checked all three ready flags and
        # atomically acquired all seat locks. The start seed is host-owned.
        return pack(
            Session(config, tuple(seats), 0, "ready", None, ScoreState.new(rules_for(config)), {})
        )

    def start(self, state, context):
        session = unpack(state)
        if session.phase != "ready":
            raise ActivityError("ILLEGAL_ACTION")
        return self._transition(session.next_deal(context.seed), "deal_started")

    def legal_actions(self, state, viewer):
        session = unpack(state)
        return tuple(projection.choices(session, projection.player(session, viewer)))

    def apply_command(self, state, action, payload, context):
        session = unpack(state)
        seat = projection.player(session, context.viewer)
        allowed = projection.choices(session, seat)
        if action not in allowed or not isinstance(payload, dict):
            raise ActivityError("ILLEGAL_ACTION")
        # The enumerated command payloads are domain-derived; the two flexible
        # actions are still validated by the exact frozen command decoder.
        if action not in {"discard", "claim_offer"} and payload not in allowed[action]:
            raise ActivityError("ILLEGAL_ACTION")
        if action == "discard" and "hide_under_sheet" in payload:
            raise ActivityError("NOT_SUPPORTED")
        previous_rounds = session.score.version
        try:
            if action == "next_deal":
                return self._transition(session.next_deal(context.seed), "deal_started")
            if action == "regular_reward":
                session = finish(session, payload["route"])
            elif action == "passout_reward":
                # Only the affected winner can submit their choice. The frozen
                # option calculation checks the simultaneous priority group.
                if seat not in options(session)["passout_pending"]:
                    raise ActivityError("ILLEGAL_ACTION")
                session = replace(session, choices={**session.choices, str(seat): payload["route"]})
                session = finish(session)
            else:
                game = commands.apply_command(session.game, seat, action, payload)
                session = replace(session, game=game)
                if game.phase == Phase.FINISHED:
                    session = finish(replace(session, phase="settlement"))
            settled = session.score.version != previous_rounds
            # Do not copy redacted_action blindly: even a public event must not
            # carry private card metadata. The authorized projection is enough.
            return self._transition(session, "deal_settled" if settled else "game_changed", settled)
        except ActivityError:
            raise
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def _transition(self, session, kind, settled=False):
        result = result_preview(session) if session.phase == "final_review" else None
        return Transition(
            pack(session),
            events=(SemanticEvent(kind, {"round_no": session.round_no}, "public"),),
            round_completed=settled,
            result=result,
            review_required=result is not None,
        )

    def pause(self, state, context):
        # Outer lifecycle owns pause/resume. No timer penalties in this isolated
        # checkpoint; legacy clock and undo must be integrated before activation.
        return Transition(self.encode(state))

    def resume(self, state, context):
        return Transition(self.encode(state))

    def project(self, state, viewer):
        return projection.project(unpack(state), viewer)

    def project_result(self, result):
        # Only module-created safe final accounting; never a stored state blob.
        keys = {
            "rounds",
            "score",
            "pairs",
            "net",
            "final_hill_vists",
            "places",
            "golds",
            "silvers",
            "thirds",
            "technical_losses",
            "punches",
        }
        if not isinstance(result, dict) or set(result) != keys:
            raise ActivityError("INVALID_PREFERANS_RESULT")
        return deepcopy(result)

    def encode(self, state):
        return pack(unpack(state))

    def decode(self, payload, version):
        if type(version) is not int or version != 1:
            raise ActivityError("ACTIVITY_VERSION_UNAVAILABLE")
        return self.encode(payload)

    def rule_excerpt(self, config):
        rules = rules_for(self.validate_config(config, ("seat_1", "seat_2", "seat_3")))
        return (
            "Frozen Zaporizhzhia Preferans rules: exactly three players, 32 cards, ten per player and two widow cards. "
            "Auction ranks are 6-8, misere, 9, misere without widow, 10, 10 without widow; suits S,C,D,H,NT. "
            "Follow led suit, otherwise trump if available. Pool target "
            + str(rules.pool_target)
            + "; regular costs "
            + ",".join(map(str, rules.regular_costs))
            + "; passout costs "
            + ",".join(map(str, rules.passout_costs))
            + "; misere cost "
            + str(rules.misere_cost)
            + ". Exact scoring uses the pinned ledger and rules snapshot."
        )
