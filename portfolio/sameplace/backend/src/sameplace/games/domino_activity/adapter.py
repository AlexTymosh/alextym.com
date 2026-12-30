"""Domino Activity SDK adapter. No database, HTTP or media dependencies."""

from copy import deepcopy
from hashlib import sha256
import json

from ...activities.ports import ActivityError, SemanticEvent, Transition
from ...contracts.activity import ActivityManifest
from ..domino.domain import decision_clock, game
from ..domino.domain.rulesets import validate

ROUND_REVIEW_MS = 5_000
ROUND_HOLD_MS = 180_000


def canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":"))


def rules_digest(config):
    return sha256(canonical(config).encode()).hexdigest()


def _load(state):
    try:
        if not isinstance(state, dict) or set(state) not in (
            {"domino_json"},
            {"domino_json", "domino_clock"},
        ):
            raise ValueError("Invalid wrapper")
        raw = state["domino_json"]
        if not isinstance(raw, str) or len(raw.encode()) > game.MAX_BYTES - 1024:
            raise ValueError("Invalid state size")
        decoded = json.loads(raw)
        # Earlier private candidate snapshots had no archived prefix.
        if isinstance(decoded, dict):
            decoded.setdefault("journal_offset", 0)
        decoded = game.validate_state(decoded)
        decision_clock.checked(state.get("domino_clock"), decoded)
        return decoded
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
        raise ActivityError("INVALID_DOMINO_STATE") from exc


def _pack(state, clock=None):
    raw = canonical(game.validate_state(state))
    # Check outer JSON escaping overhead, not just the inner state.
    wrapped = {"domino_json": raw}
    if clock is not None:
        wrapped["domino_clock"] = decision_clock.checked(clock, state)
    if len(canonical(wrapped).encode()) > game.MAX_BYTES:
        raise ActivityError("ACTIVITY_STATE_LIMIT")
    return wrapped


def presentation_payload(before, after, action, actor):
    """Committed public visual facts, never private tiles or command payloads."""
    payload = {"round_no": after["round"]}
    if action in ("draw", "opening_draw", "deal_pick") and actor in after["active"]:
        count = len(before["stock"]) - len(after["stock"])
        if 0 < count <= 28 and before["round"] == after["round"]:
            payload.update(stock_actor=actor, stock_taken=count, deal_attempt=after["deal_attempt"])
    if action == "pass" and before["phase"] == after["phase"] == "playing":
        mover = before["last_player"]
        if (
            mover in before["active"]
            and actor != mover
            and before["turn"] == actor
            and after["turn"] == mover
            and before["active"] == after["active"]
            and before["board"] == after["board"]
            and before["round"] == after["round"]
            and before["deal_attempt"] == after["deal_attempt"]
            and not before["stock"]
            and not after["stock"]
            and before["last_player"] == after["last_player"]
            and not before["vote"]
            and not after["vote"]
            and all(not game.placements(after, seat) for seat in after["active"] if seat != mover)
        ):
            payload.update(goat_mover=mover, deal_attempt=after["deal_attempt"])
    return payload


class DominoActivity:
    # Optional host policies. Do not add them to the required SDK or change legacy manifests.
    requires_organizer_controller = True
    requires_explicit_ready = True
    supports_seat_retirement = True
    preserve_live_deadline_on_pause = True
    notebook_archive_page_size = game.ARCHIVE_PAGE_SIZE

    @staticmethod
    def archived_notebook_reference(action, payload):
        value = payload.get("reverses")
        return value if action == "score_adjust" and type(value) is int and value > 0 else None

    def manifest(self):
        return ActivityManifest.model_validate(
            {
                "module_id": "domino",
                "module_version": "0.1.0",
                "contract_version": 1,
                "state_schema_version": 1,
                "rules_schema_version": 1,
                "display_name_key": "activities.domino.name",
                "kind": "turn_based",
                "players": {"min": 2, "max": 6, "allowed": [2, 3, 4, 5, 6]},
                "roles": {"game_master": "optional"},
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
                "layout_profiles": [
                    "two_seats",
                    "three_seats",
                    "four_seats",
                    "five_seats",
                    "six_seats",
                ],
                "supported_locales": ["ru"],
                "supported_scene_surfaces": ["table"],
                "rules_schema_ref": "domino.spain.v1",
                "ui_entrypoint_key": "domino_classic",
            }
        )

    def validate_config(self, config, seats):
        try:
            result = validate(config, seats)
            # Keep the config inside the actual host/template JSON limit.
            from ...contracts.activity_runtime import bounded_json

            bounded_json(result, max_nodes=512, max_text=8192)
            return result
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise ActivityError("INVALID_CONFIG") from exc

    def create_state(self, config, seats, seed):
        return _pack(game.create(self.validate_config(config, seats), seats))

    def start(self, state, context):
        try:
            before = _load(state)
            s = game.start(before, context.seed)
            clock = decision_clock.sync(None, before, s, context.now_ms, None)
            return self._transition(s, "round_started", clock=clock)
        except (ValueError, TypeError, KeyError) as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def legal_actions(self, state, viewer):
        if viewer.role not in ("player", "game_master"):
            return ()
        s = _load(state)
        actor = "game_master" if viewer.role == "game_master" else viewer.seat_id
        if actor is None:
            return ()
        return game.actions(
            s, actor, viewer.organizer, scorekeeper=viewer.role == "game_master"
        ) + decision_clock.actions(state.get("domino_clock"), s, actor, viewer.organizer)

    def apply_command(self, state, action, payload, context):
        if action not in self.legal_actions(state, context.viewer):
            raise ActivityError("ILLEGAL_ACTION")
        try:
            before = _load(state)
            actor = (
                "game_master" if context.viewer.role == "game_master" else context.viewer.seat_id
            )
            clock = state.get("domino_clock")
            if action in ("counter_start", "counter_cancel"):
                if payload:
                    raise ValueError("Unexpected counter payload")
                clock = decision_clock.command(
                    clock, before, actor, action, context.viewer.organizer
                )
                before["undo"] = None
                return self._transition(before, action, clock=clock)
            s = game.apply(
                before,
                actor,
                action,
                payload,
                context.seed,
                context.now_ms,
                context.viewer.organizer,
                scorekeeper=context.viewer.role == "game_master",
                archived_entry=context.archived_notebook_entry,
            )
            # The outer host only allows normal commands while running. Keep
            # provisional score review module-local; emit a result on confirmation.
            clock = decision_clock.sync(clock, before, s, context.now_ms, context.remaining_ms)
            review_remaining = (
                context.remaining_ms
                if (before["phase"] == s["phase"] or before.get("round_hold_by"))
                and action != "hold_auto_deal"
                and (not before["vote"] or before.get("round_hold_by"))
                else None
            )
            return self._transition(
                s,
                action,
                before["phase"] == "review" and action in ("confirm_round", "shuffle_now"),
                clock=clock,
                review_remaining=review_remaining,
                presentation=presentation_payload(before, s, action, actor),
            )
        except (ValueError, TypeError, KeyError, AttributeError, IndexError) as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def on_deadline(self, state, context):
        s = _load(state)
        try:
            if s["phase"] in ("review", "between") and (not s["vote"] or s.get("round_hold_by")):
                next_state = game.advance_round(s, context.seed)
                clock = decision_clock.sync(None, s, next_state, context.now_ms, None)
                return self._transition(
                    next_state, "round_advanced", s["phase"] == "review", clock=clock
                )
            clock = decision_clock.expired(
                state.get("domino_clock"),
                s,
                lambda actor, amount: game.record_time_penalty(s, actor, context.now_ms, amount),
            )
            return self._transition(s, "counter_expired", clock=clock)
        except (ValueError, TypeError, KeyError) as exc:
            raise ActivityError("INVALID_DOMINO_CLOCK") from exc

    def _transition(
        self,
        state,
        kind,
        settled=False,
        *,
        clock=None,
        review_remaining=None,
        presentation=None,
    ):
        pages = game.compact_journal(state)
        final = state["result"] if state["phase"] == "completed" else None
        remaining = decision_clock.remaining_ms(clock, state)
        auto_round = state["phase"] == "review" or (
            state["phase"] == "between" and game.journal_room(state, 9, 32768)
        )
        if auto_round and (not state["vote"] or state.get("round_hold_by")):
            window = ROUND_HOLD_MS if state.get("round_hold_by") else ROUND_REVIEW_MS
            remaining = window if review_remaining is None else review_remaining
        return Transition(
            _pack(state, clock),
            (SemanticEvent(kind, presentation or {"round_no": state["round"]}, "public"),),
            round_completed=settled,
            remaining_ms=remaining,
            result=deepcopy(final),
            retired_seats=tuple(p for p in state["seats"] if p not in state["active"]),
            notebook_pages=pages,
        )

    def project(self, state, viewer):
        s = _load(state)
        player = viewer.role == "player" and viewer.seat_id in s["seats"]
        master = viewer.role == "game_master"
        if (
            not player
            and not master
            and viewer.spectator_mode not in ("public_summary", "public_board")
        ):
            return {}
        public = {
            "phase": s["phase"],
            "round": s["round"],
            "scores": s["scores"],
            "active": s["active"],
            "teams": s["teams"],
            "turn": s["turn"],
            "target": s["rules"]["target"],
            "hand_counts": {p: len(h) for p, h in s["hands"].items()},
            "stock_count": len(s["stock"]),
            "excluded_count": len(s["excluded"]),
            "result": s["result"],
            "last_round": s["last_round"],
            "rules_digest": rules_digest(s["rules"]),
        }
        if s["phase"] in ("review", "between"):
            public["round_hold_by"] = s.get("round_hold_by")
            public["round_auto_remaining_ms"] = viewer.remaining_ms
        if player or master or viewer.spectator_mode == "public_board":
            public.update(board=s["board"], ends=s["ends"])
            public.update(decision_clock.project(state.get("domino_clock"), viewer.remaining_ms))
            # Opaque randomized stock indices are presentation identities only.
            # Selection authority is still carried exclusively by stock_slots/actions.
            if s["stock"]:
                public["stock_layout"] = sorted(s["stock"], key=int)
            public["first_player"] = s.get("first_player")
            public["last_player"] = s["last_player"]
            public["deal_attempt"] = s["deal_attempt"]
            awaiting = []
            if s["vote"]:
                if player or master:
                    vote = s["vote"]
                    awaiting = [
                        p
                        for p in s["active"]
                        if p in vote["eligible"] and p not in vote["accepted"]
                    ]
            elif s["phase"] == "dealing":
                size = s["rules"]["profiles"][str(len(s["active"]))]["hand"]
                awaiting = [p for p in s["active"] if len(s["hands"][p]) < size]
            elif s["phase"] == "opening_draw":
                awaiting = [p for p in s["active"] if p not in s["opening_drawn"]]
            elif s["phase"] in ("opening", "playing") and s["turn"] in s["active"]:
                awaiting = [s["turn"]]
            public["action_seats"] = awaiting
        if player or master:
            allowed = self.legal_actions(state, viewer)
            public.update(
                actions=list(allowed),
                organizer_controls=viewer.organizer,
                vote=s["vote"],
                notebook=s["journal"][-8:],
                notebook_count=game.journal_count(s),
                notebook_archived_count=s["journal_offset"],
                journal_limit=None,
                round_auto_pending=s["phase"] in ("review", "between")
                and viewer.remaining_ms is not None,
                journal_can_start_round=game.journal_room(s, 9, 32768),
            )
            if player:
                p = viewer.seat_id
                feedback = s.get("undo_feedback")
                if feedback and feedback["actor"] == p:
                    public["undo_feedback"] = feedback
                public.update(
                    hand=s["hands"][p] if p in s["active"] else [],
                    opening_tile=s["opening_tile"]
                    if "place" in allowed and s["phase"] == "opening"
                    else None,
                    placements=game.placements(s, p)
                    if "place" in allowed and s["phase"] == "playing"
                    else [],
                )
                if any(a in allowed for a in ("deal_pick", "opening_draw", "draw")):
                    public["stock_slots"] = sorted(s["stock"], key=int)
        return deepcopy(public)

    def project_notebook_page(self, state, viewer, offset, *, read_archived=None):
        s = _load(state)
        player = viewer.role == "player" and viewer.seat_id in s["seats"]
        if not player and viewer.role != "game_master":
            raise ActivityError("ACTIVITY_NOT_FOUND")
        total = game.journal_count(s)
        if type(offset) is not int or offset < 0 or (offset != 0 and offset >= total):
            raise ActivityError("INVALID_REQUEST")
        prefix = s["journal_offset"]
        stop = min(total, offset + 8)
        rows = []
        if offset < prefix:
            if read_archived is None:
                raise ActivityError("ACTIVITY_STATE_UNAVAILABLE")
            rows.extend(read_archived(offset, min(prefix, stop) - offset))
        if stop > prefix:
            rows.extend(s["journal"][max(0, offset - prefix) : stop - prefix])
        end = offset + len(rows)
        return {
            "exact": True,
            "offset": offset,
            "total": total,
            "next_offset": end if end < total else None,
            "rows": deepcopy(rows),
        }

    def pause(self, state, context):
        return Transition(self.encode(state))

    def resume(self, state, context):
        return Transition(self.encode(state))

    def encode(self, state):
        return _pack(_load(state), state.get("domino_clock"))

    def decode(self, payload, version):
        if type(version) is not int or version != 1:
            raise ActivityError("ACTIVITY_VERSION_UNAVAILABLE")
        return self.encode(payload)

    def project_result(self, result):
        keys = {
            "final",
            "places",
            "statuses",
            "winners",
            "scores",
            "rounds",
            "stats",
            "fish_wins",
        }
        if not isinstance(result, dict) or set(result) != keys:
            raise ActivityError("INVALID_DOMINO_RESULT")
        return deepcopy(result)

    def rule_excerpt(self, config):
        return (
            f"Double-six Domino; target {config['target']}; ending {config['ending']}; "
            f"topology {config['topology']}; opening {config['opening']}; "
            f"scoring {config['exit_formula']}/{config['fish_formula']}; "
            f"team valuation {config['team_valuation']}; threshold {config['threshold']}. "
            f"Thinking counter: {'10 points per 180 seconds' if decision_clock.enabled({'rules': config}) else 'disabled'}. "
            "The saved validated rule snapshot governs all decisions."
        )
