from dataclasses import dataclass

from app.core.config import Settings, get_settings
from app.llm.client import LLMClient
from app.llm.openai_client import OpenAIResponsesClient
from app.llm.openai_question_contextualizer import OpenAIQuestionContextualizer
from app.services.question_contextualizer import QuestionContextualizer


@dataclass(frozen=True)
class ConfiguredLLMClients:
    answer: LLMClient
    question_contextualizer: QuestionContextualizer


def get_configured_llm_clients(
    settings: Settings | None = None,
) -> ConfiguredLLMClients | None:
    resolved_settings = settings or get_settings()
    if not resolved_settings.rag_key:
        return None

    responses_client = OpenAIResponsesClient.from_settings(resolved_settings)
    context_client = responses_client
    if resolved_settings.rag_context_model != resolved_settings.rag_model:
        context_client = OpenAIResponsesClient(
            api_key=resolved_settings.rag_key,
            model=resolved_settings.rag_context_model,
            max_output_tokens=resolved_settings.openai_max_output_tokens,
            reasoning_effort=resolved_settings.openai_reasoning_effort,
        )
    return ConfiguredLLMClients(
        answer=responses_client,
        question_contextualizer=OpenAIQuestionContextualizer(context_client),
    )
