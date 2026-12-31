"""Windows operator for the prepared Owner diagnostic. Never invoked by the web service."""

from __future__ import annotations

import argparse
import fnmatch
import getpass
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
import warnings
from datetime import datetime
from pathlib import Path

import httpx

from app.platform_storage.activation_operator import _read, _write, config, probe_once
from app.platform_storage.activation_review import compile_smoke_review
from app.platform_storage.domain import Disabled, StorageError
from app.platform_storage.host_operator import HostOperator, handoff_config, now_ms
from app.platform_storage.managed_client import (
    ACCESS_ID,
    ACCESS_SECRET,
    HEX64,
    ManagedSettings,
    valid_origin,
)
from app.platform_storage.prepared_smoke import COMMIT
from scripts.storage_owner_browser import OwnerBrowser

WORKER = "platform-storage-managed"
VERSION = "4.176.1"
API = "https://api.cloudflare.com/client/v4"


class Refused(Exception):
    pass


def require(ok, message):
    if not ok:
        raise Refused(message)


def git(*args):
    p = subprocess.run(["git", *args], capture_output=True, text=True, timeout=60, check=False)
    require(p.returncode == 0, "Git failed: " + args[0])
    return p.stdout.strip()


def masked(prompt):
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        return getpass.getpass(prompt).strip()


def control_response(endpoint, res):
    """Parse the documented control response without printing provider data."""
    if endpoint == "detach_exact_domain" and res.status_code == 204 and not res.content:
        return None
    try:
        obj = res.json()
    except ValueError:
        raise Refused(
            f"Cloudflare control API {endpoint}: HTTP {res.status_code}, non-JSON response"
        ) from None
    require(
        isinstance(obj, dict) and res.status_code == 200 and obj.get("success") is True,
        f"Cloudflare control API {endpoint} refused: HTTP {res.status_code}",
    )
    info = obj.get("result_info") or {}
    require(
        isinstance(info, dict)
        and type(info.get("total_pages", 1)) is int
        and info.get("total_pages", 1) <= 1,
        "Incomplete provider listing",
    )
    if endpoint == "detach_exact_domain":
        return obj.get("result")
    require("result" in obj, f"Cloudflare control API {endpoint}: result absent")
    return obj["result"]


def wait_until(deadline):
    # Windows-only timed prompt. Do not depend on an unbounded blocking input().
    import msvcrt

    print("When the website cycle is complete or anything fails, press ENTER.")
    print("Automatic physical shutdown begins at least 5 minutes before lease expires.")
    while now_ms() < deadline:
        if msvcrt.kbhit() and msvcrt.getwch() in ("\r", "\n"):
            return True
        time.sleep(0.3)
    return False


def write_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def wait_review(path, operator, prior):
    print("Hosts verified. Waiting for fresh evidence without a deployment deadline.")
    print("Waiting for", path, flush=True)
    seen = None
    while True:
        if path.is_file() and not path.is_symlink():
            stamp = path.stat().st_mtime_ns
            if stamp != seen:
                seen = stamp
                try:
                    data = _read(path)
                    if data.get("control_commit") == operator.commit:
                        return data["review"], operator.plan(prior, data["review"])
                except (KeyError, OSError, ValueError, TypeError, StorageError):
                    pass
                print("Review absent, stale or inconsistent. No changes made.", flush=True)
        time.sleep(1)


def deploy(
    operator,
    previous,
    receipt,
    account,
    token,
    private,
    wrangler_entry,
    evidence,
    plan,
    *,
    browser=None,
):
    site, origin = operator.site, operator.host.origin
    host = origin.removeprefix("https://")
    audience = receipt["access_aud"]
    base = f"/accounts/{account}/workers"
    script = f"{base}/scripts/{WORKER}"
    marker = private / (
        "owner-storage-automated-final-attempt.json"
        if browser
        else "owner-host-window-attempt.json"
    )
    work = private / ("host-" + secrets.token_hex(8))
    work.mkdir()
    report = work / "result.json"
    print("Private result:", report)
    record = dict(
        control_commit=operator.commit,
        branch="main",
        version=5,
        result="checking",
        off_verified=False,
        site_cycle="not_verified",
        billing="requires_delayed_review",
    )
    write_json(report, record)
    node = shutil.which("node")
    require(node, "Node unavailable")
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "PATH",
            "HOME",
            "USERPROFILE",
            "SYSTEMROOT",
            "WINDIR",
            "TEMP",
            "TMP",
            "APPDATA",
            "LOCALAPPDATA",
            "COMSPEC",
            "PATHEXT",
        }
    }
    env.update(
        CI="true",
        WRANGLER_SEND_METRICS="false",
        WRANGLER_LOG_PATH=str(work / "private.log"),
        CLOUDFLARE_API_TOKEN=token,
        CLOUDFLARE_ACCOUNT_ID=account,
    )

    def wrangler(*args, secret=None):
        try:
            p = subprocess.run(
                [node, str(wrangler_entry), *args],
                input=(secret + "\n") if secret else None,
                cwd=work,
                env=env,
                capture_output=True,
                text=True,
                timeout=120,
                check=False,
                errors="replace",
            )
        except subprocess.TimeoutExpired:
            raise Refused("Wrangler timeout; outcome unknown") from None
        require(p.returncode == 0, "Wrangler " + args[0] + " failed; outcome requires inspection")
        return p.stdout + p.stderr

    with httpx.Client(
        transport=httpx.HTTPTransport(retries=0, verify=True, trust_env=False),
        follow_redirects=False,
        trust_env=False,
        timeout=httpx.Timeout(30, connect=10),
    ) as client:

        def api(method, path, params=None):
            endpoint = (
                "token_verify"
                if path == "/user/tokens/verify"
                else "zone_inventory"
                if path == "/zones"
                else "worker_settings"
                if path.endswith("/settings")
                else "worker_subdomain"
                if path.endswith("/subdomain")
                else "zone_routes"
                if path.endswith("/workers/routes")
                else "worker_domains"
                if path == base + "/domains"
                else "detach_exact_domain"
                if method == "DELETE" and path.startswith(base + "/domains/")
                else "other"
            )
            record["last_control_endpoint"] = endpoint
            record["last_control_method"] = method
            try:
                res = client.request(
                    method, API + path, params=params, headers={"Authorization": "Bearer " + token}
                )
            except httpx.HTTPError as exc:
                record["control_error"] = type(exc).__name__
                write_json(report, record)
                raise Refused(f"Cloudflare control API {endpoint}: {type(exc).__name__}") from None
            record["last_control_http_status"] = res.status_code
            try:
                return control_response(endpoint, res)
            except Refused as exc:
                if "non-JSON response" in str(exc):
                    record["control_error"] = "non_json_response"
                write_json(report, record)
                raise

        def rows(path, **params):
            result = api("GET", path, params or None)
            require(
                isinstance(result, list) and all(isinstance(x, dict) for x in result),
                "Invalid inventory",
            )
            return result

        def domains():
            return [
                x
                for x in rows(base + "/domains")
                if x.get("service") == WORKER or x.get("hostname", "").lower() == host
            ]

        def remove_exact_domains(zone):
            current = domains()
            for d in current:
                require(
                    d.get("service") == WORKER
                    and d.get("hostname") == host
                    and d.get("zone_id") == zone,
                    "Unexpected domain; manual stop required",
                )
                did = d.get("id", "")
                require(re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", did), "Invalid domain ID")
                api("DELETE", base + "/domains/" + did)
            require(not domains(), "Domain not removed")

        def check(mode, zone, plan=None, keys=()):
            settings = api("GET", script + "/settings")
            bindings = settings.get("bindings")
            require(isinstance(bindings, list), "Bindings unavailable")
            expected = {"PFS_MANAGED_MODE": mode, "PFS_MANAGED_HOST": host}
            if mode != "off":
                expected.update(PFS_SITE_ORIGIN=site, PFS_ACCESS_AUD=audience)
            if plan is not None:
                expected["PFS_MANAGED_PLAN"] = json.dumps(
                    plan, separators=(",", ":"), sort_keys=True
                )
            seen, do_n, r2_n, secrets = {}, 0, 0, set()
            for b in bindings:
                name, kind = b.get("name"), b.get("type")
                if kind == "plain_text" and name in expected:
                    require(name not in seen, "Duplicate Worker variable")
                    seen[name] = b.get("text")
                elif kind == "durable_object_namespace" and name == "PFS_MANAGED_DO":
                    require(
                        b.get("class_name") == "ManagedStorageObject"
                        and b.get("script_name") in (None, WORKER),
                        "Unexpected DO binding",
                    )
                    do_n += 1
                elif kind == "secret_text" and name in keys:
                    secrets.add(name)
                elif kind == "r2_bucket" and name == "PFS_MEDIA" and mode == "serve":
                    require(
                        b.get("bucket_name") == "platform-storage-dev-pilot"
                        and b.get("jurisdiction") == "eu",
                        "EU R2 binding not proven",
                    )
                    r2_n += 1
                else:
                    raise Refused("Unexpected Worker binding")
            require(
                seen == expected
                and do_n == 1
                and r2_n == int(mode == "serve")
                and secrets == set(keys),
                "Worker mode/binding verification failed",
            )
            sub = api("GET", script + "/subdomain")
            require(
                sub.get("enabled") is False and sub.get("previews_enabled") is False,
                "Alternate ingress not disabled",
            )
            for row in rows(f"/zones/{zone}/workers/routes"):
                pattern = row.get("pattern", "").split("://", 1)[-1].split("/", 1)[0].lower()
                require(
                    row.get("script") != WORKER and not fnmatch.fnmatchcase(host, pattern),
                    "Unexpected zone route",
                )
            current = domains()
            if mode == "off":
                require(not current, "Custom domain remains attached")
            else:
                require(
                    len(current) == 1
                    and current[0].get("service") == WORKER
                    and current[0].get("hostname") == host
                    and current[0].get("zone_id") == zone
                    and current[0].get("enabled") is True
                    and current[0].get("previews_enabled") is False,
                    "Exact route not verified",
                )

        # Zone and Worker settings below independently prove the intended
        # target without requiring an extra Account Settings permission.
        verified = api("GET", "/user/tokens/verify")
        require(
            isinstance(verified, dict) and verified.get("status") == "active",
            "Deployment token inactive or invalid",
        )
        expiry = verified.get("expires_on")
        require(isinstance(expiry, str), "Deployment token expiration not verified")
        token_expiry = datetime.fromisoformat(expiry.replace("Z", "+00:00"))
        require(
            token_expiry.tzinfo is not None
            and plan["expires_ms"] + 5 * 60_000
            <= int(token_expiry.timestamp() * 1000)
            <= now_ms() + 7 * 24 * 60 * 60_000,
            "Deployment token expiry outside allowed window",
        )
        zones = rows("/zones", name=site.removeprefix("https://"), **{"account.id": account})
        require(
            len(zones) == 1
            and zones[0].get("status") == "active"
            and (zones[0].get("account") or {}).get("id") == account,
            "Wrong zone",
        )
        zone = zones[0]["id"]
        require(re.fullmatch(r"[a-f0-9]{32}", zone), "Invalid zone ID")
        check("off", zone)
        print("Physical off configuration independently verified.")
        require(
            now_ms() - plan["observed_ms"] <= 10 * 60_000
            and plan["expires_ms"] - now_ms() >= 23 * 60_000,
            "Fresh lease exhausted before activation",
        )

        shared, boot = operator.host.secret, secrets.token_hex(32)
        require(boot != shared, "Independent control credential required")
        _write(work / "off.json", config(account, origin, "off", site_origin=site))
        _write(
            work / "handoff.json",
            handoff_config(account, origin, plan, receipt, site=site, audience=audience),
        )
        require(operator.plan(previous, evidence) == plan, "Review changed")
        if browser:
            browser.check()
        _write(work / "review.json", evidence)
        _write(marker, {"commit": operator.commit, "work": work.name, "result": "attempted"})
        try:
            if browser:
                _write(
                    work / "probe.json",
                    config(account, origin, "probe", site_origin=site, access_aud=audience),
                )
                record["result"] = "access_probe_attempted"
                write_json(report, record)
                wrangler("deploy", "--config", str(work / "probe.json"))
                check("probe", zone)
                time.sleep(60)
                probe_once(origin, site, operator.host.access_id, operator.host.access_secret)
                record["access_probe_confirmed"] = True
                write_json(report, record)
                operator.plan(previous, evidence, deploying=True)
                browser.check()
            record["result"] = "handoff_attempted"
            write_json(report, record)
            for name, value in (("PFS_MANAGED_KEY", shared), ("PFS_MANAGED_BOOTSTRAP_KEY", boot)):
                wrangler("secret", "put", name, "--config", str(work / "off.json"), secret=value)
            wrangler("deploy", "--config", str(work / "handoff.json"))
            check("handoff", zone, plan, ("PFS_MANAGED_KEY", "PFS_MANAGED_BOOTSTRAP_KEY"))
            time.sleep(60)
            operator.handoff(
                previous, evidence, boot, work / "handoff-attempt.json", final=browser is not None
            )
            record["handoff_confirmed"] = True
            write_json(report, record)
            wrangler(
                "secret",
                "delete",
                "PFS_MANAGED_BOOTSTRAP_KEY",
                "--config",
                str(work / "handoff.json"),
            )
            check("handoff", zone, plan, ("PFS_MANAGED_KEY",))
            _write(
                work / "serve.json",
                config(
                    account, origin, "serve", plan, receipt, site_origin=site, access_aud=audience
                ),
            )
            record["result"] = "serve_attempted"
            wrangler("deploy", "--config", str(work / "serve.json"))
            check("serve", zone, plan, ("PFS_MANAGED_KEY",))
            record["result"] = "open_attempted"
            operator.open()
            record["result"] = "window_open"
            write_json(report, record)
            if browser:
                record["site_cycle"] = "browser_attempted_unverified"
                write_json(report, record)
                browser.run(plan["expires_ms"] - 300_000)
                record["site_cycle"] = "verified_synthetic_lifecycle"
                write_json(report, record)
            else:
                print(
                    "Ready. Use the single test button at", site + "/settings/storage", flush=True
                )
                if wait_until(plan["expires_ms"] - 300_000):
                    record["site_cycle"] = "operator_finished_unverified"
        except BaseException:
            record["failure_stage"] = record["result"]
            raise
        finally:
            print("Physical shutdown: do not close the terminal.")
            # Remove exact matched custom domain even if off deploy fails.
            try:
                wrangler("deploy", "--config", str(work / "off.json"))
            except (Exception, KeyboardInterrupt):
                record["off_deployment_unknown"] = True
            try:
                remove_exact_domains(zone)
                record["route_removed"] = True
            except (Exception, KeyboardInterrupt):
                record["route_removed"] = False
            try:
                # Revoke both temporary signing secrets if present, only for this Worker.
                b = api("GET", script + "/settings").get("bindings", [])
                for key in ("PFS_MANAGED_BOOTSTRAP_KEY", "PFS_MANAGED_KEY"):
                    if any(x.get("type") == "secret_text" and x.get("name") == key for x in b):
                        wrangler("secret", "delete", key, "--config", str(work / "off.json"))
                check("off", zone)
                record["off_verified"] = True
            except (Exception, KeyboardInterrupt):
                record["off_verified"] = False
            record["result"] = (
                "physical_off_verified_site_closure_pending"
                if record["off_verified"]
                else "manual_emergency_stop_required"
            )
            write_json(report, record)
            env.pop("CLOUDFLARE_API_TOKEN", None)
            print("OFF verified:", record["off_verified"])
            print("Now disable preparation on both hosts; remove temporary host secrets;")
            print(
                "verify absent R2 objects and revoke temporary Cloudflare deployment + Access tokens."
            )
            print("Do NOT delete any DO namespace. Send only report:", report)

    return 0 if record["off_verified"] else 1


def previous_directory():
    private = Path.home() / ".pfs-owner-smoke-private"
    metadata = _read(private / "owner-smoke-recovery-continuation-attempt.json")
    match = re.fullmatch(
        r"PFS-owner-recovery-continuation-([0-9]{8}-[0-9]{6}-[0-9]{6})\.json",
        metadata.get("report", ""),
    )
    require(match and not private.is_symlink(), "Cannot locate prior receipt")
    return private / match.group(1)


def previous_handoff(private: Path, original: dict) -> dict:
    """Require the completed, expired, unused-or-unverified local handoff receipt.

    The durable transaction independently rejects any earlier data admission.
    """
    marker_path = private / "owner-host-window-after-access-denial.json"
    final_marker = private / "owner-storage-automated-final-attempt.json"
    require(not marker_path.is_symlink() and not final_marker.exists(), "Existing final attempt")
    marker = _read(marker_path)
    work = marker.get("work", "")
    commit = marker.get("commit", "")
    require(
        re.fullmatch(r"host-[a-f0-9]{16}", work)
        and COMMIT.fullmatch(commit)
        and marker == {"commit": commit, "work": work, "result": "attempted"},
        "Previous handoff marker differs",
    )
    folder = private / work
    names = ("result.json", "review.json", "handoff-attempt.json", "handoff-attempt.confirmed.json")
    require(
        not folder.is_symlink() and not any((folder / name).is_symlink() for name in names),
        "Unexpected journal location",
    )
    report, evidence, attempt, confirmed = (_read(folder / name) for name in names)
    require(
        report
        == {
            "control_commit": commit,
            "branch": "main",
            "version": 5,
            "result": "physical_off_verified_site_closure_pending",
            "off_verified": True,
            "site_cycle": "operator_finished_unverified",
            "billing": "requires_delayed_review",
            "last_control_endpoint": "worker_domains",
            "last_control_method": "GET",
            "last_control_http_status": 200,
            "access_probe_confirmed": True,
            "handoff_confirmed": True,
            "route_removed": True,
        },
        "Previous closure not eligible",
    )
    plan = compile_smoke_review(evidence, now_ms=evidence["observed_ms"])
    require(
        attempt == {"result": "attempted", "commit": commit, "plan": plan}
        and confirmed == {"result": "handed_off", "plan": plan}
        and {**plan, "observed_ms": original["observed_ms"], "expires_ms": original["expires_ms"]}
        == original
        and original["expires_ms"] <= plan["observed_ms"] < plan["expires_ms"] < now_ms(),
        "Prior handoff receipt, identity or expiry mismatch",
    )
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true")
    parser.add_argument(
        "--final", action="store_true", help="Automated final handoff after unused expired window"
    )
    parser.add_argument("--prior", type=Path, help="Private directory of the confirmed v5 receipt")
    args = parser.parse_args()
    require(sys.stdin.isatty() and not os.getenv("CI"), "Private terminal required")
    directory = args.prior or previous_directory()
    prior = directory.resolve(strict=True)
    private = prior.parent
    require(
        not directory.is_symlink()
        and (args.final or not (private / "owner-host-window-attempt.json").exists()),
        "Existing attempt or invalid directory",
    )
    previous = _read(prior / "plan.json")
    receipt = _read(prior / "bootstrap-attempt.confirmed.json")
    marker = _read(private / "owner-smoke-recovery-continuation-attempt.json")
    require(
        marker.get("report") == f"PFS-owner-recovery-continuation-{prior.name}.json",
        "Journal mismatch",
    )
    report = _read(Path.home() / "Downloads" / marker["report"])
    require(
        report.get("control_commit") == marker.get("control_commit")
        and report.get("bootstrap_confirmed") is True
        and report.get("off_verified") is True
        and report.get("route_removed") is True
        and report.get("site_cycle") == "not_verified"
        and report.get("safe_reason") == "Vercel configuration timed out"
        and report.get("result") == "physical_off_verified_site_closure_pending",
        "Prior closure not verified",
    )
    require(
        int(datetime.fromisoformat(report["expires_utc"]).timestamp() * 1000)
        == previous["expires_ms"]
        < now_ms(),
        "Prior expiry mismatch",
    )
    if args.final:
        previous = previous_handoff(private, previous)
    commit = git("rev-parse", "HEAD")
    require(
        COMMIT.fullmatch(commit)
        and git("branch", "--show-current") == "main"
        and commit == git("rev-parse", "origin/main")
        and not git("status", "--porcelain"),
        "Use a clean, updated, independently reviewed main",
    )
    origin = receipt["origin"]
    site = (
        os.environ.get("PFS_SITE_ORIGIN") or _read(prior / "serve.json")["vars"]["PFS_SITE_ORIGIN"]
    )
    account = _read(prior / "off.json")["account_id"]
    require(valid_origin(origin, site), "Invalid site")
    handoff_config(account, origin, previous, receipt, site=site, audience=receipt["access_aud"])
    shared = os.environ.get("PFS_MANAGED_KEY", "")
    access_id = os.environ.get("PFS_ACCESS_CLIENT_ID", "")
    access_secret = os.environ.get("PFS_ACCESS_CLIENT_SECRET", "")
    require(
        ACCESS_ID.fullmatch(access_id)
        and ACCESS_SECRET.fullmatch(access_secret)
        and HEX64.fullmatch(shared),
        "Private host credentials missing",
    )
    host = ManagedSettings(
        origin,
        shared,
        previous["epoch"],
        0,
        access_id,
        access_secret,
        tuple(previous["actors"]),
        True,
    )
    operator = HostOperator(host, commit, site)
    operator.check()
    print("Production hosts agree. No storage operation or lease.")
    if not args.run:
        return 0
    require(os.name == "nt", "Live operator requires Windows")
    pkg = private / "reviewed-wrangler" / "node_modules" / "wrangler"
    meta = json.loads((pkg / "package.json").read_text(encoding="utf-8"))
    entry = (pkg / meta["bin"]["wrangler"]).resolve()
    require(
        meta["version"] == VERSION and entry.is_relative_to(pkg.resolve()) and entry.is_file(),
        "Reviewed local Wrangler required",
    )
    token = masked("Temporary deployment token: ")
    require(re.fullmatch("[A-Za-z0-9_-]{30,256}", token), "Invalid deployment token")
    print(
        "One synthetic cycle only. No intentional paid usage. Prior keys revoked, billing checked,"
    )
    print("provider lag and free service exhaustion risks accepted. Keep this terminal open.")
    require(input("Type RUN to authorize after independent review: ") == "RUN", "Cancelled")

    def run(browser=None):
        path = (
            Path.home()
            / "Downloads"
            / ("PFS-automated-review.json" if browser else "PFS-host-review.json")
        )
        # Recheck hosts after the Owner is ready, before any timed evidence.
        operator.check()
        evidence, plan = wait_review(path, operator, previous)
        require(
            commit == git("rev-parse", "HEAD") and not git("status", "--porcelain"),
            "Checkout changed",
        )
        return deploy(
            operator,
            previous,
            receipt,
            account,
            token,
            private,
            entry,
            evidence,
            plan,
            browser=browser,
        )

    if args.final:
        with OwnerBrowser(site) as browser:
            return run(browser)
    return run()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (Refused, Disabled) as exc:
        raise SystemExit(str(exc)) from None
    except (Exception, KeyboardInterrupt):
        raise SystemExit(
            "Stopped. Inspect the private result. Never replay an attempted deployment."
        ) from None
