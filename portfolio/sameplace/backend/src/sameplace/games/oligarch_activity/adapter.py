"""Candidate Oligarch ActivityModule. Direct contract tests only until lifecycle gates pass."""

from dataclasses import asdict, replace
import json

from ...activities.ports import ActivityError, SemanticEvent, Transition
from ...contracts.activity import ActivityManifest
from ...contracts.activity_runtime import bounded_json
from ..oligarch.domain import clocks, economy, edition, market
from ..oligarch.domain.money import MAX_MULTIPLIER, integer, require
from . import board_projection, codec, handoff

CONFIG_KEYS = frozenset(
    {
        "edition_id",
        "edition_version",
        "edition_digest",
        "multiplier",
        "full_group_with_mortgage",
        "count_mortgaged_network",
        "auction_ms",
        "express_ms",
    }
)
LAYOUTS = ["two_seats", "three_seats", "four_seats", "five_seats", "six_seats"]
ERRORS = (
    ValueError,
    TypeError,
    KeyError,
    AttributeError,
    IndexError,
    RecursionError,
    OverflowError,
)
HANDOFF_ERRORS = (ActivityError, *ERRORS)


def _json(value):
    return json.loads(codec.canonical(value))


def _offer_projection(game, seat):
    """Lossless asset references into this revision's ordered public asset list."""
    indexes = {asset.cell: i for i, asset in enumerate(game.economy.assets)}

    def bundle(value):
        return {
            "cash": value.cash,
            "assets": [[indexes[item.cell], item.mortgaged, item.redeem] for item in value.assets],
            "cards": list(value.cards),
        }

    return [
        {
            "id": offer.id,
            "sender": offer.sender,
            "recipient": offer.recipient,
            "give": bundle(offer.give),
            "receive": bundle(offer.receive),
            "expires_turn": offer.expires_turn,
        }
        for offer in market.private_offers(game, seat)
    ]


def _result(game):
    if game.phase != "completed":
        return None
    return {
        "kind": game.result_kind,
        "places": [
            {"seat": seat, "rank": rank, "net_worth": worth} for seat, rank, worth in game.result
        ],
        "winner": game.winner,
    }


class OligarchActivity:
    requires_organizer_controller = True
    requires_explicit_ready = True
    supports_seat_retirement = True
    allows_absent_controller_replacement = True
    notebook_archive_page_size = economy.PAGE_SIZE

    def __init__(self, catalog):
        require(isinstance(catalog, codec.EditionCatalog), "EDITION_UNAVAILABLE")
        self._catalog = catalog

    def manifest(self):
        return ActivityManifest.model_validate(
            {
                "module_id": "oligarch",
                "module_version": "0.1.0",
                "contract_version": 1,
                "state_schema_version": codec.VERSION,
                "rules_schema_version": 1,
                "display_name_key": "activities.oligarch.name",
                "kind": "turn_based",
                "players": {"min": 2, "max": 6, "allowed": [2, 3, 4, 5, 6]},
                "roles": {"game_master": "none"},
                "capabilities": {
                    "pause": True,
                    "resume": True,
                    "spectators": True,
                    "bots": False,
                    "replace_controller": True,
                    "rankings": False,
                    "hidden_information": True,
                    "reconnect": False,
                },
                "spectator_modes": ["social_only", "public_summary", "public_board"],
                "layout_profiles": LAYOUTS,
                "supported_locales": ["ru"],
                "supported_scene_surfaces": ["table"],
                "rules_schema_ref": "oligarch.rules.v1",
                "ui_entrypoint_key": "oligarch_classic",
            }
        )

    def validate_config(self, config, seats):
        try:
            require(type(config) is dict and set(config) == CONFIG_KEYS, "INVALID_CONFIG")
            bounded_json(config, max_nodes=512, max_text=8192)
            self._catalog.lookup(
                config["edition_id"], config["edition_version"], config["edition_digest"]
            )
            integer(config["multiplier"], 1, MAX_MULTIPLIER)
            integer(config["auction_ms"], 1000, 120000)
            if config["express_ms"] is not None:
                integer(config["express_ms"], 1000, clocks.MAX_EXPRESS_MS)
            for key in ("full_group_with_mortgage", "count_mortgaged_network"):
                require(type(config[key]) is bool, "INVALID_CONFIG")
            require(type(seats) is tuple and 2 <= len(seats) <= 6, "INVALID_CONFIG")
            require(
                len({edition.identifier(seat) for seat in seats}) == len(seats), "INVALID_CONFIG"
            )
            return dict(config)
        except ERRORS as exc:
            raise ActivityError("INVALID_CONFIG") from exc

    def create_state(self, config, seats, seed):
        config = self.validate_config(config, seats)
        ed = self._catalog.resolve(config["edition_digest"])
        policy = economy.Policy(
            config["multiplier"],
            config["full_group_with_mortgage"],
            config["count_mortgaged_network"],
        )
        try:
            timed = clocks.create(
                ed,
                seats,
                policy,
                seed,
                now_ms=0,
                express_ms=config["express_ms"],
                auction_ms=config["auction_ms"],
            )
            return codec.pack(ed, timed, started=False)
        except ERRORS as exc:
            raise ActivityError("INVALID_CONFIG") from exc

    def _load(self, state, version=codec.VERSION):
        if type(version) is not int or version != codec.VERSION:
            raise ActivityError("ACTIVITY_VERSION_UNAVAILABLE")
        try:
            return codec.unpack(self._catalog, state, version)
        except ERRORS as exc:
            raise ActivityError("INVALID_OLIGARCH_STATE") from exc

    def encode(self, state):
        self._load(state)
        return dict(state)

    def decode(self, payload, version):
        self._load(payload, version)
        return dict(payload)

    def start(self, state, context):
        ed, timed, started = self._load(state)
        if started:
            raise ActivityError("ILLEGAL_ACTION")
        try:
            timed = replace(timed, anchor_ms=integer(context.now_ms))
            return self._transition(ed, clocks.Transition(timed), context.now_ms)
        except ERRORS as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    @staticmethod
    def _allowed(ed, timed, started, viewer):
        if viewer.role != "player" or not started or viewer.seat_id not in timed.game.active:
            return ()
        return clocks.legal_actions(ed, timed, viewer.seat_id, organizer=viewer.organizer)

    def legal_actions(self, state, viewer):
        if viewer.role != "player" or viewer.seat_id is None:
            return ()
        return self._allowed(*self._load(state), viewer)

    def apply_command(self, state, action, payload, context):
        ed, timed, started = self._load(state)
        if action not in self._allowed(ed, timed, started, context.viewer):
            raise ActivityError("ILLEGAL_ACTION")
        try:
            bounded_json(payload, max_nodes=512, max_text=8192)
            require(type(payload) is dict, "INVALID_PAYLOAD")
            # Current host provides the remaining budget for normal running commands.
            # Divergence is a fail-closed gate, not a substitute for technical pause/resume.
            remaining = clocks.remaining_ms(timed, context.now_ms)
            require(remaining == context.remaining_ms, "CLOCK_CONTEXT_MISMATCH")
            result = clocks.apply(
                ed,
                timed,
                context.viewer.seat_id,
                action,
                payload,
                seed=context.seed,
                now_ms=context.now_ms,
                organizer=context.viewer.organizer,
            )
            return self._transition(ed, result, context.now_ms)
        except ERRORS as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def _transition(self, ed, result, now_ms):
        timed = result.state
        # All current domain events describe resolved public facts, not private offers.
        events = tuple(
            SemanticEvent(event.kind, {"seat": event.seat, "args": _json(event.args)}, "public")
            for event in result.events
        )
        require(len(events) <= 32 and len(result.pages) <= 8, "ACTIVITY_STATE_LIMIT")
        for event in events:
            bounded_json(event.payload, max_nodes=128, max_text=1024)
        remaining = clocks.remaining_ms(timed, now_ms)
        if remaining is not None:
            integer(remaining, 0, 86_400_000)
        return Transition(
            codec.pack(ed, timed, started=True),
            events,
            result=_result(timed.game),
            remaining_ms=remaining,
            retired_seats=timed.game.retired,
            notebook_pages=tuple(codec.encode_page(page) for page in result.pages),
        )

    def on_deadline(self, state, context):
        ed, timed, started = self._load(state)
        try:
            require(started, "ILLEGAL_ACTION")
            due = clocks.next_deadline(timed)
            require(due is not None, "STALE_DEADLINE")
            return self._transition(
                ed, clocks.expire(ed, timed, due, now_ms=context.now_ms), context.now_ms
            )
        except ERRORS as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def pause(self, state, context):
        ed, timed, started = self._load(state)
        try:
            require(started, "ILLEGAL_ACTION")
            remaining = clocks.remaining_ms(timed, context.now_ms)
            paused = clocks.pause(ed, timed, now_ms=context.now_ms)
            return Transition(codec.pack(ed, paused, started=True), remaining_ms=remaining)
        except ERRORS as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def resume(self, state, context):
        ed, timed, started = self._load(state)
        try:
            require(started, "ILLEGAL_ACTION")
            resumed = clocks.resume(ed, timed, now_ms=context.now_ms)
            return self._transition(ed, clocks.Transition(resumed), context.now_ms)
        except ERRORS as exc:
            raise ActivityError("ILLEGAL_ACTION") from exc

    def resume_from_checkpoint(self, state, context):
        """Technical pause retains the last committed clock; rebase it exactly once."""
        ed, timed, started = self._load(state)
        try:
            require(started and not timed.paused, "ILLEGAL_ACTION")
            remaining = clocks.remaining_ms(timed, timed.anchor_ms)
            require(remaining == context.remaining_ms, "CLOCK_CONTEXT_MISMATCH")
            frozen = clocks.pause(ed, timed, now_ms=context.now_ms, continuity_proven=False)
            resumed = clocks.resume(ed, frozen, now_ms=context.now_ms)
            require(
                clocks.remaining_ms(resumed, context.now_ms) == remaining,
                "CLOCK_CONTEXT_MISMATCH",
            )
            return Transition(codec.pack(ed, resumed, started=True), remaining_ms=remaining)
        except ERRORS as exc:
            raise ActivityError("CLOCK_RECOVERY_FAILED") from exc

    def _prepare_handoff(self, state, seat_id, context):
        ed, timed, started = self._load(state)
        require(started, "UNSAFE_HANDOFF")
        prepared = handoff.prepare_checkpoint(
            ed, timed, seat_id, now_ms=context.now_ms, remaining_ms=context.remaining_ms
        )
        return ed, prepared

    def can_replace(self, state, seat_id, context):
        # Authority and paused lifecycle are verified by ActivityHost (ADR 0018).
        # A technical pause deliberately retains an unpaused domain snapshot.
        try:
            self._prepare_handoff(state, seat_id, context)
            return True
        except HANDOFF_ERRORS:
            return False

    def replace_controller(self, state, seat_id, context):
        try:
            ed, prepared = self._prepare_handoff(state, seat_id, context)
            return Transition(
                codec.pack(ed, prepared, started=True), remaining_ms=context.remaining_ms
            )
        except HANDOFF_ERRORS as exc:
            raise ActivityError("UNSAFE_HANDOFF") from exc

    def project(self, state, viewer):
        ed, timed, started = self._load(state)
        game = timed.game
        player = viewer.role == "player" and viewer.seat_id in game.active
        retired_controller = viewer.role == "player" and viewer.seat_id in game.retired
        spectator = viewer.role == "spectator" and viewer.spectator_mode in {
            "public_summary",
            "public_board",
        }
        if not player and not spectator and not retired_controller:
            return {}
        view = {
            "edition": {"id": ed.id, "version": ed.version, "digest": ed.digest},
            "phase": game.phase,
            "started": started,
            "snapshot_paused": timed.paused,
            "current": game.current,
            "turn": game.turn,
            "active": list(game.active),
            "retired": list(game.retired),
            "currency": ed.currency,
            "multiplier": game.economy.policy.multiplier,
            "result": _result(game),
            "players": [
                {
                    "seat": p.seat,
                    "cash": game.economy.account(p.seat).cash,
                    "available": market.available(game, p.seat),
                    "position": p.position,
                    "jailed": p.jailed,
                    "held_count": len(p.held),
                }
                for p in game.players
            ],
        }
        if player or viewer.spectator_mode == "public_board":
            view.update(
                board_layout=board_projection.project(ed, game),
                assets=_json([asdict(a) for a in game.economy.assets]),
                stock=[game.economy.ordinary, game.economy.final],
                auction=_json(asdict(game.auction)) if game.auction else None,
                last_roll=_json(game.last_roll),
                obligations=_json([asdict(d) for d in game.obligations]),
                counter=_json(asdict(timed.counter)) if timed.counter else None,
                remaining_ms=viewer.remaining_ms,
                express_pending=game.stop_after_turn,
            )
        if player:
            view.update(
                held=list(game.player(viewer.seat_id).held),
                offer_assets_format="asset_index_v1",
                offers=_offer_projection(game, viewer.seat_id),
                notebook_count=game.economy.count,
                notebook_archived_count=game.economy.archived,
            )
        try:
            bounded_json(view, max_nodes=4096, max_text=32768)
            return view
        except ERRORS as exc:
            raise ActivityError("ACTIVITY_STATE_LIMIT") from exc

    def project_notebook_page(self, state, viewer, offset, *, read_archived=None):
        _, timed, _ = self._load(state)
        game = timed.game
        if viewer.role != "player" or viewer.seat_id not in game.active:
            raise ActivityError("ACTIVITY_NOT_FOUND")
        return self._notebook_page(game.economy, offset, read_archived=read_archived)

    def project_retired_notebook_page(self, state, seat_id, offset, *, read_archived=None):
        """Host-only historical seat; never infer authority from a browser payload."""
        _, timed, _ = self._load(state)
        if seat_id not in timed.game.retired:
            raise ActivityError("ACTIVITY_NOT_FOUND")
        return self._notebook_page(timed.game.economy, offset, read_archived=read_archived)

    @staticmethod
    def _notebook_page(ledger, offset, *, read_archived=None):
        try:
            integer(offset, 0, max(0, ledger.count - 1))
            # Prefer the SDK's normal eight-row read; shrink only when a large
            # estate/transaction would exceed the authorized view budget.
            end = min(ledger.count, offset + 8)
            rows = []
            if offset < ledger.archived:
                require(read_archived is not None, "INVALID_ARCHIVE")
                count = min(ledger.archived, end) - offset
                archived = read_archived(offset, count)
                require(len(archived) == count, "INVALID_ARCHIVE")
                rows.extend(codec.decode_entry(value) for value in archived)
            if end > ledger.archived:
                rows.extend(
                    ledger.journal[max(0, offset - ledger.archived) : end - ledger.archived]
                )
            require(
                len(rows) == end - offset
                and all(r.id == offset + i + 1 for i, r in enumerate(rows)),
                "INVALID_ARCHIVE",
            )
            payload = _json([asdict(row) for row in rows])
            for count in range(len(payload), -1, -1):
                require(count > 0 or not payload, "ACTIVITY_STATE_LIMIT")
                next_offset = offset + count
                view = {
                    "exact": True,
                    "offset": offset,
                    "total": ledger.count,
                    "next_offset": next_offset if next_offset < ledger.count else None,
                    "rows": payload[:count],
                }
                try:
                    bounded_json(view, max_nodes=4096, max_text=32768)
                    return view
                except ValueError:
                    continue
            require(False, "ACTIVITY_STATE_LIMIT")
        except ERRORS as exc:
            raise ActivityError("ACTIVITY_STATE_UNAVAILABLE") from exc

    def rule_excerpt(self, config):
        return (
            f"Oligarch; edition {config['edition_id']} v{config['edition_version']}; "
            f"digest {config['edition_digest']}; multiplier {config['multiplier']}; "
            f"auction {config['auction_ms']}ms; express {config['express_ms']}; "
            f"group mortgage bonus {config['full_group_with_mortgage']}; "
            f"mortgaged network count {config['count_mortgaged_network']}. "
            "Saved validated configuration governs the game."
        )
