"""Strict compact v1 snapshots. Dataclass field order is a versioned wire contract."""

import json
from dataclasses import fields, is_dataclass
from functools import lru_cache
from types import UnionType
from typing import get_args, get_origin, get_type_hints

from ..oligarch.domain import clocks, economy, edition
from ..oligarch.domain.money import MAX_SAFE, require

VERSION = 1
MAX_STATE_BYTES = 256 * 1024
MAX_PAGE_BYTES = 192 * 1024


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    )


def size(value):
    return len(canonical(value).encode("utf-8"))


@lru_cache(maxsize=64)
def _layout(cls):
    hints = get_type_hints(cls)
    return tuple((field.name, hints[field.name]) for field in fields(cls))


def _scalar(value):
    require(type(value) in (str, int, bool, type(None)), "INVALID_SNAPSHOT")
    if type(value) is int:
        require(-MAX_SAFE <= value <= MAX_SAFE, "INVALID_SNAPSHOT")
    return value


def _wire(value):
    if is_dataclass(value):
        return [_wire(getattr(value, name)) for name, _ in _layout(type(value))]
    if type(value) is tuple:
        return [_wire(item) for item in value]
    return _scalar(value)


def _read(value, cls):
    if get_origin(cls) is UnionType:
        args = get_args(cls)
        require(len(args) == 2 and type(None) in args, "INVALID_SNAPSHOT")
        if value is None:
            return None
        return _read(value, next(t for t in args if t is not type(None)))
    if is_dataclass(cls):
        layout = _layout(cls)
        require(type(value) is list and len(value) == len(layout), "INVALID_SNAPSHOT")
        return cls(*(_read(item, hint) for item, (_, hint) in zip(value, layout, strict=True)))
    if cls is tuple or get_origin(cls) is tuple:
        require(type(value) is list and len(value) <= 256, "INVALID_SNAPSHOT")
        args = get_args(cls)
        if not args:
            return tuple(_scalar(item) for item in value)
        if len(args) == 2 and args[1] is Ellipsis:
            return tuple(_read(item, args[0]) for item in value)
        require(len(value) == len(args), "INVALID_SNAPSHOT")
        return tuple(_read(item, hint) for item, hint in zip(value, args, strict=True))
    require(cls in (str, int, bool, type(None)) and type(value) is cls, "INVALID_SNAPSHOT")
    return _scalar(value)


def _read_text(raw, cls, limit):
    require(type(raw) is str and len(raw.encode("utf-8")) <= limit, "INVALID_SNAPSHOT")
    result = _read(json.loads(raw), cls)
    require(canonical(_wire(result)) == raw, "INVALID_SNAPSHOT")
    return result


class EditionCatalog:
    """Fixed injected editions, not a user-controlled loader or database lookup."""

    def __init__(self, editions):
        entries = tuple(edition.validate(item) for item in editions)
        require(bool(entries), "EDITION_UNAVAILABLE")
        require(
            len({(item.id, item.version) for item in entries}) == len(entries), "EDITION_CONFLICT"
        )
        self._entries = entries

    def resolve(self, digest):
        require(type(digest) is str, "EDITION_UNAVAILABLE")
        for item in self._entries:
            if item.digest == digest:
                return item
        require(False, "EDITION_UNAVAILABLE")

    def lookup(self, edition_id, version, digest):
        item = self.resolve(digest)
        require(
            item.id == edition_id and type(version) is int and item.version == version,
            "EDITION_UNAVAILABLE",
        )
        return item


def _validate(ed, timed, started):
    require(type(started) is bool, "INVALID_SNAPSHOT")
    clocks.validate(ed, timed)
    require(
        started
        or (
            timed.game.phase == "initial_order"
            and timed.game.random_index == 0
            and timed.anchor_ms == 0
            and timed.elapsed_ms == 0
            and not timed.paused
        ),
        "INVALID_SNAPSHOT",
    )


def pack(ed, timed, *, started):
    _validate(ed, timed, started)
    value = {"edition": ed.digest, "started": started, "data": canonical(_wire(timed))}
    require(size(value) <= MAX_STATE_BYTES, "ACTIVITY_STATE_LIMIT")
    return value


def unpack(catalog, value, version=VERSION):
    require(type(version) is int and version == VERSION, "ACTIVITY_VERSION_UNAVAILABLE")
    require(
        type(value) is dict and set(value) == {"edition", "started", "data"}, "INVALID_SNAPSHOT"
    )
    require(type(value["started"]) is bool and type(value["data"]) is str, "INVALID_SNAPSHOT")
    require(len(value["data"].encode("utf-8")) <= MAX_STATE_BYTES, "ACTIVITY_STATE_LIMIT")
    require(size(value) <= MAX_STATE_BYTES, "ACTIVITY_STATE_LIMIT")
    ed = catalog.resolve(value["edition"])
    timed = _read_text(value["data"], clocks.TimedGame, MAX_STATE_BYTES)
    _validate(ed, timed, value["started"])
    return ed, timed, value["started"]


def encode_entry(row):
    require(isinstance(row, economy.Entry), "INVALID_ARCHIVE")
    return {"id": row.id, "entry_json": canonical(_wire(row))}


def decode_entry(value):
    require(type(value) is dict and set(value) == {"id", "entry_json"}, "INVALID_ARCHIVE")
    row = _read_text(value["entry_json"], economy.Entry, MAX_PAGE_BYTES)
    require(type(value["id"]) is int and row.id == value["id"] and row.id > 0, "INVALID_ARCHIVE")
    return row


def encode_page(page):
    require(isinstance(page, economy.Page), "INVALID_ARCHIVE")
    require(
        len(page.rows) == economy.PAGE_SIZE
        and page.offset >= 0
        and page.offset % economy.PAGE_SIZE == 0,
        "INVALID_ARCHIVE",
    )
    require(
        all(row.id == page.offset + i + 1 for i, row in enumerate(page.rows)), "INVALID_ARCHIVE"
    )
    result = {"offset": page.offset, "rows": [encode_entry(row) for row in page.rows]}
    require(size({"rows": result["rows"]}) <= MAX_PAGE_BYTES, "ACTIVITY_STATE_LIMIT")
    return result
