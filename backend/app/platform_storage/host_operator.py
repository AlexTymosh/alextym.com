"""Private operator sequence for a previously initialized, unused v5 authority."""

from __future__ import annotations

import hmac
import json
import secrets
import time
from dataclasses import replace
from pathlib import Path

import httpx

from .activation_operator import _write, config
from .activation_review import compile_smoke_review
from .domain import Disabled
from .managed_client import HEX64, ManagedClient, ManagedSettings, valid_origin
from .prepared_smoke import COMMIT, host_binding, proof


def now_ms() -> int:
    return int(time.time() * 1000)


class HostOperator:
    """An instance is scoped to one private session, on a single reviewed commit."""

    def __init__(
        self,
        dormant: ManagedSettings,
        commit: str,
        site: str,
        *,
        transport: httpx.BaseTransport | None = None,
    ):
        if (
            not dormant.smoke
            or dormant.expires_ms != 0
            or len(dormant.actors) != 1
            or not valid_origin(dormant.origin, site)
            or not COMMIT.fullmatch(commit)
        ):
            raise Disabled("Invalid host preparation")
        self.host = dormant
        self.commit = commit
        self.site = site
        self.transport = transport
        self.instance = ""
        self.checked = 0
        self.window: tuple[int, int] | None = None

    def _exchange(self, action: str, start: int, end: int, target: str) -> str:
        nonce = secrets.token_hex(32)
        command = f"{action}.{now_ms()}.{nonce}.{start}.{end}.{target}"
        binding = host_binding(self.commit, self.host.actors[0], self.site, self.host.origin, nonce)
        headers = {
            "Origin": self.site,
            "Accept-Encoding": "identity",
            "X-PFS-Command": command,
            "X-PFS-Proof": proof(self.host, "request", binding, command),
        }
        with httpx.Client(
            transport=self.transport or httpx.HTTPTransport(retries=0, trust_env=False),
            timeout=30,
            trust_env=False,
            follow_redirects=False,
        ) as client:
            with client.stream(
                "POST", self.site + "/settings/storage/operation?op=host-check", headers=headers
            ) as response:
                if (
                    response.status_code != 200
                    or response.headers.get("content-type", "").split(";")[0] != "application/json"
                    or response.headers.get("content-encoding") not in (None, "identity")
                ):
                    raise Disabled("Deployed host configuration mismatch")
                body = bytearray()
                for chunk in response.iter_raw(chunk_size=512):
                    if len(body) + len(chunk) > 512:
                        raise Disabled("Invalid host response")
                    body.extend(chunk)
                data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("receipt"), str):
            raise Disabled("Host receipt absent")
        instance, _, mac = data["receipt"].partition(".")
        if (
            not HEX64.fullmatch(instance)
            or not HEX64.fullmatch(mac)
            or not hmac.compare_digest(
                mac, proof(self.host, "reply", binding, command + "." + instance)
            )
            or (action == "open" and instance != target)
        ):
            raise Disabled("Host receipt mismatch")
        return instance

    def check(self) -> None:
        if self.window is not None:
            raise Disabled("Window already issued")
        self.instance = ""
        self.instance = self._exchange("check", 0, 0, "0")
        self.checked = now_ms()

    def plan(self, previous: dict, evidence: dict, *, deploying: bool = False) -> dict:
        now = now_ms()
        p = compile_smoke_review(evidence, now_ms=now)
        old = {
            **p,
            "observed_ms": previous.get("observed_ms"),
            "expires_ms": previous.get("expires_ms"),
        }
        if (
            not self.instance
            or self.window is not None
            or p["v"] != 5
            or previous != old
            or p["actors"] != list(self.host.actors)
            or p["epoch"] != self.host.epoch
            or not 0 < old["observed_ms"] < old["expires_ms"] <= self.checked <= p["observed_ms"]
            or now - p["observed_ms"] > (900_000 if deploying else 300_000)
            or p["expires_ms"] - now < (1_020_000 if deploying else 1_440_000)
        ):
            raise Disabled("Prepare both hosts before collecting a fresh matching review")
        return p

    def handoff(
        self,
        previous: dict,
        evidence: dict,
        key: str,
        marker: Path,
        *,
        final: bool = False,
        transport: httpx.BaseTransport | None = None,
    ) -> dict:
        p = self.plan(previous, evidence, deploying=True)
        if not HEX64.fullmatch(key) or key == self.host.secret:
            raise Disabled("Independent control key required")
        # Revalidate the very same process immediately before the irreversible step.
        if self._exchange("check", 0, 0, "0") != self.instance:
            raise Disabled("Host changed after preparation")
        p = self.plan(previous, evidence, deploying=True)
        _write(marker, {"result": "attempted", "commit": self.commit, "plan": p})
        control = replace(self.host, secret=key, expires_ms=p["expires_ms"])
        reply = ManagedClient(control, transport=transport).request(
            "final-handoff" if final else "handoff",
            review=previous["observed_ms"],
            expiry=previous["expires_ms"],
        )
        if reply.status != 200 or json.loads(reply.body) != {
            "handed_off": True,
            "expires_ms": p["expires_ms"],
        }:
            raise Disabled("Handoff unverified. Shut down without replay")
        _write(marker.with_suffix(".confirmed.json"), {"result": "handed_off", "plan": p})
        self.window = (p["observed_ms"], p["expires_ms"])
        return p

    def open(self) -> None:
        if not self.window:
            raise Disabled("No confirmed handoff")
        start, end = self.window
        self.window = None
        instance, self.instance = self.instance, ""
        if now_ms() - start > 900_000 or end - now_ms() < 600_000:
            raise Disabled("Insufficient time for one diagnostic")
        self._exchange("open", start, end, instance)


def handoff_config(
    account: str, origin: str, plan: dict, receipt: dict, *, site: str, audience: str
) -> dict:
    """Validate original receipt and target. The control deployment has no media binding."""
    if plan.get("v") != 5:
        raise Disabled("Expected an initialized recovery")
    config(account, origin, "serve", plan, receipt, site_origin=site, access_aud=audience)
    result = config(account, origin, "bootstrap", plan, site_origin=site, access_aud=audience)
    result["vars"]["PFS_MANAGED_MODE"] = "handoff"
    return result
