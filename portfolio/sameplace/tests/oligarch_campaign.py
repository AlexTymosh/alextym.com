"""Resumable, local-only campaign against the immutable production city edition."""

import argparse
import hashlib
import json
import os
import platform
import subprocess
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = 1


def case(index):
    return {
        "seed": index,
        "seats": 2 + (index // 2) % 5,
        "mode": "classic" if (index // 10) % 2 == 0 else "express",
        "strategy": "aggressive" if (index // 20) % 2 == 0 else "conservative",
        "trades": bool((index // 40) % 2),
    }


def plan(total, size):
    if total < 1 or size < 1:
        raise ValueError("Positive total and shard size required")
    return [(start, min(start + size, total)) for start in range(0, total, size)]


def fingerprint(root=ROOT):
    files = sorted((root / "backend/src/sameplace/games/oligarch").rglob("*.py"))
    files += [
        root / "tests" / name
        for name in ("oligarch_fixtures.py", "oligarch_simulation.py", "oligarch_campaign.py")
    ]
    digest = hashlib.sha256()
    for path in files:
        # Normalize Windows checkout newlines, but not substantive source changes.
        digest.update(str(path.relative_to(root).as_posix()).encode() + b"\0")
        digest.update(path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return digest.hexdigest()


def atomic_json(path, data):
    path = Path(path)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as target:
        json.dump(data, target, ensure_ascii=False, indent=2, allow_nan=False)
        target.write("\n")
        target.flush()
        os.fsync(target.fileno())
    tmp.replace(path)


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def validate_shard(data, settings, start, stop):
    if data.get("settings") != settings or data.get("range") != [start, stop]:
        raise ValueError(f"Incompatible shard {start}:{stop}; use a new output directory")
    rows = data.get("matches", [])
    if [r.get("seed") for r in rows] != list(range(start, stop)):
        raise ValueError(f"Missing, duplicate or unordered seeds in shard {start}:{stop}")
    for row in rows:
        expected = case(row["seed"])
        if any(row.get(key) != value for key, value in expected.items()):
            raise ValueError(f"Wrong scenario metadata: {expected}")
        if (
            row.get("edition") != settings["edition"]
            or row.get("edition_digest") != settings["edition_digest"]
        ):
            raise ValueError("Wrong edition or digest")
        outcome = row.get("outcome")
        if outcome not in {"completed", "capped", "error"}:
            raise ValueError("Invalid outcome")
        if (
            not isinstance(row.get("commands"), int)
            or not 0 <= row["commands"] <= settings["max_commands"]
        ):
            raise ValueError("Invalid command count")
        if sum(row.get("actions", {}).values()) != row["commands"]:
            raise ValueError("Inconsistent command count")
        if (outcome == "error") != (row.get("error") is not None):
            raise ValueError("Inconsistent error evidence")
        if outcome == "completed" and row.get("result_kind") not in {"classic", "express"}:
            raise ValueError("Completed match without a result")
        if outcome == "capped" and (
            row["commands"] != settings["max_commands"] or row.get("result_kind") is not None
        ):
            raise ValueError("Invalid capped outcome")
        if row["mode"] == "classic" and row.get("result_kind") == "express":
            raise ValueError("Unexpected express result in classic mode")
    return rows


def summarize(rows, settings):
    counts = Counter(row["outcome"] for row in rows)
    strata = defaultdict(Counter)
    actions = Counter()
    express_capped = 0
    errors = []
    for row in rows:
        key = f"{row['seats']}/{row['mode']}/{row['strategy']}/trades={row['trades']}"
        strata[key][row["outcome"]] += 1
        actions.update(row["actions"])
        express_capped += int(row["mode"] == "express" and row["outcome"] == "capped")
        if row["outcome"] == "error":
            errors.append({"seed": row["seed"], "error": row["error"]})
    return {
        "settings": settings,
        "executed": len(rows),
        "outcomes": dict(counts),
        "coverage": {key: dict(value) for key, value in sorted(strata.items())},
        "commands": sum(row["commands"] for row in rows),
        "journal_entries": sum(row["journal"] for row in rows),
        "retirements": sum(row["retired"] for row in rows),
        "peak_sampled_state_bytes": max(
            (row["peak_state_bytes_sampled"] for row in rows), default=0
        ),
        "peak_archive_page_bytes": max((row["peak_page_bytes"] for row in rows), default=0),
        "actions": dict(actions),
        "express_capped": express_capped,
        "errors": errors,
        "campaign_passed": len(rows) == settings["total"] and not errors and express_capped == 0,
        "limitations": [
            "Classic capped games are unfinished; no proof of liveness or balance.",
            "Illustrative strategies, not human behavior or production bots.",
            "Domain JSON sizes are not SDK envelope sizes or Firestore billing.",
            "No browser rendering, network, AV or real-time performance measurements.",
        ],
    }


def run_case(task):
    # Import inside spawned workers (Windows) and keep reporting tests dependency-free.
    from oligarch_simulation import simulate
    from sameplace.games.oligarch.editions.zaporizhzhia import edition

    index, cap, express_ms = task
    ed = edition()
    spec = case(index)
    row = simulate(index, cap, express_ms, spec["trades"], edition_override=ed)
    return {**row, "trades": spec["trades"], "edition_digest": ed.digest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--total", type=int, default=10000)
    parser.add_argument("--shard-size", type=int, default=100)
    parser.add_argument("--max-commands", type=int, default=2000)
    parser.add_argument("--express-ms", type=int, default=1800000)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--max-new-shards", type=int, default=None)
    args = parser.parse_args()
    if min(args.total, args.shard_size, args.max_commands, args.workers, args.express_ms) < 1 or (
        args.max_new_shards is not None and args.max_new_shards < 1
    ):
        parser.error("Positive limits required")
    from sameplace.games.oligarch.editions.zaporizhzhia import edition

    ed = edition()
    settings = {
        "schema": SCHEMA,
        "total": args.total,
        "shard_size": args.shard_size,
        "max_commands": args.max_commands,
        "express_ms": args.express_ms,
        "edition": ed.id,
        "edition_digest": ed.digest,
        "source_sha256": fingerprint(),
        "python": platform.python_version(),
    }
    directory = args.output_dir
    directory.mkdir(parents=True, exist_ok=True)
    lock = directory / ".running"
    # One campaign process per directory; stale lock requires explicit inspection.
    try:
        with lock.open("x", encoding="utf-8") as f:
            f.write(str(os.getpid()))
    except FileExistsError:
        parser.error(
            "Campaign directory is locked; verify no runner is active before removing .running"
        )
    try:
        manifest = directory / "manifest.json"
        if manifest.exists():
            if read_json(manifest)["settings"] != settings:
                raise ValueError("Campaign settings/source changed; use a new output directory")
        else:
            if list(directory.glob("shard-*.json")):
                raise ValueError("Orphan shards without manifest")
            commit = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
            ).strip()
            dirty = bool(
                subprocess.check_output(
                    ["git", "status", "--porcelain"], cwd=ROOT, text=True
                ).strip()
            )
            atomic_json(
                manifest, {"settings": settings, "initial_head": commit, "initial_dirty": dirty}
            )
        rows = []
        pending = []
        for start, stop in plan(args.total, args.shard_size):
            path = directory / f"shard-{start:06d}-{stop:06d}.json"
            if path.exists():
                rows.extend(validate_shard(read_json(path), settings, start, stop))
            else:
                pending.append((start, stop, path))
        summary = directory / "summary.json"
        atomic_json(summary, summarize(rows, settings))
        if any(row["outcome"] == "error" for row in rows):
            print("Existing error evidence retained; inspect summary.json before continuing.")
            return 1
        if args.max_new_shards is not None:
            pending = pending[: args.max_new_shards]
        with ProcessPoolExecutor(max_workers=args.workers) as pool:
            for start, stop, path in pending:
                started = time.monotonic()
                batch = list(
                    pool.map(
                        run_case,
                        ((i, args.max_commands, args.express_ms) for i in range(start, stop)),
                    )
                )
                data = {
                    "settings": settings,
                    "range": [start, stop],
                    "elapsed_seconds": round(time.monotonic() - started, 3),
                    "matches": batch,
                }
                validate_shard(data, settings, start, stop)
                if fingerprint() != settings["source_sha256"]:
                    raise ValueError("Source changed during campaign; shard not saved")
                atomic_json(path, data)
                rows.extend(batch)
                report = summarize(rows, settings)
                atomic_json(summary, report)
                print(
                    f"{len(rows)}/{args.total}: {report['outcomes']}; express capped={report['express_capped']}",
                    flush=True,
                )
                if report["errors"]:
                    return 1
        report = summarize(rows, settings)
        atomic_json(summary, report)
        if len(rows) != args.total:
            print("Partial campaign saved; rerun the same command to continue.")
            return 0
        return 0 if report["campaign_passed"] else 1
    finally:
        lock.unlink(missing_ok=True)


if __name__ == "__main__":
    raise SystemExit(main())
