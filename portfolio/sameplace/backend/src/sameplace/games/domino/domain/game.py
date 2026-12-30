"""Pure domino state transitions. All state is JSON; no transport or persistence."""

from copy import deepcopy
from hashlib import sha256
import json

from .rulesets import integer, require, validate
from .scoring import allocate, candidate, record_threshold, residuals, units
from .tiles import DOUBLES, TILES, pips, shuffled

MAX_BYTES = 256 * 1024
# Defensive upper bound on the in-memory tail, not on the match history.
MAX_JOURNAL = 220
ARCHIVE_PAGE_SIZE = 32
ARCHIVE_RETAIN = 16
MAX_JOURNAL_ID = 9007199254740991


def journal_count(s):
    return s["journal_offset"] + len(s["journal"])


def compact_journal(s):
    """Return detached immutable pages and trim the tail, never scoring state.

    Keep the latest entry (needed by the undo checkpoint) even under byte pressure.
    Normal transitions archive 32 entries at a time, retaining 16 recent rows.
    """
    pages = []
    while len(s["journal"]) >= ARCHIVE_PAGE_SIZE + 1 and (
        len(s["journal"]) >= ARCHIVE_PAGE_SIZE + ARCHIVE_RETAIN or not journal_room(s, 9, 32768)
    ):
        offset = s["journal_offset"]
        rows = s["journal"][:ARCHIVE_PAGE_SIZE]
        require(all(row.get("id") == offset + i + 1 for i, row in enumerate(rows)))
        pages.append({"offset": offset, "rows": deepcopy(rows)})
        s["journal"] = s["journal"][ARCHIVE_PAGE_SIZE:]
        s["journal_offset"] += ARCHIVE_PAGE_SIZE
    return tuple(pages)


# Conservative encoded journal budget leaves ample space for rules, board and undo.
JOURNAL_BUDGET = 176 * 1024


def journal_room(s, entries=1, byte_reserve=8192):
    # Same ASCII escaping as the outer SDK state wrapper.
    raw = json.dumps(s["journal"], ensure_ascii=True, separators=(",", ":"))
    encoded = json.dumps({"domino_json": raw}, ensure_ascii=True, separators=(",", ":"))
    return (
        len(s["journal"]) + entries <= MAX_JOURNAL
        and len(encoded.encode()) + byte_reserve <= JOURNAL_BUDGET
    )


def create(config, seats):
    rules = validate(config, seats)
    size = rules["team_size"]
    teams = {
        s: f"team_{rules['team_assignments'][i] + 1}" if size > 1 else s
        for i, s in enumerate(seats)
    }
    ids = sorted(set(teams.values()))
    return {
        "schema": 1,
        "rules": rules,
        "seats": list(seats),
        "active": list(seats),
        "teams": teams,
        "scores": dict.fromkeys(ids, 0),
        "memory": dict.fromkeys(ids, 0),
        "opened": dict.fromkeys(ids, False),
        "eliminated": {},
        "round": 0,
        "phase": "ready",
        "hands": {s: [] for s in seats},
        "stock": {},
        "excluded": [],
        "board": [],
        "ends": {},
        "turn": None,
        "opening_tile": None,
        "opening_drawn": [],
        "last_player": None,
        "first_player": None,
        "last_round": None,
        "drawn": 0,
        "vote": None,
        "undo": None,
        "journal": [],
        "journal_offset": 0,
        "stats": {s: {"exits": 0, "fish": 0, "rounds": 0} for s in seats},
        "fish_wins": dict.fromkeys(ids, 0),
        "result": None,
        "deal_attempt": 0,
        "round_confirmed": False,
    }


def validate_state(s):
    require(isinstance(s, dict) and s.get("schema") == 1)
    normalized = validate(s["rules"], tuple(s["seats"]))
    # Prior frozen snapshots must retain their exact rules and journal digest.
    if "counter_enabled" not in s["rules"]:
        normalized.pop("counter_enabled")
    require(s["rules"] == normalized)
    # Old saved rounds did not record the first player. Never invent it.
    optional = {"undo_feedback", "round_hold_by"}
    require((set(s) - optional) | {"first_player"} == set(create(s["rules"], s["seats"])))
    if "round_hold_by" in s:
        require(s["phase"] in ("review", "between") and s["round_hold_by"] in s["active"])
    feedback = s.get("undo_feedback")
    if feedback is not None:
        require(
            isinstance(feedback, dict)
            and set(feedback) == {"actor", "approved", "at_ms"}
            and feedback["actor"] in s["seats"]
            and type(feedback["approved"]) is bool
            and type(feedback["at_ms"]) is int
            and feedback["at_ms"] >= 0
        )
    require(s.get("first_player") is None or s["first_player"] in s["seats"])
    require(len(s["active"]) == len(set(s["active"])) and set(s["active"]) <= set(s["seats"]))
    require(
        s["phase"]
        in (
            "ready",
            "dealing",
            "opening",
            "opening_draw",
            "redeal_required",
            "playing",
            "review",
            "between",
            "completed",
        )
    )
    require(set(s["hands"]) == set(s["seats"]) and set(s["teams"]) == set(s["seats"]))
    require(set(s["scores"]) == set(s["teams"].values()))
    require(set(s["memory"]) == set(s["scores"]) == set(s["opened"]))
    require(
        all(
            type(v) is int and abs(v) <= 10**9 and (v >= 0 or s["rules"]["allow_negative"])
            for v in s["scores"].values()
        )
    )
    require(len(s["journal"]) <= MAX_JOURNAL)
    offset = s["journal_offset"]
    require(integer(offset, 0, MAX_JOURNAL_ID) and offset % ARCHIVE_PAGE_SIZE == 0)
    require(journal_count(s) <= MAX_JOURNAL_ID)
    require(
        all(
            isinstance(row, dict) and type(row.get("id")) is int and row["id"] == offset + i + 1
            for i, row in enumerate(s["journal"])
        )
    )
    undo = s["undo"]
    if undo is not None:
        require(integer(undo["journal_size"], offset, journal_count(s)))
    if s["phase"] != "ready":
        tiles = (
            [t for h in s["hands"].values() for t in h]
            + list(s["stock"].values())
            + s["excluded"]
            + [row["tile"] for row in s["board"]]
        )
        require(len(tiles) == 28 and set(tiles) == set(TILES))
    else:
        require(not any(s["hands"].values()) and not s["board"] and not s["stock"])
    require(all(isinstance(h, list) for h in s["hands"].values()))
    require(
        all(
            isinstance(k, str) and k.isdigit() and 0 <= int(k) < 28 and str(int(k)) == k
            for k in s["stock"]
        )
    )
    require(type(s["round_confirmed"]) is bool)
    require(all(type(v) is int and 0 <= v <= 10**9 for v in s["memory"].values()))
    require(all(type(v) is bool for v in s["opened"].values()))
    require(set(s["eliminated"]) <= set(s["scores"]))
    require(all(s["teams"][p] not in s["eliminated"] for p in s["active"]))
    require(all(s["teams"][p] in s["eliminated"] for p in s["seats"] if p not in s["active"]))
    expected_ends = {}
    for i, row in enumerate(s["board"]):
        require(isinstance(row, dict) and set(row) == {"tile", "parent", "closed"})
        tile = row["tile"]
        a, b = pips(tile)
        closed = row["closed"]
        require(type(closed) is bool and (not closed or a == b and s["rules"]["close_doubles"]))
        if i == 0:
            require(row["parent"] is None and a == b and not closed)
            count = 2 if s["rules"]["topology"] == "two" else 4
            expected_ends = {f"{tile}/{j}": a for j in range(count)}
        else:
            parent = row["parent"]
            require(parent in expected_ends and expected_ends[parent] in (a, b))
            match = expected_ends.pop(parent)
            other = b if a == match else a
            if not closed:
                count = 3 if a == b and s["rules"]["topology"] == "all_doubles" else 1
                expected_ends.update({f"{tile}/{j}": other for j in range(count)})
    require(s["ends"] == expected_ends)
    if s["phase"] in ("ready", "dealing", "opening", "opening_draw", "redeal_required"):
        require(not s["board"])
    if s["phase"] == "opening":
        require(
            s["turn"] in s["active"]
            and s["opening_tile"] in DOUBLES
            and s["opening_tile"] in s["hands"][s["turn"]]
        )
    if s["phase"] == "playing":
        require(bool(s["board"]) and bool(s["ends"]) and s["turn"] in s["active"])
    require(s["turn"] is None or s["turn"] in s["active"])
    require(
        len(json.dumps(s, ensure_ascii=True, separators=(",", ":")).encode()) <= MAX_BYTES - 1024
    )
    return s


def _profile(s):
    return s["rules"]["profiles"][str(len(s["active"]))]


def _new_deal(s, seed, *, retry=False):
    require(journal_room(s, 9, 32768))
    require(len(units(s)) >= 2)
    if retry:
        s["deal_attempt"] += 1
        require(s["deal_attempt"] <= 20)
    else:
        s["round"] += 1
        s["deal_attempt"] = 0
    tiles = shuffled(TILES, seed, f"deal-{s['round']}-{s['deal_attempt']}")
    s.update(
        phase="dealing",
        hands={p: [] for p in s["seats"]},
        stock={str(i): t for i, t in enumerate(tiles)},
        excluded=[],
        board=[],
        ends={},
        turn=None,
        opening_tile=None,
        opening_drawn=[],
        last_player=None,
        first_player=None,
        drawn=0,
        vote=None,
        undo=None,
        result=None,
        round_confirmed=False,
    )
    if s["rules"]["deal"] == "auto":
        k = _profile(s)["hand"]
        for p in s["active"]:
            for _ in range(k):
                s["hands"][p].append(s["stock"].pop(next(iter(s["stock"]))))
        _finish_deal(s, seed)


def start(s, seed):
    require(s["phase"] == "ready")
    s = deepcopy(s)
    _new_deal(s, seed)
    return validate_state(s)


def _finish_deal(s, seed):
    if _profile(s)["draw"] == "none":
        s["excluded"] = list(s["stock"].values())
        s["stock"] = {}
    _opening(s, seed)


def _opening(s, seed):
    order = s["rules"]["double_order"]
    # Alternative policies prefer a seat; if it has no legal double, use global order.
    preferred = None
    previous = s["last_round"]
    if previous and s["rules"]["opening"] == "previous_winner":
        preferred = previous.get("exit") or next(
            (p for p in s["active"] if s["teams"][p] in previous["winners"]), None
        )
    if s["rules"]["opening"] == "rotating":
        preferred = s["active"][(s["round"] - 1) % len(s["active"])]
    for pool in ([preferred], s["active"]) if preferred in s["active"] else (s["active"],):
        for d in order:
            for p in pool:
                if d in s["hands"][p]:
                    s.update(phase="opening", turn=p, opening_tile=d, opening_drawn=[])
                    return
    if s["stock"]:
        s.update(phase="opening_draw", turn=None, opening_tile=None)
        s["opening_drawn"] = []
        if len(s["stock"]) < len(s["active"]):
            # Mark non-recipients as already served; the server chooses recipients.
            selected = shuffled(s["active"], seed, "partial-opening")[: len(s["stock"])]
            s["opening_drawn"] = [p for p in s["active"] if p not in selected]
    else:
        s.update(phase="redeal_required", turn=None, opening_tile=None)


def placements(s, player):
    return [
        {"tile": t, "end": end}
        for t in s["hands"][player]
        for end, v in s["ends"].items()
        if v in pips(t)
    ]


def _advance(s):
    order = s["active"]
    step = 1 if s["rules"]["direction"] == "clockwise" else -1
    s["turn"] = order[(order.index(s["turn"]) + step) % len(order)]
    s["drawn"] = 0


def _ledger(s, kind, actor, now, deltas, **extra):
    require(len(s["journal"]) < MAX_JOURNAL)
    before = dict(s["scores"])
    after = {u: v + deltas.get(u, 0) for u, v in before.items()}
    require(all(v >= 0 or s["rules"]["allow_negative"] for v in after.values()))
    s["scores"] = after
    s["journal"].append(
        {
            "id": journal_count(s) + 1,
            "kind": kind,
            "actor": actor,
            "time": now,
            "round": s["round"],
            "delta": deltas,
            "rules_digest": sha256(
                json.dumps(
                    s["rules"], ensure_ascii=True, sort_keys=True, separators=(",", ":")
                ).encode()
            ).hexdigest(),
            "before": before,
            "after": after,
            **extra,
        }
    )


def record_time_penalty(s, actor, now, amount):
    """A timer adds points directly to the scoring unit, not to the round residual.

    Reaching the match target is evaluated at the ordinary round settlement.
    The timer must not consume the reserve for finishing the round.
    """
    require(s["phase"] in ("opening", "playing") and s["turn"] == actor)
    require(integer(amount, 1, 1000))
    unit = s["teams"][actor]
    if not journal_room(s, 9, 32768) or s["scores"][unit] > 10**9 - amount:
        return False
    _ledger(s, "penalty", actor, now, {unit: amount}, reason="thinking_counter", authority="server")
    s["undo"] = None
    return True


def _finish_round(s, reason, actor, now):
    rest = residuals(s)
    winners = (
        [s["teams"][actor]]
        if reason == "exit"
        else [u for u, v in rest.items() if v == min(rest.values())]
    )
    formula = s["rules"]["exit_formula" if reason == "exit" else "fish_formula"]
    raw = allocate(rest, winners, formula, s["rules"]["ties"])
    delta = {}
    for u, v in raw.items():
        delta[u], s["memory"][u], s["opened"][u] = record_threshold(
            v, s["memory"][u], s["opened"][u], s["rules"], reason == "exit" and u in winners
        )
    _ledger(
        s,
        "round",
        actor,
        now,
        delta,
        residuals=rest,
        raw=raw,
        end_reason=reason,
        end_actor=actor if reason == "exit" else s["last_player"],
        winners=winners,
    )
    s["last_round"] = {
        "reason": reason,
        "exit": actor if reason == "exit" else None,
        "fish": s["last_player"] if reason == "fish" else None,
        "winners": winners,
        "residuals": rest,
        "round": s["round"],
    }
    s.update(phase="review", turn=None, result=candidate(s))


def _check_end(s, actor, now, *, placed=False):
    if placed and not s["hands"][actor]:
        _finish_round(s, "exit", actor, now)
    elif not s["ends"] or (not s["stock"] and not any(placements(s, p) for p in s["active"])):
        _finish_round(s, "fish", s["last_player"], now)


def _snapshot(s, actor):
    keys = (
        "hands",
        "board",
        "ends",
        "turn",
        "phase",
        "opening_tile",
        "last_player",
        "first_player",
        "last_round",
        "drawn",
        "scores",
        "memory",
        "opened",
        "result",
    )
    s["undo"] = {
        "actor": actor,
        "journal_size": journal_count(s),
        "state": {k: deepcopy(s.get(k)) for k in keys},
    }


def _place(s, actor, payload, now):
    require(set(payload) == {"placements", "closed"} and type(payload["closed"]) is bool)
    group = payload["placements"]
    closed = payload["closed"]
    require(isinstance(group, list) and 1 <= len(group) <= s["rules"]["max_doubles"])
    require(all(isinstance(row, dict) and set(row) == {"tile", "end"} for row in group))
    ts = [row["tile"] for row in group]
    require(len(set(ts)) == len(ts) and set(ts) <= set(s["hands"][actor]))
    require(len(ts) == 1 or all(t in DOUBLES for t in ts))
    require(not closed or (s["rules"]["close_doubles"] and all(t in DOUBLES for t in ts)))
    _snapshot(s, actor)
    if s["phase"] == "opening":
        require(
            len(ts) == 1 and ts[0] == s["opening_tile"] and group[0]["end"] is None and not closed
        )
        t = ts[0]
        s["board"].append({"tile": t, "parent": None, "closed": False})
        s["first_player"] = actor
        n = 2 if s["rules"]["topology"] == "two" else 4
        s["ends"] = {f"{t}/{i}": pips(t)[0] for i in range(n)}
        s["hands"][actor].remove(t)
        s["phase"] = "playing"
        s["opening_tile"] = None
    else:
        ends = [row["end"] for row in group]
        require(len(set(ends)) == len(ends))
        allowed = placements(s, actor)
        require(all(row in allowed for row in group))
        for row in group:
            t, end = row["tile"], row["end"]
            match = s["ends"].pop(end)
            a, b = pips(t)
            other = b if a == match else a
            s["board"].append({"tile": t, "parent": end, "closed": closed})
            if not closed:
                count = 3 if a == b and s["rules"]["topology"] == "all_doubles" else 1
                s["ends"].update({f"{t}/{i}": other for i in range(count)})
            s["hands"][actor].remove(t)
    s["last_player"] = actor
    _check_end(s, actor, now, placed=True)
    if s["phase"] == "playing":
        _advance(s)


def administrative_actions(s, organizer=True):
    """A non-playing authorized organizer may manage the round, never play tiles."""
    if s["vote"] or s["phase"] in ("ready", "completed"):
        return ()
    result = []
    phase = s["phase"]
    if phase in ("review", "between", "playing") and journal_room(s, 4, 24576):
        result.append("score_adjust")
    if organizer and not s.get("round_hold_by"):
        if phase == "review":
            result.append("confirm_round")
        elif phase == "between" and journal_room(s, 9, 32768):
            result.append("next_round")
        elif phase == "redeal_required":
            result.append("redeal")
    return tuple(result)


def actions(s, actor, organizer=False, *, scorekeeper=False):
    if actor == "game_master" and actor not in s["seats"]:
        return administrative_actions(s, organizer) if scorekeeper else ()
    if s["phase"] in ("ready", "completed") or actor not in s["seats"]:
        return ()
    phase = s["phase"]
    active = actor in s["active"]
    vote = s["vote"]
    if vote:
        vote_actions = (
            ("cancel_vote",)
            if actor == vote["actor"]
            else ("vote",)
            if actor in vote["eligible"] and actor not in vote["accepted"]
            else ()
        )
        if s.get("round_hold_by") == actor:
            return (*vote_actions, "shuffle_now")
        return vote_actions
    result = list(administrative_actions(s)) if organizer else []
    if not active:
        return tuple(result)
    if phase == "dealing" and len(s["hands"][actor]) < _profile(s)["hand"]:
        result.append("deal_pick")
    if phase == "opening_draw" and actor not in s["opening_drawn"]:
        result.append("opening_draw")
    if phase == "opening" and actor == s["turn"]:
        result.append("place")
    if phase in ("opening", "opening_draw") and not s["board"]:
        if (
            phase == "opening"
            and not s["opening_drawn"]
            and all(len(s["hands"][p]) == _profile(s)["hand"] for p in s["active"])
            and s["rules"]["redeal_doubles"]
            and sum(t in DOUBLES for t in s["hands"][actor]) >= s["rules"]["redeal_doubles"]
        ):
            result.append("redeal")
        if s["rules"]["unanimous_redeal"]:
            result.append("redeal_request")
    if phase == "playing" and actor == s["turn"]:
        if placements(s, actor):
            result.append("place")
        elif s["stock"]:
            result.append("draw")
        else:
            result.append("pass")
    if (
        s["undo"]
        and actor == s["undo"]["actor"]
        and phase in ("playing", "review")
        and journal_room(s, 3, 16384)
    ):
        result.append("undo_request")
    if phase == "review" or (phase == "between" and journal_room(s, 9, 32768)):
        holder = s.get("round_hold_by")
        if holder is None:
            result.append("hold_auto_deal")
        if holder is None or actor == holder:
            result.append("shuffle_now")
    if (
        len(s["active"]) > 2
        and s["round"] == 1
        and phase == "dealing"
        and not any(s["hands"].values())
    ):
        result.extend(["swap_request", "shuffle_seats"])
    return tuple(result)


def _pick(s, actor, payload, seed, *, dealing=False):
    manual = dealing or s["rules"]["draw_choice"] == "manual"
    if dealing:
        require(set(payload) == {"slots"} and isinstance(payload["slots"], list))
        ids = payload["slots"]
        require(1 <= len(ids) <= _profile(s)["hand"] - len(s["hands"][actor]))
    elif manual:
        require(set(payload) == {"slot"})
        ids = [payload["slot"]]
    else:
        require(not payload)
        ids = shuffled(sorted(s["stock"]), seed, "draw")[:1]
    require(len(ids) == len(set(ids)) and set(ids) <= set(s["stock"]))
    for key in ids:
        s["hands"][actor].append(s["stock"].pop(key))
    s["undo"] = None


def _request(s, kind, actor, eligible, **extra):
    if kind == "undo_request":
        s.pop("undo_feedback", None)
    s["vote"] = {"kind": kind, "actor": actor, "eligible": eligible, "accepted": [], **extra}


def _confirm(s):
    last = s["last_round"]
    if not s["round_confirmed"]:
        for p in s["active"]:
            s["stats"][p]["rounds"] += 1
        if last["exit"]:
            s["stats"][last["exit"]]["exits"] += 1
        else:
            if last["fish"]:
                s["stats"][last["fish"]]["fish"] += 1
            for u in last["winners"]:
                s["fish_wins"][u] += 1
        s["round_confirmed"] = True
    result = candidate(s)
    s["undo"] = None
    if result and result["final"]:
        s["phase"] = "completed"
        s["result"] = {**result, "stats": deepcopy(s["stats"]), "fish_wins": dict(s["fish_wins"])}
    else:
        if result:
            wave = max(s["eliminated"].values(), default=0) + 1
            for u in result["eliminate"]:
                s["eliminated"][u] = wave
            s["active"] = [p for p in s["active"] if s["teams"][p] not in s["eliminated"]]
        s.update(phase="between", result=None)


def advance_round(state, seed):
    """Shared settlement for an authorized shuffle or an elapsed host deadline."""
    require(state["phase"] in ("review", "between"))
    s = deepcopy(state)
    # A vote during an extended review cannot freeze the agreed time limit.
    if s["vote"]:
        require(s.get("round_hold_by") and s["vote"]["kind"] == "undo_request")
        s["vote"] = None
    s.pop("round_hold_by", None)
    if s["phase"] == "review":
        _confirm(s)
    if s["phase"] == "between" and journal_room(s, 9, 32768):
        _new_deal(s, seed)
    return validate_state(s)


def apply(
    state,
    actor,
    action,
    payload,
    seed,
    now=0,
    organizer=False,
    *,
    scorekeeper=False,
    archived_entry=None,
):
    require(
        isinstance(payload, dict)
        and action in actions(state, actor, organizer, scorekeeper=scorekeeper)
    )
    s = deepcopy(state)
    if action == "hold_auto_deal":
        require(not payload)
        s["round_hold_by"] = actor
    elif action == "shuffle_now":
        require(not payload)
        return advance_round(s, seed)
    elif action == "place":
        _place(s, actor, payload, now)
    elif action == "deal_pick":
        _pick(s, actor, payload, seed, dealing=True)
        if all(len(s["hands"][p]) == _profile(s)["hand"] for p in s["active"]):
            _finish_deal(s, seed)
    elif action == "opening_draw":
        _pick(s, actor, payload, seed)
        s["opening_drawn"].append(actor)
        if len(s["opening_drawn"]) == len(s["active"]):
            _opening(s, seed)
    elif action == "draw":
        _pick(s, actor, payload, seed)
        s["drawn"] += 1
        if not placements(s, actor) and (_profile(s)["draw"] == "one" or not s["stock"]):
            _advance(s)
        _check_end(s, actor, now)
    elif action == "pass":
        require(not payload)
        s["undo"] = None
        _advance(s)
        _check_end(s, actor, now)
    elif action in ("redeal", "next_round"):
        require(not payload)
        _new_deal(s, seed, retry=action == "redeal")
    elif action == "confirm_round":
        require(not payload)
        _confirm(s)
    elif action == "score_adjust":
        require(
            set(payload) in ({"delta", "reason"}, {"delta", "reason", "reverses"})
            and isinstance(payload["delta"], dict)
        )
        delta, reason = payload["delta"], payload["reason"]
        require(
            bool(delta)
            and set(delta) <= set(units(s))
            and all(integer(v, -1000000, 1000000) for v in delta.values())
        )
        require(isinstance(reason, str) and 1 <= len(reason.strip()) <= 240)
        extra = {
            "reason": reason.strip(),
            "authority": "game_master" if scorekeeper and not organizer else "organizer",
        }
        if "reverses" in payload:
            entry_id = payload["reverses"]
            require(integer(entry_id, 1, journal_count(s)))
            if entry_id <= s["journal_offset"]:
                # Only the trusted host can resolve old entries and check the
                # immutable reversal index. This value is not a command payload.
                require(isinstance(archived_entry, dict) and archived_entry.get("id") == entry_id)
                old = archived_entry
            else:
                old = s["journal"][entry_id - s["journal_offset"] - 1]
            require(
                old["kind"] == "adjustment"
                and not any(row.get("reverses") == entry_id for row in s["journal"])
            )
            require(delta == {u: -v for u, v in old["delta"].items()})
            extra["reverses"] = entry_id
        _ledger(s, "adjustment", actor, now, delta, **extra)
        # A correction after a placement invalidates its undo checkpoint, avoiding loss of manual entries.
        s["undo"] = None
        if s["phase"] == "review":
            s["result"] = candidate(s)
        elif s["phase"] == "between" and candidate(s):
            s.update(phase="review", result=candidate(s))
    elif action in ("undo_request", "redeal_request", "swap_request", "shuffle_seats"):
        eligible = [p for p in s["active"] if p != actor]
        if action == "swap_request":
            require(set(payload) == {"target"} and payload["target"] in eligible)
            _request(s, action, actor, [payload["target"]], target=payload["target"])
        else:
            require(not payload)
            if action == "shuffle_seats" and organizer:
                s["active"] = shuffled(s["active"], seed, "seats")
            else:
                _request(s, action, actor, eligible)
    elif action == "cancel_vote":
        require(not payload)
        s["vote"] = None
    elif action == "vote":
        require(set(payload) == {"approve"} and type(payload["approve"]) is bool)
        vote = s["vote"]
        if not payload["approve"]:
            if vote["kind"] == "undo_request":
                s["undo_feedback"] = {"actor": vote["actor"], "approved": False, "at_ms": now}
            s["vote"] = None
        else:
            vote["accepted"].append(actor)
            if set(vote["accepted"]) == set(vote["eligible"]):
                s["vote"] = None
                if vote["kind"] == "undo_request":
                    undo = s["undo"]
                    saved = undo["state"]
                    if journal_count(s) > undo["journal_size"]:
                        delta = {u: saved["scores"][u] - v for u, v in s["scores"].items()}
                        _ledger(
                            s, "undo", vote["actor"], now, delta, reverses=s["journal"][-1]["id"]
                        )
                    s.pop("round_hold_by", None)
                    s.update(deepcopy(saved), undo=None)
                    s["undo_feedback"] = {"actor": vote["actor"], "approved": True, "at_ms": now}
                    if not s["board"]:
                        s["first_player"] = None
                elif vote["kind"] == "redeal_request":
                    _new_deal(s, seed, retry=True)
                elif vote["kind"] == "swap_request":
                    a, b = (s["active"].index(p) for p in (vote["actor"], vote["target"]))
                    s["active"][a], s["active"][b] = s["active"][b], s["active"][a]
                else:
                    s["active"] = shuffled(s["active"], seed, "seats")
    return validate_state(s)
