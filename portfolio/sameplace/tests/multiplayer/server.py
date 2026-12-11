"""Loopback-only test ASGI process; real SamePlace routes, synthetic accounts and store."""

import argparse
import json
import logging
import os
import sys
from pathlib import Path
from threading import RLock

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
import uvicorn

# Reuse the repository's existing test SDK adapter, not a second room implementation.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
# Resolve the source under test from this checkout, even when using a reused venv.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend" / "src"))
from test_sameplace_room_storage import Database  # noqa: E402
from sameplace.social.composition import make_room_router  # noqa: E402
from sameplace.rooms.storage_metrics import storage_metrics  # noqa: E402


class LocalDatabase(Database):
    def __init__(self, checkpoint):
        super().__init__()
        self.lock = RLock()
        self.checkpoint = checkpoint
        self.records = json.loads(checkpoint.read_text("utf-8")) if checkpoint.exists() else {}
        self.transactions = 0
        self.writes = 0

    def commit(self, tx, operation):
        with self.lock:
            result = operation(tx)
            if tx.writes:
                # Keep durable synthetic state across a real test process restart.
                pending = {**self.records, **tx.writes}
                temp = self.checkpoint.with_suffix(".tmp")
                temp.write_text(json.dumps(pending, ensure_ascii=True), encoding="utf-8")
                os.replace(temp, self.checkpoint)
            self.records.update(tx.writes)
            self.transactions += 1
            self.writes += len(tx.writes)
            return result


def make_app(port, nonce, checkpoint):
    origin = f"http://127.0.0.1:{port}"
    database = LocalDatabase(checkpoint)
    accounts = {f"harness-{i}" for i in range(1, 7)}

    def identify(request: Request):
        raw = request.headers.get("authorization", "")
        prefix = f"Harness {nonce}:"
        uid = raw.removeprefix(prefix)
        if not raw.startswith(prefix) or uid not in accounts:
            raise HTTPException(401, "AUTH_REQUIRED")
        return {"uid": uid, "platform_owner": uid == "harness-1"}

    def transaction(operation):
        return lambda tx: database.commit(tx, operation)

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(
        make_room_router(
            identify,
            lambda: (database, transaction),
            enabled=lambda: True,
            realtime_enabled=lambda: True,
            allowed_origin=lambda value: value == origin,
            media_enabled=lambda: True,
            ice_servers=lambda: [],
            media_capacity=lambda: 6,
        ),
        prefix="/api",
    )

    @app.get("/__harness/health")
    def health(request: Request):
        if request.headers.get("x-harness-nonce") != nonce:
            raise HTTPException(404)
        return {"kind": "sameplace-local-harness", "nonce": nonce}

    @app.get("/__harness/stats")
    def stats(request: Request):
        if request.headers.get("x-harness-nonce") != nonce:
            raise HTTPException(404)
        with database.lock:
            return {"transactions": database.transactions, "writes": database.writes}

    @app.get("/__harness/game-metrics")
    def game_metrics(request: Request):
        if request.headers.get("x-harness-nonce") != nonce:
            raise HTTPException(404)
        # Existing global and game counters; no provider read or new metric family.
        return Response(content=storage_metrics.payload(), media_type="text/plain")

    @app.get("/", response_class=HTMLResponse)
    def browser_client():
        return (
            "<!doctype html><html><title>SamePlace local simulator</title>"
            "<body><h1>SamePlace protocol client</h1><pre>Waiting for socket</pre></body></html>"
        )

    return app


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--nonce", required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    args = parser.parse_args()
    if os.getenv("RENDER") or os.getenv("VERCEL"):
        raise SystemExit("Test server must never run on a deployed host")
    if not 1024 <= args.port <= 65535 or len(args.nonce) != 32:
        raise SystemExit("Invalid local harness arguments")
    # Only a new, isolated temporary directory owned by the launcher is accepted.
    if args.checkpoint.name != "synthetic-store.json" or not args.checkpoint.parent.name.startswith(
        "sameplace-multiplayer-"
    ):
        raise SystemExit("Invalid test checkpoint path")
    # Only the existing sanitized WebSocket close telemetry, not HTTP access logs.
    logger = logging.getLogger("sameplace.social.api")
    handler = logging.StreamHandler()
    handler.setLevel(logging.INFO)
    handler.addFilter(
        lambda record: (
            isinstance(record.msg, str) and record.msg.startswith("sameplace.ws.closed trace=")
        )
    )
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False
    uvicorn.run(
        make_app(args.port, args.nonce, args.checkpoint),
        host="127.0.0.1",
        port=args.port,
        access_log=False,
        log_level="warning",
    )


if __name__ == "__main__":
    main()
