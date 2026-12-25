"""Six-step signed group acceptance; no real credentials or provider calls."""

import asyncio
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
from uuid import uuid4
from urllib.parse import quote

import httpx
import pytest

from app.platform_storage.domain import Conflict, Disabled, Invalid, ObjectKey
from app.platform_storage.offline_pilot_group import (
    GroupState,
    OfflineAbsenceProof,
    OfflinePilotGroupLedger,
    PilotGroupPlan,
    group_path,
)
from app.platform_storage.pilot_authority_budget import AuthorityEvidence
from app.platform_storage.pilot_budget_plan import FREE_CEILINGS
from app.platform_storage.pilot_preflight import BudgetEvidence
from app.platform_storage.pilot_r2_runner import SyntheticR2Pilot, review_grouped_pilot
from app.platform_storage.pilot_r2_wire import (
    FIXTURE_CONNECTION,
    METHODS,
    PreparedStep,
    exchange_fixture_step,
    prepare_fixture_step,
    target_binding,
)
from app.platform_storage.quota import INTERNAL_CEILINGS, Metric, VerifiedPeriod, Window
from app.platform_storage.quota_admission import AdmissionPolicy
from app.platform_storage.remote_admission import AuthorityPolicy
from test_platform_storage_quota_store import GLOBAL_PATH, SCOPE, fixture

DATA = bytes.fromhex("524946461e000000574542505650384c110000002f014000000750da9a17afff8188e87f0000")
PERIOD = VerifiedPeriod("day-fixture", 0, 50_000)


class Stream(httpx.AsyncByteStream):
    def __init__(self, data):
        self.data = data

    async def __aiter__(self):
        if self.data:
            yield self.data


def plan():
    return PilotGroupPlan(
        uuid4(),
        uuid4(),
        SCOPE,
        ObjectKey(SCOPE.purpose, uuid4(), uuid4(), "display"),
        len(DATA),
        sha256(DATA).hexdigest(),
        target_binding(FIXTURE_CONNECTION),
    )


def evidence_inputs(period=PERIOD, now=100, admission_policy=None):
    rows = tuple(
        BudgetEvidence(m, w, FREE_CEILINGS.get(m, 10_000_000_000), 0, cap, 0)
        for (m, w), cap in INTERNAL_CEILINGS.items()
    )
    policy = AuthorityPolicy(
        admission_policy or AdmissionPolicy(uuid4(), period, 800, 250, 4, 4),
        "dev",
        1,
        100,
        4,
    )
    evidence = AuthorityEvidence(
        0, 0, 0, 0, 0, 0, 1000, 0, now, min(now + 30_000, period.ends_ms), False
    )
    return rows, evidence, policy


def inventory(p):
    return (
        '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
        "<Name>fixture-private</Name><Prefix>gallery%2F</Prefix>"
        "<MaxKeys>1</MaxKeys><KeyCount>1</KeyCount><IsTruncated>false</IsTruncated>"
        f"<EncodingType>url</EncodingType><Contents><Key>{quote(p.key.value, safe='')}</Key>"
        f"<Size>{p.size}</Size><StorageClass>STANDARD</StorageClass></Contents>"
        "</ListBucketResult>"
    ).encode()


def response(p, index, *, corrupt=False):
    headers, body = {}, b""
    status = (200, 200, 200, 200, 204, 404)[index]
    if index in (1, 2):
        headers = {
            "content-length": str(p.size),
            "content-type": "image/webp",
            "x-amz-meta-sha256": p.digest,
            "x-amz-meta-write-id": p.key.attempt_id.hex,
        }
        if index == 2:
            body = bytes(p.size) if corrupt else DATA
    elif index == 3:
        body = inventory(p)
        headers = {"content-type": "application/xml", "content-length": str(len(body))}
    return httpx.Response(status, headers=headers, stream=Stream(body))


def handlers(p, calls, *, fail_at=None, after_send=None):
    def make(index):
        def handler(req):
            calls.append(index)
            assert req.method == METHODS[index]
            assert req.url.host == FIXTURE_CONNECTION.endpoint.removeprefix("https://")
            assert req.headers["authorization"].startswith("AWS4-HMAC-SHA256 Credential=")
            assert req.headers["x-amz-content-sha256"] == sha256(req.content).hexdigest()
            assert req.headers["accept-encoding"] == "identity"
            if index == 0:
                assert req.content == DATA
                assert req.headers["if-none-match"] == "*"
            else:
                assert req.content == b""
            if index == 3:
                assert req.url.params["max-keys"] == "1"
            if after_send is not None:
                after_send(index)
            if index == fail_at and index != 2:
                return httpx.Response(403, stream=Stream(b""))
            return response(p, index, corrupt=index == fail_at)

        return handler

    return tuple(make(i) for i in range(6))


def setup():
    normal, db, admission = fixture()

    def active(period):
        assert period == PERIOD
        if admission.reads <= 0:
            raise Disabled("Fixture admission stopped")

    admission.require_active = active
    return normal, db, admission


def run_pilot(db, admission, p, calls, *, fail_at=None, after_send=None, inputs=None):
    transports = tuple(
        httpx.MockTransport(h) for h in handlers(p, calls, fail_at=fail_at, after_send=after_send)
    )
    pilot = SyntheticR2Pilot(db, admission, FIXTURE_CONNECTION, p, DATA, transports)
    return pilot.run(*(inputs or evidence_inputs()), now_ms=100)


def test_group_review_includes_extra_cost_and_emergency():
    p = plan()
    rows, evidence, policy = evidence_inputs()
    review = review_grouped_pilot(p, rows, evidence, policy, now_ms=100)
    assert review.ordinary_calls > 30
    assert not review.activation_permitted
    assert not review.provider_io_enabled
    limit = policy.call_stop - policy.emergency_calls - review.ordinary_calls
    review_grouped_pilot(p, rows, replace(evidence, ordinary_calls=limit), policy, now_ms=100)
    with pytest.raises(Disabled):
        review_grouped_pilot(
            p, rows, replace(evidence, ordinary_calls=limit + 1), policy, now_ms=100
        )
    for row in rows:
        if (row.metric, row.window) == (Metric.FIRESTORE_READS, Window.DAILY):
            changed = replace(row, already_charged=row.hard_stop - review.ordinary_reads)
            with pytest.raises(Disabled):
                review_grouped_pilot(
                    p,
                    tuple(changed if r == row else r for r in rows),
                    evidence,
                    policy,
                    now_ms=100,
                )


def test_bound_group_cannot_reopen_refresh_or_use_fixture_closure():
    _, db, admission = setup()
    p = plan()
    group = OfflinePilotGroupLedger(db, admission, fixture_proof_key=bytes(32))
    group.reserve(p, fresh_only=True)
    with pytest.raises(Conflict):
        group.reserve(p, fresh_only=True)
    claim = group.claim(p, 0)
    assert group.refresh_claim(p, claim)[1] == PERIOD
    db.now = claim.claimed_until_ms
    with pytest.raises(Disabled):
        group.refresh_claim(p, claim)
    assert group.finish(p, 0, confirmed=True).state == GroupState.QUARANTINED
    with pytest.raises(Invalid):
        group.seal(p, OfflineAbsenceProof(uuid4(), db.now, bytes(32)))


def test_wire_parser_digest_head_and_inventory_without_signer():
    p = plan()
    for index in (1, 2, 3, 5):
        step = PreparedStep(
            index,
            METHODS[index],
            FIXTURE_CONNECTION.endpoint + "/fixture-private/" + p.key.value,
            tuple(httpx.Request(METHODS[index], FIXTURE_CONNECTION.endpoint).headers.raw),
            b"",
            1000,
            p.size if index == 2 else 17408 if index == 3 else 0,
            100_000,
            p.key,
            p.digest,
            p.size,
            FIXTURE_CONNECTION.bucket,
        )
        # The exchange itself does not sign: the separate signer test is mandatory.
        req = httpx.Request(step.method, step.url, headers=step.headers, content=b"")
        step = replace(step, headers=tuple(req.headers.raw))
        obs = asyncio.run(
            exchange_fixture_step(step, httpx.MockTransport(lambda _: response(p, index)), 1)
        )
        assert obs.negative_head == (index == 5)
        if index == 2:
            with pytest.raises(Disabled):
                asyncio.run(
                    exchange_fixture_step(
                        step, httpx.MockTransport(lambda _: response(p, index, corrupt=True)), 1
                    )
                )
        if index == 3:
            wrong = inventory(p).replace(b"fixture-private", b"foreign-bucket")
            with pytest.raises(Disabled):
                asyncio.run(
                    exchange_fixture_step(
                        step,
                        httpx.MockTransport(
                            lambda _: httpx.Response(
                                200,
                                headers={"content-type": "application/xml"},
                                stream=Stream(wrong),
                            )
                        ),
                        1,
                    )
                )
        if index == 5:
            for status in (301, 403, 500):
                with pytest.raises(Disabled):
                    asyncio.run(
                        exchange_fixture_step(
                            step,
                            httpx.MockTransport(
                                lambda _: httpx.Response(status, stream=Stream(b""))
                            ),
                            1,
                        )
                    )


def test_real_signer_and_complete_group_never_refunds():
    _, db, admission = setup()
    p, calls = plan(), []
    result = run_pilot(db, admission, p, calls)
    assert calls == list(range(6))
    assert result.group.state == GroupState.AWAITING_PROOF
    assert result.observations[-1].negative_head
    assert not result.closure_proven and not result.activation_permitted
    used = db.docs[GLOBAL_PATH]["used"]
    assert used["storage_bytes:physical"] == p.size
    assert used["class_a:daily"] == 2
    assert used["class_b:daily"] == 3
    snapshot = deepcopy(db.docs)
    with pytest.raises(Conflict):
        run_pilot(db, admission, p, calls)
    assert db.docs == snapshot
    assert calls == list(range(6))


@pytest.mark.parametrize("step", range(6))
def test_unconfirmed_step_never_advances_or_retries(step):
    _, db, admission = setup()
    p, calls = plan(), []
    with pytest.raises(Disabled):
        run_pilot(db, admission, p, calls, fail_at=step)
    assert calls == list(range(step + 1))
    assert db.docs[group_path(p.group_id)]["state"] == "quarantined"
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size


def test_lost_result_commit_never_sends_next_step():
    _, db, admission = setup()
    p, calls = plan(), []

    def lose(_):
        db.fail = "after_commit"

    with pytest.raises(Disabled):
        run_pilot(db, admission, p, calls, after_send=lose)
    db.fail = None
    assert calls == [0]
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size
    with pytest.raises(Conflict):
        run_pilot(db, admission, p, calls)
    assert calls == [0]


def test_stop_during_exchange_blocks_following_requests():
    normal, db, admission = setup()
    p, calls = plan(), []
    with pytest.raises(Disabled):
        run_pilot(db, admission, p, calls, after_send=lambda _: normal.stop())
    assert calls == [0]
    assert db.docs[GLOBAL_PATH]["used"]["storage_bytes:physical"] == p.size


def test_foreign_target_or_transport_denied_without_signing():
    _, db, admission = setup()
    p = plan()
    with pytest.raises(Disabled):
        prepare_fixture_step(replace(FIXTURE_CONNECTION, bucket="different"), p, DATA, 0)
    with pytest.raises(Disabled):
        SyntheticR2Pilot(
            db,
            admission,
            FIXTURE_CONNECTION,
            p,
            DATA,
            tuple(httpx.AsyncHTTPTransport() for _ in range(6)),
        )


def test_signed_complete_sequence_over_literal_loopback_tls():
    from test_platform_storage_loopback_wire import LoopbackWireTests

    fixture_server = LoopbackWireTests()
    fixture_server.setUp()
    try:
        _, db, admission = setup()
        p, calls = plan(), []
        transports = tuple(fixture_server.factory(h) for h in handlers(p, calls))
        pilot = SyntheticR2Pilot(db, admission, FIXTURE_CONNECTION, p, DATA, transports)
        result = pilot.run(*evidence_inputs(), now_ms=100)
        assert len(fixture_server.connections) == 6
        assert calls == list(range(6))
        assert result.group.state == GroupState.AWAITING_PROOF
    finally:
        fixture_server.doCleanups()


def test_signed_headers_and_canonical_request_independently_verified():
    from hmac import compare_digest, digest

    p = plan()
    for index in range(6):
        step = prepare_fixture_step(FIXTURE_CONNECTION, p, DATA, index)
        request = httpx.Request(step.method, step.url, headers=step.headers, content=step.body)
        auth = request.headers["authorization"].removeprefix("AWS4-HMAC-SHA256 ")
        credential, signed, signature = (part.split("=", 1)[1] for part in auth.split(", "))
        access, date, region, service, terminator = credential.split("/")
        assert (access, region, service, terminator) == (
            FIXTURE_CONNECTION.access_key_id,
            "auto",
            "s3",
            "aws4_request",
        )
        names = signed.split(";")
        assert names == sorted(set(names))
        assert {"host", "x-amz-date", "x-amz-content-sha256", "content-length"} <= set(names)
        if index == 0:
            assert {"if-none-match", "x-amz-meta-sha256", "x-amz-meta-write-id"} <= set(names)
        query = "&".join(sorted(request.url.query.decode("ascii").split("&")))
        canonical = "\n".join(
            (
                request.method,
                request.url.path,
                query,
                "".join(f"{name}:{' '.join(request.headers[name].split())}\n" for name in names),
                signed,
                sha256(step.body).hexdigest(),
            )
        )
        scope = "/".join((date, region, service, terminator))
        message = "\n".join(
            (
                "AWS4-HMAC-SHA256",
                request.headers["x-amz-date"],
                scope,
                sha256(canonical.encode()).hexdigest(),
            )
        )
        key = ("AWS4" + FIXTURE_CONNECTION.secret_access_key).encode()
        for part in (date, region, service, terminator):
            key = digest(key, part.encode(), "sha256")
        assert compare_digest(digest(key, message.encode(), "sha256").hex(), signature)


def test_group_budget_denial_sends_nothing_and_does_not_reserve():
    _, db, admission = setup()
    p, calls = plan(), []
    rows, evidence, policy = evidence_inputs()
    snapshot = deepcopy(db.docs)
    with pytest.raises(Disabled):
        run_pilot(db, admission, p, calls, inputs=(rows, replace(evidence, stopped=True), policy))
    assert not calls
    assert db.docs == snapshot
