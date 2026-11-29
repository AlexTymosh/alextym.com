"""Bounded configuration. Invalid values fail closed rather than increase spend."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Limits:
    per_user: int = 30
    daily: int = 100
    output_tokens: int = 500
    input_bytes: int = 7600

    @classmethod
    def from_env(cls):
        def read(key, default, low, high):
            value = int(os.getenv(key, str(default)))
            if not low <= value <= high:
                raise ValueError(f"Invalid {key}")
            return value

        return cls(
            per_user=read("SAMEPLACE_ASSISTANT_USER_DAILY", 30, 1, 100),
            daily=read("SAMEPLACE_ASSISTANT_GLOBAL_DAILY", 100, 1, 300),
            output_tokens=read("SAMEPLACE_ASSISTANT_OUTPUT_TOKENS", 500, 100, 1000),
            input_bytes=read("SAMEPLACE_ASSISTANT_INPUT_BYTES", 7600, 4000, 7600),
        )
