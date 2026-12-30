"""Local operator tools. Nothing deploys or calls R2. Bootstrap is explicit."""

from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import os
import re
import time
import warnings
from pathlib import Path
from uuid import uuid4

import httpx

from .activation_review import (
    CEILINGS,
    GATES,
    MAX_REVIEW_AGE_MS,
    SMOKE_CEILINGS,
    SMOKE_GATES,
    SMOKE_RECOVERY_GATES,
    SMOKE_RECOVERY_PROFILE,
    valid_actors,
)
from .domain import Disabled, Invalid, StorageError
from .managed_client import (
    ACCESS_ID,
    ACCESS_SECRET,
    HEX64,
    UUID4,
    ManagedClient,
    ManagedSettings,
    account_hash,
    valid_origin,
)
from .synthetic_smoke import (
    SMOKE_ALLOCATIONS,
    SMOKE_LEASE_MS,
    SMOKE_MULTIPLIER,
    SMOKE_RECOVERY_VERSION,
    SMOKE_VERSIONS,
)

ROOT = Path(__file__).resolve().parents[3]
BUCKET = "platform-storage-dev-pilot"
PLAN_KEYS = {
    "v",
    "actors",
    "epoch",
    "account_scope",
    "observed_ms",
    "expires_ms",
    "allocation",
    "stop",
    "a_multiplier",
    "b_multiplier",
}


def _external(path: Path) -> Path:
    path = path.resolve()
    if path.is_relative_to(ROOT):
        raise Invalid("Operator files must remain outside the repository")
    return path


def _read(path: Path) -> dict:
    path = _external(path)
    if path.stat().st_size > 32768:
        raise Invalid("Operator file too large")
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise Invalid("Invalid operator file")
    return value


def _write(path: Path, value: dict) -> None:
    with _external(path).open("x", encoding="utf-8") as file:
        json.dump(value, file, indent=2)
        file.write("\n")
        file.flush()
        os.fsync(file.fileno())


def _account(raw: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{32}", raw):
        raise Invalid("Invalid Cloudflare account ID")
    return hashlib.sha256(raw.encode()).hexdigest()


def cohort_hashes(owner_uid: str, member_uids: list[str]) -> list[str]:
    """Convert privately supplied UIDs to sorted hashes; no network or UID persistence."""
    values = [owner_uid, *member_uids]
    for value in values:
        if (
            not 1 <= len(value) <= 128
            or value in {".", "..", "demo-member"}
            or (value.startswith("__") and value.endswith("__"))
            or "/" in value
            or any(ord(char) < 32 or char.isspace() or ord(char) == 127 for char in value)
        ):
            raise Invalid("Invalid personal account UID")
    actors = [account_hash(owner_uid), *sorted(account_hash(uid) for uid in member_uids)]
    if not valid_actors(actors):
        raise Invalid("Invalid account cohort")
    return actors


def prompt_cohort(*, smoke: bool = False) -> list[str]:
    if not sys_stdin_private():
        raise Disabled("Private interactive terminal required")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        owner = getpass.getpass("Configured Owner Firebase UID (masked): ")
        members = []
        for _ in range(0 if smoke else 7):
            member = getpass.getpass("Approved member Firebase UID (blank to finish, masked): ")
            if not member:
                break
            members.append(member)
        return cohort_hashes(owner, members)


def configured_owner_cohort() -> list[str]:
    """Use the existing host identity from a private environment, not an email prompt."""
    uid = os.environ.get("PORTFOLIO_LAB_OWNER_UID", "")
    if not uid or "@" in uid:
        raise Disabled("Configured Owner UID missing or invalid")
    return cohort_hashes(uid, [])


def template(account: str, *, smoke: bool = False, recovery: bool = False) -> dict:
    if smoke or recovery:
        return {
            "profile": SMOKE_RECOVERY_PROFILE if recovery else "owner-synthetic-smoke-estimated-v1",
            "epoch": uuid4().hex,
            "actors": [],
            "account_scope": _account(account),
            "observed_ms": None,
            "expires_ms": None,
            "gates": dict.fromkeys(SMOKE_RECOVERY_GATES if recovery else SMOKE_GATES, False),
            "rows": {
                name: dict.fromkeys(("allowance", "displayed_used", "period_end_ms"))
                for name in SMOKE_CEILINGS
            },
        }
    return {
        "epoch": uuid4().hex,
        "actors": [],
        "account_scope": _account(account),
        "observed_ms": None,
        "expires_ms": None,
        "gates": dict.fromkeys(GATES, False),
        "rows": {
            name: {
                field: None
                for field in (
                    "allowance",
                    "used_upper",
                    "competing_upper",
                    "unmetered_upper",
                    "period_end_ms",
                )
            }
            for name in CEILINGS
        },
        "r2_a_multiplier": None,
        "r2_b_multiplier": None,
        "cost_bounds": dict.fromkeys(set(CEILINGS) - {"r2_bytes", "r2_a", "r2_b"}),
    }


def _plan(path: Path, *, fresh: bool = True) -> dict:
    p = _read(path)
    now = int(time.time() * 1000)
    smoke = p.get("v") in SMOKE_VERSIONS
    lease = SMOKE_LEASE_MS if smoke else 86_400_000
    if (
        set(p) != PLAN_KEYS
        or p["v"] not in (3, *SMOKE_VERSIONS)
        or not valid_actors(p["actors"])
        or (smoke and len(p["actors"]) != 1)
        or not isinstance(p["epoch"], str)
        or not UUID4.fullmatch(p["epoch"])
        or not isinstance(p["account_scope"], str)
        or not HEX64.fullmatch(p["account_scope"])
        or type(p["observed_ms"]) is not int
        or type(p["expires_ms"]) is not int
        or not p["observed_ms"] <= now < p["expires_ms"] <= p["observed_ms"] + lease
        or (fresh and now - p["observed_ms"] > MAX_REVIEW_AGE_MS)
    ):
        raise Disabled("Fresh compiled plan required")
    # Defensive structural checks: the Worker independently validates all caps.
    caps = (
        SMOKE_ALLOCATIONS
        if smoke
        else {"r2_bytes": 16 * 1024 * 1024, "r2_a": 200, "r2_b": 500, "calls": 100}
    )
    if (
        not isinstance(p["allocation"], dict)
        or set(p["allocation"]) != set(caps)
        or not isinstance(p["stop"], dict)
        or set(p["stop"]) != set(caps)
    ):
        raise Invalid("Invalid compiled caps")
    for k, cap in caps.items():
        amount = p["allocation"][k]
        if type(amount) is not int or not 1 <= amount <= cap or p["stop"][k] != amount * 90 // 100:
            raise Invalid("Invalid compiled caps")
    if smoke and (
        p["allocation"] != SMOKE_ALLOCATIONS
        or any(p[k] != SMOKE_MULTIPLIER for k in ("a_multiplier", "b_multiplier"))
    ):
        raise Invalid("Invalid synthetic smoke caps")
    if p["allocation"]["calls"] != caps["calls"] or any(
        type(p[k]) is not int or not 1 <= p[k] <= 100 for k in ("a_multiplier", "b_multiplier")
    ):
        raise Invalid("Invalid cost model")
    return p


def config(
    account: str,
    origin: str,
    mode: str,
    p: dict | None = None,
    receipt: dict | None = None,
    *,
    site_origin: str,
    access_aud: str = "",
) -> dict:
    scope = _account(account)
    if not valid_origin(origin, site_origin) or mode not in {"off", "probe", "bootstrap", "serve"}:
        raise Invalid("Invalid Worker origin or mode")
    result = {
        "name": "platform-storage-managed",
        "main": (ROOT / "infra/cloudflare/platform-storage/managed_worker_entry.mjs").as_posix(),
        "account_id": account,
        "compatibility_date": "2026-12-15",
        "workers_dev": False,
        "routes": [],
        "preview_urls": False,
        "vars": {"PFS_MANAGED_MODE": mode, "PFS_MANAGED_HOST": origin.removeprefix("https://")},
        "durable_objects": {
            "bindings": [{"name": "PFS_MANAGED_DO", "class_name": "ManagedStorageObject"}]
        },
        "migrations": [{"tag": "v1", "new_sqlite_classes": ["ManagedStorageObject"]}],
    }
    if mode != "off":
        if not HEX64.fullmatch(access_aud):
            raise Invalid("Verified service-only Access audience required")
        result["routes"] = [{"pattern": origin.removeprefix("https://"), "custom_domain": True}]
        result["vars"].update(
            {
                "PFS_SITE_ORIGIN": site_origin,
                "PFS_ACCESS_AUD": access_aud,
            }
        )
    if mode in {"bootstrap", "serve"}:
        if (
            not p
            or p.get("v") not in (3, *SMOKE_VERSIONS)
            or not valid_actors(p.get("actors"))
            or p["account_scope"] != scope
        ):
            raise Disabled("Plan does not match target account")
        result["vars"]["PFS_MANAGED_PLAN"] = json.dumps(p, separators=(",", ":"), sort_keys=True)
    if mode == "serve":
        if not receipt or any(
            receipt.get(k) != v
            for k, v in {
                "result": "initialized",
                "v": p["v"],
                "actors": p["actors"],
                "epoch": p["epoch"],
                "account_scope": scope,
                "origin": origin,
                "access_aud": access_aud,
            }.items()
        ):
            raise Disabled("Verified one-time bootstrap receipt required")
        result["r2_buckets"] = [
            {"binding": "PFS_MEDIA", "bucket_name": BUCKET, "jurisdiction": "eu", "remote": False}
        ]
    return result


def probe_once(
    origin: str,
    site_origin: str,
    access_id: str,
    access_secret: str,
    *,
    transport: httpx.BaseTransport | None = None,
) -> None:
    """One non-R2 service-authentication check; never follow redirects."""
    if (
        not valid_origin(origin, site_origin)
        or not ACCESS_ID.fullmatch(access_id)
        or not ACCESS_SECRET.fullmatch(access_secret)
    ):
        raise Invalid("Invalid protected probe configuration")
    try:
        with httpx.Client(
            transport=transport or httpx.HTTPTransport(retries=0, verify=True, trust_env=False),
            follow_redirects=False,
            trust_env=False,
            timeout=httpx.Timeout(8, connect=4),
        ) as client:
            with client.stream(
                "GET",
                origin + "/v3/service/probe",
                headers={
                    "CF-Access-Client-Id": access_id,
                    "CF-Access-Client-Secret": access_secret,
                    "Accept-Encoding": "identity",
                },
            ) as reply:
                if (
                    reply.status_code != 200
                    or reply.headers.get("content-type", "").split(";")[0] != "application/json"
                    or reply.headers.get("content-encoding") not in (None, "identity")
                ):
                    raise Disabled("Protected probe denied")
                body = bytearray()
                for chunk in reply.iter_raw(chunk_size=4096):
                    if len(body) + len(chunk) > 4096:
                        raise Disabled("Invalid probe response")
                    body.extend(chunk)
                if json.loads(body) != {"authenticated": True, "mode": "probe"}:
                    raise Disabled("Invalid probe response")
    except (httpx.HTTPError, httpx.StreamError, ValueError):
        raise Disabled("Protected probe failed; no automatic retry") from None


def bootstrap_once(
    plan: dict, origin: str, path: Path, *, site_origin: str, access_aud: str
) -> None:
    if not valid_origin(origin, site_origin) or not HEX64.fullmatch(access_aud):
        raise Invalid("Invalid Worker origin")
    # Explicit operator action. No secret arguments, echo, CI or retry.
    if not sys_stdin_private():
        raise Disabled("Private interactive terminal required")
    confirmation = (
        "RECOVER VERIFIED EXPIRED PRISTINE SMOKE"
        if plan["v"] == SMOKE_RECOVERY_VERSION
        else "BOOTSTRAP VERIFIED EMPTY NAMESPACE"
    )
    if input(f"Type {confirmation}: ") != confirmation:
        raise Disabled("Bootstrap not authorized")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        secret = getpass.getpass("Temporary bootstrap key (64 hex, masked): ")
        access_id = getpass.getpass("Scoped Access service client ID (masked): ")
        access_secret = getpass.getpass("Scoped Access service client secret (masked): ")
    if (
        not HEX64.fullmatch(secret)
        or not ACCESS_ID.fullmatch(access_id)
        or not ACCESS_SECRET.fullmatch(access_secret)
    ):
        raise Invalid("Invalid bootstrap key")
    base = {
        "v": plan["v"],
        "actors": plan["actors"],
        "epoch": plan["epoch"],
        "account_scope": plan["account_scope"],
        "origin": origin,
        "access_aud": access_aud,
    }
    _write(path, {**base, "result": "attempted"})
    c = ManagedClient(
        ManagedSettings(origin, secret, plan["epoch"], plan["expires_ms"], access_id, access_secret)
    )
    reply = c.request("bootstrap")
    if (
        reply.status != 200
        or reply.media != "application/json"
        or json.loads(reply.body) != {"initialized": True}
    ):
        raise Disabled("Bootstrap outcome unknown; disable and inspect, never retry")
    # Keep the consumed attempt file; only add a separate receipt on confirmation.
    _write(path.with_suffix(".confirmed.json"), {**base, "result": "initialized"})
    print("Bootstrap acknowledged. Remove the bootstrap secret before the serve deployment.")


def sys_stdin_private() -> bool:
    import sys

    return sys.stdin.isatty() and not os.getenv("CI")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action", required=True)
    t = sub.add_parser("template")
    t.add_argument("--account-id", required=True)
    t.add_argument("--output", type=Path, required=True)
    t.add_argument("--prompt-actors", action="store_true")
    mode = t.add_mutually_exclusive_group()
    mode.add_argument("--smoke", action="store_true")
    mode.add_argument("--smoke-recovery", action="store_true")
    t.add_argument("--configured-owner", action="store_true")
    c = sub.add_parser("config")
    c.add_argument("--account-id", required=True)
    c.add_argument("--origin", required=True)
    c.add_argument("--mode", choices=["off", "probe", "bootstrap", "serve"], required=True)
    c.add_argument("--site-origin", required=True)
    c.add_argument("--access-aud", default="")
    c.add_argument("--plan", type=Path)
    c.add_argument("--receipt", type=Path)
    c.add_argument("--output", type=Path, required=True)
    b = sub.add_parser("bootstrap")
    b.add_argument("--plan", type=Path, required=True)
    b.add_argument("--origin", required=True)
    b.add_argument("--attempt", type=Path, required=True)
    b.add_argument("--site-origin", required=True)
    b.add_argument("--access-aud", required=True)
    probe = sub.add_parser("probe")
    probe.add_argument("--origin", required=True)
    probe.add_argument("--site-origin", required=True)
    args = parser.parse_args()
    try:
        if args.action == "template":
            review = template(args.account_id, smoke=args.smoke, recovery=args.smoke_recovery)
            if args.configured_owner:
                if args.prompt_actors or not (args.smoke or args.smoke_recovery):
                    raise Invalid("Configured Owner is restricted to synthetic diagnostics")
                review["actors"] = configured_owner_cohort()
            elif args.prompt_actors:
                review["actors"] = prompt_cohort(smoke=args.smoke or args.smoke_recovery)
            _write(args.output, review)
        elif args.action == "config":
            p = _plan(args.plan) if args.mode != "off" and args.plan else None
            receipt = _read(args.receipt) if args.receipt else None
            _write(
                args.output,
                config(
                    args.account_id,
                    args.origin,
                    args.mode,
                    p,
                    receipt,
                    site_origin=args.site_origin,
                    access_aud=args.access_aud,
                ),
            )
        elif args.action == "probe":
            if (
                not sys_stdin_private()
                or input("Type PROBE to authorize one no-R2 request: ") != "PROBE"
            ):
                raise Disabled("Probe not authorized")
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                access_id = getpass.getpass("Scoped Access service client ID (masked): ")
                access_secret = getpass.getpass("Scoped Access service client secret (masked): ")
            probe_once(args.origin, args.site_origin, access_id, access_secret)
            print("Protected probe acknowledged. No R2 operation requested.")
        else:
            bootstrap_once(
                _plan(args.plan),
                args.origin,
                args.attempt,
                site_origin=args.site_origin,
                access_aud=args.access_aud,
            )
    except (OSError, ValueError, StorageError, getpass.GetPassWarning):
        raise SystemExit(
            "Operator command refused or outcome unknown. No automatic retry."
        ) from None


if __name__ == "__main__":
    main()
