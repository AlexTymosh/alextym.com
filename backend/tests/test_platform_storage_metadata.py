"""Bounded metadata contract; no persistence or access grants are implied."""

from dataclasses import replace
from uuid import uuid4

import pytest

from app.platform_storage.domain import FileAsset, FileVariant, Invalid, ObjectKey, Purpose, State
from app.platform_storage.metadata import (
    MAX_REFERENCES,
    AssetRecord,
    FileReference,
    OperationRecord,
    OperationState,
)
from app.platform_storage.providers.memory import MemoryStorage


@pytest.fixture
def record():
    asset = FileAsset(
        uuid4(), "sameplace", Purpose.GALLERY, "synthetic-owner", "profile", "synthetic-profile"
    )
    key = ObjectKey(asset.purpose, asset.asset_id, uuid4(), "display")
    variant = FileVariant(key, "memory", "dev", MemoryStorage().put_new(key, b"fixture"))
    ref = FileReference(
        asset.asset_id, asset.project_id, "profile", asset.scope_id, "portrait", 0, 10
    )
    return AssetRecord(
        replace(asset, state=State.READY), 10, 20, variants=(variant,), references=(ref,)
    )


def test_reserved_record_does_not_require_file(record):
    asset = replace(record.asset, state=State.RESERVED)
    assert AssetRecord(asset, 10, 10).variants == ()


def test_ready_record_requires_both_variant_and_domain_reference(record):
    with pytest.raises(Invalid):
        replace(record, variants=())
    with pytest.raises(Invalid):
        replace(record, references=())


def test_foreign_or_duplicate_variant_rejected(record):
    variant = record.variants[0]
    with pytest.raises(Invalid):
        replace(record, variants=(variant, variant))
    other_key = replace(variant.key, asset_id=uuid4())
    other = replace(variant, key=other_key)
    with pytest.raises(Invalid):
        replace(record, variants=(other,))


@pytest.mark.parametrize(
    "field,value", [("project_id", "fleet_hub"), ("resource_id", "../scope"), ("revision", -1)]
)
def test_bad_reference(record, field, value):
    with pytest.raises(Invalid):
        replace(record, references=(replace(record.references[0], **{field: value}),))


def test_foreign_and_duplicate_references(record):
    ref = record.references[0]
    with pytest.raises(Invalid):
        replace(record, references=(replace(ref, asset_id=uuid4()),))
    with pytest.raises(Invalid):
        replace(record, references=(ref, ref))
    with pytest.raises(Invalid):
        replace(
            record,
            references=tuple(replace(ref, slot=f"slot-{i}") for i in range(MAX_REFERENCES + 1)),
        )


@pytest.mark.parametrize(
    "field,value",
    [("created_at_ms", 21), ("expires_at_ms", 10), ("policy_version", 0), ("updated_at_ms", True)],
)
def test_invalid_record_counters(record, field, value):
    with pytest.raises(Invalid):
        replace(record, **{field: value})


def test_deleted_record_cannot_retain_live_variants(record):
    asset = replace(record.asset, state=State.DELETED)
    with pytest.raises(Invalid):
        replace(record, asset=asset)
    assert replace(record, asset=asset, variants=(), references=()).asset.state == State.DELETED


def test_operation_record_has_bounded_fenced_identity(record):
    op = OperationRecord(
        uuid4(),
        record.asset.asset_id,
        uuid4(),
        "synthetic-owner",
        "sameplace",
        "a" * 64,
        "b" * 64,
        OperationState.RESERVED,
        0,
        10,
        10,
    )
    assert op.fence == 0
    for kwargs in (
        {"request_key_hash": "unhashed"},
        {"fence": -1},
        {"updated_at_ms": 9},
        {"state": "reserved"},
    ):
        with pytest.raises(Invalid):
            replace(op, **kwargs)
