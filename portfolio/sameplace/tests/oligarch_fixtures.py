"""Economic-only fixtures derived from the OLI00 draft, not publishable editions."""

from dataclasses import replace

from sameplace.games.oligarch.domain.edition import Card, Cell, Deck, Edition


def zaporizhzhia():
    def prop(n, group, price, build, rents):
        return Cell(f"c{n}", "property", group, price, build, rents)

    def transport(n):
        return Cell(f"c{n}", "transport", price=200, rents=(25, 50, 100, 200))

    def utility(n):
        return Cell(f"c{n}", "utility", price=150, rents=(4, 10))

    def deck_cell(n, deck):
        return Cell(f"c{n}", "deck", deck=deck)

    board = (
        Cell("c0", "start"),
        prop(1, "a", 60, 50, (2, 10, 30, 90, 160, 250)),
        deck_cell(2, "city"),
        prop(3, "a", 60, 50, (4, 20, 60, 180, 320, 450)),
        Cell("c4", "tax", tax=200),
        transport(5),
        prop(6, "b", 100, 50, (6, 30, 90, 270, 400, 550)),
        deck_cell(7, "fortune"),
        prop(8, "b", 100, 50, (6, 30, 90, 270, 400, 550)),
        prop(9, "b", 120, 50, (8, 40, 100, 300, 450, 600)),
        Cell("c10", "jail_visit"),
        prop(11, "c", 140, 100, (10, 50, 150, 450, 625, 750)),
        utility(12),
        prop(13, "c", 140, 100, (10, 50, 150, 450, 625, 750)),
        prop(14, "c", 160, 100, (12, 60, 180, 500, 700, 900)),
        transport(15),
        prop(16, "d", 180, 100, (14, 70, 200, 550, 750, 950)),
        deck_cell(17, "city"),
        prop(18, "d", 180, 100, (14, 70, 200, 550, 750, 950)),
        prop(19, "d", 200, 100, (16, 80, 220, 600, 800, 1000)),
        Cell("c20", "rest"),
        prop(21, "e", 220, 150, (18, 90, 250, 700, 875, 1050)),
        deck_cell(22, "fortune"),
        prop(23, "e", 220, 150, (18, 90, 250, 700, 875, 1050)),
        prop(24, "e", 240, 150, (20, 100, 300, 750, 925, 1100)),
        transport(25),
        prop(26, "f", 260, 150, (22, 110, 330, 800, 975, 1150)),
        prop(27, "f", 260, 150, (22, 110, 330, 800, 975, 1150)),
        utility(28),
        prop(29, "f", 280, 150, (24, 120, 360, 850, 1025, 1200)),
        Cell("c30", "go_to_jail"),
        prop(31, "g", 300, 200, (26, 130, 390, 900, 1100, 1275)),
        prop(32, "g", 300, 200, (26, 130, 390, 900, 1100, 1275)),
        deck_cell(33, "city"),
        prop(34, "g", 320, 200, (28, 150, 450, 1000, 1200, 1400)),
        transport(35),
        deck_cell(36, "fortune"),
        prop(37, "h", 350, 200, (35, 175, 500, 1100, 1300, 1500)),
        Cell("c38", "tax", tax=100),
        prop(39, "h", 400, 200, (50, 200, 600, 1400, 1700, 2000)),
    )
    fortune = (
        Card("f01", "credit", 150),
        Card("f02", "move", target="c39", collect_start=True),
        Card("f03", "move", target="c16", collect_start=True),
        Card("f04", "nearest", target="transport", collect_start=True, rent_multiplier=2),
        Card("f05", "nearest", target="transport", collect_start=True, rent_multiplier=2),
        Card("f06", "nearest", target="utility", collect_start=True, utility_roll=True),
        Card("f07", "move", target="c0", collect_start=True),
        Card("f08", "relative", distance=-3),
        Card("f09", "move", target="c20", collect_start=True),
        Card("f10", "credit", 50),
        Card("f11", "credit", 100),
        Card("f12", "debit", 15),
        Card("f13", "buildings", 25, 100),
        Card("f14", "pay_each", 50),
        Card("f15", "jail"),
        Card("f16", "release"),
    )
    city = (
        Card("b01", "debit", 50, personalized=True),
        Card("b02", "credit", 20),
        Card("b03", "collect_each", 10),
        Card("b04", "debit", 50, personalized=True),
        Card("b05", "credit", 100),
        Card("b06", "credit", 50),
        Card("b07", "credit", 100),
        Card("b08", "debit", 100),
        Card("b09", "debit", 50),
        Card("b10", "credit", 25),
        Card("b11", "buildings", 40, 115),
        Card("b12", "credit", 10),
        Card("b13", "credit", 200),
        Card("b14", "move", target="c0", collect_start=True),
        Card("b15", "jail"),
        Card("b16", "release"),
    )
    return Edition("zaporizhzhia_draft", 1, board, (Deck("fortune", fortune), Deck("city", city)))


def country():
    original = zaporizhzhia()
    # Add one complete group at the end, with different IDs and prices.
    board = original.cells + (
        Cell("region_one", "property", "i", 500, 250, (60, 300, 700, 1500, 2000, 2500)),
        Cell("region_two", "property", "i", 550, 250, (70, 350, 800, 1600, 2100, 2600)),
    )
    return replace(original, id="country_fixture", cells=board, currency="GBP")
