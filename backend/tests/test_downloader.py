from __future__ import annotations

import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from backend.downloader import DownloadError, download_media, resolve_ffmpeg


def encrypt_segment(data: bytes, key: bytes, iv: bytes) -> bytes:
    padder = padding.PKCS7(128).padder()
    padded = padder.update(data) + padder.finalize()
    encryptor = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
    return encryptor.update(padded) + encryptor.finalize()


class FixtureHandler(BaseHTTPRequestHandler):
    routes: dict[str, tuple[str, bytes]] = {}
    requests: list[dict] = []

    def do_GET(self):  # noqa: N802
        route = urlsplit(self.path).path
        self.requests.append(
            {
                "path": route,
                "headers": {key.lower(): value for key, value in self.headers.items()},
            }
        )
        if route not in self.routes:
            body = b"not found"
            self.send_response(404)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        content_type, body = self.routes[route]
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


class DownloaderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._fixture_dir = tempfile.TemporaryDirectory()
        fixture_dir = Path(cls._fixture_dir.name)
        ffmpeg = resolve_ffmpeg()
        source_dir = fixture_dir / "source"
        source_dir.mkdir()
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=64x64:rate=10:duration=2",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-g",
                "10",
                "-keyint_min",
                "10",
                "-sc_threshold",
                "0",
                "-c:a",
                "aac",
                "-f",
                "hls",
                "-hls_time",
                "1",
                "-hls_list_size",
                "0",
                "-hls_segment_filename",
                str(source_dir / "seg%d.ts"),
                str(source_dir / "index.m3u8"),
            ],
            check=True,
            capture_output=True,
        )
        raw_segments = [path.read_bytes() for path in sorted(source_dir.glob("seg*.ts"))]
        if len(raw_segments) < 2:
            raise RuntimeError("ffmpeg did not generate enough HLS fixture segments")

        cls.key = bytes(range(16))
        cls.iv = bytes(16)
        encrypted_segments = [
            encrypt_segment(segment, cls.key, cls.iv) for segment in raw_segments
        ]
        cls.direct_media = b"\x00\x00\x00\x18ftypmp42" + bytes(range(256)) * 20

        media_playlist = (
            "#EXTM3U\n"
            "#EXT-X-VERSION:3\n"
            "#EXT-X-TARGETDURATION:2\n"
            "#EXT-X-MEDIA-SEQUENCE:0\n"
            f'#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x{cls.iv.hex()}\n'
            "#EXTINF:1.0,\n"
            "seg0.bin\n"
            "#EXTINF:1.0,\n"
            "seg1.bin\n"
            "#EXT-X-ENDLIST\n"
        ).encode("utf-8")
        master = (
            "#EXTM3U\n"
            "#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=128,RESOLUTION=64x64\n"
            "enc/media.m3u8\n"
        ).encode("utf-8")
        master_fallback = (
            "#EXTM3U\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=9999\n"
            "broken.m3u8\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=10\n"
            "enc/media.m3u8\n"
        ).encode("utf-8")

        FixtureHandler.routes = {
            "/master.m3u8": ("application/vnd.apple.mpegurl", master),
            "/master-fallback.m3u8": (
                "application/vnd.apple.mpegurl",
                master_fallback,
            ),
            "/enc/media.m3u8": ("application/vnd.apple.mpegurl", media_playlist),
            "/enc/key.bin": ("application/octet-stream", cls.key),
            "/enc/seg0.bin": ("video/mp2t", encrypted_segments[0]),
            "/enc/seg1.bin": ("video/mp2t", encrypted_segments[1]),
            "/direct.mp4": ("video/mp4", cls.direct_media),
            "/wrong-type.mp4": ("text/html; charset=utf-8", b"<html>blocked</html>"),
        }
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        cls._fixture_dir.cleanup()

    def setUp(self):
        FixtureHandler.requests = []
        self.temp_dir = tempfile.TemporaryDirectory()
        self.output_dir = Path(self.temp_dir.name) / "downloads" / "Anime Name"
        self.output_dir.mkdir(parents=True)

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_downloads_encrypted_hls_master_through_ffmpeg_to_mp4(self):
        destination = self.output_dir / "Anime Name-Episode-7.mp4"
        progress = []

        result = download_media(
            f"{self.base_url}/master.m3u8",
            destination,
            referer="https://player.example/embed",
            timeout=10,
            user_agent="TestAgent/1.0",
            progress_callback=lambda fraction, downloaded, total: progress.append(
                (fraction, downloaded, total)
            ),
        )

        self.assertTrue(destination.is_file())
        self.assertGreater(destination.stat().st_size, 1000)
        self.assertEqual(result.bytes_written, destination.stat().st_size)
        self.assertIn(b"ftyp", destination.read_bytes()[:64])
        self.assertEqual(progress[-1], (1.0, destination.stat().st_size, destination.stat().st_size))
        fractions = [fraction for fraction, _, _ in progress if fraction is not None]
        self.assertEqual(fractions, sorted(fractions))
        self.assertGreaterEqual(len(fractions), 3)

        requested_routes = [entry["path"] for entry in FixtureHandler.requests]
        for required in (
            "/master.m3u8",
            "/enc/media.m3u8",
            "/enc/key.bin",
            "/enc/seg0.bin",
            "/enc/seg1.bin",
        ):
            self.assertIn(required, requested_routes)
        for entry in FixtureHandler.requests:
            self.assertEqual(entry["headers"]["user-agent"], "TestAgent/1.0")
            self.assertEqual(
                entry["headers"]["referer"], "https://player.example/embed"
            )

    def test_tries_lower_bandwidth_variant_when_highest_is_broken(self):
        destination = self.output_dir / "fallback.mp4"
        result = download_media(
            f"{self.base_url}/master-fallback.m3u8",
            destination,
            timeout=10,
        )
        self.assertGreater(result.bytes_written, 1000)
        self.assertTrue(destination.is_file())
        self.assertIn("/broken.m3u8", [e["path"] for e in FixtureHandler.requests])

    def test_downloads_direct_mp4_and_reports_bytes(self):
        destination = self.output_dir / "direct.mp4"
        progress = []
        result = download_media(
            f"{self.base_url}/direct.mp4",
            destination,
            referer="https://player.example/direct",
            timeout=10,
            progress_callback=lambda fraction, downloaded, total: progress.append(
                (fraction, downloaded, total)
            ),
        )
        self.assertEqual(destination.read_bytes(), self.direct_media)
        self.assertEqual(result.bytes_written, len(self.direct_media))
        self.assertEqual(progress[-1], (1.0, len(self.direct_media), len(self.direct_media)))
        self.assertEqual(
            FixtureHandler.requests[0]["headers"]["referer"],
            "https://player.example/direct",
        )

    def test_html_error_page_is_not_saved_as_video(self):
        destination = self.output_dir / "wrong.mp4"
        with self.assertRaisesRegex(DownloadError, "not video"):
            download_media(f"{self.base_url}/wrong-type.mp4", destination, timeout=10)
        self.assertFalse(destination.exists())
        self.assertEqual(list(self.output_dir.glob("*.mp4")), [])

    def test_http_failure_leaves_no_partial_destination(self):
        destination = self.output_dir / "missing.mp4"
        with self.assertRaisesRegex(DownloadError, "HTTP 404"):
            download_media(f"{self.base_url}/missing.mp4", destination, timeout=10)
        self.assertFalse(destination.exists())
        # Temporary download directories are cleaned up too.
        self.assertEqual(list(self.output_dir.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
