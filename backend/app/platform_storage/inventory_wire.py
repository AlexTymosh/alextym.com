"""Strict, bounded ListObjectsV2 XML subset for synthetic wire acceptance.

Unknown, malformed, foreign or truncated pages are not evidence of absence.
No cursor following and no physical release is performed here.
"""

from dataclasses import dataclass
from re import fullmatch, search
from urllib.parse import quote, unquote_to_bytes
from uuid import UUID
from xml.etree import ElementTree as ET

from .domain import (
    MAX_OBJECT_BYTES,
    Disabled,
    InventoryItem,
    InventoryPage,
    ObjectKey,
    Purpose,
    validate_page,
)

_NS = "{http://s3.amazonaws.com/doc/2006-03-01/}"
_MAX_XML_BYTES = 16_384 + 100 * 1024


@dataclass(frozen=True, slots=True)
class InventoryExpectation:
    bucket: str
    purpose: Purpose
    limit: int
    cursor: str | None = None

    def __post_init__(self):
        validate_page(self.limit, self.cursor)
        if (
            not isinstance(self.bucket, str)
            or not fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", self.bucket)
            or not isinstance(self.purpose, Purpose)
        ):
            raise Disabled("Invalid inventory expectation")
        if self.cursor is not None:
            _cursor(self.cursor)


def _cursor(value: str) -> str:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 4096
        or any(ord(c) < 32 or ord(c) == 127 for c in value)
        or len(quote(value, safe="")) > 16_384
    ):
        raise Disabled("Invalid inventory cursor")
    return value


def _field(node: ET.Element) -> str:
    if node.attrib or len(node) or node.text is None or not node.text:
        raise Disabled("Invalid inventory scalar")
    if len(node.text) > 16_384:
        raise Disabled("Oversized inventory scalar")
    return node.text


def _fields(node: ET.Element, allowed: set[str]) -> dict[str, str]:
    if node.attrib or (node.text and node.text.strip()):
        raise Disabled("Unexpected inventory container")
    result = {}
    for child in node:
        if not child.tag.startswith(_NS) or (child.tail and child.tail.strip()):
            raise Disabled("Unexpected inventory XML")
        name = child.tag.removeprefix(_NS)
        if name not in allowed or name in result:
            raise Disabled("Unexpected or duplicate inventory field")
        result[name] = _field(child)
    return result


def _uint(value: str, ceiling: int) -> int:
    if not value or len(value) > 12 or not value.isascii() or not value.isdecimal():
        raise Disabled("Invalid inventory number")
    number = int(value)
    if number > ceiling:
        raise Disabled("Inventory number exceeds bound")
    return number


def _decode_key(value: str) -> str:
    # S3 encoding-type=url means percent escapes, not form encoding.
    if not value.isascii() or search(r"%(?![0-9A-Fa-f]{2})", value):
        raise Disabled("Invalid inventory key encoding")
    return unquote_to_bytes(value).decode("ascii")


def _item(node: ET.Element, purpose: Purpose) -> InventoryItem:
    values = _fields(node, {"Key", "Size", "ETag", "LastModified", "StorageClass"})
    if not {"Key", "Size"} <= values.keys() or values.get("StorageClass", "STANDARD") != "STANDARD":
        raise Disabled("Unexpected inventory storage class or item")
    key = _decode_key(values["Key"])
    fields = key.split("/")
    if len(fields) != 4 or fields[0] != purpose.value or not fields[3].endswith(".webp"):
        raise Disabled("Foreign inventory object")
    canonical = ObjectKey(purpose, UUID(fields[1]), UUID(fields[2]), fields[3][:-5])
    if canonical.value != key:
        raise Disabled("Noncanonical inventory object")
    size = _uint(values["Size"], MAX_OBJECT_BYTES)
    if not size:
        raise Disabled("Empty inventory object")
    return InventoryItem(key, size)


def parse_inventory(raw: bytes, expectation: InventoryExpectation) -> InventoryPage:
    """Return a verified single page for the exact request, or fail closed.

    This intentionally accepts a narrow Standard-class S3 response subset.
    Additional provider fields require explicit review; nothing may silently
    convert a malformed page into an empty page.
    """
    try:
        if (
            type(expectation) is not InventoryExpectation
            or type(raw) is not bytes
            or not 0 < len(raw) <= min(_MAX_XML_BYTES, 16_384 + expectation.limit * 1024)
        ):
            raise Disabled("Inventory response exceeds bound")
        source = raw.decode("utf-8")
        # No DTD, entity declarations, comments or CDATA. Reject non-UTF-8
        # before parsing so a declaration cannot hide those constructs.
        if "<!" in source or "\x00" in source:
            raise Disabled("Unsafe inventory XML")
        if source.startswith("<?xml"):
            end = source.find("?>")
            if end < 0 or not fullmatch(
                r"""<\?xml\s+version=['"]1\.0['"](?:\s+encoding=['"](?:UTF-8|utf-8)['"])?\s*\?>""",
                source[: end + 2],
            ):
                raise Disabled("Unsupported inventory XML declaration")
            source = source[end + 2 :]
        if "<?" in source:
            raise Disabled("Unexpected inventory processing instruction")
        root = ET.fromstring(source)
        if root.tag != _NS + "ListBucketResult" or root.attrib or (root.text and root.text.strip()):
            raise Disabled("Unexpected inventory root")
        scalars = {}
        items = []
        keys = set()
        allowed = {
            "Name",
            "Prefix",
            "MaxKeys",
            "KeyCount",
            "IsTruncated",
            "EncodingType",
            "ContinuationToken",
            "NextContinuationToken",
        }
        for child in root:
            if child.tail and child.tail.strip():
                raise Disabled("Unexpected inventory text")
            if child.tag == _NS + "Contents":
                if len(items) >= expectation.limit:
                    raise Disabled("Inventory page contains too many objects")
                item = _item(child, expectation.purpose)
                if item.key in keys:
                    raise Disabled("Duplicate inventory key")
                keys.add(item.key)
                items.append(item)
            else:
                if not child.tag.startswith(_NS):
                    raise Disabled("Unexpected inventory namespace")
                name = child.tag.removeprefix(_NS)
                if name not in allowed or name in scalars:
                    raise Disabled("Unexpected inventory page field")
                scalars[name] = _field(child)
        if (
            scalars.get("Name") != expectation.bucket
            or scalars.get("EncodingType") != "url"
            or _decode_key(scalars["Prefix"]) != expectation.purpose.value + "/"
            or _uint(scalars["MaxKeys"], expectation.limit) != expectation.limit
            or _uint(scalars["KeyCount"], expectation.limit) != len(items)
            or scalars.get("ContinuationToken") != expectation.cursor
            or scalars.get("IsTruncated") not in {"true", "false"}
        ):
            raise Disabled("Inventory page does not match request")
        cursor = scalars.get("NextContinuationToken")
        if scalars["IsTruncated"] == "true":
            if not items or cursor is None or cursor == expectation.cursor:
                raise Disabled("Invalid truncated inventory")
            _cursor(cursor)
        elif cursor is not None:
            raise Disabled("Unexpected inventory continuation")
        return InventoryPage(tuple(items), cursor)
    except Exception:
        raise Disabled("Inventory page not verified") from None
