"""Bounded offline image transformation; no routing, authorization or cloud I/O.

Call only after ingress admission. Native decoder isolation and wall-clock
execution limits are still required before enabling untrusted production uploads.
"""

from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from threading import BoundedSemaphore

from PIL import Image, ImageFile, ImageOps

from .domain import MAX_OBJECT_BYTES, Disabled, Invalid, Purpose

MAX_INPUT_BYTES = MAX_OBJECT_BYTES
MAX_PIXELS = 16_000_000
MAX_DIMENSION = 8192
_MAX_CHUNKS = 2048
_SLOT = BoundedSemaphore(1)
_FORMATS = ("JPEG", "PNG", "WEBP")


@dataclass(frozen=True, slots=True)
class ImageProfile:
    name: str
    max_edge: int
    max_bytes: int
    square: bool = False


_PROFILES = {
    Purpose.ACCOUNT: (
        ImageProfile("avatar", 256, 80 * 1024, True),
        ImageProfile("portrait", 1280, 250 * 1024),
    ),
    Purpose.GALLERY: (
        ImageProfile("thumb", 480, 60 * 1024),
        ImageProfile("display", 1600, 290 * 1024),
    ),
    Purpose.MEMORIES: (ImageProfile("photo", 2560, 800 * 1024),),
    Purpose.ROOM_ASSET: (ImageProfile("texture", 2048, 500 * 1024),),
}


@dataclass(frozen=True, slots=True)
class ProcessedImage:
    name: str
    width: int
    height: int
    data: bytes

    @property
    def digest(self) -> str:
        return sha256(self.data).hexdigest()


def _dimensions(width: int, height: int) -> None:
    if not (0 < width <= MAX_DIMENSION and 0 < height <= MAX_DIMENSION):
        raise Invalid("Image dimensions exceed limit")
    if width * height > MAX_PIXELS:
        raise Invalid("Image pixel count exceeds limit")


def _webp_chunks(data: bytes) -> tuple[bytes, ...]:
    """Check the bounded RIFF envelope before invoking the WebP decoder."""
    if len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise Invalid("Invalid WebP envelope")
    if int.from_bytes(data[4:8], "little") + 8 != len(data):
        raise Invalid("Invalid WebP length")
    chunks = []
    pos = 12
    while pos < len(data):
        if len(chunks) >= _MAX_CHUNKS or pos + 8 > len(data):
            raise Invalid("Invalid WebP chunks")
        kind = data[pos : pos + 4]
        length = int.from_bytes(data[pos + 4 : pos + 8], "little")
        start = pos + 8
        end = start + length
        pos = end + (length % 2)
        if pos > len(data):
            raise Invalid("Invalid WebP chunk length")
        if kind in (b"ANIM", b"ANMF"):
            raise Invalid("Animated images are not supported")
        if kind == b"VP8X":
            if length != 10 or data[start] & 2:
                raise Invalid("Invalid or animated WebP canvas")
            _dimensions(
                1 + int.from_bytes(data[start + 4 : start + 7], "little"),
                1 + int.from_bytes(data[start + 7 : start + 10], "little"),
            )
        elif kind == b"VP8L":
            if length < 5 or data[start] != 0x2F:
                raise Invalid("Invalid WebP lossless header")
            bits = int.from_bytes(data[start + 1 : start + 5], "little")
            _dimensions(1 + (bits & 0x3FFF), 1 + ((bits >> 14) & 0x3FFF))
        elif kind == b"VP8 ":
            if length < 10 or data[start + 3 : start + 6] != b"\x9d\x01\x2a":
                raise Invalid("Invalid WebP lossy header")
            _dimensions(
                int.from_bytes(data[start + 6 : start + 8], "little") & 0x3FFF,
                int.from_bytes(data[start + 8 : start + 10], "little") & 0x3FFF,
            )
        chunks.append(kind)
    if chunks.count(b"VP8 ") + chunks.count(b"VP8L") != 1:
        raise Invalid("WebP must contain one image")
    return tuple(chunks)


def _png_preflight(data: bytes) -> None:
    """Reject excessive chunks and compressed text/profile data before decoding.

    This conservative first release accepts ordinary PNG metadata, but rejects
    compressed textual metadata and ICC profiles instead of inflating them.
    """
    pos = 8
    count = 0
    while pos < len(data):
        count += 1
        if count > _MAX_CHUNKS or pos + 12 > len(data):
            raise Invalid("Invalid PNG chunks")
        length = int.from_bytes(data[pos : pos + 4], "big")
        kind = data[pos + 4 : pos + 8]
        start = pos + 8
        end = start + length
        pos = end + 4  # CRC
        if pos > len(data):
            raise Invalid("Invalid PNG chunk length")
        if count == 1:
            if kind != b"IHDR" or length != 13:
                raise Invalid("Invalid PNG header")
            _dimensions(
                int.from_bytes(data[start : start + 4], "big"),
                int.from_bytes(data[start + 4 : start + 8], "big"),
            )
        if kind in (b"acTL", b"fcTL", b"fdAT", b"zTXt", b"iCCP"):
            raise Invalid("Animated or compressed-metadata PNG is unsupported")
        if kind == b"iTXt":
            keyword_end = data.find(b"\0", start, min(end, start + 80))
            if keyword_end < 0 or keyword_end + 2 >= end or data[keyword_end + 1] != 0:
                raise Invalid("Compressed or invalid PNG text")
        if kind == b"IEND":
            if length != 0 or pos != len(data):
                raise Invalid("Invalid PNG ending")
            return
    raise Invalid("PNG ending missing")


def _format(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        if not data.endswith(b"\xff\xd9"):
            raise Invalid("JPEG ending missing")
        return "JPEG"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        _png_preflight(data)
        return "PNG"
    if data.startswith(b"RIFF"):
        _webp_chunks(data)
        return "WEBP"
    raise Invalid("Unsupported image format")


def _check_image(source: Image.Image, expected: str) -> None:
    if source.format != expected or source.format not in _FORMATS:
        raise Invalid("Image format mismatch")
    _dimensions(*source.size)
    if getattr(source, "n_frames", 1) != 1 or getattr(source, "is_animated", False):
        raise Invalid("Animated images are not supported")


def _decode(data: bytes) -> Image.Image:
    expected = _format(data)
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise Disabled("Unsafe decoder configuration")
    with Image.open(BytesIO(data), formats=[expected]) as source:
        _check_image(source, expected)
        source.verify()
    with Image.open(BytesIO(data), formats=[expected]) as source:
        _check_image(source, expected)
        source.load()
        with ImageOps.exif_transpose(source) as oriented:
            _dimensions(*oriented.size)
            mode = (
                "RGBA" if "A" in oriented.getbands() or "transparency" in oriented.info else "RGB"
            )
            # New pixel image; do not copy EXIF, XMP, ICC, comments or original bytes.
            with oriented.convert(mode) as converted:
                clean = Image.new(mode, converted.size)
                clean.paste(converted)
                return clean


def _encode(source: Image.Image, profile: ImageProfile) -> ProcessedImage:
    if profile.square:
        working = ImageOps.fit(
            source, (profile.max_edge, profile.max_edge), Image.Resampling.LANCZOS
        )
    else:
        working = source.copy()
        working.thumbnail((profile.max_edge, profile.max_edge), Image.Resampling.LANCZOS)
    try:
        # Fixed number of attempts, no arbitrary user quality setting. Non-square
        # profiles may shrink if needed; never upscale except the fixed avatar.
        for _ in range(4):
            for quality in (85, 75, 65, 55, 45):
                with BytesIO() as output:
                    working.save(output, format="WEBP", quality=quality, method=3, exact=False)
                    data = output.getvalue()
                if len(data) <= profile.max_bytes:
                    if not set(_webp_chunks(data)) <= {b"VP8X", b"VP8 ", b"VP8L", b"ALPH"}:
                        raise Invalid("Unexpected output metadata")
                    return ProcessedImage(profile.name, *working.size, data)
            if profile.square or max(working.size) <= 320:
                break
            edge = max(320, max(working.size) * 3 // 4)
            working.thumbnail((edge, edge), Image.Resampling.LANCZOS)
        raise Invalid("Image cannot fit the variant byte limit")
    finally:
        working.close()


def process_image(data: bytes, purpose: Purpose) -> tuple[ProcessedImage, ...]:
    """Transform one bounded image to server-selected variants, all or nothing.

    This is a synchronous offline primitive. No request body reader, provider
    access or persistence; a production worker must enforce resource isolation.
    """
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_INPUT_BYTES:
        raise Invalid("Invalid image input size")
    if not isinstance(purpose, Purpose) or purpose not in _PROFILES:
        raise Invalid("Unsupported image purpose")
    if not _SLOT.acquire(blocking=False):
        raise Disabled("Image processor busy")
    try:
        with _decode(data) as clean:
            return tuple(_encode(clean, profile) for profile in _PROFILES[purpose])
    except (Invalid, Disabled):
        raise
    except Exception:
        # Do not expose decoder diagnostics or input metadata.
        raise Invalid("Image decoding or encoding failed") from None
    finally:
        _SLOT.release()
