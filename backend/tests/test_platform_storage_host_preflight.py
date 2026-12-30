import json
import time
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.platform_storage.activation_operator import template
from app.platform_storage.activation_review import SMOKE_CEILINGS, compile_smoke_review
from app.platform_storage.domain import Disabled
from app.platform_storage.host_operator import HostOperator, handoff_config
from app.platform_storage.managed_client import ManagedClient, account_hash
from app.platform_storage.managed_gateway import build_managed_router
from app.platform_storage.prepared_smoke import PreparedSmoke, host_binding

SITE = "https://example.org"
ORIGIN = "https://storage.example.org"
COMMIT = "a" * 40
ACCOUNT = "a1" * 16
OWNER = account_hash("owner")
EPOCH = uuid4().hex
ENV = dict(
    PFS_PREPARE_OWNER_SMOKE="true",
    PLATFORM_STORAGE_MANAGED_ENABLED="false",
    RENDER_GIT_COMMIT=COMMIT,
    PORTFOLIO_LAB_OWNER_UID="owner",
    PORTFOLIO_LAB_ENABLED="true",
    PFS_SITE_ORIGIN=SITE,
    PFS_MANAGED_WORKER_ORIGIN=ORIGIN,
    PFS_MANAGED_KEY="12" * 32,
    PFS_MANAGED_ACTORS=OWNER,
    PFS_MANAGED_EPOCH=EPOCH,
    PFS_ACCESS_CLIENT_ID="example.access",
    PFS_ACCESS_CLIENT_SECRET="secret" * 5,
)


def prepared():
    stage = PreparedSmoke(ENV)
    app = FastAPI()
    app.include_router(
        build_managed_router(
            ManagedClient(stage.config), lambda _: "owner", smoke=True, prepared=stage
        )
    )
    return stage, TestClient(app)


def operator(stage, client, commit=COMMIT, actor=OWNER):
    def dispatch(request):
        assert request.url == SITE + "/settings/storage/operation?op=host-check"
        assert not request.content and "authorization" not in request.headers
        assert ENV["PFS_ACCESS_CLIENT_SECRET"] not in str(request.headers)
        command = request.headers["x-pfs-command"]
        binding = host_binding(commit, actor, SITE, ORIGIN, command.split(".")[2])
        response = client.post(
            "/api/platform/files/v1/host-check",
            headers={
                "x-pfs-binding": binding,
                "x-pfs-command": command,
                "x-pfs-proof": request.headers["x-pfs-proof"],
            },
        )
        return httpx.Response(
            response.status_code,
            headers={"content-type": "application/json"},
            stream=httpx.ByteStream(response.content),
        )

    return HostOperator(stage.config, COMMIT, SITE, transport=httpx.MockTransport(dispatch))


def review():
    now = int(time.time() * 1000)
    evidence = template(ACCOUNT, recovery=True)
    evidence.update(actors=[OWNER], epoch=EPOCH, observed_ms=now, expires_ms=now + 1_800_000)
    evidence["gates"] = dict.fromkeys(evidence["gates"], True)
    evidence["rows"] = {
        k: dict(allowance=v, displayed_used=0, period_end_ms=now + 3_600_000)
        for k, v in SMOKE_CEILINGS.items()
    }
    fresh = compile_smoke_review(evidence, now_ms=now)
    return {**fresh, "observed_ms": now - 2_000_000, "expires_ms": now - 200_000}, evidence


def test_host_mismatch_and_dormant_routes_never_spend_a_ticket():
    stage, client = prepared()
    with patch.object(ManagedClient, "request") as send:
        operator(stage, client).check()
        for bad in (
            operator(stage, client, actor="b" * 64),
            operator(stage, client, commit="c" * 40),
        ):
            with pytest.raises(Disabled):
                bad.check()
        bad = operator(stage, client)
        bad.host = replace(stage.config, access_secret="wrong" * 5)
        with pytest.raises(Disabled):
            bad.check()
        assert client.post("/api/platform/files/v1/host-check").status_code == 404
        assert client.post("/api/platform/files/v1/owner-ready").status_code == 404
        assert (
            client.get(
                "/api/platform/files/v1/admin/usage",
                headers={"Authorization": "FirebaseSession opaque"},
            ).status_code
            != 200
        )
        send.assert_not_called()


@pytest.mark.parametrize(
    "field,value",
    [
        ("PFS_PREPARE_OWNER_SMOKE", "false"),
        ("PLATFORM_STORAGE_MANAGED_ENABLED", "true"),
        ("PFS_MANAGED_RELEASE_APPROVAL", "ACCOUNT_PILOT_V3_VERIFIED_BOUNDS"),
        ("PFS_MANAGED_EXPIRES_MS", "123"),
        ("PORTFOLIO_LAB_OWNER_UID", "other"),
        ("STORAGE_ALLOW_PAID_USAGE", "true"),
        ("RENDER_GIT_COMMIT", "other"),
    ],
)
def test_staged_settings_require_exclusive_dormant_release(field, value):
    with pytest.raises(Disabled):
        PreparedSmoke({**ENV, field: value})


def test_preflight_is_required_before_evidence_and_handoff(tmp_path):
    stage, client = prepared()
    op = operator(stage, client)
    with pytest.raises(Disabled):
        op.plan(*review())
    op.check()
    previous, evidence = review()
    with pytest.raises(Disabled):
        op.plan({**previous, "epoch": uuid4().hex}, evidence)
    with pytest.raises(Disabled):
        op.plan(previous, {**evidence, "gates": {}})
    p = op.plan(previous, evidence)
    receipt = {key: p[key] for key in ("v", "epoch", "actors", "account_scope")}
    receipt.update(result="initialized", origin=ORIGIN, access_aud="b1" * 32)
    deployment = handoff_config(ACCOUNT, ORIGIN, p, receipt, site=SITE, audience="b1" * 32)
    assert deployment["vars"]["PFS_MANAGED_MODE"] == "handoff"
    assert "r2_buckets" not in deployment

    marker = tmp_path / "attempt.json"

    def dispatch(request):
        assert marker.exists()
        assert json.loads(request.content) == {
            "action": "handoff",
            "epoch": EPOCH,
            "review": previous["observed_ms"],
            "expiry": previous["expires_ms"],
        }
        body = json.dumps({"handed_off": True, "expires_ms": p["expires_ms"]}).encode()
        return httpx.Response(
            200, headers={"content-type": "application/json"}, stream=httpx.ByteStream(body)
        )

    op.handoff(previous, evidence, "ac" * 32, marker, transport=httpx.MockTransport(dispatch))
    with pytest.raises(Disabled):
        stage.active()
    op.open()
    receipt = client.post("/api/platform/files/v1/owner-ready").json()
    assert receipt["expires_ms"] == p["expires_ms"]
    assert len(receipt["grant"]) == 64
    assert client.post("/api/platform/files/v1/owner-ready").status_code == 404
    with patch.object(ManagedClient, "admit") as admit:
        client.get(
            "/api/platform/files/v1/admin/usage",
            headers={"Authorization": "FirebaseSession opaque"},
        )
        admit.assert_not_called()
    with pytest.raises(Disabled):
        op.open()
    with pytest.raises(Disabled):
        PreparedSmoke(ENV).active()
    with patch("time.monotonic", return_value=stage.deadline):
        with pytest.raises(Disabled):
            stage.active()


def test_unknown_handoff_cannot_open_or_repeat(tmp_path):
    stage, client = prepared()
    op = operator(stage, client)
    op.check()
    previous, evidence = review()
    marker = tmp_path / "once.json"
    calls = []

    def lost(request):
        calls.append(1)
        raise httpx.ReadTimeout("lost response")

    for error in (Disabled, FileExistsError):
        with pytest.raises(error):
            op.handoff(previous, evidence, "ab" * 32, marker, transport=httpx.MockTransport(lost))
    assert calls == [1]
    with pytest.raises(Disabled):
        op.open()
    with pytest.raises(Disabled):
        stage.active()


@pytest.mark.parametrize("interrupted", [True, False])
def test_deploy_always_shuts_down_and_never_asks_for_host_edits(tmp_path, monkeypatch, interrupted):
    from datetime import datetime, timezone
    from pathlib import Path
    from types import SimpleNamespace
    from unittest.mock import Mock

    from scripts import storage_host_window as runner

    stage, client = prepared()
    op = operator(stage, client)
    op.check()
    prior, evidence = review()
    plan = op.plan(prior, evidence)
    receipt = {key: plan[key] for key in ("v", "epoch", "actors", "account_scope")}
    receipt.update(result="initialized", origin=ORIGIN, access_aud="b1" * 32)
    op.open = Mock()
    op.handoff = Mock(side_effect=Disabled("rejected") if interrupted else None)
    deployments = []
    keys = set()
    zone = "cb" * 16
    mode = "off"
    domain = []

    def run(args, **kwargs):
        nonlocal mode
        assert "PFS_MANAGED_KEY" not in kwargs["env"]
        if args[2] == "deploy":
            mode = Path(args[-1]).stem
            deployments.append(mode)
            if mode == "handoff":
                domain.append(
                    dict(
                        service=runner.WORKER,
                        hostname="storage.example.org",
                        zone_id=zone,
                        id="only",
                        enabled=True,
                        previews_enabled=False,
                    )
                )
        elif args[3] == "put":
            keys.add(args[4])
        else:
            keys.remove(args[4])
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    def control(_, method, url, **kwargs):
        if url.endswith("/verify"):
            expiry = datetime.fromtimestamp(time.time() + 7200, timezone.utc)
            response = {"status": "active", "expires_on": expiry.isoformat()}
        elif url.endswith("/zones"):
            response = [{"status": "active", "id": zone, "account": {"id": ACCOUNT}}]
        elif url.endswith("/settings"):
            data = (
                json.loads(next(tmp_path.glob("host-*/" + mode + ".json")).read_text())
                if deployments
                else {
                    "vars": {"PFS_MANAGED_MODE": "off", "PFS_MANAGED_HOST": "storage.example.org"}
                }
            )
            bindings = [dict(type="plain_text", name=k, text=v) for k, v in data["vars"].items()]
            bindings.extend(dict(type="secret_text", name=k) for k in keys)
            bindings.append(
                dict(
                    type="durable_object_namespace",
                    name="PFS_MANAGED_DO",
                    class_name="ManagedStorageObject",
                )
            )
            if mode == "serve":
                bindings.append(
                    dict(
                        type="r2_bucket",
                        name="PFS_MEDIA",
                        bucket_name="platform-storage-dev-pilot",
                        jurisdiction="eu",
                    )
                )
            response = {"bindings": bindings}
        elif url.endswith("/subdomain"):
            response = {"enabled": False, "previews_enabled": False}
        elif url.endswith("/domains"):
            response = domain
        elif url.endswith("/domains/only") and method == "DELETE":
            domain.clear()
            return httpx.Response(204)
        else:
            assert url.endswith("/routes")
            response = []
        return httpx.Response(200, json={"success": True, "result": response})

    monkeypatch.setattr(runner.shutil, "which", lambda _: "node")
    monkeypatch.setattr(runner.subprocess, "run", run)
    monkeypatch.setattr(runner.time, "sleep", lambda _: None)
    monkeypatch.setattr(runner, "wait_until", lambda _: True)
    monkeypatch.setattr(httpx.Client, "request", control)
    args = (op, prior, receipt, ACCOUNT, "fake", tmp_path, tmp_path / "wrangler", evidence, plan)
    if interrupted:
        with pytest.raises(Disabled):
            runner.deploy(*args)
        op.open.assert_not_called()
        assert deployments == ["handoff", "off"]
    else:
        assert runner.deploy(*args) == 0
        op.open.assert_called_once()
        assert deployments == ["handoff", "serve", "off"]
    assert not keys and not domain
    report = json.loads(next(tmp_path.glob("host-*/result.json")).read_text())
    assert report["off_verified"] is True and report["route_removed"] is True
    with pytest.raises(FileExistsError):
        runner.deploy(*args)
