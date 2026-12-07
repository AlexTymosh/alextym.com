"""Actual v1 snapshot and page round trips, independent of host I/O."""

from dataclasses import replace
from hashlib import sha256
import json

import pytest
from oligarch_fixtures import country, zaporizhzhia
from test_oligarch_market import accept, propose
from test_oligarch_turns import POLICY, SEATS, active

from sameplace.games.oligarch.domain import clocks, economy
from sameplace.games.oligarch.domain.audit import reconcile
from sameplace.games.oligarch.domain.money import RuleError
from sameplace.games.oligarch_activity import codec


@pytest.mark.parametrize("factory", [zaporizhzhia, country])
@pytest.mark.parametrize("count", range(2, 7))
def test_snapshot_roundtrip(factory, count):
    ed = factory()
    seats = tuple(f"seat_{i}" for i in range(count))
    timed = clocks.create(ed, seats, POLICY, "codec", now_ms=0, express_ms=1800000)
    payload = codec.pack(ed, timed, started=False)
    saved = json.loads(codec.canonical(payload))
    assert codec.unpack(codec.EditionCatalog([ed]), saved) == (ed, timed, False)
    assert codec.pack(ed, timed, started=False) == payload


def test_wire_golden():
    ed = zaporizhzhia()
    timed = clocks.create(ed, SEATS, POLICY, "codec", now_ms=0)
    payload = codec.pack(ed, timed, started=False)
    assert (
        sha256(payload["data"].encode()).hexdigest()
        == "bae7eefce0a8775e36feb135c9f291a3313825af8c947e502cbbd3d1cd5fbad3"
    )


@pytest.mark.parametrize(
    "mutation",
    [
        "edition",
        "extra",
        "started",
        "data_type",
        "arity",
        "int_bool",
        "truncated",
        "float",
        "whitespace",
        "oversized",
    ],
)
def test_corrupt_snapshot_rejected(mutation):
    ed = zaporizhzhia()
    timed = clocks.create(ed, SEATS, POLICY, "codec", now_ms=0)
    payload = codec.pack(ed, timed, started=False)
    data = json.loads(payload["data"])
    if mutation == "edition":
        payload["edition"] = "0" * 64
    elif mutation == "extra":
        payload["new"] = True
    elif mutation == "started":
        payload["started"] = 1
    elif mutation == "data_type":
        payload["data"] = data
    elif mutation == "arity":
        payload["data"] = codec.canonical(data + [None])
    elif mutation == "int_bool":
        data[1] = False
        payload["data"] = codec.canonical(data)
    elif mutation == "truncated":
        payload["data"] = payload["data"][:-1]
    elif mutation == "float":
        data[1] = 0.0
        payload["data"] = codec.canonical(data)
    elif mutation == "whitespace":
        payload["data"] += " "
    else:
        payload["data"] = "x" * (codec.MAX_STATE_BYTES + 1)
    with pytest.raises((RuleError, ValueError)):
        codec.unpack(codec.EditionCatalog([ed]), payload)


def test_catalog_version_and_digest_are_pinned():
    ed = zaporizhzhia()
    updated = replace(ed, version=2, salary=300)
    catalog = codec.EditionCatalog([ed, updated])
    assert catalog.lookup(ed.id, ed.version, ed.digest) == ed
    with pytest.raises(RuleError, match="EDITION_UNAVAILABLE"):
        catalog.lookup(ed.id, 2, ed.digest)
    with pytest.raises(RuleError, match="EDITION_CONFLICT"):
        codec.EditionCatalog([ed, replace(ed, salary=300)])
    timed = clocks.create(ed, SEATS, POLICY, "codec", now_ms=0)
    payload = codec.pack(ed, timed, started=False)
    with pytest.raises(RuleError, match="ACTIVITY_VERSION_UNAVAILABLE"):
        codec.unpack(catalog, payload, 2)
    with pytest.raises(RuleError, match="EDITION_UNAVAILABLE"):
        codec.unpack(codec.EditionCatalog([updated]), payload)


def test_counter_and_private_offer_roundtrip():
    ed = zaporizhzhia()
    game = propose(ed, active(ed)).state
    timed = clocks.attach(ed, game, now_ms=1000, express_ms=1800000)
    timed = clocks.apply(ed, timed, "bob", "counter_start", {}, seed="test", now_ms=1010).state
    timed = clocks.pause(ed, timed, now_ms=2000)
    payload = codec.pack(ed, timed, started=True)
    assert codec.unpack(codec.EditionCatalog([ed]), payload)[1] == timed
    resumed = clocks.resume(ed, timed, now_ms=100000)
    assert clocks.remaining_ms(resumed, 100000) == 179010


def test_archived_pages_reconcile_after_wire_roundtrip():
    ed = zaporizhzhia()
    state = active(ed)
    pages = []
    for i in range(130):
        a, b = ("alice", "bob") if i % 2 == 0 else ("bob", "alice")
        result = accept(ed, propose(ed, state, a, b).state, b)
        state = result.state
        pages.extend(result.pages)
    timed = clocks.attach(ed, state, now_ms=1000)
    payload = codec.pack(ed, timed, started=True)
    restored = codec.unpack(codec.EditionCatalog([ed]), payload)[1]
    reconstructed = []
    for page in pages:
        encoded = codec.encode_page(page)
        wire = json.loads(codec.canonical(encoded))
        reconstructed.append(
            economy.Page(wire["offset"], tuple(codec.decode_entry(row) for row in wire["rows"]))
        )
        assert codec.size({"rows": wire["rows"]}) <= codec.MAX_PAGE_BYTES
    assert restored == timed
    assert reconcile(ed, restored.game.economy, reconstructed)
    assert restored.game.economy.count == 130
    invalid = codec.encode_entry(pages[0].rows[0])
    invalid["id"] += 1
    with pytest.raises(RuleError, match="INVALID_ARCHIVE"):
        codec.decode_entry(invalid)
