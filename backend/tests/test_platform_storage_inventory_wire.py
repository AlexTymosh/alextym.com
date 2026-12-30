import unittest
from dataclasses import replace
from urllib.parse import quote
from uuid import uuid4
from xml.sax.saxutils import escape

from app.platform_storage.domain import Disabled, ObjectKey, Purpose
from app.platform_storage.inventory_wire import InventoryExpectation, parse_inventory


class InventoryWireTests(unittest.TestCase):
    def setUp(self):
        self.expected = InventoryExpectation("fixture-private", Purpose.GALLERY, 2)
        self.key = ObjectKey(Purpose.GALLERY, uuid4(), uuid4(), "display").value
        self.item = (
            f"<Contents><Key>{quote(self.key, safe='')}</Key><Size>1024</Size>"
            "<StorageClass>STANDARD</StorageClass></Contents>"
        )

    def page(self, *, items="", count=0, truncated=False, extra=""):
        return (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
            "<Name>fixture-private</Name><Prefix>gallery%2F</Prefix>"
            f"<MaxKeys>2</MaxKeys><KeyCount>{count}</KeyCount>"
            f"<IsTruncated>{str(truncated).lower()}</IsTruncated>"
            f"<EncodingType>url</EncodingType>{extra}{items}</ListBucketResult>"
        ).encode()

    def test_empty_and_single_page(self):
        self.assertEqual(parse_inventory(self.page(), self.expected).items, ())
        page = parse_inventory(self.page(items=self.item, count=1), self.expected)
        self.assertEqual([(item.key, item.size) for item in page.items], [(self.key, 1024)])
        self.assertIsNone(page.cursor)

    def test_bound_opaque_cursor_not_followed(self):
        old, new = "a+/=&%", "b+/=&%"
        page = parse_inventory(
            self.page(
                items=self.item,
                count=1,
                truncated=True,
                extra=(
                    f"<ContinuationToken>{escape(old)}</ContinuationToken>"
                    f"<NextContinuationToken>{escape(new)}</NextContinuationToken>"
                ),
            ),
            replace(self.expected, cursor=old),
        )
        self.assertEqual(page.cursor, new)
        self.assertEqual(len(page.items), 1)

    def test_wrong_scope_or_framing_cannot_be_empty_page(self):
        base = self.page()
        for raw in (
            b"<ListBucketResult/>",
            base.replace(b"fixture-private", b"other-bucket"),
            base.replace(b"gallery%2F", b"account%2F"),
            base.replace(b"<MaxKeys>2", b"<MaxKeys>3"),
            base.replace(b"<KeyCount>0", b"<KeyCount>1"),
            base.replace(b"<EncodingType>url", b"<EncodingType>plain"),
            base.replace(b"<Name>", b"<Name>extra</Name><Name>"),
            base.replace(b"<KeyCount>0</KeyCount>", b""),
            base.replace(b"<IsTruncated>false", b"<IsTruncated>true"),
            base.replace(b"</ListBucketResult>", b"<CommonPrefixes/></ListBucketResult>"),
            base[:-3],
            base + b"junk",
            b'<!DOCTYPE x [<!ENTITY x "abc">]>' + base,
            base.replace(b"<Name>", b"<?custom abc?><Name>"),
            base.replace(b"<Name>", b'<Name attr="x">'),
            base.replace(b"UTF-8", b"UTF-16"),
            b"x" * 20_000,
        ):
            with self.subTest(raw=raw[:100]), self.assertRaises(Disabled):
                parse_inventory(raw, self.expected)

    def test_no_duplicate_noncanonical_or_unexpected_items(self):
        for item in (
            self.item.replace("gallery%2F", "account%2F"),
            self.item.replace("%2F", "%ZZ", 1),
            self.item.replace("1024", "0"),
            self.item.replace("1024", "99999999999"),
            self.item.replace("STANDARD", "INFREQUENT_ACCESS"),
            self.item.replace("</Contents>", "<Unknown>x</Unknown></Contents>"),
            self.item.replace("display.webp", "../display.webp"),
        ):
            with self.subTest(item=item), self.assertRaises(Disabled):
                parse_inventory(self.page(items=item, count=1), self.expected)
        for count in (2, 3):
            with self.assertRaises(Disabled):
                parse_inventory(self.page(items=self.item * count, count=count), self.expected)

    def test_cursor_mismatch_or_empty_truncated_page_denied(self):
        for raw, expectation in (
            (self.page(extra="<ContinuationToken>foo</ContinuationToken>"), self.expected),
            (self.page(), replace(self.expected, cursor="foo")),
            (self.page(extra="<NextContinuationToken>foo</NextContinuationToken>"), self.expected),
            (
                self.page(
                    truncated=True, extra="<NextContinuationToken>foo</NextContinuationToken>"
                ),
                self.expected,
            ),
            (
                self.page(
                    items=self.item,
                    count=1,
                    truncated=True,
                    extra="<ContinuationToken>foo</ContinuationToken>"
                    "<NextContinuationToken>foo</NextContinuationToken>",
                ),
                replace(self.expected, cursor="foo"),
            ),
        ):
            with self.assertRaises(Disabled):
                parse_inventory(raw, expectation)
