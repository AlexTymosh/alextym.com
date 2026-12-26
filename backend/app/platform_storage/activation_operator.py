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

from .activation_review import CEILINGS, GATES, MAX_REVIEW_AGE_MS
from .domain import Disabled, Invalid, StorageError
from .managed_client import HEX64, HOST, UUID4, ManagedClient, ManagedSettings

ROOT = Path(__file__).resolve().parents[3]
BUCKET = "platform-storage-dev-pilot"
PLAN_KEYS = {
    "v",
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


def template(account: str) -> dict:
    return {
        "epoch": uuid4().hex,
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
    if (
        set(p) != PLAN_KEYS
        or p["v"] != 1
        or not isinstance(p["epoch"], str)
        or not UUID4.fullmatch(p["epoch"])
        or not isinstance(p["account_scope"], str)
        or not HEX64.fullmatch(p["account_scope"])
        or type(p["observed_ms"]) is not int
        or type(p["expires_ms"]) is not int
        or not p["observed_ms"] <= now < p["expires_ms"] <= p["observed_ms"] + 86_400_000
        or (fresh and now - p["observed_ms"] > MAX_REVIEW_AGE_MS)
    ):
        raise Disabled("Fresh compiled plan required")
    # Defensive structural checks: the Worker independently validates all caps.
    caps = {"r2_bytes": 16 * 1024 * 1024, "r2_a": 200, "r2_b": 500, "calls": 100}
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
    if p["allocation"]["calls"] != 100 or any(
        type(p[k]) is not int or not 1 <= p[k] <= 100 for k in ("a_multiplier", "b_multiplier")
    ):
        raise Invalid("Invalid cost model")
    return p


def config(
    account: str, origin: str, mode: str, p: dict | None = None, receipt: dict | None = None
) -> dict:
    scope = _account(account)
    if not HOST.fullmatch(origin) or mode not in {"off", "bootstrap", "serve"}:
        raise Invalid("Invalid Worker origin or mode")
    result = {
        "name": "platform-storage-managed",
        "main": (ROOT / "infra/cloudflare/platform-storage/managed_worker_entry.mjs").as_posix(),
        "account_id": account,
        "compatibility_date": "2026-12-15",
        "workers_dev": mode != "off",
        "preview_urls": False,
        "vars": {"PFS_MANAGED_MODE": mode, "PFS_MANAGED_HOST": origin.removeprefix("https://")},
        "durable_objects": {
            "bindings": [{"name": "PFS_MANAGED_DO", "class_name": "ManagedStorageObject"}]
        },
        "migrations": [{"tag": "v1", "new_sqlite_classes": ["ManagedStorageObject"]}],
    }
    if mode != "off":
        if not p or p["account_scope"] != scope:
            raise Disabled("Plan does not match target account")
        result["vars"]["PFS_MANAGED_PLAN"] = json.dumps(p, separators=(",", ":"), sort_keys=True)
    if mode == "serve":
        if not receipt or any(
            receipt.get(k) != v
            for k, v in {
                "result": "initialized",
                "epoch": p["epoch"],
                "account_scope": scope,
                "origin": origin,
            }.items()
        ):
            raise Disabled("Verified one-time bootstrap receipt required")
        result["r2_buckets"] = [
            {"binding": "PFS_MEDIA", "bucket_name": BUCKET, "jurisdiction": "eu", "remote": False}
        ]
    return result


def bootstrap_once(plan: dict, origin: str, path: Path) -> None:
    if not HOST.fullmatch(origin):
        raise Invalid("Invalid Worker origin")
    # Explicit operator action. No secret arguments, echo, CI or retry.
    if not sys_stdin_private():
        raise Disabled("Private interactive terminal required")
    if input("Type BOOTSTRAP VERIFIED EMPTY NAMESPACE: ") != "BOOTSTRAP VERIFIED EMPTY NAMESPACE":
        raise Disabled("Bootstrap not authorized")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        secret = getpass.getpass("Temporary bootstrap key (64 hex, masked): ")
    if not HEX64.fullmatch(secret):
        raise Invalid("Invalid bootstrap key")
    base = {"epoch": plan["epoch"], "account_scope": plan["account_scope"], "origin": origin}
    _write(path, {**base, "result": "attempted"})
    c = ManagedClient(ManagedSettings(origin, secret, plan["epoch"], plan["expires_ms"]))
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
    c = sub.add_parser("config")
    c.add_argument("--account-id", required=True)
    c.add_argument("--origin", required=True)
    c.add_argument("--mode", choices=["off", "bootstrap", "serve"], required=True)
    c.add_argument("--plan", type=Path)
    c.add_argument("--receipt", type=Path)
    c.add_argument("--output", type=Path, required=True)
    b = sub.add_parser("bootstrap")
    b.add_argument("--plan", type=Path, required=True)
    b.add_argument("--origin", required=True)
    b.add_argument("--attempt", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.action == "template":
            _write(args.output, template(args.account_id))
        elif args.action == "config":
            p = _plan(args.plan) if args.mode != "off" and args.plan else None
            receipt = _read(args.receipt) if args.receipt else None
            _write(args.output, config(args.account_id, args.origin, args.mode, p, receipt))
        else:
            bootstrap_once(_plan(args.plan), args.origin, args.attempt)
    except (OSError, ValueError, StorageError, getpass.GetPassWarning):
        raise SystemExit(
            "Operator command refused or outcome unknown. No automatic retry."
        ) from None


if __name__ == "__main__":
    main()
