"""Host-only provider adapters; no room data or RAG retrieval passes to them."""

import os

from openai import OpenAI

from app.core.config import Settings
from app.llm.openai_client import OpenAIResponsesClient
from app.rag.prompt_builder import PromptBundle
from app.schemas.contact import ContactRequest
from app.services.contact import ResendContactEmailSender

CREATOR_SUBJECT = "\u0417\u0430\u043f\u0440\u043e\u0441 \u043d\u0430 \u0441\u043e\u0437\u0434\u0430\u043d\u0438\u0435 \u043a\u043e\u043c\u043d\u0430\u0442\u044b"


def assistant_adapter(settings: Settings):
    # A separate explicit opt-in is mandatory even when the site's key exists.
    if os.getenv("SAMEPLACE_ASSISTANT_ENABLED") != "true" or not all(
        (settings.openai_api_key.strip(), settings.openai_model.strip())
    ):
        return None

    def ask(question):
        client = OpenAIResponsesClient(
            api_key=settings.openai_api_key,
            model=settings.openai_model,
            max_output_tokens=200,
            reasoning_effort=settings.openai_reasoning_effort,
            client=OpenAI(api_key=settings.openai_api_key, timeout=15, max_retries=0),
        )
        return client.answer(
            PromptBundle(
                system="You are the independent SamePlace assistant. Answer in Russian in at most three short sentences. You have no room history, private data, or game-rule documentation. Do not invent such information.",
                context="No additional context is supplied.",
                question=question,
            ),
            store=False,
        )

    return ask


def creator_mail_adapter(settings: Settings):
    if os.getenv("SAMEPLACE_CREATOR_MAIL_ENABLED") != "true" or not all(
        (settings.resend_api_key, settings.contact_target_email, settings.contact_from_email)
    ):
        return None
    sender = ResendContactEmailSender(
        api_key=settings.resend_api_key,
        target_email=settings.contact_target_email,
        from_email=settings.contact_from_email,
        subject=CREATOR_SUBJECT,
    )

    def send(email, uid, message):
        sender.send_sync(
            ContactRequest(
                name="SamePlace participant", email=email, message=f"UID: {uid}\n\n{message}"
            )
        )

    return send
