"""Dormant Owner diagnostic. No provider calls or media access in the control path."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Mapping
from dataclasses import replace
from threading import Lock

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from .domain import Disabled
from .managed_client import HEX64, ManagedSettings
from .synthetic_smoke import SMOKE_LEASE_MS

COMMIT = re.compile("[0-9a-f]{40}")
PREPARE = "PFS_PREPARE_OWNER_SMOKE"


def settings(env: Mapping[str, str]) -> ManagedSettings:
    """Reuse the normal smoke validator, returning an already closed client."""
    if (
        env.get(PREPARE) != "true"
        or env.get("PLATFORM_STORAGE_MANAGED_ENABLED") != "false"
        or env.get("PFS_MANAGED_EXPIRES_MS")
        or env.get("PFS_MANAGED_RELEASE_APPROVAL")
        or not COMMIT.fullmatch(env.get("RENDER_GIT_COMMIT", ""))
    ):
        raise Disabled("Incompatible preparation settings")
    return ManagedSettings.host_settings(env, smoke=True, expires_ms=0)


def host_binding(commit: str, actor: str, site: str, origin: str, nonce: str) -> str:
    return hashlib.sha256("\n".join((commit, actor, site, origin, nonce)).encode()).hexdigest()


def proof(config: ManagedSettings, purpose: str, binding: str, command: str) -> str:
    # Domain separated from the Worker protocol. No credential or actor leaves the hosts.
    payload = "\n".join(
        (
            "pfs-host-check-v1",
            purpose,
            binding,
            command,
            config.epoch,
            config.access_id,
            config.access_secret,
        )
    )
    return hmac.new(bytes.fromhex(config.secret), payload.encode(), hashlib.sha256).hexdigest()


class PreparedSmoke:
    """One process, fail closed on restart. Durable authority still owns every admission."""

    def __init__(self, env: Mapping[str, str]):
        self.config = settings(env)
        self.site = env["PFS_SITE_ORIGIN"]
        self.commit = env["RENDER_GIT_COMMIT"]
        self.lock = Lock()
        self.instance = secrets.token_hex(32)
        self.deadline = 0.0
        self.grant = ""

    def claim(self) -> str:
        with self.lock:
            if self.grant or time.monotonic() + 120 >= self.deadline:
                raise Disabled("Unavailable or previously claimed")
            self.grant = secrets.token_hex(32)
            return self.grant

    def admitted(self, request: Request) -> ManagedSettings:
        grant = request.headers.get("x-pfs-cycle", "")
        if not HEX64.fullmatch(grant) or not hmac.compare_digest(self.grant, grant):
            raise Disabled("Owner cycle missing")
        return self.active()

    def active(self) -> ManagedSettings:
        with self.lock:
            if time.monotonic() >= self.deadline or time.time() * 1000 >= self.config.expires_ms:
                raise Disabled("No active window")
            return self.config

    def verify(self, command: str, binding: str, signature: str) -> str | None:
        if not HEX64.fullmatch(signature) or not HEX64.fullmatch(binding):
            return None
        parsed = re.fullmatch(
            r"(check|open)\.(\d{13})\.([0-9a-f]{64})\.(0|\d{13})\.(0|\d{13})\.(0|[0-9a-f]{64})",
            command,
            re.ASCII,
        )
        if not parsed:
            return None
        action, timestamp, nonce, observed, expiry, instance = parsed.groups()
        cfg = self.config
        expected = host_binding(self.commit, cfg.actors[0], self.site, cfg.origin, nonce)
        if not hmac.compare_digest(signature, proof(cfg, "request", expected, command)):
            return None
        if not hmac.compare_digest(binding, expected):
            return None
        with self.lock:
            now = int(time.time() * 1000)
            if abs(now - int(timestamp)) > 30_000 or self.config.expires_ms:
                return None
            if action == "check":
                if (observed, expiry, instance) != ("0", "0", "0"):
                    return None
            else:
                start, end = int(observed), int(expiry)
                if (
                    not hmac.compare_digest(instance, self.instance)
                    or not start <= now < end <= start + SMOKE_LEASE_MS
                    or now - start > 900_000
                ):
                    return None
                self.deadline = time.monotonic() + (end - now) / 1000
                self.config = replace(cfg, expires_ms=end)
            return (
                self.instance + "." + proof(cfg, "reply", expected, command + "." + self.instance)
            )

    def register(self, router: APIRouter) -> None:
        @router.post("/host-check", include_in_schema=False)
        async def check(request: Request):
            fields = ("x-pfs-command", "x-pfs-binding", "x-pfs-proof")
            headers = {"Cache-Control": "private, no-store"}
            if (
                request.url.query
                or request.headers.get("content-length", "0") != "0"
                or request.headers.get("transfer-encoding")
                or any(len(request.headers.getlist(k)) != 1 for k in fields)
            ):
                return JSONResponse({}, status_code=404, headers=headers)
            result = self.verify(*(request.headers[k] for k in fields))
            if result is None:
                return JSONResponse({}, status_code=404, headers=headers)
            return JSONResponse({"receipt": result}, headers=headers)
