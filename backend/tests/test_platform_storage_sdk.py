"""Real botocore models and transport fence, with no external I/O."""

from dataclasses import replace
from hashlib import sha256
from io import BytesIO
from uuid import uuid4

import boto3
import botocore
import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber

from app.platform_storage.domain import Conflict, Disabled, Invalid, ObjectKey, Purpose, Uncertain
from app.platform_storage.providers.r2 import R2Storage
from app.platform_storage.providers.sdk import SDK_VERSION, R2Connection, build_offline_client


@pytest.fixture
def connection():
    return R2Connection("a" * 32, "synthetic-dev", "eu", "fake-key-" + "x" * 24, "y" * 64)


@pytest.fixture
def client(connection):
    sdk = build_offline_client(connection)
    try:
        yield sdk
    finally:
        sdk.close()


def test_sdk_versions():
    assert boto3.__version__ == botocore.__version__ == SDK_VERSION


def test_explicit_bounded_configuration(client, connection):
    config = client.meta.config
    assert client.meta.endpoint_url == connection.endpoint
    assert config.region_name == "auto"
    assert config.signature_version == "s3v4"
    assert config.retries["total_max_attempts"] == 1
    assert (config.connect_timeout, config.read_timeout, config.max_pool_connections) == (3, 10, 4)
    assert config.s3["addressing_style"] == "path"
    assert config.proxies == {}
    assert config.request_checksum_calculation == "when_required"
    assert config.response_checksum_validation == "when_required"
    assert connection.access_key_id not in repr(connection)
    assert connection.secret_access_key not in repr(connection)


@pytest.mark.parametrize("jurisdiction,segment", [("default", ""), ("eu", ".eu"), ("us", ".us")])
def test_endpoint_is_derived_not_user_supplied(connection, jurisdiction, segment):
    assert replace(connection, jurisdiction=jurisdiction).endpoint == (
        "https://" + connection.account_id + segment + ".r2.cloudflarestorage.com"
    )


def test_config_disabled_and_no_arbitrary_endpoint(connection):
    env = {
        "STORAGE_PROVIDER": "r2",
        "STORAGE_R2_ACCOUNT_ID": connection.account_id,
        "STORAGE_R2_BUCKET": connection.bucket,
        "STORAGE_R2_JURISDICTION": connection.jurisdiction,
        "STORAGE_R2_ACCESS_KEY_ID": connection.access_key_id,
        "STORAGE_R2_SECRET_ACCESS_KEY": connection.secret_access_key,
    }
    assert R2Connection.from_mapping(env) == connection
    with pytest.raises(Invalid):
        R2Connection.from_mapping({**env, "STORAGE_R2_ENDPOINT": "https://example.invalid"})
    with pytest.raises(Disabled):
        R2Connection.from_mapping({**env, "PLATFORM_STORAGE_ENABLED": "true"})
    with pytest.raises(Invalid):
        R2Connection.from_mapping({**env, "STORAGE_R2_SECRET_ACCESS_KEY": ""})


@pytest.mark.parametrize(
    "field,value",
    [
        ("account_id", "a.example.invalid"),
        ("bucket", "../bucket"),
        ("jurisdiction", "unknown"),
        ("secret_access_key", "bad\nsecret"),
    ],
)
def test_invalid_connection(connection, field, value):
    with pytest.raises(Invalid):
        replace(connection, **{field: value})


def test_transport_is_fenced_before_any_http(client, connection, monkeypatch):
    calls = []

    def never_send(*args, **kwargs):
        calls.append("unexpected network attempt")
        raise AssertionError("HTTP transport was called")

    monkeypatch.setattr(client._endpoint.http_session, "send", never_send)
    with pytest.raises(Disabled):
        client.head_object(Bucket=connection.bucket, Key="synthetic")
    with pytest.raises(Disabled):
        client.put_object(Bucket=connection.bucket, Key="synthetic", Body=b"test")
    assert calls == []


def test_real_sdk_shapes_all_five_operations(client, connection):
    storage = R2Storage(client, connection.bucket)
    key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
    data = b"synthetic-image-contract"
    metadata = {"sha256": sha256(data).hexdigest(), "write-id": key.attempt_id.hex}
    location = {"Bucket": connection.bucket, "Key": key.value}
    response = {
        "ContentLength": len(data),
        "ContentType": "image/webp",
        "ETag": '"fake"',
        "Metadata": metadata,
    }
    raw = BytesIO(data)
    with Stubber(client) as stub:
        stub.add_response(
            "put_object",
            {"ETag": '"fake"'},
            {
                **location,
                "Body": data,
                "ContentLength": len(data),
                "ContentType": "image/webp",
                "IfNoneMatch": "*",
                "StorageClass": "STANDARD",
                "Metadata": metadata,
            },
        )
        stub.add_response("head_object", response, location)
        stub.add_response(
            "get_object", {**response, "Body": StreamingBody(raw, len(data))}, location
        )
        stub.add_response(
            "list_objects_v2",
            {"IsTruncated": False, "Contents": [{"Key": key.value, "Size": len(data)}]},
            {
                "Bucket": connection.bucket,
                "Prefix": "gallery/",
                "MaxKeys": 10,
            },
        )
        stub.add_response("delete_object", {}, location)
        info = storage.put_new(key, data)
        assert storage.head(key) == info
        with storage.open_read(key, info) as stream:
            assert stream.read() == data
        assert raw.closed
        assert storage.list_page(Purpose.GALLERY, 10).items[0].key == key.value
        storage.delete(key)
        stub.assert_no_pending_responses()


def test_real_sdk_errors_do_not_trigger_extra_operations(client, connection):
    storage = R2Storage(client, connection.bucket)
    key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display")
    with Stubber(client) as stub:
        stub.add_client_error("put_object", "PreconditionFailed", http_status_code=412)
        stub.add_client_error("delete_object", "InternalError", http_status_code=500)
        with pytest.raises(Conflict):
            storage.put_new(key, b"synthetic")
        with pytest.raises(Uncertain):
            storage.delete(key)
        stub.assert_no_pending_responses()
