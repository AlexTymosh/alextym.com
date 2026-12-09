"""Pure logical game clock and earliest-deadline dispatcher.

Only trusted host inputs supply wall time, entropy, organizer authority and expiry.
Auction times inside Game are logical active milliseconds, never browser timestamps.
Pause/resume is a host lifecycle operation; it is not a module player command.
"""

from dataclasses import dataclass, replace

from . import game as g
from .money import integer, require

COUNTER_MS = 180_000
EXPRESS_MS = 1_800_000
MAX_EXPRESS_MS = 86_400_000
WAIT_PHASES = frozenset(
    {"await_roll", "await_jail_choice", "purchase_choice", "debt_resolution", "end_turn"}
)


@dataclass(frozen=True, slots=True)
class Counter:
    id: int
    key: tuple
    target: str
    initiator: str
    status: str
    deadline_ms: int | None = None
    remaining_ms: int | None = None


@dataclass(frozen=True, slots=True)
class TimedGame:
    game: g.Game
    elapsed_ms: int
    anchor_ms: int
    express_ms: int | None = None
    express_deadline_ms: int | None = None
    paused: bool = False
    counter: Counter | None = None
    counter_seq: int = 0


@dataclass(frozen=True, slots=True)
class Deadline:
    kind: str
    id: int
    logical_ms: int
    wall_ms: int


@dataclass(frozen=True, slots=True)
class Transition:
    state: TimedGame
    pages: tuple = ()
    events: tuple[g.Event, ...] = ()


def attach(edition, state, *, now_ms, express_ms=None):
    """Bind a fresh game (or an initial turn fixture) to its active-time axis."""
    require(not state.auction and not state.stop_after_turn and state.phase != "completed")
    integer(now_ms)
    if express_ms is not None:
        integer(express_ms, 1000, MAX_EXPRESS_MS)
    deadline = express_ms if state.phase != "initial_order" else None
    return validate(edition, TimedGame(state, 0, now_ms, express_ms, deadline))


def create(edition, seats, policy, seed, *, now_ms, express_ms=None, auction_ms=15000):
    return attach(
        edition,
        g.create(edition, seats, policy, seed, auction_ms=auction_ms),
        now_ms=now_ms,
        express_ms=express_ms,
    )


def waiting(state):
    """Stable decision identity; property edits/trades are not a new decision."""
    phase = state.phase
    if phase == "auction":
        if state.auction.kind == "property":
            return None
        phase = state.auction.resume_phase
    if phase == "debt_resolution":
        if state.penalty_resume_phase is not None:
            # An unpaid fine temporarily interrupts, but does not replace, the wait.
            phase = state.penalty_resume_phase
        else:
            debt = state.obligations[0]
            if debt.reason == "counter":
                return None
            return (
                state.turn,
                state.current,
                phase,
                state.random_index,
                debt.debtor,
                debt.creditor,
                debt.amount,
                debt.reason,
                sum(d.reason != "counter" for d in state.obligations),
            )
    if phase not in WAIT_PHASES:
        return None
    return (state.turn, state.current, phase, state.random_index, state.current)


def validate(edition, state):
    require(isinstance(state, TimedGame), "INVALID_CLOCK_STATE")
    g.validate_state(edition, state.game)
    integer(state.elapsed_ms)
    integer(state.anchor_ms)
    integer(state.counter_seq)
    require(type(state.paused) is bool)
    require(not state.paused or state.game.phase != "completed")
    if state.express_ms is None:
        require(state.express_deadline_ms is None and not state.game.stop_after_turn)
    else:
        integer(state.express_ms, 1000, MAX_EXPRESS_MS)
        if state.game.phase == "initial_order":
            require(state.express_deadline_ms is None and not state.game.stop_after_turn)
        else:
            integer(state.express_deadline_ms, state.express_ms)
            if state.game.stop_after_turn:
                require(state.elapsed_ms >= state.express_deadline_ms)
    counter = state.counter
    if counter is not None:
        require(isinstance(counter, Counter) and state.game.phase != "completed")
        integer(counter.id, 1, state.counter_seq)
        require(counter.id == state.counter_seq)
        require(type(counter.key) is tuple and len(counter.key) >= 5)
        require(counter.key == waiting(state.game) and counter.target == counter.key[4])
        require(counter.initiator in state.game.order and counter.target in state.game.active)
        require(counter.initiator != counter.target)
        if state.game.penalty_resume_phase is not None:
            require(counter.status == "charged")
        if counter.status == "running":
            integer(counter.deadline_ms)
            require(counter.remaining_ms is None and state.game.phase != "auction")
        elif counter.status == "suspended":
            integer(counter.remaining_ms, 0, COUNTER_MS)
            require(counter.deadline_ms is None and state.game.phase == "auction")
        else:
            require(counter.status in {"charged", "cancelled"})
            require(counter.deadline_ms is None and counter.remaining_ms is None)
    if state.game.penalty_resume_phase is not None:
        require(counter is not None and counter.status == "charged")
    return state


def elapsed_at(state, now_ms):
    integer(now_ms, state.anchor_ms)
    if state.paused or state.game.phase == "completed":
        return state.elapsed_ms
    return integer(state.elapsed_ms + now_ms - state.anchor_ms)


def next_deadline(state):
    """The one SDK deadline is the minimum of independent logical timers."""
    if state.paused or state.game.phase == "completed":
        return None
    candidates = []
    if state.express_deadline_ms is not None and not state.game.stop_after_turn:
        candidates.append((state.express_deadline_ms, 0, "express", 1))
    if state.game.auction is not None:
        auction = state.game.auction
        candidates.append((auction.deadline_ms, 1, "auction", auction.id))
    if state.counter is not None and state.counter.status == "running":
        candidates.append((state.counter.deadline_ms, 2, "counter", state.counter.id))
    if not candidates:
        return None
    due, _, kind, ident = min(candidates)
    return Deadline(kind, ident, due, integer(state.anchor_ms + due - state.elapsed_ms))


def remaining_ms(state, now_ms):
    deadline = next_deadline(state)
    if deadline is None:
        return None
    return max(0, deadline.logical_ms - elapsed_at(state, now_ms))


def _advance(state, now_ms):
    require(not state.paused and state.game.phase != "completed", "CLOCK_NOT_RUNNING")
    return replace(state, elapsed_ms=elapsed_at(state, now_ms), anchor_ms=now_ms)


def _not_due(state):
    due = next_deadline(state)
    require(due is None or state.elapsed_ms < due.logical_ms, "DEADLINE_EXPIRED")


def _counter_can_start(state, seat):
    current = state.game
    key = waiting(current)
    return (
        state.counter is None
        and key is not None
        and current.phase != "auction"
        and current.penalty_resume_phase is None
        and seat in current.active
        and seat != key[4]
        and not any(d.reason == "counter" and d.debtor == key[4] for d in current.obligations)
    )


def legal_actions(edition, state, seat, *, organizer=False):
    validate(edition, state)
    if state.paused or state.game.phase == "completed":
        return ()
    actions = g.legal_actions(edition, state.game, seat)
    if _counter_can_start(state, seat):
        actions += ("counter_start",)
    counter = state.counter
    if (
        counter
        and counter.status in {"running", "suspended"}
        and (
            (seat == counter.initiator and seat in state.game.active)
            or (organizer and seat in state.game.order)
        )
    ):
        actions += ("counter_cancel",)
    return actions


def _adopt(edition, state, result):
    """Reconcile wait identity and ensure express cannot begin the next turn."""
    current = result.state
    counter = state.counter
    if current.phase == "completed":
        counter = None
    elif counter is not None:
        if waiting(current) != counter.key:
            counter = None
        elif counter.initiator not in current.active and counter.status in {"running", "suspended"}:
            counter = replace(counter, status="cancelled", deadline_ms=None, remaining_ms=None)
        elif counter.status == "running" and current.phase == "auction":
            counter = replace(
                counter,
                status="suspended",
                deadline_ms=None,
                remaining_ms=max(0, counter.deadline_ms - state.elapsed_ms),
            )
        elif counter.status == "suspended" and current.phase != "auction":
            counter = replace(
                counter,
                status="running",
                remaining_ms=None,
                deadline_ms=integer(state.elapsed_ms + counter.remaining_ms),
            )
    express_deadline = state.express_deadline_ms
    if (
        state.express_ms is not None
        and express_deadline is None
        and current.phase != "initial_order"
    ):
        express_deadline = integer(state.elapsed_ms + state.express_ms)
    finish = g.finish_express_boundary(edition, current)
    if finish.state.phase == "completed":
        counter = None
    output = replace(
        state, game=finish.state, counter=counter, express_deadline_ms=express_deadline
    )
    events = result.events + finish.events
    require(len(events) <= g.MAX_EVENTS, "EVENT_LIMIT")
    return Transition(validate(edition, output), result.pages + finish.pages, events)


def apply(edition, state, seat, action, payload, *, seed, now_ms, organizer=False):
    validate(edition, state)
    advanced = _advance(state, now_ms)
    _not_due(advanced)
    require(type(organizer) is bool)
    require(action in legal_actions(edition, advanced, seat, organizer=organizer), "ILLEGAL_ACTION")
    if action in {"counter_start", "counter_cancel"}:
        require(type(payload) is dict and not payload, "INVALID_PAYLOAD")
        if action == "counter_start":
            key = waiting(advanced.game)
            ident = integer(advanced.counter_seq + 1)
            counter = Counter(
                ident, key, key[4], seat, "running", integer(advanced.elapsed_ms + COUNTER_MS)
            )
            out = replace(advanced, counter=counter, counter_seq=ident)
            event = g.Event("counter_started", seat, (counter.target, ident, counter.deadline_ms))
        else:
            counter = advanced.counter
            out = replace(
                advanced,
                counter=replace(counter, status="cancelled", deadline_ms=None, remaining_ms=None),
            )
            event = g.Event("counter_cancelled", seat, (counter.target, counter.id))
        return Transition(validate(edition, out), events=(event,))
    result = g.apply(
        edition, advanced.game, seat, action, payload, seed=seed, now_ms=advanced.elapsed_ms
    )
    return _adopt(edition, advanced, result)


def expire(edition, state, deadline, *, now_ms):
    """One due transition per host transaction; caller also fences activity revision."""
    validate(edition, state)
    require(isinstance(deadline, Deadline) and deadline == next_deadline(state), "STALE_DEADLINE")
    advanced = _advance(state, now_ms)
    require(advanced.elapsed_ms >= deadline.logical_ms, "DEADLINE_NOT_DUE")
    if deadline.kind == "express":
        result = g.request_express_finish(edition, advanced.game)
        result = replace(
            result, events=(g.Event("express_expired", advanced.game.current),) + result.events
        )
    elif deadline.kind == "auction":
        result = g.expire_auction(
            edition,
            advanced.game,
            auction_id=deadline.id,
            deadline_ms=deadline.logical_ms,
            now_ms=advanced.elapsed_ms,
        )
    else:
        counter = advanced.counter
        result = g.assess_counter(edition, advanced.game, counter.target)
        advanced = replace(advanced, counter=replace(counter, status="charged", deadline_ms=None))
    return _adopt(edition, advanced, result)


def pause(edition, state, *, now_ms, continuity_proven=True):
    """If continuity is uncertain, freeze at the last committed active-time anchor."""
    validate(edition, state)
    require(type(continuity_proven) is bool)
    require(not state.paused and state.game.phase != "completed", "CLOCK_NOT_RUNNING")
    integer(now_ms, state.anchor_ms)
    advanced = _advance(state, now_ms) if continuity_proven else replace(state, anchor_ms=now_ms)
    return validate(edition, replace(advanced, paused=True))


def resume(edition, state, *, now_ms):
    validate(edition, state)
    require(state.paused, "CLOCK_NOT_PAUSED")
    integer(now_ms, state.anchor_ms)
    return validate(edition, replace(state, paused=False, anchor_ms=now_ms))
