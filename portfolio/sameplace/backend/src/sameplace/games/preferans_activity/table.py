"""Version 2 candidate. Pure legacy controls on top of the tested round adapter.

The room host remains the only transaction, identity, presence and deadline authority.
No live registration by default. Final elections precede the immutable SDK result.
"""

from copy import deepcopy
from dataclasses import replace
import json

from ...activities.ports import ActivityError, SemanticEvent, Transition
from ...contracts.activity_runtime import bounded_json
from ..preferans import controls, discard_gag, punch_choices, table_presentation
from ..preferans.domain.early_settlement import pool_adjusted_pairs
from ..preferans.domain.history import final_result
from ..preferans.domain.settlement import final_hill_vists, net_results, pairwise_results
from . import clock, projection, shared_overlay
from .adapter import PreferansActivity
from .notebook_pages import notebook_page
from .state import canonical, pack, unpack

BASE = PreferansActivity()
MAX_STATE = 256 * 1024


def policy_for(config):
    control = controls.fresh()
    if "policy" in config:
        try:
            controls.configure_policy(control, config["policy"])
        except (ValueError, TypeError, KeyError) as exc:
            raise ActivityError("INVALID_PREFERANS_CONFIG") from exc
    return control["policy"]


def save(core, control):
    state = {"core": core, "controls_json": canonical(control)}
    if len(canonical(state).encode()) > MAX_STATE:
        raise ActivityError("ACTIVITY_STATE_LIMIT")
    return state


def load(state):
    try:
        if not isinstance(state, dict) or set(state) != {"core", "controls_json"}:
            raise ValueError("Invalid wrapper")
        if (
            not isinstance(state["controls_json"], str)
            or len(canonical(state).encode()) > MAX_STATE
        ):
            raise ValueError("Invalid control snapshot")
        core = BASE.encode(state["core"])
        control = json.loads(state["controls_json"])
        if not isinstance(control, dict) or control.get("schema") != 2:
            raise ValueError("Invalid controls version")
        if type(control.get("sequence")) is not int or control["sequence"] < 0:
            raise ValueError("Invalid controls sequence")
        if type(control.get("sealed")) is not bool:
            raise ValueError("Invalid final state")
        policy_for({"policy": control["policy"]})
        clock.active(control)
        shared_overlay.validate(control.get("shared_overlay"))
        if not isinstance(control.get("adjustments"), list) or not isinstance(
            control.get("punches", []), list
        ):
            raise ValueError("Invalid journal")
        return core, control, unpack(core)
    except ActivityError:
        raise
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
        raise ActivityError("INVALID_PREFERANS_STATE") from exc


def result(session, control, *, early=False):
    loser = control.get("sheet_loser")
    raw = final_result(
        {"id": "activity", "seats": list(session.seats)},
        session.score,
        0,
        sheet_loser=loser,
        early=early,
    )
    elections = punch_choices.initial(raw) if early else control.get("punches", [])
    effective = punch_choices.effective(raw, elections)
    # No legacy identity or room fields in this immutable result.
    players = [{k: v for k, v in p.items() if k != "id"} for p in effective["players"]]
    return {
        "reason": raw["reason"],
        "rounds": raw["deal_count"],
        "ruleset_hash": raw["ruleset_hash"],
        "ledger_sha256": raw["ledger_sha256"],
        "ledger_entry_count": raw["ledger_entry_count"],
        "score": {
            **projection.public_score(session.score),
            **({"early_accounting": early_accounting(session.score)} if early else {}),
        },
        "players": players,
        "punches": effective["punches"],
        "punch_choices": effective["punch_choices"],
        "punches_confirmed": effective["punches_confirmed"],
        "technical_loser": loser,
    }


def early_accounting(score):
    pairs = pool_adjusted_pairs(pairwise_results(score), score.pool)
    return {
        "pairs": [list(row) for row in pairs],
        "net": [sum(row) for row in pairs],
        "hill_vists": list(final_hill_vists(score)),
    }


def final_accounting(session, control):
    if control.get("sheet_loser") is not None:
        return {"sheet_loser": control["sheet_loser"]}
    if not session.score.closed:
        return {}
    return {
        "final_accounting": {
            "pairs": [list(row) for row in pairwise_results(session.score)],
            "net": list(net_results(session.score)),
            "hill_vists": list(final_hill_vists(session.score)),
        }
    }


def notebook_projection(view, score, control):
    notebook = table_presentation.notebook(score, control)
    try:
        bounded_json({**view, "notebook": notebook}, max_nodes=4096, max_text=32768)
        if len(json.dumps({**view, "notebook": notebook}, ensure_ascii=True)) <= 70000:
            return notebook
    except ValueError:
        pass
    # Do not relabel a truncated history as exact. Preserve recent mark indices.
    compact = {
        "exact": False,
        "hill": [r[-8:] for r in notebook["hill"]],
        "pool": [r[-8:] for r in notebook["pool"]],
        "vists": [[cell[-8:] for cell in row] for row in notebook["vists"]],
        "marks": [],
        "steps": [],
    }
    for mark in notebook["marks"]:
        field, seat, against = mark["field"], mark["seat"], mark["against"]
        row = notebook["vists"][seat][against] if field == "vist" else notebook[field][seat]
        index = mark["index"] - max(0, len(row) - 8)
        if index >= 0 and mark.get("latest"):
            compact["marks"].append({**mark, "index": index})
    return compact


def choices(session, control, viewer):
    seat = projection.player(session, viewer)
    if seat is None or control["sealed"] or session.phase == "ready":
        return {}
    if session.phase == "final_review":
        pending = [p for p in control.get("punches", []) if p["replacement"] is None]
        allowed = {}
        if viewer.organizer and not any(
            p["replacement"] is not None for p in control.get("punches", [])
        ):
            allowed["score_adjust"] = []
        mine = [p for p in pending if p["to"] == seat]
        if mine:
            # Do not generate hundreds of numeric options. Bounds are in final preview.
            allowed["punch_choose"] = []
        if not pending:
            # Retain the old two-phase API for saved/legacy clients. The current
            # Preferans presentation uses one explicit organizer confirmation.
            allowed["final_prepare"] = [{}]
            if viewer.organizer:
                allowed["final_confirm"] = [{}]
        return allowed
    vote = control.get("vote")
    if vote:
        return {
            **(
                {"undo_vote": [{"approve": True}, {"approve": False}]}
                if seat != vote["requester"] and str(seat) not in vote["votes"]
                else {}
            ),
            "sheet_discard": [{"confirm": True}],
        }
    allowed = projection.choices(session, seat)
    if session.phase == "between" and control.get("next_deal"):
        allowed.pop("next_deal", None)
    if session.phase == "between" and not control.get("next_deal") and viewer.organizer:
        allowed["next_deal"] = [{}]
    if (
        session.phase == "playing"
        and not session.game.claim_pending
        and session.game.phase.value != "misere_offer"
    ):
        timer = control.get("timer")
        if timer:
            if timer["initiator"] == seat or viewer.organizer:
                allowed["counter_cancel"] = [{}]
        else:
            target = controls.acting_seat(session.game)
            if (
                target is not None
                and target != seat
                and control.get("counter_exhausted_target") != target
            ):
                allowed["counter_start"] = [{}]
            if (control.get("candidate") or {}).get("seat") == seat:
                allowed["undo_request"] = []
    if (
        viewer.organizer
        and session.phase in {"playing", "settlement", "between"}
        and not session.game.claim_pending
    ):
        allowed["score_adjust"] = []
    allowed["sheet_discard"] = [{"confirm": True}]
    return shared_overlay.actions(
        allowed,
        control.get("shared_overlay"),
        may_open=session.phase in {"playing", "settlement", "between"}
        and session.game is not None
        and not session.game.claim_pending
        and session.game.phase.value != "misere_offer",
        last_trick=bool(session.game and session.game.completed_tricks),
        discard_replay=bool(
            session.phase == "playing"
            and session.game
            and session.game.declarer == seat
            and len(session.game.discarded) == 2
        ),
        widow=bool(
            session.phase == "playing"
            and session.game
            and session.game.widow_revealed == 2
            and session.game.phase.value in {"discard", "declare"}
        ),
    )


class PreferansTable(PreferansActivity):
    # Rated voting uses atomic invalidation, not a paused penalty clock.
    early_rated_requires_idle_deadline = True

    def manifest(self):
        m = super().manifest()
        m.module_version = "0.2.0"
        m.state_schema_version = 2
        m.rules_schema_version = 2
        m.rules_schema_ref = "preferans.zaporizhzhia.v2"
        m.capabilities.rankings = True
        m.capabilities.replace_controller = True
        return m

    def validate_config(self, config, seats):
        if not isinstance(config, dict):
            raise ActivityError("INVALID_PREFERANS_CONFIG")
        return {
            **BASE.validate_config({k: v for k, v in config.items() if k != "policy"}, seats),
            "policy": policy_for(config),
        }

    def create_state(self, config, seats, seed):
        config = self.validate_config(config, seats)
        control = controls.fresh()
        control.update(schema=2, sequence=0, sealed=False, policy=config["policy"], punches=[])
        return save(
            BASE.create_state({k: v for k, v in config.items() if k != "policy"}, seats, seed),
            control,
        )

    def encode(self, state):
        core, control, _ = load(state)
        return save(core, control)

    def decode(self, payload, version):
        if type(version) is not int or version != 2:
            raise ActivityError("ACTIVITY_VERSION_UNAVAILABLE")
        return self.encode(payload)

    def start(self, state, context):
        core, control, _ = load(state)
        transition = BASE.start(core, context)
        return self._emit(transition.state, control, context, "deal_started")

    def _emit(self, core, control, context, event, *, settled=False, final=None, review=False):
        session = unpack(core)
        # Display-only elapsed thinking time, updated with accepted state changes.
        # The authoritative penalty counter and its remaining budget are unchanged.
        game = session.game
        actor = controls.acting_seat(game) if session.phase == "playing" and game else None
        if actor is None or control.get("shared_overlay") or control.get("vote"):
            control.pop("activity_clock", None)
        else:
            key = [
                session.round_no,
                game.phase.value,
                game.turn,
                actor,
                len(game.auction.history),
                len(game.completed_tricks),
                len(game.trick),
            ]
            if (control.get("activity_clock") or {}).get("key") != key:
                control["activity_clock"] = {
                    "key": key,
                    "started_at_ms": clock.thinking_started_at_ms(
                        control,
                        context.now_ms,
                        session.round_no,
                        game.phase.value,
                        deal_started=event == "deal_started",
                    ),
                }
        return Transition(
            save(core, control),
            (SemanticEvent(event, {"round_no": session.round_no}, "public"),),
            round_completed=settled,
            result=final,
            review_required=review,
            remaining_ms=clock.remaining_ms(control, context.now_ms),
        )

    def legal_actions(self, state, viewer):
        _, control, session = load(state)
        return tuple(choices(session, control, viewer))

    def apply_command(self, state, action, payload, context):
        core, control, session = load(state)
        seat = projection.player(session, context.viewer)
        allowed = choices(session, control, context.viewer)
        flexible = {"discard", "claim_offer", "undo_request", "score_adjust", "punch_choose"}
        if (
            action not in allowed
            or not isinstance(payload, dict)
            or (action not in flexible and payload not in allowed[action])
        ):
            raise ActivityError("ILLEGAL_ACTION")
        clock.rebase(control, context.now_ms, context.remaining_ms)
        now = context.now_ms
        control["sequence"] += 1
        deal_id = f"round-{session.round_no}"
        try:
            if action == "overlay_open":
                shared_overlay.start(
                    control, payload["kind"], seat, clock.remaining_ms(control, now)
                )
            elif action == "overlay_close":
                shared_overlay.close(control, payload["id"])
            elif action == "undo_request":
                if set(payload) != {"reason"}:
                    raise ActivityError("ILLEGAL_ACTION")
                controls.request_undo(control, seat, control["sequence"], now, payload["reason"])
            elif action == "undo_vote":
                restored, _ = controls.vote_undo(control, seat, payload["approve"], now)
                if restored is not None:
                    core = pack(replace(session, game=restored))
                    if restored.phase.value == "discard":
                        control.pop("hidden_discard", None)
            elif action == "counter_start":
                controls.start_counter(control, session.game, session.score, seat, now)
            elif action == "counter_cancel":
                controls.cancel_counter(control, seat, admin=context.viewer.organizer)
            elif action == "score_adjust":
                if set(payload) != {"field", "seat", "against", "delta", "reason"}:
                    raise ActivityError("ILLEGAL_ACTION")
                if payload["field"] == "pool" and session.score.closed:
                    raise ActivityError("ILLEGAL_ACTION")
                score, _ = controls.adjust_score(
                    session.score,
                    control,
                    payload["field"],
                    payload["seat"],
                    payload["against"],
                    payload["delta"],
                    payload["reason"],
                    seat,
                    now,
                    deal_id,
                    control["sequence"],
                )
                core = pack(replace(session, score=score))
                if session.phase == "final_review":
                    control["punches"] = []
                    control["punches"] = punch_choices.initial(result(unpack(core), control))
            elif action == "sheet_discard":
                control["sheet_loser"] = seat
                clock.clear(control)
                control["sealed"] = True
                return self._emit(
                    core, control, context, "sheet_discarded", final=result(session, control)
                )
            elif action == "punch_choose":
                punch_choices.choose(control["punches"], seat, payload)
            elif action in {"final_prepare", "final_confirm"}:
                clock.clear(control)
                control["sealed"] = True
                return self._emit(
                    core,
                    control,
                    context,
                    "final_prepared" if action == "final_prepare" else "final_confirmed",
                    final=result(session, control),
                    review=action == "final_prepare",
                )
            elif action == "next_deal":
                # Organizer may start at a safe between-deal boundary only.
                core = pack(session.next_deal(context.seed))
                self._new_round(control, session.round_no, now)
            else:
                args = dict(payload)
                hide = False
                if action == "discard":
                    hide = args.pop("hide_under_sheet", False)
                    if type(hide) is not bool:
                        raise ActivityError("ILLEGAL_ACTION")
                transition = BASE.apply_command(core, action, args, context)
                core = transition.state
                after = unpack(core)
                overlay = control.get("shared_overlay")
                if action == "play" and overlay and overlay["kind"] == "last_trick":
                    shared_overlay.close(control, overlay["id"])
                if action == "discard":
                    discard_gag.record_discard(control, deal_id, seat, now, hide)
                if session.phase == "playing":
                    # A normal game decision cancels the timer only if its target
                    # acted or the authoritative decision maker changed.
                    timer = control.get("timer")
                    if timer and (
                        timer["target"] == seat
                        or controls.acting_seat(after.game) != timer["target"]
                    ):
                        controls.stop_counter(control)
                    controls.record_candidate(
                        control, session.game, after.game, action, seat, control["sequence"]
                    )
                if transition.round_completed:
                    clock.clear(control)
                    table_presentation.remember_deal(control, deal_id, after.game)
                    if after.phase == "between":
                        clock.start_next(control, now)
                    elif after.phase == "final_review":
                        # Elections are confirmed before the immutable host result.
                        control["punches"] = punch_choices.initial(result(after, control))
                    return self._emit(core, control, context, "deal_settled", settled=True)
                if after.phase != "playing":
                    clock.clear(control)
            return self._emit(core, control, context, "game_changed")
        except ActivityError:
            raise
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    @staticmethod
    def _new_round(control, previous_round, now):
        clock.clear(control)
        control.pop("counter_exhausted_target", None)
        control.pop("counter_result", None)
        control.pop("undo_result", None)
        discard_gag.begin(control, f"round-{previous_round}", f"round-{previous_round + 1}", now)

    def on_deadline(self, state, context):
        core, control, session = load(state)
        if control.get("shared_overlay") is not None:
            raise ActivityError("INVALID_PREFERANS_CLOCK")
        clock.rebase(control, context.now_ms, 0)
        name, _ = clock.active(control)
        if name == "next_deal" and session.phase == "between":
            core = pack(session.next_deal(context.seed))
            self._new_round(control, session.round_no, context.now_ms)
            return self._emit(core, control, context, "deal_started")
        if name not in {"timer", "vote"} or session.phase != "playing":
            raise ActivityError("INVALID_PREFERANS_CLOCK")
        score, _ = controls.tick_controls(
            control, session.game, session.score, context.now_ms, f"round-{session.round_no}"
        )
        return self._emit(pack(replace(session, score=score)), control, context, "control_expired")

    def pause(self, state, context):
        # Host owns the paused remaining budget, including technical recovery.
        return Transition(self.encode(state))

    def resume(self, state, context):
        return Transition(self.encode(state))

    def can_replace(self, state, seat_id, context):
        _, control, session = load(state)
        return not control["sealed"] and session.phase == "between" and seat_id in session.seats

    def replace_controller(self, state, seat_id, context):
        if not self.can_replace(state, seat_id, context):
            raise ActivityError("ILLEGAL_ACTION")
        # No prior hand survives in a replacement projection at between-deal boundary.
        return Transition(self.encode(state))

    def project(self, state, viewer):
        core, control, session = load(state)
        seat = projection.player(session, viewer)
        if control["sealed"]:
            if seat is None and viewer.spectator_mode not in {"public_summary", "public_board"}:
                return {}
            view = {
                "session_phase": "final_review",
                "round_no": session.round_no,
                "score": projection.public_score(session.score),
                "final_settlement": result(session, control),
                **final_accounting(session, control),
            }
            if seat is not None:
                view["notebook"] = notebook_projection(view, session.score, control)
            return view
        view = BASE.project(core, viewer)
        if not view:
            return view
        if seat is None:
            if session.phase == "final_review":
                view["final_settlement"] = result(session, control)
                view.update(final_accounting(session, control))
            return view
        view["command_choices"] = choices(session, control, viewer)
        started = (control.get("activity_clock") or {}).get("started_at_ms")
        if type(started) is int and 0 <= started <= 9007199254740991:
            view["activity_started_at_ms"] = started
        public = controls.public_controls(control, 0, seat)
        overlay = control.get("shared_overlay")
        if overlay is not None:
            view["shared_overlay"] = shared_overlay.project(overlay)
            public["paused"] = True
            public["pause_reasons"] = sorted(set(public["pause_reasons"]) | {"shared_overlay"})
        # Project bounded recent adjustments only to players; no private candidate.
        public["adjustments"] = public["adjustments"][-5:]
        for key in ("counter", "undo"):
            if public.get(key):
                public[key].pop("deadline_ms", None)
                public[key]["remaining_ms"] = (
                    overlay["remaining_ms"] if overlay is not None else viewer.remaining_ms
                )
        view["controls"] = public
        view["next_deal_ms"] = viewer.remaining_ms if control.get("next_deal") else None
        view.update(
            discard_gag.project(
                control, f"round-{session.round_no}", auction=view.get("phase") == "auction"
            )
        )
        if session.phase == "final_review":
            view["final_settlement"] = result(session, control)
            view.update(final_accounting(session, control))
        view["notebook"] = notebook_projection(view, session.score, control)
        return view

    def project_notebook_page(self, state, viewer, offset):
        _, control, session = load(state)
        if projection.player(session, viewer) is None:
            raise ActivityError("ACTIVITY_NOT_FOUND")
        try:
            return notebook_page(table_presentation.notebook(session.score, control), offset)
        except ValueError as exc:
            raise ActivityError("INVALID_REQUEST") from exc

    def early_rated_result(self, state):
        _, control, session = load(state)
        if (
            control["sealed"]
            or control.get("sheet_loser") is not None
            or session.score.closed
            # Includes a clock held by an overlay with no Host deadline.
            or clock.active(control)[0] is not None
            or session.phase not in {"playing", "settlement", "between"}
        ):
            return None
        # Only persisted score entries, never the current private hand or unposted reward.
        return result(session, control, early=True)

    def early_rated_accept(self, value, seat_id, seat_ids, selections):
        if value.get("reason") != "early_rated" or seat_id not in seat_ids:
            raise ActivityError("INVALID_REQUEST")
        seat = seat_ids.index(seat_id)
        pending = deepcopy(value["punch_choices"])
        mine = [
            choice for choice in pending if choice["to"] == seat and choice["replacement"] is None
        ]
        expected = {str(choice["from"]) for choice in mine}
        if selections is None:
            selections = {}
        if not isinstance(selections, dict) or set(selections) != expected:
            raise ActivityError("INVALID_REQUEST")
        try:
            for choice in mine:
                punch_choices.choose(
                    pending,
                    seat,
                    {"from": choice["from"], "replace": selections[str(choice["from"])]},
                )
        except ValueError as exc:
            raise ActivityError("INVALID_REQUEST") from exc
        # Apply only this voter's newly elected replacements; previously applied
        # choices are retained, never applied a second time.
        updated = punch_choices.effective(value, mine)
        updated["punch_choices"] = pending
        updated["punches_confirmed"] = all(choice["replacement"] is not None for choice in pending)
        return updated

    def project_early_rated(self, value, viewer):
        if viewer.role != "player" and viewer.spectator_mode not in {
            "public_summary",
            "public_board",
        }:
            return {}
        final = self.project_result(value)
        return {
            "session_phase": "final_review",
            "round_no": final["rounds"],
            "score": final["score"],
            "final_settlement": final,
            "final_accounting": final["score"]["early_accounting"],
        }

    def project_result(self, value):
        # Result created only by the trusted module; strict top-level whitelist.
        expected = {
            "reason",
            "rounds",
            "ruleset_hash",
            "ledger_sha256",
            "ledger_entry_count",
            "score",
            "players",
            "punches",
            "punch_choices",
            "punches_confirmed",
            "technical_loser",
        }
        if not isinstance(value, dict) or set(value) != expected:
            raise ActivityError("INVALID_PREFERANS_RESULT")
        return deepcopy(value)

    def ranking_delta(self, result, seat_ids):
        fields = (
            "gold",
            "silver",
            "third",
            "technical_losses",
            "net_vists",
            "vists_given",
            "vists_received",
            "timer_hill",
            "bare_given",
            "bare_received",
            "ordinary_given",
            "ordinary_received",
        )
        if (
            len(seat_ids) != 3
            or not result["punches_confirmed"]
            or [p["seat"] for p in result["players"]] != [0, 1, 2]
        ):
            raise ActivityError("INVALID_PREFERANS_RESULT")
        return {
            sid: {key: result["players"][i][key] for key in fields}
            for i, sid in enumerate(seat_ids)
        }

    def ranking_config(self, config):
        # Dealer position is setup, not a scoring family. Numeric rules/policy stay pinned.
        return {k: v for k, v in config.items() if k != "dealer"}

    def rule_excerpt(self, config):
        valid = self.validate_config(config, ("seat_1", "seat_2", "seat_3"))
        return (
            BASE.rule_excerpt({k: v for k, v in valid.items() if k != "policy"})
            + f" Counter: {valid['policy']['counter_seconds']} seconds, multiplier {valid['policy']['counter_multiplier']}. Undo requires both opponents."
        )
