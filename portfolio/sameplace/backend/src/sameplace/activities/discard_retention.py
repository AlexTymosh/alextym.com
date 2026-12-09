"""Explicit operator-only cleanup of archived notebooks for discarded activities.

No browser route, scheduler, provider initialization or foreground game calls.
Exactly one page per transaction; use the existing Store port.
"""

from . import notebook_archive as archive
from . import persistence as p
from ..rooms.service import require


def _opaque_id(value):
    return (
        isinstance(value, str)
        and len(value) == 32
        and all(char in "0123456789abcdef" for char in value)
    )


def scrub_discarded_notebook(store, room_id, activity_id, *, apply=False):
    """Inspect or scrub one page and its reversal markers, newest page first.

    The caller must be a trusted, explicitly authorized maintenance operator.
    Dry-run is the default. No document keys or private rows are returned.
    """
    require(_opaque_id(room_id) and _opaque_id(activity_id), 422, "INVALID_REQUEST")
    require(type(apply) is bool, 422, "INVALID_REQUEST")

    def execute(unit):
        record = p.activity(unit, room_id, activity_id)
        require(
            record.get("id") == activity_id
            and record.get("discarded") is True
            and record.get("lifecycle") in {"abandoned", "archived"}
            and record.get("result_available") is False
            and "state_revision" in record
            and record["state_revision"] is None
            and record.get("pending_result") is None,
            409,
            "INVALID_ACTIVITY_PHASE",
        )
        index = unit.get("activity_index_" + room_id)
        require(
            isinstance(index, dict)
            and index.get("active") != activity_id
            and isinstance(index.get("ids"), list)
            and isinstance(index.get("unfinished"), list)
            and activity_id not in index["ids"]
            and activity_id not in index["unfinished"],
            409,
            "INVALID_ACTIVITY_PHASE",
        )
        require(unit.get("activity_result_" + activity_id) is None, 409, "RESULT_ALREADY_EXISTS")
        state = unit.get("activity_state_" + activity_id)
        require(
            state is None
            or (
                isinstance(state, dict)
                and set(state) == {"revision", "discarded"}
                and state["discarded"] is True
                and type(state["revision"]) is int
                and 0 <= state["revision"] <= record["revision"]
            ),
            409,
            "ACTIVITY_STATE_UNAVAILABLE",
        )
        cursor = record.get("notebook_archived", 0)
        code = "ACTIVITY_STATE_UNAVAILABLE"
        require(type(cursor) is int and cursor >= 0, 503, code)
        if not cursor:
            return {"applied": apply, "pages": 0, "markers": 0, "remaining_rows": 0, "writes": 0}

        first = unit.get(archive._page_key(record, 0))
        require(isinstance(first, dict), 503, code)
        size = first.get("size")
        require(type(size) is int and 1 <= size <= 64 and cursor % size == 0, 503, code)
        offset = cursor - size
        key = archive._page_key(record, offset)
        page = first if offset == 0 else unit.get(key)
        require(
            isinstance(page, dict)
            and page.get("schema_version") == 1
            and page.get("activity_id") == activity_id
            and page.get("offset") == offset
            and page.get("size") == size
            and isinstance(page.get("rows_json"), str),
            503,
            code,
        )
        # The oldest page determines the immutable page width until the final batch.
        require(
            first.get("schema_version") == 1
            and first.get("activity_id") == activity_id
            and first.get("offset") == 0,
            503,
            code,
        )
        require(len(page["rows_json"].encode("utf-8")) <= archive.MAX_PAGE_BYTES, 503, code)
        value = p.JSON_OBJECT.validate_json(page["rows_json"], strict=True)
        require(set(value) == {"rows"}, 503, code)
        rows = value["rows"]
        archive._validate_rows(rows, offset, size, code)
        markers = set()
        for row in rows:
            if row.get("kind") == "adjustment" and "reverses" in row:
                target = row["reverses"]
                require(type(target) is int and 0 < target < row["id"], 503, code)
                marker = archive._reversal_key(record, target)
                require(marker not in markers, 503, code)
                require(
                    unit.get(marker)
                    == {
                        "schema_version": 1,
                        "activity_id": activity_id,
                        "target": target,
                        "reversal": row["id"],
                    },
                    503,
                    code,
                )
                markers.add(marker)

        writes = 2 + len(markers)
        if apply:
            # Store has no delete operation. Overwrite only exact validated keys.
            tombstone = {"schema_version": 1, "activity_id": activity_id, "discarded": True}
            for marker in sorted(markers):
                unit.set(marker, tombstone)
            unit.set(key, tombstone)
            record["notebook_archived"] = offset
            # Only maintenance metadata changes; terminal revision/receipts stay intact.
            p.save_activity(unit, record)
        return {
            "applied": apply,
            "pages": 1,
            "markers": len(markers),
            "remaining_rows": offset if apply else cursor,
            "remaining_after_apply": offset,
            "writes": writes if apply else 0,
            "planned_writes": writes,
        }

    return store.run(execute)
