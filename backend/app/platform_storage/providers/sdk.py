"""Explicit R2 SDK configuration, with a mandatory offline transport fence.

PFS01B has no live factory. PFS02/PFS03 must replace the fence with a
quota-admitted, per-attempt dispatch contract before any cloud activation.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from re import fullmatch
from typing import Any

from ..config import StorageSettings
from ..domain import Disabled, Invalid

SDK_VERSION = "1.43.18"


@dataclass(frozen=True, slots=True)
class R2Connection:
    account_id: str
    bucket: str
    jurisdiction: str
    access_key_id: str = field(repr=False)
    secret_access_key: str = field(repr=False)

    def __post_init__(self) -> None:
        if not isinstance(self.account_id, str) or not fullmatch(r"[0-9a-f]{32}", self.account_id):
            raise Invalid("Invalid R2 account ID")
        if not isinstance(self.bucket, str) or not fullmatch(
            r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", self.bucket
        ):
            raise Invalid("Invalid R2 bucket")
        if self.jurisdiction not in {"default", "eu", "us"}:
            raise Invalid("Invalid R2 jurisdiction")
        for secret in (self.access_key_id, self.secret_access_key):
            if not isinstance(secret, str) or not fullmatch(r"[!-~]{16,256}", secret):
                raise Invalid("Invalid R2 credentials")

    @property
    def endpoint(self) -> str:
        suffix = "" if self.jurisdiction == "default" else "." + self.jurisdiction
        return f"https://{self.account_id}{suffix}.r2.cloudflarestorage.com"

    @classmethod
    def from_mapping(cls, env: Mapping[str, str]) -> "R2Connection":
        settings = StorageSettings.from_mapping(env)
        if settings.provider != "r2":
            raise Invalid("R2 provider must be explicitly selected")
        connection = cls(
            account_id=env.get("STORAGE_R2_ACCOUNT_ID", ""),
            bucket=env.get("STORAGE_R2_BUCKET", ""),
            jurisdiction=env.get("STORAGE_R2_JURISDICTION", "default"),
            access_key_id=env.get("STORAGE_R2_ACCESS_KEY_ID", ""),
            secret_access_key=env.get("STORAGE_R2_SECRET_ACCESS_KEY", ""),
        )
        if env.get("STORAGE_R2_ENDPOINT", connection.endpoint) not in ("", connection.endpoint):
            raise Invalid("R2 endpoint does not match account and jurisdiction")
        return connection


def _deny_network(**_kwargs: Any) -> None:
    # A retry setting alone does not guarantee one wire attempt: service-level
    # redirects and SDK handlers also need accounting. Deny ALL transport here.
    raise Disabled("R2 network dispatch is disabled pending quota governance")


def build_offline_client(connection: R2Connection) -> Any:
    """Create a real SDK client for Stubber/contract tests, never for live I/O."""
    import boto3
    from botocore.config import Config

    if not isinstance(connection, R2Connection):
        raise Invalid("Invalid R2 connection")
    try:
        session = boto3.session.Session(
            aws_access_key_id=connection.access_key_id,
            aws_secret_access_key=connection.secret_access_key,
            region_name="auto",
        )
        client = session.client(
            "s3",
            endpoint_url=connection.endpoint,
            region_name="auto",
            config=Config(
                region_name="auto",
                signature_version="s3v4",
                connect_timeout=3,
                read_timeout=10,
                max_pool_connections=4,
                retries={"mode": "standard", "total_max_attempts": 1},
                s3={"addressing_style": "path"},
                proxies={},
                ignore_configured_endpoint_urls=True,
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )
        client.meta.events.register_first("before-send.s3", _deny_network)
        return client
    except Exception:
        # Provider config exceptions can contain local paths and credentials.
        raise Invalid("R2 SDK initialization failed") from None
