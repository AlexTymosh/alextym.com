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

from .activation_review import valid_actors
from .domain import Disabled, Invalid
from .synthetic_smoke import SMOKE_APPROVALS, SMOKE_LEASE_MS

HOST = re.compile(
    r"^https://storage\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
HEX64 = re.compile(r"^[0-9a-f]{64}$")
UUID4 = re.compile(r"^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$")
ACCESS_ID = re.compile(r"^[a-zA-Z0-9._-]{1,256}\.access$")
ACCESS_SECRET = re.compile(r"^[a-zA-Z0-9._-]{16,256}$")
MAX_REQUEST = 500_000


def account_hash(uid: str) -> str:
    return hashlib.sha256(b"pfs-owner-v1\0" + uid.encode()).hexdigest()


def valid_origin(origin: str, site: str) -> bool:
    return bool(
        HOST.fullmatch(origin)
        and site.startswith("https://")
        and origin == "https://storage." + site.removeprefix("https://")
        and not origin.endswith((".workers.dev", ".pages.dev", ".vercel.app", ".onrender.com"))
    )


@dataclass(frozen=True, slots=True)
class ManagedSettings:
    origin: str
    secret: str = field(repr=False)
    epoch: str
    expires_ms: int
    access_id: str = field(repr=False)
    access_secret: str = field(repr=False)
    actors: tuple[str, ...] = field(default=(), repr=False)
    smoke: bool = False

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> ManagedSettings | None:
        if env.get("PLATFORM_STORAGE_MANAGED_ENABLED", "false") != "true":
            return None
        approval = env.get("PFS_MANAGED_RELEASE_APPROVAL")
        smoke = approval in SMOKE_APPROVALS
        if approval not in ("ACCOUNT_PILOT_V3_VERIFIED_BOUNDS", *SMOKE_APPROVALS):
            raise Disabled("Account pilot approval missing")
        expiry = env.get("PFS_MANAGED_EXPIRES_MS", "")
        now = int(time.time() * 1000)
        if not re.fullmatch(r"\d{13}", expiry) or not (
            now < int(expiry) <= now + (SMOKE_LEASE_MS if smoke else 86_400_000)
        ):
            raise Disabled("Finite release required")
        return cls.host_settings(env, smoke=smoke, expires_ms=int(expiry))

    @classmethod
    def host_settings(
        cls, env: Mapping[str, str], *, smoke: bool, expires_ms: int
    ) -> ManagedSettings:
        if (
            env.get("STORAGE_ALLOW_PAID_USAGE", "false") != "false"
            or env.get("PLATFORM_STORAGE_ENABLED", "false") != "false"
            or env.get("PORTFOLIO_LAB_ENABLED") != "true"
            or not env.get("PORTFOLIO_LAB_OWNER_UID", "").strip()
        ):
            raise Disabled("Account pilot approval missing")
        origin = env.get("PFS_MANAGED_WORKER_ORIGIN", "")
        secret = env.get("PFS_MANAGED_KEY", "")
        epoch = env.get("PFS_MANAGED_EPOCH", "")
        access_id = env.get("PFS_ACCESS_CLIENT_ID", "")
        access_secret = env.get("PFS_ACCESS_CLIENT_SECRET", "")
        if (
            not valid_origin(origin, env.get("PFS_SITE_ORIGIN", ""))
            or not ACCESS_ID.fullmatch(access_id)
            or not ACCESS_SECRET.fullmatch(access_secret)
            or not HEX64.fullmatch(secret)
            or not UUID4.fullmatch(epoch)
        ):
            raise Invalid("Invalid managed storage configuration")
        actors = env.get("PFS_MANAGED_ACTORS", "").split(",")
        if (
            not valid_actors(actors)
            or (smoke and len(actors) != 1)
            or actors[0] != account_hash(env["PORTFOLIO_LAB_OWNER_UID"].strip())
        ):
            raise Disabled("Reviewed account cohort required")
        return cls(
            origin, secret, epoch, expires_ms, access_id, access_secret, tuple(actors), smoke
        )


@dataclass(frozen=True, slots=True)
class ManagedReply:
    status: int
    body: bytes
    media: str


def signed_headers(secret: str, body: bytes) -> dict[str, str]:
    nonce = uuid4().hex
    timestamp = str(int(time.time() * 1000))
    message = f"pfs-managed-v3\n{timestamp}\n{nonce}\n{hashlib.sha256(body).hexdigest()}".encode()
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
        if action == "read":
            raise Invalid("Read requires direct delivery")
        data = json.dumps(
            {"epoch": self.config.epoch, "action": action, **fields},
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
        if len(data) > MAX_REQUEST:
            raise Invalid("Managed request too large")
        headers = signed_headers(self.config.secret, data)
        headers["CF-Access-Client-Id"] = self.config.access_id
        headers["CF-Access-Client-Secret"] = self.config.access_secret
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
                    "POST",
                    self.config.origin + "/v3/service/managed",
                    headers=headers,
                    content=data,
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
                    if media != "application/json":
                        raise Disabled("Unexpected managed response")
                    limit = 4096
                    result = bytearray()
                    for chunk in response.iter_raw(chunk_size=8192):
                        if len(result) + len(chunk) > limit:
                            raise Disabled("Managed response too large")
                        result.extend(chunk)
                    return ManagedReply(response.status_code, bytes(result), media)
        except (httpx.HTTPError, httpx.StreamError, ValueError):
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

    def delivery(self, *, ticket: str, owner: str, asset: str, variant: str) -> dict:
        if int(time.time() * 1000) >= self.config.expires_ms:
            raise Disabled("Release expired")
        if (
            not UUID4.fullmatch(ticket)
            or not UUID4.fullmatch(asset)
            or not HEX64.fullmatch(owner)
            or variant not in ("avatar", "portrait")
            or (self.config.smoke and variant != "portrait")
        ):
            raise Invalid("Invalid delivery request")
        data = json.dumps(
            {
                "epoch": self.config.epoch,
                "action": "read",
                "ticket": ticket,
                "owner": owner,
                "asset": asset,
                "variant": variant,
            },
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
        headers = signed_headers(self.config.secret, data)
        return {
            "body": data.decode("ascii"),
            "time": headers["X-PFS-Time"],
            "nonce": headers["X-PFS-Nonce"],
            "signature": headers["X-PFS-Signature"],
        }

    def actor_allowed(self, uid: str, *, admin: bool = False) -> bool:
        if not self.config.actors:
            return False
        hashed = account_hash(uid)
        return hashed == self.config.actors[0] if admin else hashed in self.config.actors

    def owner(self, uid: str) -> str:
        return account_hash(uid)
