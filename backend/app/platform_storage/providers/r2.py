"""One S3 operation per method. Offline injected-client contract only.

SDK construction and governor-gated runtime composition are deliberately absent.
No public URL, implicit HEAD, transfer manager, paginator or retry loop.
"""

from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
from re import fullmatch
from typing import Any

from ..domain import (
    MAX_OBJECT_BYTES,
    Conflict,
    Forbidden,
    Invalid,
    InventoryItem,
    InventoryPage,
    NotFound,
    ObjectInfo,
    ObjectKey,
    Purpose,
    Transient,
    Uncertain,
    validate_page,
)


class R2Storage:
    def __init__(self, client: Any, bucket: str):
        if not fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
            raise Invalid("Invalid bucket")
        config = client.meta.config
        if config.retries.get("total_max_attempts") != 1 or config.region_name != "auto":
            raise Invalid("Single-attempt auto-region client required")
        self._client = client
        self._bucket = bucket

    def _call(self, method: str, *, mutation: bool = False, **kwargs):
        try:
            return getattr(self._client, method)(Bucket=self._bucket, **kwargs)
        except Exception as error:
            response = getattr(error, "response", {})
            response = response if isinstance(response, dict) else {}
            status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
            code = response.get("Error", {}).get("Code")
            if status == 412 or code == "PreconditionFailed":
                raise Conflict("Conditional operation rejected") from None
            if status in (401, 403):
                raise Forbidden("Provider access denied") from None
            if status == 404 and code != "NoSuchBucket" and not mutation:
                raise NotFound("Object not found") from None
            # Unknown mutation outcome remains reserved, even for unusual errors.
            if mutation:
                raise Uncertain("Provider mutation outcome unknown") from None
            raise Transient("Provider request failed") from None

    def put_new(self, key: ObjectKey, data: bytes) -> ObjectInfo:
        if not isinstance(data, bytes) or not 0 < len(data) <= MAX_OBJECT_BYTES:
            raise Invalid("Invalid bounded object content")
        info = ObjectInfo(
            len(data), "image/webp", sha256=sha256(data).hexdigest(), write_id=key.attempt_id.hex
        )
        result = self._call(
            "put_object",
            mutation=True,
            Key=key.value,
            Body=data,
            ContentLength=info.size,
            ContentType=info.content_type,
            IfNoneMatch="*",
            StorageClass="STANDARD",
            Metadata={"sha256": info.sha256, "write-id": info.write_id},
        )
        return ObjectInfo(
            info.size, info.content_type, result.get("ETag"), info.sha256, info.write_id
        )

    @staticmethod
    def _info(result: dict) -> ObjectInfo:
        metadata = result.get("Metadata", {})
        return ObjectInfo(
            result.get("ContentLength"),
            result.get("ContentType"),
            result.get("ETag"),
            metadata.get("sha256"),
            metadata.get("write-id"),
        )

    def head(self, key: ObjectKey) -> ObjectInfo:
        return self._info(self._call("head_object", Key=key.value))

    @contextmanager
    def open_read(self, key: ObjectKey, expected: ObjectInfo):
        result = self._call("get_object", Key=key.value)
        body = result["Body"]
        try:
            actual = self._info(result)
            if (
                actual.size != expected.size
                or actual.content_type != expected.content_type
                or actual.sha256 != expected.sha256
                or actual.write_id != expected.write_id
                or (expected.etag is not None and actual.etag != expected.etag)
                or expected.write_id != key.attempt_id.hex
                or expected.sha256 is None
            ):
                raise Invalid("Object metadata mismatch")
            # First release serves only small, bounded images. Read at most one
            # extra byte and verify digest before exposing content to a caller.
            try:
                data = body.read(expected.size + 1)
            except Exception:
                raise Transient("Provider read failed") from None
            if len(data) != expected.size or sha256(data).hexdigest() != expected.sha256:
                raise Invalid("Object content mismatch")
            with BytesIO(data) as stream:
                yield stream
        finally:
            body.close()

    def delete(self, key: ObjectKey) -> None:
        self._call("delete_object", mutation=True, Key=key.value)

    def list_page(self, purpose: Purpose, limit: int, cursor: str | None = None) -> InventoryPage:
        validate_page(limit, cursor)
        if not isinstance(purpose, Purpose):
            raise Invalid("Invalid inventory scope")
        prefix = purpose.value + "/"
        args = {"Prefix": prefix, "MaxKeys": limit}
        if cursor is not None:
            args["ContinuationToken"] = cursor
        result = self._call("list_objects_v2", **args)
        items = tuple(InventoryItem(row["Key"], row["Size"]) for row in result.get("Contents", []))
        next_cursor = result.get("NextContinuationToken") if result.get("IsTruncated") else None
        if len(items) > limit or any(
            not item.key.startswith(prefix) or type(item.size) is not int or item.size < 0
            for item in items
        ):
            raise Invalid("Invalid inventory response")
        if result.get("IsTruncated") and not next_cursor:
            raise Invalid("Missing inventory continuation")
        validate_page(limit, next_cursor)
        return InventoryPage(items, next_cursor)
