"""Isolated bounded image decoder process for the Owner pilot."""

import base64
import json
import sys

from .domain import MAX_OBJECT_BYTES, Purpose
from .image_processing import process_image


def main() -> None:
    if sys.platform != "win32":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024, 512 * 1024 * 1024))
        resource.setrlimit(resource.RLIMIT_CPU, (5, 6))
    try:
        raw = sys.stdin.buffer.read(MAX_OBJECT_BYTES + 1)
        if not 0 < len(raw) <= MAX_OBJECT_BYTES:
            raise ValueError("Invalid size")
        images = process_image(raw, Purpose.ACCOUNT)
        sys.stdout.write(
            json.dumps(
                {i.name: base64.b64encode(i.data).decode("ascii") for i in images},
                separators=(",", ":"),
            )
        )
    except Exception:
        raise SystemExit(2) from None


if __name__ == "__main__":
    main()
