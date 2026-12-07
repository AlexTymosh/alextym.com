"""Immutable, revision-fenced notebook pages for explicitly opted-in modules.

All operations run inside the existing authorized buffered transaction. No provider
access, queries, cache, background jobs or browser-facing archive keys.
"""

from . import persistence as p
from ..rooms.service import require

MAX_PAGE_BYTES = 192 * 1024
MAX_PAGES_PER_TRANSITION = 8


def _size(module):
    size = getattr(module, "notebook_archive_page_size", None)
    require(type(size) is int and 1 <= size <= 64, 503, "INVALID_MODULE_TRANSITION")
    return size


def _page_key(record, offset):
    return f"activity_notebook_{record['id']}_{offset}"


def _reversal_key(record, entry_id):
    return f"activity_notebook_reversal_{record['id']}_{entry_id}"


def _validate_rows(rows, offset, size, code):
    require(isinstance(rows, list) and len(rows) == size, 503, code)
    require(
        all(
            isinstance(row, dict) and type(row.get("id")) is int and row["id"] == offset + i + 1
            for i, row in enumerate(rows)
        ),
        503,
        code,
    )


def append(unit, record, module, pages):
    """Stage pages and reversal indexes with the same state/receipt commit."""
    if not pages:
        return
    size = _size(module)
    cursor = record.get("notebook_archived", 0)
    require(
        type(pages) is tuple and len(pages) <= MAX_PAGES_PER_TRANSITION,
        503,
        "INVALID_MODULE_TRANSITION",
    )
    require(
        type(cursor) is int and cursor >= 0 and cursor % size == 0, 503, "INVALID_MODULE_TRANSITION"
    )
    for page in pages:
        require(
            isinstance(page, dict)
            and set(page) == {"offset", "rows"}
            and type(page["offset"]) is int
            and page["offset"] == cursor,
            503,
            "INVALID_MODULE_TRANSITION",
        )
        rows = page["rows"]
        _validate_rows(rows, cursor, size, "INVALID_MODULE_TRANSITION")
        key = _page_key(record, cursor)
        require(unit.get(key) is None, 503, "ACTIVITY_STATE_UNAVAILABLE")
        encoded = p.checked_json(
            {"rows": rows}, max_nodes=8192, max_text=MAX_PAGE_BYTES, max_bytes=MAX_PAGE_BYTES
        )
        # Index only correction reversals when their rows leave the live tail.
        # Until then, the module detects duplicates in the live tail itself.
        for row in rows:
            if row.get("kind") == "adjustment" and "reverses" in row:
                target = row["reverses"]
                require(
                    type(target) is int and 0 < target < row["id"], 503, "INVALID_MODULE_TRANSITION"
                )
                marker = _reversal_key(record, target)
                require(unit.get(marker) is None, 503, "ACTIVITY_STATE_UNAVAILABLE")
                unit.set(
                    marker,
                    {
                        "schema_version": 1,
                        "activity_id": record["id"],
                        "target": target,
                        "reversal": row["id"],
                    },
                )
        unit.set(
            key,
            {
                "schema_version": 1,
                "activity_id": record["id"],
                "offset": cursor,
                "size": size,
                "rows_json": encoded,
            },
        )
        cursor += size
    record["notebook_archived"] = cursor


def read_rows(unit, record, module, offset, count):
    """At most two page reads for an eight-row UI request (no scans)."""
    size = _size(module)
    cursor = record.get("notebook_archived", 0)
    require(
        type(offset) is int
        and type(count) is int
        and 0 <= offset
        and 0 < count <= size
        and offset + count <= cursor,
        503,
        "ACTIVITY_STATE_UNAVAILABLE",
    )
    require(type(cursor) is int and cursor % size == 0, 503, "ACTIVITY_STATE_UNAVAILABLE")
    result = []
    first = offset // size * size
    for start in range(first, offset + count, size):
        page = unit.get(_page_key(record, start))
        require(
            page
            and page.get("schema_version") == 1
            and page.get("activity_id") == record["id"]
            and page.get("offset") == start
            and page.get("size") == size,
            503,
            "ACTIVITY_STATE_UNAVAILABLE",
        )
        value = p.JSON_OBJECT.validate_json(page["rows_json"], strict=True)
        require(set(value) == {"rows"}, 503, "ACTIVITY_STATE_UNAVAILABLE")
        rows = value["rows"]
        _validate_rows(rows, start, size, "ACTIVITY_STATE_UNAVAILABLE")
        result.extend(rows[max(0, offset - start) : min(size, offset + count - start)])
    require(len(result) == count, 503, "ACTIVITY_STATE_UNAVAILABLE")
    return result


def reference(unit, record, module, action, payload):
    """Resolve an old entry only for an explicit authorized module command."""
    cursor = record.get("notebook_archived", 0)
    resolver = getattr(module, "archived_notebook_reference", None)
    if not cursor or not callable(resolver):
        return None
    entry_id = resolver(action, payload)
    if entry_id is None or entry_id > cursor:
        return None
    require(type(entry_id) is int and entry_id > 0, 422, "ILLEGAL_ACTION")
    row = read_rows(unit, record, module, entry_id - 1, 1)[0]
    require(row.get("kind") == "adjustment", 422, "ILLEGAL_ACTION")
    require(unit.get(_reversal_key(record, entry_id)) is None, 422, "ILLEGAL_ACTION")
    return row
