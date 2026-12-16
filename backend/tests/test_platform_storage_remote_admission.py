"""Strict offline protocol tests. No HTTP, cloud account or real credentials."""

from dataclasses import replace
from hashlib import sha256
from uuid import UUID

import pytest

from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.quota import VerifiedPeriod
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.quota_store import RESERVE_COST, STOP_COST, TransactionCost
from app.platform_storage.remote_admission import (
    AuthorityPolicy,
    RemoteTransactionAdmission,
    sign_message,
    verify_message,
)

KEY = bytes.fromhex("ab" * 32)


def policy():
    return AuthorityPolicy(
        AdmissionPolicy(
            UUID("12345678-1234-4234-9234-123456789abc"),
            VerifiedPeriod("day-fixture", 1000, 20_000),
            1000,
            250,
            2,
            2,
        ),
        "dev",
        1,
    )


def fixture():
    p = policy()
    clock = [2000, 100]
    messages = []

    def reply(message):
        messages.append(message)
        r = verify_message(KEY, message)
        return sign_message(
            KEY, [*r[:4], "response", sha256(message).hexdigest(), "allow", 2000, 7000]
        )

    def client(exchange=reply, selected=p):
        return RemoteTransactionAdmission(
            selected, KEY, exchange, clock_ms=lambda: clock[0], monotonic_ms=lambda: clock[1]
        )

    return p, clock, messages, reply, client


def test_existing_admission_port_and_unique_requests():
    _, _, messages, _, client = fixture()
    a = client()
    a.consume(RESERVE_COST)
    a.require_active()
    a.consume(STOP_COST)
    values = [verify_message(KEY, m) for m in messages]
    assert len({v[3] for v in values}) == 3
    assert values[0][5:9] == ["consume", 6, 5, False]
    assert values[1][5:9] == ["active", 0, 0, False]
    assert values[2][5:9] == ["consume", 1, 1, True]


def test_no_retry_after_lost_reply():
    _, _, messages, reply, client = fixture()

    def lost(message):
        reply(message)
        raise TimeoutError("synthetic lost response")

    with pytest.raises(Disabled):
        client(lost).consume(RESERVE_COST)
    assert len(messages) == 1
    client().consume(RESERVE_COST)
    assert len(messages) == 2 and messages[0] != messages[1]


@pytest.mark.parametrize("field", range(9))
def test_wrong_signed_reply_fields_denied(field):
    _, _, _, reply, client = fixture()

    def altered(message):
        value = verify_message(KEY, reply(message))
        value[field] = "invalid"
        return sign_message(KEY, value)

    with pytest.raises(Disabled):
        client(altered).consume(RESERVE_COST)


def test_replayed_reply_cannot_authorize_new_request():
    _, _, _, reply, client = fixture()
    cached = []

    def exchange(message):
        if not cached:
            cached.append(reply(message))
        return cached[0]

    a = client(exchange)
    a.consume(RESERVE_COST)
    with pytest.raises(Disabled):
        a.consume(RESERVE_COST)


@pytest.mark.parametrize(
    "kind", ["wall_expiry", "monotonic_expiry", "monotonic_reverse", "wall_reverse"]
)
def test_clock_and_reply_expiry(kind):
    _, clock, _, reply, client = fixture()

    def late(message):
        value = reply(message)
        if kind == "wall_expiry":
            clock[0] = 7000
        elif kind == "monotonic_expiry":
            clock[1] += 5000
        elif kind == "monotonic_reverse":
            clock[1] -= 1
        else:
            clock[0] -= 1
        return value

    with pytest.raises(Disabled):
        client(late).consume(RESERVE_COST)


@pytest.mark.parametrize("value", [b"", b"x" * 1025, b"[]\n" + b"0" * 64, "text"])
def test_malformed_or_oversize_reply(value):
    _, _, _, _, client = fixture()
    with pytest.raises(Disabled):
        client(lambda _: value).consume(RESERVE_COST)


def test_invalid_cost_period_and_policy_before_exchange():
    p, _, messages, _, client = fixture()
    for cost in (
        TransactionCost(7, 1),
        TransactionCost(1, 6),
        TransactionCost(2, 1, True),
        TransactionCost(True, 1),
    ):
        with pytest.raises(Invalid):
            client().consume(cost)
    with pytest.raises(Disabled):
        client().require_active(VerifiedPeriod("other", 1000, 20_000))
    with pytest.raises(Invalid):
        replace(p, admission=replace(p.admission, internal_reads=1001))
    with pytest.raises(Invalid):
        replace(p, internal_calls=2001)
    assert not messages


def test_fork_fence(monkeypatch):
    _, _, messages, _, client = fixture()
    a = client()
    monkeypatch.setattr("app.platform_storage.remote_admission.os.getpid", lambda: a._pid + 1)
    with pytest.raises(Disabled):
        a.consume(RESERVE_COST)
    assert not messages


def test_cross_language_golden_vector():
    p = policy()
    value = [
        "pfs-admission-v1",
        p.admission.authority_id.hex,
        p.fingerprint,
        "aaaaaaaaaaaa4aaa8aaaaaaaaaaaaaaa",
        "request",
        "consume",
        6,
        5,
        False,
        2000,
    ]
    # This synthetic vector is also verified independently by the Node tests.
    assert p.fingerprint == "a74718d3e169c2a16edc57343a75dcd1ca3180bc3ddf01c049163c144dff7af3"
    assert (
        sign_message(KEY, value).split(b"\n")[1].decode()
        == "0faf675c016f849b60d3206ea1eb70e95a80486483fc7b8cd1411f218064057a"
    )


def test_failed_emergency_stop_latches_local_client():
    _, _, messages, reply, client = fixture()

    def unavailable(message):
        reply(message)
        raise TimeoutError("synthetic stop failure")

    a = client(unavailable)
    with pytest.raises(Disabled):
        a.consume(STOP_COST)
    with pytest.raises(Disabled):
        a.consume(RESERVE_COST)
    with pytest.raises(Disabled):
        a.require_active()
    assert len(messages) == 1
