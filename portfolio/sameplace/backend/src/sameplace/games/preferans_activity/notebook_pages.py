"""Read-only pagination of the authoritative notebook projection.

Offsets count postings, not deals. A large deal may span several pages. The
caller fences every page by the immutable activity revision and fresh ACL.
"""

PAGE_SIZE = 20


def notebook_page(sheet, offset):
    if type(offset) is not int or offset < 0:
        raise ValueError("Invalid notebook offset")
    exact = sheet["exact"]
    steps = sheet["steps"] if exact else []
    total = sum(len(step["entries"]) for step in steps)
    if offset >= total and offset != 0:
        raise ValueError("Notebook offset outside history")
    rows = []
    position = 0
    for step_no, step in enumerate(steps, 1):
        for entry in step["entries"]:
            if offset <= position < offset + PAGE_SIZE:
                field, seat, against = entry["field"], entry["seat"], entry["against"]
                cell = sheet["vists"][seat][against] if field == "vist" else sheet[field][seat]
                rows.append(
                    {
                        "step": step_no,
                        "kind": step["kind"],
                        "field": field,
                        "seat": seat,
                        "against": against,
                        "delta": entry["delta"],
                        "balance": cell[entry["index"]],
                        "reason": entry["reason"],
                    }
                )
            position += 1
            if position >= offset + PAGE_SIZE:
                break
        if position >= offset + PAGE_SIZE:
            break
    end = offset + len(rows)
    return {
        "exact": exact,
        "offset": offset,
        "total": total,
        "next_offset": end if end < total else None,
        "rows": rows,
    }
