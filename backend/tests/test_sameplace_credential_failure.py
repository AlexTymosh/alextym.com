from app.security.sameplace_identity import credential_failure


def test_identity_provider_failure_is_retryable_but_not_authorized():
    assert credential_failure(RuntimeError("provider")) == (503, "IDENTITY_UNAVAILABLE")
    assert credential_failure(TimeoutError()) == (503, "IDENTITY_UNAVAILABLE")
    assert credential_failure(type("CertificateFetchError", (Exception,), {})()) == (
        503,
        "IDENTITY_UNAVAILABLE",
    )


def test_invalid_expired_and_revoked_credentials_remain_closed():
    for name in ("InvalidSessionCookieError", "ExpiredSessionCookieError", "ExpiredIdTokenError"):
        assert credential_failure(type(name, (Exception,), {})()) == (401, "AUTH_REQUIRED")
    for name in ("RevokedSessionCookieError", "RevokedIdTokenError", "UserDisabledError"):
        assert credential_failure(type(name, (Exception,), {})()) == (403, "ACCESS_DENIED")
