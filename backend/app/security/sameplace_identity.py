"""Host-owned credential verification and Firebase composition; no room policy."""

import os
import time
from fastapi import HTTPException, Request
from app.security import firebase_identity as firebase
from app.security.lab_admission import (
    OAUTH_PROVIDERS,
    admission_decision,
    oauth_subject,
    sign_in_provider,
)


_storage_recorder = None


def configure_sameplace_storage_metrics(recorder):
    """Bind the host-owned identity adapter to a public telemetry callback."""
    global _storage_recorder
    _storage_recorder = recorder


def _record_storage(operation, metric, amount=1):
    recorder = _storage_recorder
    if recorder is not None:
        recorder(operation, metric, amount)


def sameplace_enabled() -> bool:
    return os.getenv("PORTFOLIO_LAB_ENABLED") == "true" and os.getenv("SAMEPLACE_ENABLED") == "true"


def credential_failure(error: Exception) -> tuple[int, str]:
    """Fail closed without treating provider transport failures as invalid membership.

    CertificateFetchError may subclass InvalidIdTokenError: check the concrete
    SDK exception type, rather than its invalid-token base class.
    """
    name = type(error).__name__
    if name in {
        "RevokedIdTokenError",
        "RevokedSessionCookieError",
        "UserDisabledError",
        "UserNotFoundError",
    }:
        return 403, "ACCESS_DENIED"
    if name in {
        "InvalidIdTokenError",
        "InvalidSessionCookieError",
        "ExpiredIdTokenError",
        "ExpiredSessionCookieError",
    } or isinstance(error, ValueError):
        return 401, "AUTH_REQUIRED"
    return 503, "IDENTITY_UNAVAILABLE"


def require_sameplace_identity(request: Request) -> dict:
    if not sameplace_enabled():
        raise HTTPException(404, "Not found")
    owner = os.getenv("PORTFOLIO_LAB_OWNER_UID", "").strip()
    if not owner:
        raise HTTPException(503, "IDENTITY_UNAVAILABLE")
    scheme, sep, token = request.headers.get("authorization", "").partition(" ")
    if (
        not sep
        or scheme.lower() not in {"bearer", "firebasesession"}
        or not 1 <= len(token) <= 8192
    ):
        raise HTTPException(401, "AUTH_REQUIRED")
    try:
        claims = (
            firebase.verify_id_token(token)
            if scheme.lower() == "bearer"
            else firebase.verify_session_cookie(token)
        )
    except Exception as exc:
        status, code = credential_failure(exc)
        raise HTTPException(
            status, code, headers={"Retry-After": "60"} if status == 503 else None
        ) from exc
    uid = claims.get("uid")
    provider = sign_in_provider(claims)
    if (
        not isinstance(uid, str)
        or not 1 <= len(uid) <= 128
        or "/" in uid
        or any(ord(c) < 32 for c in uid)
    ):
        raise HTTPException(403, "ACCESS_DENIED")
    if provider != "password" and provider not in OAUTH_PROVIDERS:
        raise HTTPException(403, "ACCESS_DENIED")
    email = claims.get("email")
    verified_email = (
        email
        if claims.get("email_verified") is True and isinstance(email, str) and 0 < len(email) <= 254
        else None
    )
    try:
        subject = oauth_subject(claims, provider)
        if uid == owner and provider == "password":
            return {"uid": uid, "verified_email": verified_email, "platform_owner": True}
        _record_storage("authorization", "document_reads")
        record = firebase.load_lab_identity(uid)
        if record is None and uid != owner:
            # A new, verified Firebase account may only prove identity here.
            # No global admission/grant is created. Object membership is checked in the project.
            allowed = verified_email is not None
        else:
            # Never use the room-only route to bypass an explicit Lab denial, password expiry or provider binding.
            allowed = (
                admission_decision(
                    uid,
                    owner,
                    provider,
                    record,
                    int(time.time() * 1000),
                    claims.get("auth_time"),
                    subject,
                )
                == "allowed"
            )
        if allowed and provider != "password":
            allowed = firebase.has_current_oauth_subject(uid, provider, subject)
    except Exception as exc:
        raise HTTPException(503, "IDENTITY_UNAVAILABLE", headers={"Retry-After": "60"}) from exc
    if not allowed:
        raise HTTPException(403, "ACCESS_DENIED")
    return {"uid": uid, "verified_email": verified_email, "platform_owner": uid == owner}


def sameplace_directory_access(uid: str) -> bool | None:
    """Specific UID policy for discovery; no enumeration and no new grants."""
    from app.security.project_grants import load_project_grant, project_grant_role

    if uid == os.getenv("PORTFOLIO_LAB_OWNER_UID", "").strip():
        return True
    _record_storage("authorization", "document_reads")
    record = firebase.load_lab_identity(uid)
    if record is not None and (
        record.get("uid") != uid
        or record.get("status") != "active"
        or record.get("schema_version") != 1
    ):
        return None
    _record_storage("authorization", "document_reads")
    grant = load_project_grant("sameplace", uid)
    return project_grant_role(uid, "sameplace", grant, int(time.time() * 1000)) is not None


def sameplace_directory_roster(only_uid=None):
    """Bounded grant-scoped roster; account fields stay on the server until projected."""
    from firebase_admin import auth, firestore
    from google.cloud.firestore_v1.base_query import FieldFilter
    from app.security.project_grants import grant_document, project_grant_role
    from urllib.parse import urlsplit

    owner = os.getenv("PORTFOLIO_LAB_OWNER_UID", "").strip()
    app = firebase._firebase_app()
    db = firestore.client(app=app)
    now = int(time.time() * 1000)
    collection = db.collection("portfolio_lab_projects").document("sameplace").collection("grants")
    if only_uid is None:
        rows = list(
            collection.where(filter=FieldFilter("status", "==", "active"))
            .limit(201)
            .stream(timeout=5.0)
        )
        _record_storage("profiles", "document_reads", max(1, len(rows)))
        _record_storage("profiles", "documents_returned", len(rows))
        if len(rows) > 200:
            raise HTTPException(503, "DIRECTORY_LIMIT")
        uids = [
            row.id for row in rows if project_grant_role(row.id, "sameplace", row.to_dict(), now)
        ]
        if owner and owner not in uids:
            uids.append(owner)
    elif isinstance(only_uid, tuple):
        # Internal room presentation adapter: explicit bounded UIDs, no global scan.
        requested = list(dict.fromkeys(only_uid))
        if len(requested) > 200:
            raise HTTPException(503, "DIRECTORY_LIMIT")
        refs = [grant_document(db, "sameplace", uid) for uid in requested if uid != owner]
        _record_storage("profiles", "document_reads", len(refs))
        grants = {row.id: row.to_dict() for row in db.get_all(refs, timeout=5.0)} if refs else {}
        uids = [
            uid
            for uid in requested
            if (uid == owner and owner)
            or project_grant_role(uid, "sameplace", grants.get(uid), now)
        ]
    elif only_uid == owner and owner:
        uids = [owner]
    else:
        _record_storage("profiles", "document_reads")
        snapshot = grant_document(db, "sameplace", only_uid).get(timeout=5.0)
        uids = (
            [only_uid] if project_grant_role(only_uid, "sameplace", snapshot.to_dict(), now) else []
        )
    if not uids:
        return []
    _record_storage("profiles", "document_reads", len(uids))
    identities = {
        row.id: row.to_dict()
        for row in db.get_all(
            [db.collection("portfolio_lab_identities").document(uid) for uid in uids], timeout=5.0
        )
        if row.exists
    }
    uids = [
        uid
        for uid in uids
        if uid == owner
        or uid not in identities
        or (
            identities[uid].get("uid") == uid
            and identities[uid].get("schema_version") == 1
            and identities[uid].get("status") == "active"
        )
    ]
    if not uids:
        return []
    _record_storage("profiles", "document_reads", len(uids))
    profiles = {
        row.id: row.to_dict()
        for row in db.get_all(
            [db.collection("portfolio_lab_profiles").document(uid) for uid in uids], timeout=5.0
        )
        if row.exists
    }
    result = []
    for start in range(0, len(uids), 100):
        users = auth.get_users(
            [auth.UidIdentifier(uid) for uid in uids[start : start + 100]], app=app
        ).users
        for account in users:
            if account.disabled:
                continue
            stored = profiles.get(account.uid, {})
            names = [stored.get("first_name"), stored.get("last_name")]
            name = " ".join(
                part.strip() for part in names if isinstance(part, str) and part.strip()
            )
            name = name or (account.display_name or "").strip()
            photo = None
            if stored.get("avatar_source") == "upload":
                candidate = stored.get("avatar_data_url")
                if (
                    isinstance(candidate, str)
                    and len(candidate) <= 140000
                    and candidate.startswith("data:image/webp;base64,")
                ):
                    photo = candidate
            elif stored.get("avatar_source") != "none":
                candidate = account.photo_url
                if isinstance(candidate, str) and len(candidate) <= 2048:
                    try:
                        parsed = urlsplit(candidate)
                        if (
                            parsed.scheme == "https"
                            and parsed.hostname
                            and parsed.port in (None, 443)
                            and not parsed.username
                            and not parsed.password
                            and (
                                parsed.hostname == "googleusercontent.com"
                                or parsed.hostname.endswith(".googleusercontent.com")
                            )
                        ):
                            photo = candidate
                    except ValueError:
                        pass
            result.append(
                {
                    "uid": account.uid,
                    "name": name[:80],
                    "email": account.email or "",
                    "photo_url": photo,
                }
            )
    return result


def sameplace_database():
    from firebase_admin import firestore

    return firestore.client(app=firebase._firebase_app()), firestore.transactional
