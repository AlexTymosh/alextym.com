"""Exercise the actual host admission adapter with synthetic Firebase claims."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException, Request

from app.security import firebase_identity, platform_storage_access

OWNER = "pinned-owner"
MEMBER = "admitted-member"


def request(*values: str) -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/not-mounted",
            "query_string": b"uid=pinned-owner",
            "headers": [
                *((b"authorization", value.encode("latin-1")) for value in values),
                (b"x-user-id", OWNER.encode()),
            ],
        }
    )


def claims(uid: str) -> dict:
    return {"uid": uid, "firebase": {"sign_in_provider": "password"}}


def active(uid: str) -> dict:
    return {"uid": uid, "status": "active", "schema_version": 1, "password_state": "user_set"}


class StorageHostIdentityTests(unittest.TestCase):
    def setUp(self) -> None:
        env = patch.dict(
            os.environ,
            {"PORTFOLIO_LAB_ENABLED": "true", "PORTFOLIO_LAB_OWNER_UID": OWNER},
        )
        env.start()
        self.addCleanup(env.stop)
        self.id_token = self.enterContext(patch.object(firebase_identity, "verify_id_token"))
        self.cookie = self.enterContext(patch.object(firebase_identity, "verify_session_cookie"))
        self.record = self.enterContext(patch.object(firebase_identity, "load_lab_identity"))
        self.subject = self.enterContext(
            patch.object(firebase_identity, "has_current_oauth_subject")
        )
        self.id_token.return_value = claims(MEMBER)
        self.cookie.return_value = claims(OWNER)
        self.record.return_value = active(MEMBER)

    def denied(self, call, incoming: Request, status: int) -> None:
        with self.assertRaises(HTTPException) as exc:
            call(incoming)
        self.assertEqual(exc.exception.status_code, status)

    def test_member_can_identify_self_but_not_assume_owner(self) -> None:
        incoming = request("Bearer fixture")
        self.assertEqual(platform_storage_access.require_storage_account_identity(incoming), MEMBER)
        self.denied(platform_storage_access.require_storage_owner_identity, incoming, 404)
        self.cookie.assert_not_called()
        self.record.assert_called_with(MEMBER)

    def test_pinned_owner_session_and_exact_credential_kind(self) -> None:
        self.assertEqual(
            platform_storage_access.require_storage_owner_identity(
                request("FirebaseSession fixture")
            ),
            OWNER,
        )
        self.cookie.assert_called_once_with("fixture")
        self.id_token.assert_not_called()
        self.record.assert_not_called()

    def test_bad_headers_never_invoke_verifier(self) -> None:
        for values in (
            (),
            ("Bearer one", "FirebaseSession two"),
            ("Bearer ",),
            ("Basic abc",),
            ("Bearer one two",),
            ("Bearer a,b",),
            ("Bearer a\t",),
            ("Bearer \xe9",),
            ("Bearer " + "a" * 8193,),
        ):
            with self.subTest(values=values[:1]):
                self.denied(
                    platform_storage_access.require_storage_account_identity,
                    request(*values),
                    401,
                )
        self.id_token.assert_not_called()
        self.cookie.assert_not_called()
        self.record.assert_not_called()

    def test_revoked_token_does_not_fall_back(self) -> None:
        self.id_token.side_effect = RuntimeError("secret SDK fixture")
        with self.assertRaises(HTTPException) as exc:
            platform_storage_access.require_storage_account_identity(request("Bearer fixture"))
        self.assertEqual(exc.exception.status_code, 401)
        self.assertNotIn("secret", str(exc.exception.detail))
        self.cookie.assert_not_called()
        self.record.assert_not_called()

    def test_lab_disable_or_absent_owner_denies_before_verifier(self) -> None:
        for field, value, status in (
            ("PORTFOLIO_LAB_ENABLED", "false", 404),
            ("PORTFOLIO_LAB_OWNER_UID", "", 503),
        ):
            with patch.dict(os.environ, {field: value}):
                self.denied(
                    platform_storage_access.require_storage_account_identity,
                    request("Bearer fixture"),
                    status,
                )
        self.id_token.assert_not_called()
        self.record.assert_not_called()

    def test_invalid_admission_and_reserved_uid_are_denied(self) -> None:
        for record in (None, {**active(MEMBER), "status": "invited"}):
            self.record.return_value = record
            self.denied(
                platform_storage_access.require_storage_account_identity,
                request("Bearer fixture"),
                403,
            )
        for uid in (".", "..", "demo-member", "__reserved__", "space uid", "x\x7f", "x" * 129):
            with self.subTest(uid=uid):
                self.id_token.return_value = claims(uid)
                self.record.return_value = active(uid)
                self.denied(
                    platform_storage_access.require_storage_account_identity,
                    request("Bearer fixture"),
                    403,
                )

    def test_changed_oauth_binding_is_not_a_storage_identity(self) -> None:
        self.id_token.return_value = {
            "uid": MEMBER,
            "firebase": {
                "sign_in_provider": "github.com",
                "identities": {"github.com": ["subject"]},
            },
        }
        self.record.return_value = {
            **active(MEMBER),
            "oauth_provider_subjects": {"github.com": "subject"},
        }
        self.subject.return_value = False
        self.denied(
            platform_storage_access.require_storage_account_identity,
            request("Bearer fixture"),
            403,
        )
        self.subject.return_value = True
        self.assertEqual(
            platform_storage_access.require_storage_account_identity(request("Bearer fixture")),
            MEMBER,
        )
