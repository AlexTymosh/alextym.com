"""Host identity adapter for managed storage entry points.

This is an identity boundary, not a storage permit. The managed gateway
uses it only after bounded ingress and durable storage admission. The
reviewed cohort, admin privilege and ownership are independently enforced.
"""

from __future__ import annotations

import os

from fastapi import HTTPException, Request

from app.security.firebase_identity import require_lab_identity

_RESERVED_UIDS = frozenset({".", "..", "demo-member"})


def _personal_uid(value: object) -> str:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 128
        or value in _RESERVED_UIDS
        or (value.startswith("__") and value.endswith("__"))
        or "/" in value
        or any(ord(char) < 32 or char.isspace() or ord(char) == 127 for char in value)
    ):
        raise HTTPException(403, "Personal account required")
    return value


def require_storage_account_identity(request: Request) -> str:
    """Return the verified personal UID, never a body/query/forwarded identity."""
    headers = request.headers.getlist("authorization")
    if len(headers) != 1:
        raise HTTPException(401, "Verified Firebase credential required")
    scheme, sep, token = headers[0].partition(" ")
    if (
        not sep
        or scheme.lower() not in {"bearer", "firebasesession"}
        or not 1 <= len(token) <= 8192
        or any(ord(char) <= 32 or ord(char) >= 127 or char == "," for char in token)
    ):
        raise HTTPException(401, "Verified Firebase credential required")
    # The existing verifier checks signature, revocation and current admission.
    # Do not use the historical require_owner_identity alias: it admits members.
    identity = require_lab_identity(request)
    return _personal_uid(identity.get("uid"))


def require_storage_owner_identity(request: Request) -> str:
    """Require the configured Owner UID in addition to current admission."""
    uid = require_storage_account_identity(request)
    owner = os.getenv("PORTFOLIO_LAB_OWNER_UID", "").strip()
    if not owner or uid != owner:
        raise HTTPException(404, "Not found")
    return uid
