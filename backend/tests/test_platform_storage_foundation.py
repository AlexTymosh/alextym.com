"""Offline PFS01A contracts. No account, network, provider SDK or fixture secrets."""

from dataclasses import replace
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.platform_storage.config import StorageSettings
from app.platform_storage.domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Disabled,
    FileAsset,
    FileVariant,
    Forbidden,
    Invalid,
    NotFound,
    ObjectKey,
    Purpose,
    State,
    Transient,
    Uncertain,
)
from app.platform_storage.providers.memory import MemoryStorage
from app.platform_storage.providers.r2 import R2Storage
from app.platform_storage.repository import MemoryMetadataRepository


def key(purpose=Purpose.GALLERY):
    return ObjectKey(purpose, uuid4(), uuid4(), "display")


class ProviderError(Exception):
    def __init__(self, status, code):
        self.response = {"ResponseMetadata": {"HTTPStatusCode": status}, "Error": {"Code": code}}


class StubClient:
    """S3-shaped test double with recorded calls, without network."""

    def __init__(self):
        self.meta = SimpleNamespace(
            config=SimpleNamespace(retries={"total_max_attempts": 1}, region_name="auto")
        )
        self.calls = []
        self.response = {}
        self.error = None

    def __getattr__(self, method):
        def call(**kwargs):
            self.calls.append((method, kwargs))
            if self.error:
                raise self.error
            return self.response

        return call


@pytest.fixture
def stub():
    client = StubClient()
    return client, R2Storage(client, "synthetic-dev")


@pytest.mark.parametrize("variant", ["../secret", "a/b", "A", "a.b", "", "x" * 33])
def test_invalid_variant(variant):
    with pytest.raises(Invalid):
        ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), variant)


def test_key_and_variant_identity():
    k = key()
    assert k.value == f"gallery/{k.asset_id.hex}/{k.attempt_id.hex}/display.webp"
    info = MemoryStorage().put_new(k, b"synthetic")
    assert FileVariant(k, "memory", "dev", info).info == info
    with pytest.raises(Invalid):
        FileVariant(key(), "memory", "dev", info)


@pytest.mark.parametrize(
    "env",
    [
        {"PLATFORM_STORAGE_ENABLED": "true"},
        {"PLATFORM_STORAGE_ENABLED": "typo"},
        {"STORAGE_ALLOW_PAID_USAGE": "true"},
        {"STORAGE_BILLING_MODE": "paid"},
        {"STORAGE_HARD_STOP_PERCENT": "91"},
        {"STORAGE_INTERNAL_FREE_SHARE_PERCENT": "100"},
        {"STORAGE_PROVIDER": "unknown"},
        {"STORAGE_ENVIRONMENT": "unknown"},
    ],
)
def test_disabled_configuration(env):
    with pytest.raises((Disabled, Invalid)):
        StorageSettings.from_mapping(env)


def test_valid_disabled_configuration():
    assert StorageSettings.from_mapping({}) == StorageSettings()
    assert StorageSettings.from_mapping({"STORAGE_PROVIDER": "r2"}).provider == "r2"


def test_memory_create_read_delete():
    k = key()
    store = MemoryStorage()
    info = store.put_new(k, b"abc")
    with pytest.raises(Conflict):
        store.put_new(k, b"different")
    assert store.head(k) == info
    with store.open_read(k, info) as body:
        assert body.read() == b"abc"
    assert body.closed
    store.delete(k)
    store.delete(k)
    with pytest.raises(NotFound):
        store.head(k)


@pytest.mark.parametrize(
    "data", [b"", pytest.param(b"x" * (MAX_OBJECT_BYTES + 1), id="oversized"), bytearray(b"abc")]
)
def test_invalid_data_no_provider_call(stub, data):
    client, store = stub
    with pytest.raises(Invalid):
        store.put_new(key(), data)
    assert not client.calls


def test_memory_inventory_is_scoped_and_paginated():
    store = MemoryStorage()
    keys = [key() for _ in range(5)]
    for k in keys + [key(Purpose.ACCOUNT)]:
        store.put_new(k, b"abc")
    first = store.list_page(Purpose.GALLERY, 2)
    second = store.list_page(Purpose.GALLERY, 2, first.cursor)
    last = store.list_page(Purpose.GALLERY, 2, second.cursor)
    assert not last.cursor
    assert [i.key for page in (first, second, last) for i in page.items] == sorted(
        k.value for k in keys
    )
    with pytest.raises(Invalid):
        store.list_page(Purpose.GALLERY, 101)


def test_memory_repository_cas_and_scope():
    repo = MemoryMetadataRepository()
    a = FileAsset(uuid4(), "sameplace", Purpose.GALLERY, "uid", "profile", "scope")
    repo.create(a)
    with pytest.raises(Conflict):
        repo.create(a)
    with pytest.raises(Invalid):
        repo.compare_and_set(0, replace(a, state=State.READY, revision=1))
    with pytest.raises(Invalid):
        repo.compare_and_set(0, replace(a, owner_id="other", state=State.PROCESSING, revision=1))
    updated = replace(a, state=State.PROCESSING, revision=1)
    repo.compare_and_set(0, updated)
    with pytest.raises(Conflict):
        repo.compare_and_set(0, updated)
    assert repo.get(a.asset_id) == updated


def test_r2_requires_no_retry():
    client = StubClient()
    client.meta.config.retries = {"total_max_attempts": 2}
    with pytest.raises(Invalid):
        R2Storage(client, "synthetic-dev")
    assert not client.calls


def test_r2_put_is_single_conditional_standard_call(stub):
    client, store = stub
    k = key()
    client.response = {"ETag": '"opaque"'}
    info = store.put_new(k, b"abc")
    assert client.calls == [
        (
            "put_object",
            {
                "Bucket": "synthetic-dev",
                "Key": k.value,
                "Body": b"abc",
                "ContentLength": 3,
                "ContentType": "image/webp",
                "IfNoneMatch": "*",
                "StorageClass": "STANDARD",
                "Metadata": {"sha256": info.sha256, "write-id": k.attempt_id.hex},
            },
        )
    ]
    assert info.etag != info.sha256


@pytest.mark.parametrize(
    "error,category",
    [
        (ProviderError(412, "PreconditionFailed"), Conflict),
        (ProviderError(403, "AccessDenied"), Forbidden),
        (ProviderError(503, "SlowDown"), Uncertain),
        (TimeoutError("private diagnostic"), Uncertain),
    ],
)
def test_r2_mutation_failure_not_retried(stub, error, category):
    client, store = stub
    client.error = error
    with pytest.raises(category) as exc:
        store.put_new(key(), b"abc")
    assert "private diagnostic" not in str(exc.value)
    assert len(client.calls) == 1


def test_r2_head_not_found_or_transient(stub):
    client, store = stub
    client.error = ProviderError(404, "NoSuchKey")
    with pytest.raises(NotFound):
        store.head(key())
    client.error = ProviderError(404, "NoSuchBucket")
    with pytest.raises(Transient):
        store.head(key())
    assert len(client.calls) == 2


@pytest.mark.parametrize("data,valid", [(b"abc", True), (b"abcd", False), (b"xyz", False)])
def test_r2_read_bounds_digest_and_close(stub, data, valid):
    client, store = stub
    k = key()
    info = MemoryStorage().put_new(k, b"abc")
    body = BytesIO(data)
    client.response = {
        "Body": body,
        "ContentLength": 3,
        "ContentType": "image/webp",
        "Metadata": {"sha256": info.sha256, "write-id": info.write_id},
    }
    if valid:
        with store.open_read(k, info) as stream:
            assert stream.read() == b"abc"
    else:
        with pytest.raises(Invalid), store.open_read(k, info):
            pytest.fail("Invalid content exposed")
    assert body.closed
    assert len(client.calls) == 1 and client.calls[0][0] == "get_object"


def test_r2_list_and_delete_single_calls(stub):
    client, store = stub
    k = key()
    client.response = {
        "Contents": [{"Key": k.value, "Size": 3}],
        "IsTruncated": True,
        "NextContinuationToken": "token",
    }
    assert store.list_page(Purpose.GALLERY, 2).cursor == "token"
    assert client.calls == [
        ("list_objects_v2", {"Bucket": "synthetic-dev", "Prefix": "gallery/", "MaxKeys": 2})
    ]
    client.response = {}
    store.delete(k)
    assert client.calls[-1] == ("delete_object", {"Bucket": "synthetic-dev", "Key": k.value})


def test_memory_concurrent_put_only_one_winner():
    from concurrent.futures import ThreadPoolExecutor

    store = MemoryStorage()
    k = key()

    def attempt(_):
        try:
            store.put_new(k, b"abc")
            return True
        except Conflict:
            return False

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(attempt, range(32))) == 1


def test_r2_read_error_closes_stream(stub):
    class BrokenBody(BytesIO):
        def read(self, size=-1):
            raise TimeoutError("private diagnostics")

    client, store = stub
    k = key()
    info = MemoryStorage().put_new(k, b"abc")
    body = BrokenBody(b"abc")
    client.response = {
        "Body": body,
        "ContentLength": 3,
        "ContentType": "image/webp",
        "Metadata": {"sha256": info.sha256, "write-id": info.write_id},
    }
    with pytest.raises(Transient), store.open_read(k, info):
        pytest.fail("Broken body exposed")
    assert body.closed
    assert len(client.calls) == 1


def test_r2_rejects_bad_inventory(stub):
    client, store = stub
    client.response = {"Contents": [{"Key": "account/other", "Size": 3}]}
    with pytest.raises(Invalid):
        store.list_page(Purpose.GALLERY, 1)
    assert len(client.calls) == 1
