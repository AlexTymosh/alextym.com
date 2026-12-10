"""Generate a local backup and redacted migration proposal. Firestore is read-only."""

import argparse
import hashlib
import json
import os
from pathlib import Path

from sameplace.decor.retirement_migration import prepare


def write_new(path, value):
    data = (json.dumps(value, indent=2, ensure_ascii=True, allow_nan=False) + "\n").encode("utf-8")
    # Refuse overwrites, even after a previous unsuccessful invocation.
    with path.open("xb") as out:
        out.write(data)
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--inventory", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="Redacted report")
    parser.add_argument("--backup", type=Path, required=True, help="Private local backup")
    args = parser.parse_args()
    if os.getenv("FIRESTORE_EMULATOR_HOST"):
        parser.error("Unexpected emulator; this operator tool requires explicit live project")
    if (
        args.output.exists()
        or args.backup.exists()
        or args.output.resolve() == args.backup.resolve()
    ):
        parser.error("Choose distinct new output paths")
    old = json.loads(args.inventory.read_text(encoding="utf-8"))
    rows = old.get("affected_rooms", [])
    if (
        old.get("scan_complete") is not True
        or not rows
        or any(
            row.get("status") != "archived" or row.get("reasons") != ["interior"] for row in rows
        )
    ):
        parser.error("Require a complete inventory containing only archived interior candidates")
    ids = {row["room_id"] for row in rows}
    if len(ids) != len(rows):
        parser.error("Duplicate inventory IDs")
    from google.cloud import firestore

    db = firestore.Client(project=args.project, database=args.database)
    try:
        records = {
            snap.id: snap.to_dict()
            for snap in db.collection("sameplace_room_core_v1").limit(5000).stream(timeout=60)
        }
    finally:
        db.close()
    if len(records) >= 5000 or not all(isinstance(v, dict) for v in records.values()):
        parser.error("Incomplete or invalid collection scan")
    summary, private = prepare(records, ids)
    summary.update(project=args.project, database=args.database, scan_complete=True)
    if summary["ready_for_review"]:
        # The backup contains account IDs and private room settings. Never commit or upload it.
        summary["private_backup_sha256"] = write_new(
            args.backup,
            {"format": 1, "project": args.project, "database": args.database, "rooms": private},
        )
    write_new(args.output, summary)
    print(f"Redacted report: {args.output}; ready={summary['ready_for_review']}")
    if not summary["ready_for_review"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
