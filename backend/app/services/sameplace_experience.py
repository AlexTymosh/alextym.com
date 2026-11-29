"""Host-only providers receive bounded project-authorized messages, without RAG retrieval."""

import os
from typing import Protocol

from openai import OpenAI

from app.core.config import Settings
from app.schemas.contact import ContactRequest
from app.services.contact import ResendContactEmailSender

CREATOR_SUBJECT = "\u0417\u0430\u043f\u0440\u043e\u0441 \u043d\u0430 \u0441\u043e\u0437\u0434\u0430\u043d\u0438\u0435 \u043a\u043e\u043c\u043d\u0430\u0442\u044b"


class _AssistantRequest(Protocol):
    """Structural input contract: the adapter does not import project internals."""

    @property
    def max_output_tokens(self) -> int: ...

    def as_messages(self) -> list[dict[str, str]]: ...


def assistant_adapter(settings: Settings):
    # A separate explicit opt-in is mandatory even when the site's key exists.
    if os.getenv("SAMEPLACE_ASSISTANT_ENABLED") != "true" or not all(
        (settings.openai_api_key.strip(), settings.openai_model.strip())
    ):
        return None

    def ask(request: _AssistantRequest):
        messages = request.as_messages()
        options = {
            "model": os.getenv("SAMEPLACE_ASSISTANT_MODEL", settings.openai_model),
            "input": messages,
            "max_output_tokens": request.max_output_tokens,
            "store": False,
        }
        effort = settings.openai_reasoning_effort.strip().lower()
        if effort and effort != "disabled":
            options["reasoning"] = {"effort": effort}
        with OpenAI(api_key=settings.openai_api_key, timeout=15, max_retries=0) as client:
            result = client.responses.create(**options)
        return result.output_text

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
