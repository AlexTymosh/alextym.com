"""Actual HTTP composition and dependency-direction checks in a full repository."""

import ast
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.security import sameplace_access


@pytest.fixture
def host_client():
    from app.main import app

    # Do not start the host lifespan or external services in this routing test.
    return TestClient(app)


def test_host_disabled_sameplace_never_checks_identity(monkeypatch, host_client):
    monkeypatch.setenv("PORTFOLIO_LAB_ENABLED", "true")
    monkeypatch.setenv("SAMEPLACE_ENABLED", "false")
    verify = Mock(side_effect=AssertionError("Unexpected identity lookup"))
    monkeypatch.setattr(sameplace_access, "require_project_access", verify)
    assert host_client.get("/api/sameplace/status").status_code == 404
    verify.assert_not_called()


@pytest.mark.parametrize("code", [401, 403, 503])
def test_host_sameplace_rejects_unverified_access(monkeypatch, host_client, code):
    monkeypatch.setenv("PORTFOLIO_LAB_ENABLED", "true")
    monkeypatch.setenv("SAMEPLACE_ENABLED", "true")
    verify = Mock(side_effect=HTTPException(code, "Synthetic access rejection"))
    monkeypatch.setattr(sameplace_access, "require_project_access", verify)
    response = host_client.get("/api/sameplace/status")
    assert response.status_code == code
    assert response.json() == {"detail": "Synthetic access rejection"}
    verify.assert_called_once()
    assert verify.call_args.args[1] == "sameplace"


def test_host_mounts_the_guarded_router(monkeypatch, host_client):
    monkeypatch.setenv("PORTFOLIO_LAB_ENABLED", "true")
    monkeypatch.setenv("SAMEPLACE_ENABLED", "true")
    verify = Mock(return_value={"uid": "synthetic-member"})
    monkeypatch.setattr(sameplace_access, "require_project_access", verify)
    response = host_client.get("/api/sameplace/status")
    assert response.status_code == 200
    assert response.json() == {
        "project_id": "sameplace",
        "stage": "foundation",
        "contract_version": 1,
    }
    verify.assert_called_once()
    assert verify.call_args.args[1] == "sameplace"
    assert host_client.post("/api/sameplace/status").status_code == 405
    verify.assert_called_once()


def test_host_preserves_legacy_preferans_route(host_client):
    # DELETE matches neither GET nor POST on this known legacy path. A 405
    # proves the path is mounted without executing a guard or database handler.
    assert host_client.delete("/api/preferans/rooms").status_code == 405


def test_contracts_and_host_import_only_their_owned_layers():
    repo = Path(__file__).resolve().parents[3]
    contracts = repo / "portfolio/sameplace/backend/src/sameplace/contracts"
    for source in contracts.rglob("*.py"):
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                modules = [name.name for name in node.names]
            elif isinstance(node, ast.ImportFrom) and not node.level:
                modules = [node.module or ""]
            else:
                continue
            for module in modules:
                assert module.split(".")[0] in {"typing", "pydantic"}, (source, module)
    host = repo / "backend/app"
    for source in host.rglob("*.py"):
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                modules = [name.name for name in node.names]
            elif isinstance(node, ast.ImportFrom) and not node.level:
                modules = [node.module or ""]
            else:
                continue
            for module in modules:
                if module.split(".")[0] == "sameplace":
                    assert source == host / "main.py" and module == "sameplace.router"


def test_contextual_assistant_host_adapter_preserves_roles_and_limits(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import MagicMock

    from app.services import sameplace_experience
    from sameplace.assistant.models import AssistantRequest, Turn

    settings = SimpleNamespace(
        openai_api_key="synthetic-key",
        openai_model="synthetic-model",
        openai_reasoning_effort="low",
    )
    provider = MagicMock()
    create = provider.return_value.__enter__.return_value.responses.create
    create.return_value.output_text = "Synthetic answer"
    monkeypatch.setattr(sameplace_experience, "OpenAI", provider)
    monkeypatch.setenv("SAMEPLACE_ASSISTANT_ENABLED", "true")
    monkeypatch.delenv("SAMEPLACE_ASSISTANT_MODEL", raising=False)
    request = AssistantRequest(
        system="System",
        context="Authorized room context",
        history=(Turn("Earlier question", "Earlier answer"),),
        question="Current question",
        max_output_tokens=500,
    )
    ask = sameplace_experience.assistant_adapter(settings)
    assert ask is not None
    assert ask(request) == "Synthetic answer"
    provider.assert_called_once_with(api_key="synthetic-key", timeout=15, max_retries=0)
    create.assert_called_once_with(
        model="synthetic-model",
        input=[
            {"role": "system", "content": "System"},
            {"role": "user", "content": "Authorized room context"},
            {"role": "user", "content": "Earlier question"},
            {"role": "assistant", "content": "Earlier answer"},
            {"role": "user", "content": "Current question"},
        ],
        max_output_tokens=500,
        store=False,
        reasoning={"effort": "low"},
    )


def test_contextual_assistant_host_adapter_disabled_does_not_create_client(monkeypatch):
    from types import SimpleNamespace

    from app.services import sameplace_experience

    provider = Mock(side_effect=AssertionError("Unexpected provider access"))
    monkeypatch.setattr(sameplace_experience, "OpenAI", provider)
    monkeypatch.setenv("SAMEPLACE_ASSISTANT_ENABLED", "false")
    settings = SimpleNamespace(openai_api_key="synthetic-key", openai_model="synthetic-model")
    assert sameplace_experience.assistant_adapter(settings) is None
    provider.assert_not_called()
