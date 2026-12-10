"""Explicit operator dry-run. Never writes Firestore or mutates the application."""

import argparse
import json
import re
from pathlib import Path
import subprocess

from sameplace.decor.retirement_inventory import inventory


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--snapshot", type=Path, help="Local JSON mapping document ID to object")
    source.add_argument("--project", help="Explicit Google Cloud project, using operator ADC")
    parser.add_argument("--database", help="Explicit database ID (required for Firestore)")
    parser.add_argument("--max-docs", type=int, required=True, help="Logical document scan cap")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not 1 <= args.max_docs <= 5000:
        parser.error("max-docs must be 1..5000")
    if args.output.exists():
        parser.error("Output already exists; choose a new report path")
    if args.project:
        if not args.database:
            parser.error("Explicit --database required for Firestore")
        from google.cloud import firestore

        db = firestore.Client(project=args.project, database=args.database)
        try:
            records = {
                snap.id: snap.to_dict()
                for snap in db.collection("sameplace_room_core_v1")
                .limit(args.max_docs)
                .stream(timeout=60)
            }
        finally:
            db.close()
        complete = len(records) < args.max_docs
    else:
        if args.database:
            parser.error("--database is only valid with --project")
        records = json.loads(args.snapshot.read_text(encoding="utf-8"))
        if not isinstance(records, dict) or len(records) > args.max_docs:
            parser.error("Snapshot exceeds cap or is not a mapping")
        # A supplied file has unknown coverage; do not certify it as complete.
        complete = False
    if not all(isinstance(v, dict) for v in records.values()):
        parser.error("Every document must be an object")
    report = inventory(records, scan_complete=complete)
    result = subprocess.run(
        [
            "git",
            "grep",
            "-IlE",
            "(^|[^[:alnum:]_])(film_strip|gaming_club|umbrellas|cars|art_gallery|memory_wall|polaroid|gallery)([^[:alnum:]_]|$)",
            "--",
            "portfolio/sameplace",
        ],
        cwd=Path(__file__).resolve().parents[3],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode not in (0, 1):
        raise RuntimeError("Source dependency search failed; run from repository root")
    report["source_reference_files"] = result.stdout.splitlines()
    files = subprocess.run(
        ["git", "ls-files", "--", "portfolio/sameplace"],
        cwd=Path(__file__).resolve().parents[3],
        capture_output=True,
        text=True,
        check=True,
    )
    pattern = re.compile(
        r"(?:^|[^a-zA-Z0-9_])(film_strip|gaming_club|umbrellas|cars|art_gallery|memory_wall|polaroid|gallery)(?:[^a-zA-Z0-9_]|$)"
    )
    report["source_path_candidates"] = [
        name for name in files.stdout.splitlines() if pattern.search(name)
    ]
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(report, output, indent=2, ensure_ascii=True)
        output.write("\n")
    print(f"Read-only report written: {args.output}; documents={len(records)}")


if __name__ == "__main__":
    main()
