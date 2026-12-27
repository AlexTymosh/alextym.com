import hashlib
import hmac
import time
import unittest
from io import BytesIO
from uuid import uuid4

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from app.platform_storage.activation_operator import cohort_hashes, config, probe_once, template
from app.platform_storage.activation_review import CEILINGS, GATES, compile_review
from app.platform_storage.domain import Disabled, Invalid
from app.platform_storage.managed_client import (
    ManagedClient,
    ManagedReply,
    ManagedSettings,
    account_hash,
)
from app.platform_storage.managed_gateway import build_managed_router, isolated_images


def evidence():
    now = int(time.time() * 1000)
    bounds = {
        "worker_requests": 1000,
        "do_requests": 1000,
        "do_duration_gb_s": 1000,
        "do_rows_read": 5000,
        "do_rows_written": 5000,
        "do_storage_bytes": 10_000_000,
        "firestore_reads": 1000,
        "firestore_writes": 1000,
        "firestore_storage_bytes": 1_000_000,
        "firestore_egress_bytes": 10_000_000,
        "firebase_auth_attempts": 1000,
        "render_egress_bytes": 1_000_000_000,
        "vercel_transfer_bytes": 1_000_000_000,
        "vercel_function_invocations": 1000,
    }
    return {
        "epoch": uuid4().hex,
        "actors": [account_hash("owner"), account_hash("member")],
        "account_scope": "ab" * 32,
        "observed_ms": now,
        "expires_ms": now + 600_000,
        "gates": dict.fromkeys(GATES, True),
        "rows": {
            k: {
                "allowance": v,
                "used_upper": 100,
                "competing_upper": 100,
                "unmetered_upper": 100,
                "period_end_ms": now + 3_600_000,
            }
            for k, v in CEILINGS.items()
        },
        "r2_a_multiplier": 2,
        "r2_b_multiplier": 2,
        "cost_bounds": bounds,
    }


class ReviewTests(unittest.TestCase):
    def test_exact_budget_and_unknown_denied(self):
        e = evidence()
        p = compile_review(e, now_ms=e["observed_ms"])
        self.assertEqual(p["stop"]["calls"], 90)
        self.assertEqual(p["stop"]["r2_a"], 180)
        self.assertEqual(p["stop"]["r2_bytes"], p["allocation"]["r2_bytes"] * 90 // 100)
        e["gates"]["account_history_and_lag_bounded"] = False
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"])

    def test_missing_dimension_and_lag(self):
        e = evidence()
        e["rows"].pop("firestore_reads")
        with self.assertRaises(Invalid):
            compile_review(e, now_ms=e["observed_ms"])
        e = evidence()
        e["rows"]["r2_a"]["unmetered_upper"] = 1_000_000
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"])

    def test_crossing_period_and_unbounded_ingress(self):
        e = evidence()
        e["rows"]["do_duration_gb_s"]["period_end_ms"] = e["expires_ms"] - 1
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"])
        e = evidence()
        e["cost_bounds"]["do_rows_written"] = 100_000
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"])

    def test_lease_extension_never_changes_caps_or_identity(self):
        e = evidence()
        p = compile_review(e, now_ms=e["observed_ms"])
        e["observed_ms"] += 1000
        e["expires_ms"] += 1000
        renewed = compile_review(e, now_ms=e["observed_ms"], previous=p)
        self.assertEqual(renewed["stop"], p["stop"])
        self.assertEqual(renewed["allocation"], p["allocation"])
        e["epoch"] = uuid4().hex
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"], previous=p)

    def test_private_cohort_hashes_reserve_owner_first(self):
        self.assertEqual(
            cohort_hashes("owner", ["member"]), [account_hash("owner"), account_hash("member")]
        )
        for members in (["owner"], ["demo-member"], ["foo/bar"], ["bad uid"], ["member"] * 8):
            with self.assertRaises(Invalid):
                cohort_hashes("owner", members)

    def test_cohort_schema_and_renewal_are_fail_closed(self):
        e = evidence()
        previous = compile_review(e, now_ms=e["observed_ms"])
        for actors in (
            [],
            ["bad"],
            [account_hash("owner")] * 2,
            [account_hash(str(i)) for i in range(9)],
        ):
            with self.assertRaises(Invalid):
                compile_review({**e, "actors": actors}, now_ms=e["observed_ms"])
        e["observed_ms"] += 1
        e["expires_ms"] += 1
        e["actors"] = [account_hash("other")]
        with self.assertRaises(Disabled):
            compile_review(e, now_ms=e["observed_ms"], previous=previous)

    def test_config_is_disabled_and_serve_requires_matching_bootstrap(self):
        account = "ab" * 16
        origin = "https://storage.fixture.example"
        t = template(account)
        self.assertTrue(all(value is False for value in t["gates"].values()))
        self.assertTrue(all(row["allowance"] is None for row in t["rows"].values()))
        options = {
            "site_origin": "https://fixture.example",
            "access_aud": "12" * 32,
        }
        off = config(account, origin, "off", **options)
        self.assertFalse(off["workers_dev"])
        self.assertNotIn("r2_buckets", off)
        self.assertEqual(off["routes"], [])
        probe = config(account, origin, "probe", **options)
        self.assertFalse(probe["workers_dev"])
        self.assertNotIn("r2_buckets", probe)
        self.assertNotIn("PFS_MANAGED_PLAN", probe["vars"])
        self.assertNotIn("PFS_ACCESS_OWNER_EMAIL_HASH", probe["vars"])
        self.assertEqual(t["actors"], [])
        with self.assertRaises(Invalid):
            config(account, "https://storage.attacker.example", "probe", **options)
        e = evidence()
        e["account_scope"] = t["account_scope"]
        p = compile_review(e, now_ms=e["observed_ms"])
        self.assertNotIn("r2_buckets", config(account, origin, "bootstrap", p, **options))
        with self.assertRaises(Disabled):
            config(account, origin, "serve", p, **options)
        receipt = {
            "result": "initialized",
            "v": 3,
            "actors": p["actors"],
            "epoch": p["epoch"],
            "account_scope": p["account_scope"],
            "origin": origin,
            "access_aud": options["access_aud"],
        }
        for incompatible in ({**receipt, "v": 2}, {**receipt, "actors": ["ff" * 32]}):
            with self.assertRaises(Disabled):
                config(account, origin, "serve", p, incompatible, **options)
        serve = config(account, origin, "serve", p, receipt, **options)
        self.assertEqual(serve["r2_buckets"][0]["jurisdiction"], "eu")
        self.assertFalse(serve["r2_buckets"][0]["remote"])
        self.assertFalse(serve["preview_urls"])
        self.assertFalse(serve["workers_dev"])
        self.assertEqual(
            serve["routes"], [{"pattern": "storage.fixture.example", "custom_domain": True}]
        )
        with self.assertRaises(Disabled):
            config(account, origin, "serve", {**p, "v": 2}, receipt, **options)

    def test_disabled_default_and_missing_approval(self):
        self.assertIsNone(ManagedSettings.from_env({}))
        with self.assertRaises(Disabled):
            ManagedSettings.from_env({"PLATFORM_STORAGE_MANAGED_ENABLED": "true"})
        e = {
            "PLATFORM_STORAGE_MANAGED_ENABLED": "true",
            "PFS_MANAGED_RELEASE_APPROVAL": "ACCOUNT_PILOT_V3_VERIFIED_BOUNDS",
            "PORTFOLIO_LAB_ENABLED": "true",
            "PORTFOLIO_LAB_OWNER_UID": "owner",
            "PFS_MANAGED_ACTORS": ",".join([account_hash("owner"), account_hash("member")]),
            "PFS_MANAGED_WORKER_ORIGIN": "https://storage.fixture.example",
            "PFS_MANAGED_KEY": "ab" * 32,
            "PFS_SITE_ORIGIN": "https://fixture.example",
            "PFS_ACCESS_CLIENT_ID": "synthetic.access",
            "PFS_ACCESS_CLIENT_SECRET": "cd" * 32,
            "PFS_MANAGED_EPOCH": uuid4().hex,
            "PFS_MANAGED_EXPIRES_MS": str(int(time.time() * 1000) + 60_000),
        }
        config = ManagedSettings.from_env(e)
        client = ManagedClient(config)
        self.assertTrue(client.actor_allowed("member"))
        self.assertFalse(client.actor_allowed("member", admin=True))
        self.assertFalse(client.actor_allowed("outsider"))
        self.assertTrue(client.actor_allowed("owner", admin=True))
        with self.assertRaises(Disabled):
            ManagedSettings.from_env({**e, "PFS_MANAGED_ACTORS": account_hash("member")})
        with self.assertRaises(Disabled):
            ManagedSettings.from_env(
                {**e, "PFS_MANAGED_RELEASE_APPROVAL": "OWNER_PILOT_V2_VERIFIED_BOUNDS"}
            )
        self.assertNotIn(e["PFS_MANAGED_KEY"], repr(config))
        self.assertNotIn(e["PFS_ACCESS_CLIENT_SECRET"], repr(ManagedSettings.from_env(e)))
        with self.assertRaises(Invalid):
            ManagedSettings.from_env({**e, "PFS_ACCESS_CLIENT_ID": ""})
        e["PFS_MANAGED_WORKER_ORIGIN"] += "/redirect"
        with self.assertRaises(Invalid):
            ManagedSettings.from_env(e)


class TransportTests(unittest.TestCase):
    def test_protected_probe_one_request_no_redirect(self):
        seen = []

        def handle(request):
            seen.append(request)
            self.assertEqual(str(request.url), "https://storage.fixture.example/v3/service/probe")
            self.assertEqual(request.headers["cf-access-client-id"], "synthetic.access")
            self.assertEqual(request.headers["cf-access-client-secret"], "cd" * 32)
            return httpx.Response(
                200,
                stream=httpx.ByteStream(b'{"authenticated":true,"mode":"probe"}'),
                headers={"content-type": "application/json"},
            )

        args = (
            "https://storage.fixture.example",
            "https://fixture.example",
            "synthetic.access",
            "cd" * 32,
        )
        probe_once(*args, transport=httpx.MockTransport(handle))
        self.assertEqual(len(seen), 1)
        with self.assertRaises(Disabled):
            probe_once(
                *args,
                transport=httpx.MockTransport(
                    lambda request: httpx.Response(
                        302, headers={"Location": "https://other.example"}
                    )
                ),
            )
        with self.assertRaises(Invalid):
            probe_once(
                "https://storage.other.example", *args[1:], transport=httpx.MockTransport(handle)
            )
        self.assertEqual(len(seen), 1)

    def test_signed_request_once_and_no_redirect(self):
        secret = "ab" * 32
        config = ManagedSettings(
            "https://storage.fixture.example",
            secret,
            uuid4().hex,
            int(time.time() * 1000) + 60_000,
            "synthetic.access",
            "cd" * 32,
        )
        seen = []

        def handle(request):
            seen.append(request)
            self.assertEqual(request.headers["cf-access-client-id"], config.access_id)
            self.assertEqual(request.headers["cf-access-client-secret"], config.access_secret)
            signed = f"pfs-managed-v3\n{request.headers['x-pfs-time']}\n{request.headers['x-pfs-nonce']}\n{hashlib.sha256(request.content).hexdigest()}".encode()
            self.assertEqual(
                request.headers["x-pfs-signature"],
                hmac.new(bytes.fromhex(secret), signed, hashlib.sha256).hexdigest(),
            )
            return httpx.Response(302, headers={"Location": "https://invalid.example"})

        client = ManagedClient(config, transport=httpx.MockTransport(handle))
        with self.assertRaises(Disabled):
            client.request("usage")
        self.assertEqual(len(seen), 1)
        with self.assertRaises(Invalid):
            client.request("read")
        permit = client.delivery(
            ticket=uuid4().hex, owner="ef" * 32, asset=uuid4().hex, variant="portrait"
        )
        signature = f"pfs-managed-v3\n{permit['time']}\n{permit['nonce']}\n{hashlib.sha256(permit['body'].encode()).hexdigest()}".encode()
        self.assertEqual(
            permit["signature"],
            hmac.new(bytes.fromhex(secret), signature, hashlib.sha256).hexdigest(),
        )
        self.assertNotIn(config.access_secret, str(permit))
        self.assertNotIn(secret, str(permit))
        self.assertEqual(len(seen), 1)
        media_client = ManagedClient(
            config,
            transport=httpx.MockTransport(
                lambda request: httpx.Response(
                    200, content=b"image", headers={"content-type": "image/webp"}
                )
            ),
        )
        with self.assertRaises(Disabled):
            media_client.request("status")

    def test_image_subprocess_produces_real_variants(self):
        buffer = BytesIO()
        Image.new("RGB", (32, 24), "blue").save(buffer, "PNG")
        result = isolated_images(buffer.getvalue())
        self.assertEqual(set(result), {"avatar", "portrait"})
        with self.assertRaises(Invalid):
            isolated_images(b"invalid")


class GatewayTests(unittest.TestCase):
    def test_precharge_before_auth_and_denial(self):
        events = []
        ticket = uuid4().hex

        class Client:
            def admit(self, action):
                events.append("admit:" + action)
                return ticket

            def actor_allowed(self, uid, *, admin=False):
                return uid == "owner" if admin else uid in {"owner", "member"}

            def owner(self, uid):
                return account_hash(uid)

            def delivery(self, **fields):
                events.append("permit")
                self.fields = fields
                return {"body": "test", "time": "test", "nonce": "test", "signature": "test"}

            def request(self, action, **fields):
                events.append("wire:" + action)
                self.fields = fields
                return ManagedReply(200, b'{"state":"ready"}', "application/json")

        def verify(request):
            events.append("auth")
            uid = request.headers["authorization"].removeprefix("Bearer ")
            if uid == "unverified":
                raise HTTPException(401)
            return uid

        client = Client()
        app = FastAPI()
        app.include_router(build_managed_router(client, verify))
        with TestClient(app) as http:
            status = "/api/platform/files/v1/assets/" + uuid4().hex
            self.assertEqual(http.get(status).status_code, 401)
            self.assertEqual(events, [])
            self.assertEqual(
                http.get(status, headers={"Authorization": "Bearer outsider"}).status_code, 404
            )
            self.assertEqual(events, ["admit:status", "auth"])
            events.clear()
            self.assertEqual(
                http.get(status, headers={"Authorization": "Bearer owner"}).status_code, 200
            )
            self.assertEqual(events, ["admit:status", "auth", "wire:status"])
            self.assertEqual(client.fields["ticket"], ticket)
            events.clear()
            url = status + "/variants/portrait/delivery"
            self.assertEqual(http.get(status + "/variants/portrait").status_code, 404)
            self.assertEqual(
                http.post(url, headers={"Authorization": "Bearer outsider"}).status_code, 404
            )
            self.assertEqual(events, ["admit:read", "auth"])
            events.clear()
            response = http.post(url, headers={"Authorization": "Bearer owner"})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["cache-control"], "private, no-store")
            self.assertEqual(response.json()["body"], "test")
            self.assertEqual(events, ["admit:read", "auth", "permit"])
            self.assertEqual(client.fields["ticket"], ticket)
            events.clear()
            response = http.post(url, headers={"Authorization": "Bearer member"})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(client.fields["owner"], account_hash("member"))
            events.clear()
            for path, method in (("/admin/usage", "GET"), ("/admin/stop", "POST")):
                response = http.request(
                    method,
                    "/api/platform/files/v1" + path,
                    headers={"Authorization": "Bearer member"},
                )
                self.assertEqual(response.status_code, 404)
            self.assertEqual(events, ["admit:usage", "auth", "admit:stop", "auth"])


if __name__ == "__main__":
    unittest.main()
