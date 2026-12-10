"""Explicit operator command; never deletes documents or runs during app startup."""

import argparse
import json
import os
from pathlib import Path

from sameplace.decor.retirement_apply import decide, load_pairs
from sameplace.decor.retirement_inventory import inventory


def execute(collection, transaction, pairs, mode):
    records = {
        snap.id: snap.to_dict()
        for snap in collection.limit(5000).stream(transaction=transaction, timeout=60)
    }
    state, writes = decide(records, pairs, mode)
    for key, record in writes.items():
        transaction.set(collection.document(key), record)
    return state, len(writes), len(records)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--backup", type=Path, required=True)
    parser.add_argument("--mode", choices=("verify", "apply", "rollback"), required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--confirm", help="For mutation: exact PROJECT/DATABASE/MODE")
    parser.add_argument("--maintenance-confirmed", action="store_true")
    args = parser.parse_args()
    if os.getenv("FIRESTORE_EMULATOR_HOST"):
        parser.error("Unexpected emulator; use isolated tests instead")
    if args.output.exists():
        parser.error("Output already exists")
    if args.mode != "verify" and (
        not args.maintenance_confirmed
        or args.confirm != f"{args.project}/{args.database}/{args.mode}"
    ):
        parser.error("Stop all writers; confirm maintenance and exact mutation target")
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    pairs = load_pairs(plan, args.backup.read_bytes(), args.project, args.database)
    from google.cloud import firestore

    db = firestore.Client(project=args.project, database=args.database)
    try:
        collection = db.collection("sameplace_room_core_v1")

        @firestore.transactional
        def operation(transaction):
            return execute(collection, transaction, pairs, args.mode)

        state, writes, count = operation(db.transaction(max_attempts=3))

        # Independent verification, even after commit. If this fails, use verify,
        # not another blind write; the commit may already have succeeded.
        @firestore.transactional
        def check(transaction):
            records = {
                snap.id: snap.to_dict()
                for snap in collection.limit(5000).stream(transaction=transaction, timeout=60)
            }
            observed, _ = decide(records, pairs, "verify")
            return observed, inventory(records, scan_complete=True)

        observed, inv = check(db.transaction(max_attempts=3))
        if observed != state:
            raise RuntimeError("State changed after operation; stop and verify")
    finally:
        db.close()
    report = {
        "project": args.project,
        "database": args.database,
        "mode": args.mode,
        "state": state,
        "rooms_reviewed": len(pairs),
        "documents_scanned": count,
        "firestore_writes": writes,
        "firestore_deletes": 0,
        "postcheck_passed": True,
        "remaining_affected_rooms": len(inv["affected_rooms"]),
        "remaining_retired_library_scenes": inv["retired_library_scenes"],
        "remaining_orphan_retired_decor": inv["orphan_retired_decor_documents"],
        "maintenance_operator_attested": args.maintenance_confirmed,
        "live_presence_checked": False,
        "private_backup_sha256": plan["private_backup_sha256"],
    }
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2, ensure_ascii=True)
        out.write("\n")
    print(f"Migration state: {state}; writes={writes}; report={args.output}")


if __name__ == "__main__":
    main()
