"""Only explicitly registered activities may supply bounded rule context."""

from collections.abc import Callable
from typing import Protocol

from .models import AssistantRequest


class Provider(Protocol):
    def __call__(self, request: AssistantRequest) -> str: ...


class RuleRegistry:
    def __init__(self, providers: dict[str, Callable[[], str]] | None = None):
        self._providers = dict(providers or {})

    def rules(self, activity: str | None) -> str:
        if not activity or activity not in self._providers:
            return "No verified game rules are connected for this activity."
        return self._providers[activity]()[:1200]
