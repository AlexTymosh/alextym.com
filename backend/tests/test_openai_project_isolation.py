from dataclasses import replace
from unittest.mock import MagicMock, patch

from app.core.ai_models import (
    EMBEDDING_MODEL,
    RAG_CONTEXT_MODEL,
    RAG_MODEL,
    SAMEPLACE_MODEL,
    WORKFORCE_MODEL,
)
from app.core.config import get_settings
from app.llm.factory import get_configured_llm_clients
from app.llm.openai_client import OpenAIEmbeddingClient
from app.llm.workforce_voice import WorkforceVoiceOpenAI
from app.services.sameplace_experience import assistant_adapter


def settings_for_isolation():
    return replace(
        get_settings(),
        openai_api_key="legacy-test-key",
        openai_model="gpt-6.1-terra",
        rag_openai_api_key="rag-test-key",
        rag_openai_model="gpt-6.1-terra",
        rag_openai_context_model="gpt-6-luna",
        workforce_openai_api_key="workforce-test-key",
        workforce_openai_model="gpt-6.1-terra",
        sameplace_openai_api_key="sameplace-test-key",
        sameplace_openai_model="gpt-6.1-terra",
        openai_allow_legacy_key_fallback=False,
    )


def test_keys_are_isolated_and_missing_keys_do_not_fall_back():
    settings = settings_for_isolation()
    assert (settings.rag_key, settings.workforce_key, settings.sameplace_key) == (
        "rag-test-key",
        "workforce-test-key",
        "sameplace-test-key",
    )
    missing = replace(
        settings,
        rag_openai_api_key=None,
        workforce_openai_api_key=None,
        sameplace_openai_api_key=None,
    )
    assert (missing.rag_key, missing.workforce_key, missing.sameplace_key) == ("", "", "")
    transitional = replace(missing, openai_allow_legacy_key_fallback=True)
    assert transitional.rag_key == "legacy-test-key"
    partial = replace(transitional, rag_openai_api_key="rag-test-key")
    assert partial.rag_key == "rag-test-key"
    assert partial.workforce_key == partial.sameplace_key == ""
    empty = replace(transitional, rag_openai_api_key="")
    assert empty.rag_key == empty.workforce_key == empty.sameplace_key == ""


def test_rag_clients_and_embeddings_use_rag_key():
    settings = settings_for_isolation()
    with patch("app.llm.openai_client.OpenAI") as sdk:
        assert get_configured_llm_clients(settings) is not None
        embedding = OpenAIEmbeddingClient.from_settings(settings)
        assert embedding._model == settings.openai_embedding_model
        assert [call.kwargs["api_key"] for call in sdk.call_args_list] == [
            "rag-test-key",
            "rag-test-key",
            "rag-test-key",
        ]
    assert get_configured_llm_clients(replace(settings, rag_openai_api_key=None)) is None


def test_model_env_variables_cannot_override_reviewed_defaults(monkeypatch):
    for name in (
        "OPENAI_MODEL",
        "OPENAI_EMBEDDING_MODEL",
        "RAG_OPENAI_MODEL",
        "RAG_OPENAI_CONTEXT_MODEL",
        "WORKFORCE_OPENAI_MODEL",
        "SAMEPLACE_OPENAI_MODEL",
        "SAMEPLACE_ASSISTANT_MODEL",
    ):
        monkeypatch.setenv(name, "retired-or-invalid-model")
    get_settings.cache_clear()
    try:
        settings = get_settings()
        assert settings.rag_model == RAG_MODEL
        assert settings.rag_context_model == RAG_CONTEXT_MODEL
        assert settings.workforce_model == WORKFORCE_MODEL
        assert settings.sameplace_openai_model == SAMEPLACE_MODEL
        assert settings.openai_embedding_model == EMBEDDING_MODEL
    finally:
        get_settings.cache_clear()


def test_workforce_uses_dedicated_key():
    with patch("app.llm.workforce_voice.OpenAI") as sdk:
        provider = WorkforceVoiceOpenAI(settings_for_isolation())
        assert provider.model == "gpt-6.1-terra"
        assert sdk.call_args.kwargs["api_key"] == "workforce-test-key"


def test_sameplace_remains_opt_in_and_uses_own_key(monkeypatch):
    settings = settings_for_isolation()
    monkeypatch.delenv("SAMEPLACE_ASSISTANT_ENABLED", raising=False)
    assert assistant_adapter(settings) is None
    monkeypatch.setenv("SAMEPLACE_ASSISTANT_ENABLED", "true")
    assert assistant_adapter(replace(settings, sameplace_openai_api_key=None)) is None
    monkeypatch.setenv("SAMEPLACE_ASSISTANT_MODEL", "legacy-model")
    with patch("app.services.sameplace_experience.OpenAI") as sdk:
        client = sdk.return_value.__enter__.return_value
        client.responses.create.return_value.output_text = "ok"
        request = MagicMock(max_output_tokens=100)
        request.as_messages.return_value = [{"role": "user", "content": "test"}]
        assert assistant_adapter(settings)(request) == "ok"
        assert sdk.call_args.kwargs["api_key"] == "sameplace-test-key"
        assert client.responses.create.call_args.kwargs["model"] == "gpt-6.1-terra"
        assert client.responses.create.call_args.kwargs["store"] is False


def test_release_canary_uses_dedicated_rag_key_without_legacy_key():
    from argparse import Namespace

    from scripts import verify_rag_release

    settings = replace(
        settings_for_isolation(), openai_api_key="", qdrant_url="https://qdrant.example"
    )
    args = Namespace(command="retrieval", manifest="test-manifest")
    with (
        patch.object(verify_rag_release, "get_settings", return_value=settings),
        patch.object(verify_rag_release, "get_configured_retriever") as retriever,
        patch.object(verify_rag_release, "load_release_canaries") as load,
        patch.object(verify_rag_release, "verify_retrieval_canaries") as verify,
    ):
        assert verify_rag_release._run_command(args) == verify.return_value
        retriever.assert_called_once_with(settings)
        verify.assert_called_once_with(load.return_value, retriever=retriever.return_value)
