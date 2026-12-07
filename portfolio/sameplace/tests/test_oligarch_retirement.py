"""Direct adapter contracts and pure handoff preparation (no host authority)."""

from dataclasses import replace

import pytest
from oligarch_fixtures import zaporizhzhia
from test_oligarch_activity import SERVER, WALL, context, module_for, running
from test_oligarch_bankruptcy import debt_state
from test_oligarch_market import propose
from test_oligarch_turns import active, buy, cash

from sameplace.activities.ports import ActivityError, CommandContext, Viewer
from sameplace.games.oligarch.domain import clocks, economy
from sameplace.games.oligarch.domain.money import RuleError
from sameplace.games.oligarch_activity import codec, handoff


def retired_state(ed, module, debtor="bob", *, archive=False):
    game = cash(active(ed), debtor, 0, ed)
    if archive:
        ledger = game.economy
        for _ in range(46):
            change = economy.bank_payment(ed, ledger, "cara", 1, credit=True)
            assert not change.pages
            ledger = change.state
        game = replace(game, economy=ledger)
    game = debt_state(ed, game, debtor=debtor, creditor="cara")
    return module.apply_command(running(ed, game), "declare_bankruptcy", {}, context(debtor))


def test_retirement_public_view_and_no_private_or_command_access():
    ed = zaporizhzhia()
    module = module_for(ed)
    result = retired_state(ed, module)
    assert result.retired_seats == ("bob",)
    assert result.result is None
    admin = Viewer("player", "bob", organizer=True)
    view = module.project(result.state, admin)
    assert view["retired"] == ["bob"] and view["active"] == ["alice", "cara"]
    assert not {"offers", "held", "actions", "piles"} & view.keys()
    assert module.legal_actions(result.state, admin) == ()
    with pytest.raises(ActivityError, match="ILLEGAL_ACTION"):
        module.apply_command(result.state, "roll", {}, context("bob"))
    assert module.project(result.state, SERVER) == {}


def test_retired_history_reads_committed_rows_with_same_paging_contract():
    ed = zaporizhzhia()
    module = module_for(ed)
    result = retired_state(ed, module, archive=True)
    (page,) = result.notebook_pages
    assert page["offset"] == 0 and len(page["rows"]) == 32
    calls = []

    def read(offset, count):
        calls.append((offset, count))
        return page["rows"][offset : offset + count]

    old = module.project_retired_notebook_page(result.state, "bob", 28, read_archived=read)
    assert [row["id"] for row in old["rows"]] == list(range(29, 37))
    assert old["total"] == 48 and old["next_offset"] == 36
    assert calls == [(28, 4)]
    active_page = module.project_notebook_page(
        result.state, Viewer("player", "alice"), 28, read_archived=read
    )
    assert active_page == old
    latest = module.project_retired_notebook_page(result.state, "bob", 47)
    assert latest["rows"][0]["kind"] == "bankruptcy" and latest["next_offset"] is None
    assert calls == [(28, 4), (28, 4)]


@pytest.mark.parametrize("seat", ["alice", "cara", "unknown", None])
def test_retired_reader_rejects_nonretired_seat_before_io(seat):
    ed = zaporizhzhia()
    module = module_for(ed)
    result = retired_state(ed, module, archive=True)

    def forbidden(*args):
        pytest.fail("Unauthorized archive read")

    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        module.project_retired_notebook_page(result.state, seat, 0, read_archived=forbidden)
    with pytest.raises(ActivityError, match="ACTIVITY_NOT_FOUND"):
        module.project_notebook_page(
            result.state,
            Viewer("spectator", spectator_mode="public_board"),
            0,
            read_archived=forbidden,
        )


def test_handoff_clears_both_offer_directions_and_preserves_position_and_clocks():
    ed = zaporizhzhia()
    game = buy(active(ed), ed, "bob", "c5")
    game = propose(ed, game, "alice", "bob").state
    game = propose(ed, game, "bob", "cara").state
    game = propose(ed, game, "cara", "alice").state
    timed = clocks.attach(ed, game, now_ms=WALL, express_ms=1_800_000)
    paused = clocks.pause(ed, timed, now_ms=WALL + 2000)
    out = handoff.prepare(ed, paused, "bob")
    assert out == replace(paused, game=replace(game, offers=(game.offers[2],)))
    assert out.game.offer_seq == game.offer_seq
    assert out.game.economy == game.economy and out.game.piles == game.piles
    assert out.game.players == game.players and out.game.random_index == game.random_index
    assert paused.game.offers == game.offers
    resumed = clocks.resume(ed, out, now_ms=WALL + 900_000)
    assert clocks.remaining_ms(resumed, WALL + 900_000) == 1_798_000
    module = module_for(ed)
    assert module.decode(codec.pack(ed, out, started=True), 1) == codec.pack(ed, out, started=True)
    # This is preparation only; no host replacement capability advertised yet.
    assert not module.manifest().capabilities.replace_controller


@pytest.mark.parametrize("reason", ["running", "unknown", "debt", "counter", "retired"])
def test_handoff_rejects_unsafe_boundary(reason):
    ed = zaporizhzhia()
    module = module_for(ed)
    state = running(ed)
    seat = "bob"
    if reason == "unknown":
        seat = "unknown"
    elif reason == "debt":
        state = running(ed, debt_state(ed, cash(active(ed), "bob", 0, ed), debtor="bob"))
    elif reason == "counter":
        state = module.apply_command(state, "counter_start", {}, context("bob")).state
    elif reason == "retired":
        state = retired_state(ed, module).state
    if reason != "running":
        state = module.pause(state, CommandContext(SERVER, WALL, "pause")).state
    _, timed, _ = codec.unpack(codec.EditionCatalog([ed]), state, 1)
    with pytest.raises(RuleError, match="UNSAFE_HANDOFF"):
        handoff.prepare(ed, timed, seat)
