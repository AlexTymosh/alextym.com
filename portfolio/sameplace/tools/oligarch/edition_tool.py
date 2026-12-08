"""Offline edition authoring CLI. Run from the repository with its locked Python environment."""

import argparse
import json
import os
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "backend/src"
ED_DIR = SRC / "sameplace/games/oligarch/editions"
FRONTEND = ROOT / "frontend/src/activities/oligarch-ui/reviewed.generated.ts"
# Trusted checkout only; never add an imported package path to sys.path.
sys.path.insert(0, str(SRC))

from sameplace.games.oligarch.editions.authoring import (  # noqa: E402
    MAX_PACKAGE_BYTES,
    frontend_entry,
    from_builtin,
    read_json,
    reviewed,
    validate_package,
)
from sameplace.games.oligarch.editions._reviewed import PACKAGES_JSON  # noqa: E402
from sameplace.games.oligarch.editions.zaporizhzhia import edition, presentation_manifest  # noqa: E402


def load(path):
    with Path(path).open("rb") as handle:
        return validate_package(read_json(handle.read(MAX_PACKAGE_BYTES + 1)))


def write_atomic(path, content):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        handle.write(content.encode("utf-8"))
        handle.flush()
        os.fsync(handle.fileno())
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def export(path, package):
    # Compact UTF-8 keeps the same bounded payload as the validator.
    write_atomic(
        path, json.dumps(package, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    )


def base_packages():
    return json.loads(PACKAGES_JSON)


def seed(name):
    if name == "zaporizhzhia":
        return from_builtin(edition(), presentation_manifest())
    matches = [package for ed, _, package in reviewed(base_packages(), edition()) if ed.id == name]
    if not matches:
        raise ValueError("Unknown installed edition")
    return matches[-1]


def run_simulation(ed, samples):
    # Reuse the real engine and policy. No synthetic provider or paid service.
    sys.path.insert(0, str(ROOT / "tests"))
    from oligarch_simulation import simulate

    rows = [simulate(i, trades=bool((i // 40) % 2), edition_override=ed) for i in range(samples)]
    errors = [row for row in rows if row["outcome"] == "error"]
    express_caps = [
        row for row in rows if row["mode"] == "express" and row["outcome"] != "completed"
    ]
    return {
        "edition": ed.id,
        "economic_digest": ed.digest,
        "samples": samples,
        "completed": sum(row["outcome"] == "completed" for row in rows),
        "capped": sum(row["outcome"] == "capped" for row in rows),
        "errors": errors,
        "express_noncompleted": len(express_caps),
        "passed": not errors and not express_caps,
        "limitations": "Seeded policies, not human balance; classic caps remain unfinished.",
        "rows": rows,
    }


def render_generated(entries):
    packages = [package for _, _, package in entries]
    payload = json.dumps(packages, ensure_ascii=True, sort_keys=True, separators=(",", ":"))
    py = "# Generated data only. Append immutable versions with the reviewed compiler.\n"
    py += "PACKAGES_JSON = " + repr(payload) + "\n"
    ts = "// Generated data only. Do not edit by hand.\nexport const REVIEWED = "
    ts += (
        json.dumps(
            [frontend_entry(ed, manifest) for ed, manifest, _ in entries],
            ensure_ascii=True,
            sort_keys=True,
            separators=(",", ":"),
        )
        + " as const;\n"
    )
    return py, ts


def compile_reviewed(path, report):
    ed, _, package = load(path)
    entries = reviewed([*base_packages(), package], edition())
    # Never trust a supplied PASS report; run 80 matches (all 40 strata, twice).
    results = run_simulation(ed, 80)
    export(report, results)
    if not results["passed"]:
        raise ValueError("Simulation failed; generated resources unchanged")
    py, ts = render_generated(entries)
    # Separate files; do not commit an interrupted two-file update. CI checks parity.
    write_atomic(ED_DIR / "_reviewed.py", py)
    write_atomic(FRONTEND, ts)
    print(f"Compiled {ed.id} v{ed.version}; review diff, run CI; no publication or deploy.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    s = sub.add_parser("seed")
    s.add_argument("name")
    s.add_argument("output", type=Path)
    for name in ("validate", "simulate", "compile-reviewed"):
        p = sub.add_parser(name)
        p.add_argument("path", type=Path)
        if name != "validate":
            p.add_argument("--report", type=Path, required=True)
        if name == "simulate":
            p.add_argument("--samples", type=int, default=80, choices=(40, 80, 200))
        if name == "compile-reviewed":
            p.add_argument(
                "--approved",
                action="store_true",
                required=True,
                help="Explicit developer approval for publicly distributable frontend content and rights",
            )
    sub.add_parser("editor")
    args = parser.parse_args()
    if args.command == "editor":
        from edition_editor import launch

        launch()
    elif args.command == "seed":
        if args.output.exists():
            raise ValueError("Output already exists")
        export(args.output, seed(args.name))
    elif args.command == "compile-reviewed":
        compile_reviewed(args.path, args.report)
    else:
        ed, _, package = load(args.path)
        print(f"Validated {ed.id} v{ed.version}: {len(ed.cells)} cells; {package['content_hash']}")
        if args.command == "simulate":
            result = run_simulation(ed, args.samples)
            export(args.report, result)
            print(
                f"Completed: {result['completed']}; capped: {result['capped']}; passed: {result['passed']}"
            )
            if not result["passed"]:
                raise SystemExit(1)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError) as exc:
        print(f"Edition tool: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
