from __future__ import annotations

import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.stream_cache import (
    CachedBinary,
    ProgressiveDownload,
    StreamCache,
    StreamCacheError,
)
from backend.stream_proxy import StreamProxy, StreamProxyError
from backend.tests.test_stream_proxy import FakeResponse


class SlowResponse:
    def __init__(self, first: bytes, second: bytes, gate: threading.Event):
        self.first = first
        self.second = second
        self.gate = gate
        self.headers = {
            "Content-Type": "video/mp4",
            "Content-Length": str(len(first) + len(second)),
        }
        self.status_code = 200
        self.url = "https://cdn.test/movie.mp4"
        self.closed = False

    def iter_content(self, chunk_size: int = 64 * 1024):
        yield self.first
        if not self.gate.wait(timeout=3):
            raise AssertionError("Timed out waiting for slow chunk release")
        yield self.second

    def close(self) -> None:
        self.closed = True


class StreamCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.proxy = StreamProxy(
            user_agent="TestCache/1.0",
            timeout=5,
            secret=b"cache-test-secret",
        )
        self.cache = StreamCache(self.root / "cache", self.proxy)
        self.session_id = self.cache.create_session()

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_streams_bytes_while_background_cache_continues(self):
        url = "https://cdn.test/movie.mp4"
        referer = "https://player.test/embed"
        gate = threading.Event()
        response = SlowResponse(b"12345", b"67890", gate)
        with patch.object(self.proxy, "open", return_value=response) as open_mock:
            state = self.cache.get_binary(url, referer, self.session_id)
            self.assertIsInstance(state, ProgressiveDownload)
            state.wait_for_headers(timeout=2)
            chunks = state.iter_range(0, None, timeout=2)
            self.assertEqual(next(chunks), b"12345")
            # The first bytes reach the viewer before the full file is cached.
            metadata_path = self.root / "cache" / "streams"
            final_files = list(metadata_path.rglob("*.bin"))
            self.assertEqual(final_files, [])
            self.assertFalse(state.complete)

            # A second concurrent consumer attaches to the same progressive file.
            self.assertIs(
                self.cache.get_binary(url, referer, self.session_id), state
            )
            open_mock.assert_called_once()

            gate.set()
            self.assertEqual(b"".join(chunks), b"67890")
            self.assertTrue(
                state.condition.wait_for(lambda: state.complete, timeout=2)
            )
        self.assertEqual(open_mock.call_count, 1)
        for _ in range(100):
            if response.closed:
                break
            time.sleep(0.01)
        self.assertTrue(response.closed)

        cached = self.cache.get_binary(url, referer, self.session_id)
        self.assertIsInstance(cached, CachedBinary)
        self.assertEqual(cached.total_size, 10)
        self.assertEqual(cached.content_type, "video/mp4")
        self.assertEqual(cached.path.read_bytes(), b"1234567890")

    def test_cache_hit_reads_from_disk_without_upstream_request(self):
        url = "https://cdn.test/segment.ts"
        response = FakeResponse(
            status_code=200,
            headers={"Content-Type": "video/mp2t", "Content-Length": "6"},
            url=url,
            body=b"abcdef",
        )
        with patch.object(self.proxy, "open", return_value=response) as open_mock:
            state = self.cache.get_binary(url, "", self.session_id)
            self.assertIsInstance(state, ProgressiveDownload)
            self.assertEqual(b"".join(state.iter_range(0, None, timeout=2)), b"abcdef")
            self.assertTrue(
                state.condition.wait_for(lambda: state.complete, timeout=2)
            )
        self.assertEqual(open_mock.call_count, 1)

        with patch.object(self.proxy, "open") as second_open:
            cached = self.cache.get_binary(url, "", self.session_id)
            self.assertIsInstance(cached, CachedBinary)
            chunks = list(state.iter_range(2, 3, timeout=1))
            self.assertEqual(b"".join(chunks), b"cd")
        second_open.assert_not_called()

    def test_playlist_is_cached_and_reused_until_ttl_expires(self):
        url = "https://cdn.test/show/master.m3u8"
        response = FakeResponse(
            status_code=200,
            headers={
                "Content-Type": "application/vnd.apple.mpegurl",
                "Content-Length": "52",
            },
            url=url,
            body=b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n720p/index.m3u8\n",
        )
        with patch.object(self.proxy, "open", return_value=response) as open_mock:
            first = self.cache.get_playlist(
                url, "https://player.test", self.session_id
            )
            second = self.cache.get_playlist(
                url, "https://player.test", self.session_id
            )
        self.assertEqual(first.text, second.text)
        self.assertEqual(first.base_url, url)
        self.assertEqual(open_mock.call_count, 1)
        self.assertTrue(self.cache.is_cached_playlist(url, self.session_id))

        self.cache.playlist_ttl_seconds = 0
        refreshed = FakeResponse(
            status_code=200,
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=url,
            body=b"#EXTM3U\n# refreshed\n",
        )
        with patch.object(self.proxy, "open", return_value=refreshed) as open_mock:
            third = self.cache.get_playlist(
                url, "https://player.test", self.session_id
            )
        self.assertIn("refreshed", third.text)
        self.assertEqual(open_mock.call_count, 1)

    def test_stale_playlist_is_used_when_refresh_fails_and_errors_are_clear(self):
        url = "https://cdn.test/show/video.m3u8"
        response = FakeResponse(
            status_code=200,
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=url,
            body=b"#EXTM3U\n# old\n",
        )
        with patch.object(self.proxy, "open", return_value=response):
            first = self.cache.get_playlist(url, "", self.session_id)
        self.assertIn("old", first.text)
        self.cache.playlist_ttl_seconds = 0
        with patch.object(
            self.proxy, "open", side_effect=StreamProxyError("upstream unavailable")
        ):
            stale = self.cache.get_playlist(url, "", self.session_id)
        self.assertIn("old", stale.text)

        broken_url = "https://cdn.test/show/broken.m3u8"
        with patch.object(
            self.proxy, "open", side_effect=StreamProxyError("upstream unavailable")
        ):
            with self.assertRaises(StreamProxyError):
                self.cache.get_playlist(broken_url, "", self.session_id)

    def test_binary_upstream_failure_surfaces_to_waiters_and_allows_retry(self):
        url = "https://cdn.test/broken.ts"
        with patch.object(
            self.proxy, "open", side_effect=StreamProxyError("upstream unavailable")
        ):
            state = self.cache.get_binary(url, "", self.session_id)
            self.assertIsInstance(state, ProgressiveDownload)
            with self.assertRaises(StreamCacheError):
                state.wait_for_headers(timeout=2)

        good = FakeResponse(
            status_code=200,
            headers={"Content-Type": "video/mp2t", "Content-Length": "3"},
            url=url,
            body=b"ts!",
        )
        with patch.object(self.proxy, "open", return_value=good):
            retry_state = self.cache.get_binary(url, "", self.session_id)
            self.assertIsNot(retry_state, state)
            self.assertEqual(
                b"".join(retry_state.iter_range(0, None, timeout=2)), b"ts!"
            )
            self.assertTrue(
                retry_state.condition.wait_for(
                    lambda: retry_state.complete, timeout=2
                )
            )

    def test_truncated_upstream_download_is_not_marked_complete(self):
        url = "https://cdn.test/short.ts"
        truncated = FakeResponse(
            status_code=200,
            headers={"Content-Type": "video/mp2t", "Content-Length": "10"},
            url=url,
            body=b"12345",
        )
        with patch.object(self.proxy, "open", return_value=truncated):
            state = self.cache.get_binary(url, "", self.session_id)
            self.assertIsInstance(state, ProgressiveDownload)
            received = b""
            try:
                state.wait_for_headers(timeout=2)
                received = b"".join(
                    state.iter_range(0, None, timeout=2)
                )
            except StreamCacheError as exc:
                self.assertIn("ended early", str(exc))
            self.assertTrue(
                state.condition.wait_for(
                    lambda: state.error is not None, timeout=2
                )
            )
            self.assertIn("ended early", state.error or "")
            self.assertFalse(state.complete)
            if received:
                self.assertEqual(received, b"12345")

    def test_release_session_deletes_its_cache_and_invalidates_access(self):
        other_session = self.cache.create_session()
        url_one = "https://cdn.test/one.m3u8"
        url_two = "https://cdn.test/two.m3u8"
        first = FakeResponse(
            status_code=200,
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=url_one,
            body=b"#EXTM3U\n# one\n",
        )
        second = FakeResponse(
            status_code=200,
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=url_two,
            body=b"#EXTM3U\n# two\n",
        )
        with patch.object(self.proxy, "open", side_effect=[first, second]):
            self.cache.get_playlist(url_one, "", self.session_id)
            self.cache.get_playlist(url_two, "", other_session)
        first_dir = self.cache.sessions_dir / self.session_id
        second_dir = self.cache.sessions_dir / other_session
        self.assertTrue(first_dir.is_dir())
        self.assertTrue(second_dir.is_dir())

        self.assertTrue(self.cache.release_session(self.session_id))
        self.assertFalse(first_dir.exists())
        self.assertTrue(second_dir.is_dir())
        with self.assertRaises(StreamCacheError):
            self.cache.get_playlist(url_one, "", self.session_id)
        self.assertEqual(
            self.cache.get_playlist(url_two, "", other_session).base_url,
            url_two,
        )
        self.assertFalse(self.cache.release_session(self.session_id))
        self.assertFalse(self.cache.release_session("../../etc"))

    def test_release_session_cancels_an_in_progress_cache_worker(self):
        url = "https://cdn.test/cancelled.mp4"
        gate = threading.Event()
        slow = SlowResponse(b"1234", b"5678", gate)
        with patch.object(self.proxy, "open", return_value=slow):
            state = self.cache.get_binary(url, "", self.session_id)
            self.assertIsInstance(state, ProgressiveDownload)
            state.wait_for_headers(timeout=2)
            self.assertTrue(self.cache.release_session(self.session_id))
            self.assertTrue(
                state.condition.wait_for(
                    lambda: state.error is not None, timeout=2
                )
            )
            self.assertIn("session ended", state.error or "")
            gate.set()
            time.sleep(0.05)
            self.assertFalse(state.final_path.exists())
            self.assertFalse(self.cache.sessions_dir.joinpath(self.session_id).exists())

    def test_new_cache_instance_clears_previous_temporary_sessions(self):
        session_id = self.cache.create_session()
        marker = self.cache.sessions_dir / session_id / "leftover.bin"
        marker.write_bytes(b"old temporary bytes")
        self.assertTrue(marker.exists())

        replacement = StreamCache(self.root / "cache", self.proxy)
        self.assertFalse(marker.exists())
        self.assertFalse(replacement.release_session(session_id))
        fresh_session = replacement.create_session()
        self.assertNotEqual(fresh_session, session_id)
        self.assertTrue((replacement.sessions_dir / fresh_session).is_dir())


if __name__ == "__main__":
    unittest.main()
