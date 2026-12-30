"""PFS01A: only an explicitly disabled foundation may be configured.

Do not read credentials or construct a live client before the governor exists.
"""

from collections.abc import Mapping
from dataclasses import dataclass

from .domain import Disabled, Invalid


@dataclass(frozen=True, slots=True)
class StorageSettings:
    provider: str = "memory"
    environment: str = "dev"

    @classmethod
    def from_mapping(cls, env: Mapping[str, str]) -> "StorageSettings":
        if env.get("PLATFORM_STORAGE_ENABLED", "false").lower() != "false":
            raise Disabled("Storage activation is not implemented")
        if env.get("STORAGE_ALLOW_PAID_USAGE", "false").lower() != "false":
            raise Invalid("Paid storage is forbidden")
        if env.get("STORAGE_BILLING_MODE", "strict") != "strict":
            raise Invalid("Strict mode required")
        if (
            env.get("STORAGE_HARD_STOP_PERCENT", "90") != "90"
            or env.get("STORAGE_INTERNAL_FREE_SHARE_PERCENT", "70") != "70"
        ):
            raise Invalid("Invalid safety policy")
        provider = env.get("STORAGE_PROVIDER", "memory")
        environment = env.get("STORAGE_ENVIRONMENT", "dev")
        if provider not in {"memory", "r2"} or environment not in {"dev", "prod"}:
            raise Invalid("Unknown storage configuration")
        return cls(provider=provider, environment=environment)
