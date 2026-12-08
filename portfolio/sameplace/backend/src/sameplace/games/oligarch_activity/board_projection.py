"""Versioned, public board topology. No deck contents or hidden state."""

from ..oligarch.domain.money import scale

# Append only in a new projection version; the client decodes these exact codes.
KINDS = (
    "start",
    "property",
    "transport",
    "utility",
    "tax",
    "deck",
    "jail_visit",
    "go_to_jail",
    "rest",
)


def project(edition, game):
    """Rows: kind, asset index, group index, deck index, price, build, tax, rents.

    Asset indices reference the same authorized view, not a separate cache.
    All monetary values are scaled; utility tariffs are per dice point.
    """
    assets = {asset.cell: i for i, asset in enumerate(game.economy.assets)}
    groups = {
        group: i for i, group in enumerate(dict.fromkeys(c.group for c in edition.cells if c.group))
    }
    decks = {deck.id: i for i, deck in enumerate(edition.decks)}
    multiplier = game.economy.policy.multiplier
    return {
        "version": 1,
        "cells": [
            [
                KINDS.index(cell.kind),
                assets.get(cell.id, -1),
                groups.get(cell.group, -1),
                decks.get(cell.deck, -1),
                scale(cell.price, multiplier),
                scale(cell.build_cost, multiplier),
                scale(cell.tax, multiplier),
                [scale(r, multiplier) for r in cell.rents],
            ]
            for cell in edition.cells
        ],
    }
