import asyncio
import ssl
from dataclasses import replace
from hashlib import sha256
from unittest.mock import patch

import httpx
import pytest

from app.platform_storage.domain import Disabled
from app.platform_storage.pilot_live_preflight import EvidenceState
from app.platform_storage.pilot_live_r2 import (
    DEV_DATA,
    DevR2Candidate,
    DevR2WirePolicy,
    prepare_dev_candidate,
)
from app.platform_storage.pilot_r2_wire import (
    FIXTURE_CONNECTION,
    METHODS,
    prepare_fixture_step,
    require_transport,
)
from test_platform_storage_live_preflight import CONNECTION, inputs


def test_dev_target_cannot_enter_fixture_or_unreviewed_signer():
    snap, p, rows, authority, policy = inputs()
    with pytest.raises(Disabled):
        prepare_fixture_step(CONNECTION, p, DEV_DATA, 0)
    for connection in (
        FIXTURE_CONNECTION,
        replace(CONNECTION, account_id="d" * 32),
        replace(CONNECTION, bucket="production"),
        replace(CONNECTION, access_key_id="d" * 32),
        replace(CONNECTION, jurisdiction="default"),
    ):
        with pytest.raises(Disabled):
            prepare_dev_candidate(connection, snap, p, rows, authority, policy, now_ms=100)
    with patch(
        "app.platform_storage.pilot_live_r2._prepare_signed_step",
        side_effect=AssertionError("must not sign"),
    ):
        blocked = replace(
            snap, checks=(replace(snap.checks[0], state=EvidenceState.UNKNOWN), *snap.checks[1:])
        )
        with pytest.raises(Disabled):
            prepare_dev_candidate(CONNECTION, blocked, p, rows, authority, policy, now_ms=100)
        changed = replace(p, digest=sha256(b"x" * len(DEV_DATA)).hexdigest())
        with pytest.raises(Disabled):
            prepare_dev_candidate(
                CONNECTION,
                replace(snap, plan_binding=changed.binding),
                changed,
                rows,
                authority,
                policy,
                now_ms=100,
            )


def test_tls_policy_and_dispatch_remain_fail_closed():
    policy = DevR2WirePolicy(CONNECTION.endpoint, CONNECTION.bucket)
    options = policy.transport_options
    context = options["verify"]
    assert context.minimum_version == ssl.TLSVersion.TLSv1_2
    assert context.check_hostname
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.cert_store_stats()["x509_ca"] > 0
    assert context.keylog_filename is None
    assert options["retries"] == 0
    assert not options["trust_env"]
    assert options["http1"] and not options["http2"]
    assert options["limits"].max_connections == 1
    assert options["limits"].max_keepalive_connections == 0
    assert not policy.client_options["trust_env"]
    assert not policy.client_options["follow_redirects"]
    candidate = DevR2Candidate(policy, ())
    with pytest.raises(Disabled):
        asyncio.run(candidate.send())
    assert not candidate.provider_io_enabled
    assert not candidate.activation_permitted
    with pytest.raises(Disabled):
        require_transport(object())


def test_expired_or_missing_credential_is_denied_before_signing():
    snap, p, rows, authority, policy = inputs()
    window = snap.credential_window
    assert window is not None
    with patch(
        "app.platform_storage.pilot_live_r2._prepare_signed_step",
        side_effect=AssertionError("must not sign"),
    ):
        for changed, status in (
            (None, "missing"),
            (replace(window, expires_at_ms=100), "expired"),
        ):
            with pytest.raises(Disabled, match=f"credential window: {status}"):
                prepare_dev_candidate(
                    CONNECTION,
                    replace(snap, credential_window=changed),
                    p,
                    rows,
                    authority,
                    policy,
                    now_ms=100,
                )


def test_actual_endpoint_signed_candidate_is_offline_only():
    snap, p, rows, authority, policy = inputs()
    with (
        patch("httpx.AsyncClient", side_effect=AssertionError("no client")),
        patch("httpx.AsyncHTTPTransport", side_effect=AssertionError("no transport")),
    ):
        candidate = prepare_dev_candidate(CONNECTION, snap, p, rows, authority, policy, now_ms=100)
    assert tuple(s.method for s in candidate.steps) == METHODS
    assert CONNECTION.endpoint.endswith(".eu.r2.cloudflarestorage.com")
    for i, step in enumerate(candidate.steps):
        request = httpx.Request(step.method, step.url, headers=step.headers, content=step.body)
        assert request.url.scheme == "https"
        assert request.url.host == CONNECTION.endpoint.removeprefix("https://")
        assert request.url.path == (
            "/" + CONNECTION.bucket if i == 3 else "/" + CONNECTION.bucket + "/" + p.key.value
        )
        assert request.headers["authorization"].startswith(
            "AWS4-HMAC-SHA256 Credential=" + CONNECTION.access_key_id + "/"
        )
        assert request.headers["x-amz-content-sha256"] == sha256(step.body).hexdigest()
        assert step.body == (DEV_DATA if i == 0 else b"")
        assert step.request_bytes + step.response_bound < step.transfer_bound
        if i == 0:
            assert request.headers["if-none-match"] == "*"
            assert request.headers["x-amz-storage-class"] == "STANDARD"
        if i == 3:
            assert request.url.params["max-keys"] == "1"
    assert CONNECTION.secret_access_key not in repr(candidate)
    with pytest.raises(Disabled):
        asyncio.run(candidate.send(candidate.steps[0]))
