"""Private, local browser operator; no login credentials or cookies are exported."""

from __future__ import annotations

import os
import queue
import shutil
import subprocess
import threading
from pathlib import Path
from time import time

from app.platform_storage.domain import Disabled

ROOT = Path(__file__).resolve().parents[2]


class OwnerBrowser:
    def __init__(self, site: str):
        self.site = site
        self.process: subprocess.Popen | None = None
        self.results: queue.Queue[str] = queue.Queue()
        self.ready = False
        self.attempted = False

    def __enter__(self):
        node = shutil.which("node")
        if not node:
            raise Disabled("Node unavailable")
        # No deployment, signing or service credentials in the browser environment.
        allowed = {
            "PATH",
            "HOME",
            "USERPROFILE",
            "SYSTEMROOT",
            "WINDIR",
            "TEMP",
            "TMP",
            "APPDATA",
            "LOCALAPPDATA",
            "COMSPEC",
            "PATHEXT",
        }
        self.process = subprocess.Popen(
            [node, str(ROOT / "frontend/scripts/storage-owner-acceptance.mjs"), self.site],
            cwd=ROOT / "frontend",
            env={k: v for k, v in os.environ.items() if k.upper() in allowed},
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        try:
            threading.Thread(target=self._read, daemon=True).start()
            print("Sign in to the Owner account in the opened browser if needed.")
            print("Open the storage settings there. Do NOT click the test button.")
            self._expect("READY", 650)
            self.ready = True
            return self
        except BaseException:
            self.close()
            raise

    def _read(self):
        assert self.process is not None and self.process.stdout is not None
        for line in self.process.stdout:
            self.results.put(line.strip())
        self.results.put("CLOSED")

    def _expect(self, expected: str, timeout: float):
        try:
            result = self.results.get(timeout=max(0, timeout))
        except queue.Empty:
            raise Disabled("Browser diagnostic deadline elapsed") from None
        if result != expected:
            raise Disabled("Owner browser diagnostic not verified")

    def check(self):
        if not self.ready or self.attempted or not self.process or self.process.poll() is not None:
            raise Disabled("Owner browser not ready")
        assert self.process.stdin is not None
        self.process.stdin.write("CHECK\n")
        self.process.stdin.flush()
        self._expect("READY", 7)

    def run(self, deadline: int):
        if not self.ready or self.attempted or not self.process or self.process.poll() is not None:
            raise Disabled("Owner browser not ready")
        if deadline - int(time() * 1000) < 120_000:
            raise Disabled("Insufficient browser diagnostic time")
        self.attempted = True
        assert self.process.stdin is not None
        self.process.stdin.write(f"RUN {deadline}\n")
        self.process.stdin.flush()
        self._expect("DONE", (deadline - int(time() * 1000)) / 1000)

    def close(self):
        process = self.process
        if process is None:
            return
        if process.stdin:
            process.stdin.close()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=3)
        if process.stdout:
            process.stdout.close()

    def __exit__(self, *args):
        self.close()
