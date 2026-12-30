"""Fail-closed migration transaction and rollback, without live credentials."""

import hashlib
import json
from copy import deepcopy

import pytest

from sameplace.decor.retirement_apply import decide, load_pairs
from sameplace.decor.retirement_migration import prepare

RID = "a" * 32
KEY = "room_" + RID


def fixture():
    records = {
        KEY: {
            "id": RID,
            "schema_version": 1,
            "status": "archived",
            "version": 5,
            "capacity": 4,
            "interior": "memory_wall",
            "members": {"owner": {"status": "active"}},
            "catalogue_cover": {"asset": "memory_wall", "revision": 2},
        },
        "activity_test": {"room_id": RID, "state": "preserve"},
    }
    plan, pairs = prepare(records, {RID})
    backup = json.dumps(
        {"format": 1, "project": "demo", "database": "(default)", "rooms": pairs}
    ).encode()
    plan.update(
        project="demo",
        database="(default)",
        scan_complete=True,
        private_backup_sha256=hashlib.sha256(backup).hexdigest(),
    )
    return records, plan, backup, pairs


def test_apply_verify_rollback_and_idempotency():
    records, plan, backup, expected = fixture()
    pairs = load_pairs(plan, backup, "demo", "(default)")
    assert pairs == expected
    before = deepcopy(records)
    assert decide(records, pairs, "verify") == ("before", {})
    state, writes = decide(records, pairs, "apply")
    assert state == "after" and records == before
    assert writes == {KEY: pairs[KEY]["after"]}
    records.update(writes)
    assert decide(records, pairs, "apply") == ("after", {})
    assert decide(records, pairs, "verify") == ("after", {})
    assert records["activity_test"] == before["activity_test"]
    state, writes = decide(records, pairs, "rollback")
    assert state == "rolled_back"
    assert writes == {KEY: {**before[KEY], "version": 7}}
    records.update(writes)
    assert decide(records, pairs, "rollback") == ("rolled_back", {})
    with pytest.raises(ValueError):
        decide(records, pairs, "apply")


@pytest.mark.parametrize("case", ["digest", "project", "database", "delta", "changes", "ready"])
def test_invalid_backup_or_plan_rejected(case):
    _, plan, backup, _ = fixture()
    project, database = "demo", "(default)"
    if case == "digest":
        backup += b" "
    elif case == "project":
        project = "wrong"
    elif case == "database":
        database = "wrong"
    elif case == "delta":
        data = json.loads(backup)
        data["rooms"][KEY]["after"]["members"] = {}
        backup = json.dumps(data).encode()
        plan["private_backup_sha256"] = hashlib.sha256(backup).hexdigest()
    elif case == "changes":
        plan["changes"][0]["to"] = "window_house"
    elif case == "ready":
        plan["ready_for_review"] = False
    with pytest.raises(ValueError):
        load_pairs(plan, backup, project, database)


@pytest.mark.parametrize(
    "case", ["version", "member", "active", "decor", "extra", "library", "cap"]
)
def test_drift_rejected_before_any_writes(case):
    records, _, _, pairs = fixture()
    if case == "version":
        records[KEY]["version"] += 1
    elif case == "member":
        records[KEY]["members"] = {}
    elif case == "active":
        records[KEY]["status"] = "active"
    elif case == "decor":
        records["decor_" + RID] = {"scenes": {}}
    elif case == "extra":
        rid = "b" * 32
        records["room_" + rid] = {**records[KEY], "id": rid}
    elif case == "library":
        records["scene_library_test"] = {"scene": {"layout": "polaroid"}}
    elif case == "cap":
        records.update({f"other_{i}": {} for i in range(5000)})
    before = deepcopy(records)
    with pytest.raises(ValueError):
        decide(records, pairs, "apply")
    assert records == before


def test_rollback_rejects_later_edits():
    records, _, _, pairs = fixture()
    records.update(decide(records, pairs, "apply")[1])
    records[KEY]["name"] = "New name"
    with pytest.raises(ValueError):
        decide(records, pairs, "rollback")


def test_transaction_adapter_stages_only_after_full_validation():
    import importlib.util
    from pathlib import Path

    # The CLI lives outside the runtime package and is not imported by the application.
    path = Path(__file__).resolve().parents[1] / "tools/legacy_migration_apply.py"
    if not path.exists():
        path = Path(__file__).with_name("legacy_migration_apply.py")
    spec = importlib.util.spec_from_file_location("legacy_migration_apply", path)
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    records, _, _, _ = fixture()
    rid = "b" * 32
    key = "room_" + rid
    records[key] = {**records[KEY], "id": rid, "interior": "cars"}
    _, pairs = prepare(records, {RID, rid})

    class Transaction:
        def __init__(self):
            self.staged = {}

        def set(self, ref, value):
            self.staged[ref] = value

    class Snapshot:
        def __init__(self, key, record):
            self.id = key
            self.record = record

        def to_dict(self):
            return self.record

    class Collection:
        def limit(self, count):
            assert count == 5000
            return self

        def stream(self, *, transaction, timeout):
            assert not transaction.staged and timeout == 60
            return (Snapshot(k, v) for k, v in records.items())

        def document(self, key):
            return key

    tx = Transaction()
    assert cli.execute(Collection(), tx, pairs, "apply") == ("after", 2, 3)
    assert tx.staged == {k: v["after"] for k, v in pairs.items()}
    records[KEY] = pairs[KEY]["after"]
    tx = Transaction()
    with pytest.raises(ValueError, match="Mixed migration state"):
        cli.execute(Collection(), tx, pairs, "apply")
    assert tx.staged == {}
