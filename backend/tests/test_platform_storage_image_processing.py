"""Offline image validation with synthetic inputs only."""

from hashlib import sha256
from io import BytesIO
from struct import pack
from threading import Event, Thread
from zlib import crc32

import pytest
from PIL import Image, ImageFile, PngImagePlugin

from app.platform_storage import image_processing as processor
from app.platform_storage.domain import Disabled, Invalid, Purpose
from app.platform_storage.image_processing import MAX_INPUT_BYTES, process_image


def image_bytes(fmt="PNG", size=(800, 600), mode="RGB", color=None, **options):
    if color is None:
        color = (30, 70, 120, 100) if mode == "RGBA" else (30, 70, 120)
    with Image.new(mode, size, color) as image, BytesIO() as stream:
        image.save(stream, format=fmt, **options)
        return stream.getvalue()


def chunk(kind, body):
    return pack(">I", len(body)) + kind + body + pack(">I", crc32(kind + body))


def assert_clean(variant):
    assert variant.digest == sha256(variant.data).hexdigest()
    assert set(processor._webp_chunks(variant.data)) <= {b"VP8X", b"VP8 ", b"VP8L", b"ALPH"}
    with Image.open(BytesIO(variant.data)) as image:
        assert image.format == "WEBP" and image.size == (variant.width, variant.height)
        assert image.n_frames == 1
        assert not image.getexif()
        assert (
            not {"exif", "icc_profile", "xmp", "comment", "XML:com.adobe.xmp"} & image.info.keys()
        )
        image.load()


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_allowed_formats_and_gallery_variants(fmt):
    result = process_image(image_bytes(fmt, size=(1800, 1200)), Purpose.GALLERY)
    assert [v.name for v in result] == ["thumb", "display"]
    for variant, edge, byte_limit in zip(result, (480, 1600), (60 * 1024, 290 * 1024)):
        assert max(variant.width, variant.height) <= edge
        assert len(variant.data) <= byte_limit
        assert_clean(variant)


@pytest.mark.parametrize(
    "purpose,names,edges,limits",
    [
        (Purpose.ACCOUNT, ("avatar", "portrait"), (256, 1280), (80, 250)),
        (Purpose.GALLERY, ("thumb", "display"), (480, 1600), (60, 290)),
        (Purpose.MEMORIES, ("photo",), (2560,), (800,)),
        (Purpose.ROOM_ASSET, ("texture",), (2048,), (500,)),
    ],
)
def test_all_profiles(purpose, names, edges, limits):
    variants = process_image(image_bytes(size=(1800, 2200)), purpose)
    assert tuple(v.name for v in variants) == names
    for variant, edge, limit in zip(variants, edges, limits):
        assert max(variant.width, variant.height) <= edge
        assert len(variant.data) <= limit * 1024
        assert_clean(variant)
    if purpose == Purpose.ACCOUNT:
        assert (variants[0].width, variants[0].height) == (256, 256)
        assert variants[1].height > variants[1].width


def test_exif_orientation_and_metadata_removed():
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = "private description"
    exif[315] = "private author"
    data = image_bytes("JPEG", size=(600, 300), exif=exif, comment=b"private comment")
    avatar, portrait = process_image(data, Purpose.ACCOUNT)
    assert (portrait.width, portrait.height) == (300, 600)
    assert_clean(avatar)
    assert_clean(portrait)
    assert b"private" not in portrait.data


def test_uncompressed_png_text_is_not_retained():
    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "private author")
    info.add_itxt("XML:com.adobe.xmp", "private xmp")
    (photo,) = process_image(image_bytes(pnginfo=info), Purpose.MEMORIES)
    assert_clean(photo)
    assert b"private" not in photo.data


def test_webp_metadata_removed():
    exif = Image.Exif()
    exif[315] = "private author"
    data = image_bytes("WEBP", exif=exif, xmp=b"private xmp", icc_profile=b"private icc")
    (photo,) = process_image(data, Purpose.MEMORIES)
    assert_clean(photo)
    assert b"private" not in photo.data


def test_alpha_and_no_unnecessary_upscale():
    (texture,) = process_image(image_bytes(size=(120, 60), mode="RGBA"), Purpose.ROOM_ASSET)
    assert (texture.width, texture.height) == (120, 60)
    with Image.open(BytesIO(texture.data)) as result:
        assert result.mode == "RGBA"
        assert result.getpixel((30, 30))[3] == 100


@pytest.mark.parametrize("fmt", ["GIF", "BMP", "TIFF"])
def test_reject_other_formats(fmt):
    with pytest.raises(Invalid):
        process_image(image_bytes(fmt), Purpose.GALLERY)


@pytest.mark.parametrize("fmt", ["PNG", "WEBP"])
def test_animation_rejected(fmt):
    with Image.new("RGB", (32, 32), "red") as first:
        with Image.new("RGB", (32, 32), "blue") as second, BytesIO() as stream:
            first.save(stream, format=fmt, save_all=True, append_images=[second], duration=100)
            with pytest.raises(Invalid):
                process_image(stream.getvalue(), Purpose.GALLERY)


@pytest.mark.parametrize(
    "data",
    [
        pytest.param(b"", id="empty"),
        pytest.param(b"x" * (MAX_INPUT_BYTES + 1), id="oversized"),
        pytest.param(bytearray(b"abc"), id="mutable"),
        pytest.param(b"<svg/>", id="svg"),
        pytest.param(b"\xff\xd8\xffgarbage\xff\xd9", id="fake-jpeg"),
        pytest.param(b"RIFF\xff\xff\xff\xffWEBP", id="bad-riff"),
    ],
)
def test_bad_inputs(data):
    with pytest.raises(Invalid):
        process_image(data, Purpose.GALLERY)


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_truncation_rejected(fmt):
    with pytest.raises(Invalid):
        process_image(image_bytes(fmt)[:-5], Purpose.GALLERY)


@pytest.mark.parametrize("width,height", [(8193, 1), (4001, 4000), (0, 1)])
def test_png_size_bomb_rejected_before_decoder(monkeypatch, width, height):
    header = pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IEND", b"")
    monkeypatch.setattr(Image, "open", lambda *a, **k: pytest.fail("decoder called"))
    with pytest.raises(Invalid):
        process_image(data, Purpose.GALLERY)


def test_webp_canvas_bomb_before_decoder(monkeypatch):
    body = b"\x00" * 4 + (8192).to_bytes(3, "little") + b"\x00" * 3
    chunk_data = b"WEBPVP8X" + pack("<I", len(body)) + body
    data = b"RIFF" + pack("<I", len(chunk_data)) + chunk_data
    monkeypatch.setattr(Image, "open", lambda *a, **k: pytest.fail("decoder called"))
    with pytest.raises(Invalid):
        process_image(data, Purpose.GALLERY)


def test_compressed_png_text_rejected():
    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "private", zip=True)
    with pytest.raises(Invalid):
        process_image(image_bytes(pnginfo=info), Purpose.GALLERY)


def test_png_icc_rejected():
    with pytest.raises(Invalid):
        process_image(image_bytes(icc_profile=b"compressed metadata"), Purpose.GALLERY)


def test_png_crc_invalid():
    data = bytearray(image_bytes())
    data[29] ^= 1
    with pytest.raises(Invalid):
        process_image(bytes(data), Purpose.GALLERY)


def test_reject_trailing_payload():
    for fmt in ("JPEG", "PNG", "WEBP"):
        with pytest.raises(Invalid):
            process_image(image_bytes(fmt) + b"extra payload", Purpose.GALLERY)


def test_reject_document_or_raw_purpose():
    data = image_bytes()
    for purpose in (Purpose.DOCUMENT, "gallery", None):
        with pytest.raises(Invalid):
            process_image(data, purpose)


def test_unsafe_global_decoder_setting_denied(monkeypatch):
    monkeypatch.setattr(ImageFile, "LOAD_TRUNCATED_IMAGES", True)
    with pytest.raises(Disabled):
        process_image(image_bytes(), Purpose.ACCOUNT)


def test_busy_rejected_and_slot_released(monkeypatch):
    data = image_bytes()
    started, release = Event(), Event()
    original = processor._decode
    errors = []

    def slow_decode(value):
        started.set()
        if not release.wait(5):
            raise RuntimeError("fixture timeout")
        return original(value)

    def worker():
        try:
            process_image(data, Purpose.ACCOUNT)
        except Exception as exc:
            errors.append(exc)

    monkeypatch.setattr(processor, "_decode", slow_decode)
    thread = Thread(target=worker)
    thread.start()
    try:
        assert started.wait(5)
        with pytest.raises(Disabled):
            process_image(data, Purpose.GALLERY)
    finally:
        release.set()
        thread.join(10)
    assert not thread.is_alive() and not errors
    monkeypatch.setattr(processor, "_decode", original)
    assert process_image(data, Purpose.GALLERY)


def test_no_partial_result_on_encoder_failure(monkeypatch):
    original = processor._encode

    def fail_second(source, profile):
        if profile.name == "display":
            raise RuntimeError("private decoder diagnostics")
        return original(source, profile)

    monkeypatch.setattr(processor, "_encode", fail_second)
    with pytest.raises(Invalid, match="Image decoding or encoding failed"):
        process_image(image_bytes(), Purpose.GALLERY)
    monkeypatch.setattr(processor, "_encode", original)
    assert process_image(image_bytes(), Purpose.GALLERY)


def test_noisy_image_fits_limits():
    with Image.effect_noise((1300, 1300), 100) as noise, BytesIO() as stream:
        noise.convert("RGB").save(stream, format="JPEG", quality=90)
        result = process_image(stream.getvalue(), Purpose.GALLERY)
    assert len(result[0].data) <= 60 * 1024
    assert len(result[1].data) <= 290 * 1024
    for variant in result:
        assert_clean(variant)


def test_gps_metadata_removed():
    exif = Image.Exif()
    exif[34853] = {1: "N", 2: (51.0, 0.0, 0.0), 3: "W", 4: (1.0, 0.0, 0.0)}
    data = image_bytes("JPEG", exif=exif)
    with Image.open(BytesIO(data)) as original:
        assert original.getexif().get_ifd(34853)
    (photo,) = process_image(data, Purpose.MEMORIES)
    assert_clean(photo)
    with Image.open(BytesIO(photo.data)) as result:
        assert not result.getexif().get_ifd(34853)


def test_jpeg_app13_and_comment_not_retained():
    data = image_bytes("JPEG")
    marker = b"Photoshop 3.0\0private iptc fixture"
    app13 = b"\xff\xed" + pack(">H", len(marker) + 2) + marker
    (photo,) = process_image(data[:2] + app13 + data[2:], Purpose.MEMORIES)
    assert_clean(photo)
    assert marker not in photo.data


def test_encoder_exhaustion_is_denied(monkeypatch):
    profile = processor.ImageProfile("thumb", 480, 1)
    monkeypatch.setitem(processor._PROFILES, Purpose.GALLERY, (profile,))
    with pytest.raises(Invalid, match="cannot fit"):
        process_image(image_bytes(), Purpose.GALLERY)
