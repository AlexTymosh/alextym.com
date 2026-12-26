"""Bounded one-attempt HTTPS client for the reviewed managed storage Worker."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from uuid import uuid4

import httpx

from .domain import Disabled, Invalid

HOST = re.compile(
    r"^https://platform-storage-managed\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$"
)
HEX64 = re.compile(r"^[0-9a-f]{64}$")
UUID4 = re.compile(r"^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$")
MAX_RESPONSE = 330 * 1024
MAX_REQUEST = 500_000


@dataclass(frozen=True, slots=True)
class ManagedSettings:
    origin: str
    secret: str = field(repr=False)
    epoch: str
    expires_ms: int

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> ManagedSettings | None:
        if env.get("PLATFORM_STORAGE_MANAGED_ENABLED", "false") != "true":
            return None
        if (
            env.get("STORAGE_ALLOW_PAID_USAGE", "false") != "false"
            or env.get("PLATFORM_STORAGE_ENABLED", "false") != "false"
            or env.get("PFS_MANAGED_RELEASE_APPROVAL") != "OWNER_PILOT_VERIFIED_BOUNDS"
            or env.get("PORTFOLIO_LAB_ENABLED") != "true"
            or not env.get("PORTFOLIO_LAB_OWNER_UID", "").strip()
        ):
            raise Disabled("Owner pilot approval missing")
        origin = env.get("PFS_MANAGED_WORKER_ORIGIN", "")
        secret = env.get("PFS_MANAGED_KEY", "")
        epoch = env.get("PFS_MANAGED_EPOCH", "")
        expiry = env.get("PFS_MANAGED_EXPIRES_MS", "")
        if (
            not HOST.fullmatch(origin)
            or not HEX64.fullmatch(secret)
            or not UUID4.fullmatch(epoch)
            or not re.fullmatch(r"\d{13}", expiry)
        ):
            raise Invalid("Invalid managed storage configuration")
        now = int(time.time() * 1000)
        if not now < int(expiry) <= now + 86_400_000:
            raise Disabled("Finite release required")
        return cls(origin, secret, epoch, int(expiry))


@dataclass(frozen=True, slots=True)
class ManagedReply:
    status: int
    body: bytes
    media: str


def signed_headers(secret: str, body: bytes) -> dict[str, str]:
    nonce = uuid4().hex
    timestamp = str(int(time.time() * 1000))
    message = f"pfs-managed-v1\n{timestamp}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()
    signature = hmac.new(bytes.fromhex(secret), message, hashlib.sha256).hexdigest()
    return {
        "Content-Type": "application/json",
        "Accept-Encoding": "identity",
        "X-PFS-Time": timestamp,
        "X-PFS-Nonce": nonce,
        "X-PFS-Signature": signature,
    }


class ManagedClient:
    def __init__(self, config: ManagedSettings, *, transport: httpx.BaseTransport | None = None):
        self.config = config
        self._transport = transport

    def request(self, action: str, **fields) -> ManagedReply:
        if int(time.time() * 1000) >= self.config.expires_ms:
            raise Disabled("Release expired")
        data = json.dumps(
            {"epoch": self.config.epoch, "action": action, **fields},
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
        if len(data) > MAX_REQUEST:
            raise Invalid("Managed request too large")
        headers = signed_headers(self.config.secret, data)
        transport = self._transport or httpx.HTTPTransport(retries=0, verify=True, trust_env=False)
        try:
            with httpx.Client(
                transport=transport,
                follow_redirects=False,
                trust_env=False,
                timeout=httpx.Timeout(8, connect=4),
                limits=httpx.Limits(max_connections=1, max_keepalive_connections=0),
            ) as client:
                with client.stream(
                    "POST", self.config.origin + "/v1/managed", headers=headers, content=data
                ) as response:
                    if response.status_code not in {
                        200,
                        201,
                        403,
                        404,
                        409,
                        429,
                        503,
                    } or response.headers.get("content-encoding") not in (None, "identity"):
                        raise Disabled("Unexpected managed response")
                    media = response.headers.get("content-type", "").split(";")[0]
                    if media not in {"application/json", "image/webp"}:
                        raise Disabled("Unexpected managed response")
                    limit = MAX_RESPONSE if media == "image/webp" else 4096
                    result = bytearray()
                    for chunk in response.iter_raw(chunk_size=8192):
                        if len(result) + len(chunk) > limit:
                            raise Disabled("Managed response too large")
                        result.extend(chunk)
                    return ManagedReply(response.status_code, bytes(result), media)
        except (httpx.HTTPError, ValueError):
            raise Disabled("Managed exchange failed; no automatic retry") from None

    def admit(self, operation: str) -> str:
        reply = self.request("admit", operation=operation)
        if reply.status != 200 or reply.media != "application/json":
            raise Disabled("Admission denied")
        try:
            value = json.loads(reply.body)
            if set(value) == {"ticket"} and UUID4.fullmatch(value["ticket"]):
                return value["ticket"]
        except (ValueError, TypeError, KeyError):
            pass
        raise Disabled("Invalid admission response")

    def owner(self, uid: str) -> str:
        return hashlib.sha256(b"pfs-owner-v1\0" + uid.encode()).hexdigest()
