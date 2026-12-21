from __future__ import annotations

import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urljoin, urlsplit

from backend.stream_proxy import StreamProxy, StreamProxyError


class FakeResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        headers: dict[str, str] | None = None,
        url: str = "",
        body: bytes = b"",
    ):
        self.status_code = status_code
        self.headers = headers or {}
        self.url = url
        self.body = body
        self.closed = False

    def iter_content(self, chunk_size: int = 64 * 1024):
        for offset in range(0, len(self.body), chunk_size):
            yield self.body[offset : offset + chunk_size]

    def close(self) -> None:
        self.closed = True


class StreamProxyTests(unittest.TestCase):
    def setUp(self):
        self.proxy = StreamProxy(
            user_agent="TestPlayer/1.0",
            timeout=7.5,
            secret=b"test-secret-key",
        )
        self.referer = "https://player.test/embed?episode=1"

    def _decode_signed(self, proxy_url: str) -> dict[str, list[str]]:
        parsed = urlsplit(proxy_url)
        self.assertEqual(parsed.path, "/api/stream/proxy")
        return parse_qs(parsed.query)

    def test_builds_and_verifies_tamper_proof_proxy_urls(self):
        upstream = "https://cdn.test/video/master.m3u8?token=a&b=2"
        proxy_url = self.proxy.build_url(upstream, self.referer)
        params = self._decode_signed(proxy_url)
        self.assertEqual(params["url"], [upstream])
        self.assertEqual(params["ref"], [self.referer])
        signature = params["sig"][0]
        self.assertTrue(self.proxy.verify(upstream, self.referer, signature))
        self.assertFalse(
            self.proxy.verify(upstream + "tampered", self.referer, signature)
        )
        self.assertFalse(self.proxy.verify(upstream, "https://evil.test", signature))
        self.assertFalse(self.proxy.verify(upstream, self.referer, "bad-signature"))
        self.assertFalse(self.proxy.verify("file:///etc/passwd", "", signature))
        scoped = self.proxy.build_url(upstream, self.referer, "abc123")
        scoped_params = self._decode_signed(scoped)
        self.assertEqual(scoped_params["sid"], ["abc123"])
        self.assertTrue(
            self.proxy.verify(
                upstream,
                self.referer,
                scoped_params["sig"][0],
                "abc123",
            )
        )
        self.assertFalse(
            self.proxy.verify(
                upstream,
                self.referer,
                scoped_params["sig"][0],
                "other-session",
            )
        )
        self.assertFalse(
            self.proxy.verify(
                upstream,
                self.referer,
                scoped_params["sig"][0],
            )
        )
        with self.assertRaises(StreamProxyError):
            self.proxy.build_url("not-a-url")

    def test_open_sends_user_agent_referer_and_range_then_closes_errors(self):
        upstream = "https://cdn.test/video.mp4"
        fake = FakeResponse(
            status_code=206,
            headers={
                "Content-Type": "video/mp4",
                "Content-Length": "4",
                "Content-Range": "bytes 2-5/10",
                "Accept-Ranges": "bytes",
            },
            url=upstream,
            body=b"3456",
        )
        with patch(
            "backend.stream_proxy.requests.request", return_value=fake
        ) as request:
            response = self.proxy.open(upstream, self.referer, range_header="bytes=2-5")
        self.assertIs(response, fake)
        request.assert_called_once_with(
            "GET",
            upstream,
            headers={
                "User-Agent": "TestPlayer/1.0",
                "Accept": "*/*",
                "Accept-Encoding": "identity",
                "Referer": self.referer,
                "Range": "bytes=2-5",
            },
            timeout=7.5,
            stream=True,
            allow_redirects=True,
        )

        failed = FakeResponse(status_code=403, url=upstream)
        with patch("backend.stream_proxy.requests.request", return_value=failed):
            with self.assertRaises(StreamProxyError) as caught:
                self.proxy.open(upstream, self.referer)
        self.assertIn("HTTP 403", str(caught.exception))
        self.assertTrue(failed.closed)

    def test_rewrites_nested_playlists_keys_and_media_uris(self):
        base = "https://cdn.test/show/master.m3u8?token=abc"
        referer = self.referer
        master = (
            "#EXTM3U\n"
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",NAME=\"English\",URI=\"audio/en.m3u8\"\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\n"
            "720p/index.m3u8?part=1\n"
        ).encode()
        master_response = FakeResponse(
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=base,
            body=master,
        )
        rewritten_master = self.proxy.read_playlist(
            master_response, base_url=master_response.url, referer=referer
        )
        lines = [line for line in rewritten_master.splitlines() if line]
        self.assertEqual(lines[0], "#EXTM3U")
        self.assertTrue(lines[1].startswith("#EXT-X-MEDIA:"))
        self.assertNotIn("audio/en.m3u8", lines[1])
        media_proxy = self._decode_signed(
            lines[1].split('URI="', 1)[1].split('"', 1)[0]
        )
        self.assertEqual(
            media_proxy["url"], [urljoin(base, "audio/en.m3u8")]
        )
        self.assertEqual(media_proxy["ref"], [referer])
        self.assertTrue(
            self.proxy.verify(
                media_proxy["url"][0], media_proxy["ref"][0], media_proxy["sig"][0]
            )
        )
        variant_proxy = self._decode_signed(lines[3])
        self.assertEqual(
            variant_proxy["url"], [urljoin(base, "720p/index.m3u8?part=1")]
        )

        variant_base = variant_proxy["url"][0]
        variant = (
            "#EXTM3U\n"
            "#EXT-X-VERSION:7\n"
            "#EXT-X-TARGETDURATION:6\n"
            "#EXT-X-KEY:METHOD=AES-128,URI=\"keys/secret.key\",IV=0x1234\n"
            "#EXT-X-MAP:URI=\"init.mp4\"\n"
            "#EXTINF:6.0,\n"
            "segments/0001.ts?token=xyz\n"
            "#EXTINF:6.0,\n"
            "https://other.cdn.test/0002.ts\n"
            "#EXT-X-ENDLIST\n"
        ).encode()
        variant_response = FakeResponse(
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=variant_base,
            body=variant,
        )
        rewritten_variant = self.proxy.read_playlist(
            variant_response, base_url=variant_response.url, referer=referer
        )
        variant_lines = [line for line in rewritten_variant.splitlines() if line]
        self.assertIn("#EXT-X-KEY:", variant_lines[3])
        self.assertNotIn("keys/secret.key", variant_lines[3])
        key_proxy = self._decode_signed(
            variant_lines[3].split('URI="', 1)[1].split('"', 1)[0]
        )
        self.assertEqual(
            key_proxy["url"], [urljoin(variant_base, "keys/secret.key")]
        )
        init_proxy = self._decode_signed(
            variant_lines[4].split('URI="', 1)[1].split('"', 1)[0]
        )
        self.assertEqual(init_proxy["url"], [urljoin(variant_base, "init.mp4")])
        segment_one = self._decode_signed(variant_lines[6])
        self.assertEqual(
            segment_one["url"],
            [urljoin(variant_base, "segments/0001.ts?token=xyz")],
        )
        self.assertTrue(
            self.proxy.verify(
                segment_one["url"][0],
                segment_one["ref"][0],
                segment_one["sig"][0],
            )
        )
        segment_two = self._decode_signed(variant_lines[8])
        self.assertEqual(segment_two["url"], ["https://other.cdn.test/0002.ts"])

    def test_rejects_oversized_playlists(self):
        huge = FakeResponse(
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url="https://cdn.test/large.m3u8",
            body=b"x" * (4 * 1024 * 1024 + 1),
        )
        with self.assertRaises(StreamProxyError):
            self.proxy.read_playlist(huge, base_url=huge.url)


if __name__ == "__main__":
    unittest.main()
