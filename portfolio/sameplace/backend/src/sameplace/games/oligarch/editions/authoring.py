"""Bounded data-only authoring. No filesystem, network, runtime import or user authority."""

import json
import re
import unicodedata
from dataclasses import asdict, fields
from hashlib import sha256

from ..domain.edition import Card, Cell, Deck, Edition, validate
from ..domain.money import require

MAX_PACKAGE_BYTES = 128 * 1024
MAX_CELLS = 40
MAX_CARDS = 64
MAX_REVIEWED = 12
LOCALES = ("ru", "uk", "en")
DRAFT_KEYS = {
    "schema_version",
    "economy",
    "titles",
    "historical_period",
    "cell_labels",
    "card_labels",
    "artwork",
}


def canonical(value):
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    )


def digest(value):
    return sha256(canonical(value).encode("utf-8")).hexdigest()


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "DUPLICATE_KEY")
        result[key] = value
    return result


def _bad_constant(_value):
    require(False, "INVALID_NUMBER")


def read_json(raw):
    require(type(raw) is bytes and len(raw) <= MAX_PACKAGE_BYTES, "PACKAGE_SIZE")
    try:
        return json.loads(
            raw.decode("utf-8"), object_pairs_hook=_pairs, parse_constant=_bad_constant
        )
    except (UnicodeError, RecursionError, json.JSONDecodeError, ValueError) as exc:
        raise ValueError("INVALID_PACKAGE_JSON") from exc


def _record(value, keys):
    require(type(value) is dict and set(value) == set(keys), "INVALID_FIELDS")
    return value


def _array(value, low, high):
    require(type(value) is list and low <= len(value) <= high, "INVALID_ARRAY")
    return value


def _fields(value, cls):
    return dict(_record(value, (field.name for field in fields(cls))))


def _text(value, limit, *, guest=False):
    require(
        type(value) is str and 0 < len(value) <= limit and value == value.strip(), "INVALID_TEXT"
    )
    require(all(unicodedata.category(c)[0] != "C" for c in value), "INVALID_TEXT")
    require(not any(c in value for c in "<>"), "INVALID_TEXT")
    require(not re.search(r"https?://|javascript:|data:|file:|www\.", value, re.I), "INVALID_TEXT")
    remaining = value.replace("{guest}", "") if guest else value
    require("{" not in remaining and "}" not in remaining, "INVALID_PLACEHOLDER")
    require(value.count("{guest}") == int(guest), "INVALID_PLACEHOLDER")
    return value


def _labels(value, limit, *, guest=False):
    _record(value, LOCALES)
    return {locale: _text(value[locale], limit, guest=guest) for locale in LOCALES}


def decode_economy(value):
    values = _fields(value, Edition)
    cells = []
    for item in _array(values["cells"], 8, MAX_CELLS):
        row = _fields(item, Cell)
        row["rents"] = tuple(_array(row["rents"], 0, 8))
        cells.append(Cell(**row))
    decks = []
    total = 0
    for item in _array(values["decks"], 1, 4):
        row = _fields(item, Deck)
        cards = tuple(Card(**_fields(card, Card)) for card in _array(row["cards"], 2, MAX_CARDS))
        total += len(cards)
        decks.append(Deck(row["id"], cards))
    require(total <= MAX_CARDS, "TOO_MANY_CARDS")
    values.update(cells=tuple(cells), decks=tuple(decks))
    try:
        return validate(Edition(**values))
    except (TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("INVALID_ECONOMY") from exc


def validate_package(value):
    """Return (validated engine Edition, public manifest, canonical detached package).

    Draft input may omit content_hash; if supplied it must match exactly. Runtime
    accepts only developer-reviewed bundles, never this function on room input.
    """
    require(type(value) is dict, "INVALID_PACKAGE")
    keys = DRAFT_KEYS | ({"content_hash"} if "content_hash" in value else set())
    _record(value, keys)
    require(
        type(value["schema_version"]) is int and value["schema_version"] == 1, "PACKAGE_VERSION"
    )
    require(type(value["artwork"]) is list and not value["artwork"], "ARTWORK_NOT_SUPPORTED")
    ed = decode_economy(value["economy"])
    titles = _labels(value["titles"], 100)
    period = _text(value["historical_period"], 120)
    cards = tuple(card for deck in ed.decks for card in deck.cards)
    _record(value["cell_labels"], (cell.id for cell in ed.cells))
    _record(value["card_labels"], (card.id for card in cards))
    cells = {cell.id: _labels(value["cell_labels"][cell.id], 80) for cell in ed.cells}
    labels = {
        card.id: _labels(value["card_labels"][card.id], 400, guest=card.personalized)
        for card in cards
    }
    draft = {
        "schema_version": 1,
        "economy": json.loads(canonical(asdict(ed))),
        "titles": titles,
        "historical_period": period,
        "cell_labels": cells,
        "card_labels": labels,
        "artwork": [],
    }
    hashed = {**draft, "content_hash": digest(draft)}
    if "content_hash" in value:
        require(value["content_hash"] == hashed["content_hash"], "PACKAGE_HASH_MISMATCH")
    require(len(canonical(hashed).encode("utf-8")) <= MAX_PACKAGE_BYTES, "PACKAGE_SIZE")
    manifest = {
        "schema_version": 1,
        "edition_id": ed.id,
        "edition_version": ed.version,
        "economic_digest": ed.digest,
        "status": "draft",
        "historical_period": period,
        "default_locale": "ru",
        "titles": titles,
        "cells": [
            {"id": cell.id, "kind": cell.kind, "labels": cells[cell.id]} for cell in ed.cells
        ],
        "cards": [{"id": card.id, "labels": labels[card.id]} for card in cards],
        "artwork": [],
    }
    manifest = {**manifest, "content_hash": digest(manifest)}
    return ed, manifest, hashed


def from_builtin(ed, manifest):
    """Copy trusted built-in metadata into a portable draft; no session or owner data."""
    return validate_package(
        {
            "schema_version": 1,
            "economy": json.loads(canonical(asdict(ed))),
            "titles": manifest["titles"],
            "historical_period": manifest["historical_period"],
            "cell_labels": {row["id"]: row["labels"] for row in manifest["cells"]},
            "card_labels": {row["id"]: row["labels"] for row in manifest["cards"]},
            "artwork": [],
        }
    )[2]


def reviewed(packages, builtin):
    """Fail closed on any collision; retain all registered exact identities."""
    require(type(packages) is list and len(packages) <= MAX_REVIEWED, "REVIEWED_LIMIT")
    ids = {(builtin.id, builtin.version)}
    entries = []
    for package in packages:
        ed, manifest, checked = validate_package(package)
        require("content_hash" in package, "PACKAGE_HASH_REQUIRED")
        key = (ed.id, ed.version)
        require(key not in ids, "EDITION_CONFLICT")
        ids.add(key)
        entries.append((ed, manifest, checked))
    return entries


def frontend_entry(ed, manifest):
    return {
        "city": manifest,
        "currency": ed.currency,
        "initial_cash": ed.initial_cash,
        "salary": ed.salary,
        "jail_fee": ed.jail_fee,
    }
