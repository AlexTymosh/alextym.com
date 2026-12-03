"""Explicit audience-scoped projection; never return the encoded private session."""

from ..preferans import commands
from ..preferans.domain.auction import can_say_here, legal_auction_bids, legal_final_contracts
from ..preferans.domain.claims import by_own_options, can_claim, claim_voters
from ..preferans.domain.game import (
    DefenseDecision,
    DefenseMode,
    Phase,
    can_offer_misere,
    legal_play_cards,
)
from .settlement import options, public_score, result_preview


def card(value):
    return {"suit": value.suit.value, "rank": value.rank.value}


def bid(value):
    if value is None:
        return None
    return {
        "kind": value.kind.value,
        "level": value.level,
        "suit": value.suit.value if value.suit else None,
    }


def played(value):
    return {"owner": value.owner, "card": card(value.card)}


def player(session, viewer):
    return (
        session.seats.index(viewer.seat_id)
        if viewer.role == "player" and viewer.seat_id in session.seats
        else None
    )


def accepts(game, seat, action, payload):
    """Probe existing immutable domain rules, not a second defense rule table."""
    try:
        commands.apply_command(game, seat, action, payload)
    except (ValueError, TypeError, KeyError):
        return False
    return True


def choices(session, seat):
    if seat is None or session.phase in {"ready", "final_review"}:
        return {}
    game = session.game
    if session.phase == "between":
        return {"next_deal": [{}]} if seat == (game.dealer + 1) % 3 else {}
    if session.phase == "settlement":
        value = options(session)
        result = {}
        if value["regular_choice"] and seat == game.declarer:
            result["regular_reward"] = [{"route": r} for r in ("pool", "hill_first")]
        if seat in value["passout_pending"]:
            result["passout_reward"] = [{"route": r} for r in value["passout_choices"][seat]]
        return result
    if game.claim_pending:
        return (
            {"claim_vote": [{"approve": True}, {"approve": False}]}
            if seat in claim_voters(game, game.claim.seat) and seat not in game.claim.approved
            else {}
        )
    if game.phase == Phase.MISERE_OFFER:
        return (
            {"misere_vote": [{"approve": True}, {"approve": False}]}
            if seat != game.declarer and seat not in game.misere_votes
            else {}
        )
    result = {}
    if game.phase == Phase.AUCTION and game.turn == seat:
        result["pass"] = [{}]
        bids = [{"bid": bid(b)} for b in legal_auction_bids(game.auction, seat)]
        if bids:
            result["bid"] = bids
        if can_say_here(game.auction, seat):
            result["here"] = [{}]
    if game.phase == Phase.DISCARD and game.declarer == seat:
        # Discard is a multi-card choice. The client selects two distinct cards
        # from discard_options; the frozen decoder validates the exact payload.
        result["discard"] = []
    if game.phase == Phase.DECLARE and seat == game.declarer:
        result["declare"] = [{"bid": bid(b)} for b in legal_final_contracts(game.winning_bid)]
        if accepts(game, seat, "without_three", {}):
            result["without_three"] = [{}]
    if game.phase in {Phase.DEFENSE_FIRST, Phase.DEFENSE_SECOND, Phase.DEFENSE_RECONSIDER}:
        variants = [
            {"decision": value.value}
            for value in DefenseDecision
            if accepts(game, seat, "defense", {"decision": value.value})
        ]
        if variants:
            result["defense"] = variants
    if game.phase == Phase.CHOOSE_MODE:
        variants = [
            {"mode": value.value}
            for value in DefenseMode
            if accepts(game, seat, "mode", {"mode": value.value})
        ]
        if variants:
            result["mode"] = variants
    if game.turn is not None and game.controllers[game.turn] == seat:
        variants = [
            {"owner": game.turn, "card": card(c)} for c in legal_play_cards(game, game.turn)
        ]
        if variants:
            result["play"] = variants
    if can_offer_misere(game, seat):
        result["misere_offer"] = [{}]
    if can_claim(game, seat):
        result["claim_offer"] = [{}, *({"defender_target": n} for n in by_own_options(game, seat))]
    return result


def project(session, viewer):
    seat = player(session, viewer)
    if seat is None and viewer.spectator_mode not in {"public_summary", "public_board"}:
        return {}
    game = session.game
    result = {
        "session_phase": session.phase,
        "round_no": session.round_no,
        "score": public_score(session.score),
    }
    if game is None:
        result["dealer"] = session.config["dealer"]
        return result
    result.update(
        phase=game.phase.value,
        dealer=game.dealer,
        first_hand=game.first_hand,
        turn=game.turn,
        declarer=game.declarer,
        high_bid=bid(game.auction.high_bid),
        winning_bid=bid(game.winning_bid),
        is_passout=game.is_passout,
        contract=bid(game.contract),
        tricks_won=list(game.tricks_won),
        played_tricks=len(game.completed_tricks),
        end_reason=game.end_reason.value if game.end_reason else None,
    )
    if session.phase == "final_review":
        result["final_settlement"] = result_preview(session)
    if seat is None and viewer.spectator_mode == "public_summary":
        # This is also the assistant's input. No hands, widow, discard, deck,
        # seat identities, claim display order, encoded state or private events.
        return result
    result.update(
        trick=[played(p) for p in game.trick],
        last_trick=[played(p) for p in game.completed_tricks[-1].cards]
        if game.completed_tricks
        else [],
        last_trick_winner=game.completed_tricks[-1].winner if game.completed_tricks else None,
        hand_counts=[len(h) for h in game.hands],
        defense=[d.value if d else None for d in game.defense],
        mode=game.mode.value if game.mode else None,
        controller=game.controllers[game.turn] if game.turn is not None else None,
    )
    # A public-board spectator sees played cards, not temporary disclosures made
    # to the three players. This is intentionally stricter than a player view.
    if seat is None:
        return result
    result["my_seat"] = seat
    result["command_choices"] = choices(session, seat)
    if session.phase == "settlement":
        result["settlement_options"] = options(session)
    if session.phase != "playing":
        return result
    result["hand"] = [card(c) for c in game.hands[seat]]
    exposed = set(game.exposed_hands)
    if game.mode == DefenseMode.OPEN and game.declarer is not None and seat != game.declarer:
        exposed.update(i for i in range(3) if i != game.declarer)
    if game.phase == Phase.MISERE_OFFER:
        # Exact temporary disclosure in the frozen seat projection: defenders
        # see the other hands; declarer sees no defender hand during the offer.
        exposed = set(range(3)) - {seat} if seat != game.declarer else set()
        result["misere_offer"] = {
            "approved": sorted(game.misere_votes),
            "can_vote": seat != game.declarer and seat not in game.misere_votes,
        }
    result["open_hands"] = [
        {"seat": i, "cards": [card(c) for c in game.hands[i]]} for i in sorted(exposed) if i != seat
    ]
    if game.is_passout or game.phase in {Phase.DISCARD, Phase.DECLARE}:
        result["widow"] = [card(c) for c in game.widow[: game.widow_revealed]]
    if game.declarer == seat:
        result["own_discard"] = [card(c) for c in game.discarded]
        if game.phase == Phase.DISCARD:
            result["discard_options"] = [card(c) for c in (*game.hands[seat], *game.widow)]
    calls = [None, None, None]
    high = None
    for event in game.auction.history:
        if event.action.bid is not None:
            high = event.action.bid
        calls[event.actor] = {
            "kind": event.action.kind.value,
            "bid": bid(high if event.action.kind.value == "here" else event.action.bid),
        }
    result["auction_calls"] = calls
    claim = game.claim
    if claim is not None and game.claim_pending:
        result["claim"] = {
            "seat": claim.seat,
            "voters": sorted(claim_voters(game, claim.seat)),
            "approved": sorted(claim.approved),
            "defender_target": claim.defender_target,
            "cards": [card(c) for c in (claim.display_order or game.hands[claim.seat])],
        }
    return result
