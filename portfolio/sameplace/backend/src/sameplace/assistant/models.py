from dataclasses import dataclass
from typing import Annotated

from pydantic import StringConstraints

from ..rooms.models import Command


class Ask(Command):
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)
    ]


class NameConsent(Command):
    enabled: bool


@dataclass(frozen=True)
class Turn:
    question: str
    answer: str


@dataclass(frozen=True)
class AssistantRequest:
    system: str
    context: str
    history: tuple[Turn, ...]
    question: str
    max_output_tokens: int

    def as_messages(self) -> list[dict[str, str]]:
        """Project-owned message ordering, independent of the provider SDK."""
        messages = [
            {"role": "system", "content": self.system},
            {"role": "user", "content": self.context},
        ]
        for turn in self.history:
            messages.extend(
                [
                    {"role": "user", "content": turn.question},
                    {"role": "assistant", "content": turn.answer},
                ]
            )
        messages.append({"role": "user", "content": self.question})
        return messages
