"""HTTP boundary acceptance in a separate, explicitly constructed test app."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_platform_storage_offline_file_service import make_service, publish
from test_platform_storage_offline_upload_service import Fixture

from app.platform_storage.domain import Forbidden, State
from app.platform_storage.offline_gateway import build_offline_account_router


def setup():
    f = Fixture()
    receipt = f.upload()

    def verify(header):
        if header not in ("Bearer synthetic", "FirebaseSession synthetic"):
            raise Forbidden("private verifier detail")
        return f.uid

    service = make_service(f, verify_actor=verify)
    app = FastAPI()
    app.include_router(build_offline_account_router(service))
    client = TestClient(app)
    path = f"/api/platform/files/v1/assets/{receipt.asset_id}"
    return f, receipt.asset_id, client, path


AUTH = {"Authorization": "Bearer synthetic"}


def test_status_and_ready_only_webp_no_store():
    f, aid, client, path = setup()
    status = client.get(path, headers=AUTH)
    assert status.status_code == 200 and status.json()["state"] == State.STORED.value
    assert set(status.json()) == {"asset_id", "operation_id", "state", "revision"}
    assert status.headers["cache-control"] == "private, no-store"
    assert client.get(path + "/variants/avatar", headers=AUTH).status_code == 404
    publish(f, aid)
    photo = client.get(path + "/variants/avatar", headers=AUTH)
    assert photo.status_code == 200 and photo.headers["content-type"] == "image/webp"
    assert photo.content[:4] == b"RIFF" and photo.content[8:12] == b"WEBP"
    assert photo.headers["x-content-type-options"] == "nosniff"
    assert photo.headers["cache-control"] == "private, no-store"
    assert "location" not in photo.headers


def test_missing_invalid_and_shared_identity_are_denied():
    f, _, client, path = setup()
    for headers in ({}, {"Authorization": "Basic synthetic"}, {"Authorization": "Bearer bad"}):
        response = client.get(path, headers=headers)
        assert response.status_code == 401
        assert response.json() == {"detail": "Verified identity required"}
        assert response.headers["cache-control"] == "private, no-store"
    f.uid = "demo-member"
    assert client.get(path, headers=AUTH).status_code == 401


def test_cross_account_and_invalid_id_have_same_response():
    f, _, client, path = setup()
    f.uid = "another-owner"
    other = client.get(path, headers=AUTH)
    invalid = client.get("/api/platform/files/v1/assets/invalid", headers=AUTH)
    assert other.status_code == invalid.status_code == 404
    assert other.json() == invalid.json() == {"detail": "Asset not found"}
    assert client.delete(path, headers=AUTH).status_code == 404
    assert len(f.objects()) == 2


def test_delete_and_tombstone_replay():
    f, aid, client, path = setup()
    publish(f, aid)
    first = client.delete(path, headers=AUTH)
    assert first.status_code == 200 and first.json()["state"] == State.DELETED.value
    assert not f.objects()
    assert client.delete(path, headers=AUTH).json() == first.json()
    assert client.get(path + "/variants/avatar", headers=AUTH).status_code == 404


def test_quota_and_unavailable_errors_are_sanitized():
    from test_platform_storage_offline_file_service import set_limit

    from app.platform_storage.quota import Metric, Window

    f, aid, client, path = setup()
    publish(f, aid)
    set_limit(f, Metric.CLASS_B, Window.DAILY, 1)
    response = client.get(path + "/variants/avatar", headers=AUTH)
    assert response.status_code == 429 and response.json() == {"detail": "File budget exhausted"}
    f.metadata_gate.count = 0
    response = client.get(path, headers=AUTH)
    assert response.status_code == 503 and response.json() == {"detail": "File service unavailable"}


def test_factory_is_not_an_automatically_registered_router():
    app = FastAPI()
    client = TestClient(app)
    assert client.get("/api/platform/files/v1/assets/invalid", headers=AUTH).status_code == 404


def upload_setup():
    f = Fixture()

    def verify(header):
        if header != "Bearer synthetic":
            raise Forbidden("private verifier detail")
        return f.uid

    service = make_service(f, verify_actor=verify)
    app = FastAPI()
    app.include_router(build_offline_account_router(service, f.make_service(verify_actor=verify)))
    return f, TestClient(app), "/api/platform/files/v1/uploads"


def upload_headers(**changes):
    from uuid import uuid4

    return AUTH | {"Content-Type": "image/png", "Idempotency-Key": str(uuid4())} | changes


def test_raw_upload_stored_and_idempotent():
    from test_platform_storage_offline_upload_service import png

    f, client, path = upload_setup()
    body, headers = png(), upload_headers()
    result = client.post(path, headers=headers, content=body)
    assert result.status_code == 200, result.text
    assert result.json()["state"] == "stored"
    assert client.post(path, headers=headers, content=body).json() == result.json()
    assert len(f.objects()) == 2
    photo = f"/api/platform/files/v1/assets/{result.json()['asset_id']}/variants/avatar"
    assert client.get(photo, headers=AUTH).status_code == 404


def test_upload_rejects_identity_before_stream(monkeypatch):
    from fastapi import Request

    f, client, path = upload_setup()

    async def denied_stream(self):
        raise AssertionError("Unauthorized stream read")
        yield b""  # pragma: no cover

    monkeypatch.setattr(Request, "stream", denied_stream)
    headers = upload_headers(Authorization="Bearer invalid")
    assert client.post(path, headers=headers, content=b"bad").status_code == 401
    assert not f.db.calls and not f.objects()


def test_upload_rejects_bad_type_and_length_without_metadata():
    from test_platform_storage_offline_upload_service import png

    from app.platform_storage.domain import MAX_OBJECT_BYTES

    f, client, path = upload_setup()
    headers = upload_headers(**{"Content-Type": "image/svg+xml"})
    assert client.post(path, headers=headers, content=b"<svg/>").status_code == 415
    headers = upload_headers(**{"Content-Type": "image/jpeg"})
    assert client.post(path, headers=headers, content=png()).status_code == 415
    headers = upload_headers(**{"Content-Length": str(MAX_OBJECT_BYTES + 1)})
    assert client.post(path, headers=headers, content=b"small").status_code == 413
    headers = upload_headers(**{"Idempotency-Key": "not-a-uuid"})
    assert client.post(path, headers=headers, content=png()).status_code == 422
    assert not f.db.calls and not f.objects()


def test_upload_actual_body_cap_even_without_content_length():
    from app.platform_storage.domain import MAX_OBJECT_BYTES

    f, client, path = upload_setup()

    def body():
        for _ in range(5):
            yield b"x" * (MAX_OBJECT_BYTES // 4)

    response = client.post(path, headers=upload_headers(), content=body())
    assert response.status_code == 413
    assert not f.db.calls and not f.objects()
