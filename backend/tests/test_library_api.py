from __future__ import annotations

import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import Request, urlopen

from backend.config import load_config
from backend.library import LibraryManager
from backend.server import create_server
from backend.stream_cache import CachedBinary, ProgressiveDownload
from backend.tests.test_library import FakeDownloader, FakeSource, make_details
from backend.tests.test_stream_proxy import FakeResponse
from backend.tests.test_stream_cache import SlowResponse


class LibraryApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        root = Path(self.temp_dir.name)
        self.dist = root / "dist"
        self.dist.mkdir()
        (self.dist / "index.html").write_text("<html>app</html>", encoding="utf-8")
        self.item = {
            "title": "龙珠超 比鲁斯",
            "detail_url": "http://www.agedm.io/detail/20260336",
            "cover_url": "https://img.test/1.jpg",
            "episode": "第11集",
            "source_domain": "https://www.agedm.io",
            "scraped_at": "2026-12-20T17:53:42+00:00",
        }
        self.data_path = root / "weekly_anime.json"
        self.data_path.write_text(
            json.dumps([self.item], ensure_ascii=False), encoding="utf-8"
        )
        self.config_path = root / "config.json"
        self.config_path.write_text(
            json.dumps(
                {
                    "download_dir": str(root / "downloads"),
                    "state_file": str(root / "state.json"),
                    "check_interval_minutes": 15,
                    "preferred_source_order": [4, 5, 2],
                }
            ),
            encoding="utf-8",
        )
        self.config = load_config(self.config_path)
        self.source = FakeSource()
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 12)
        )
        self.downloader = FakeDownloader()
        self.search_calls = []
        self.manager = LibraryManager(
            self.config,
            catalog_loader=lambda: {
                "items": [self.item],
                "meta": {"count": 1},
            },
            source_client=self.source,
            downloader=self.downloader,
            search_fn=self.fake_search,
            start_background=False,
        )
        self.server = create_server(
            "127.0.0.1",
            0,
            dist_dir=self.dist,
            data_path=self.data_path,
            csv_path=root / "weekly_anime.csv",
            manager=self.manager,
            start_background=False,
            log_requests=False,
        )
        self.thread = threading.Thread(
            target=self.server.serve_forever, daemon=True
        )
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def fake_search(self, query, *, origin, timeout, user_agent):
        self.search_calls.append((query, origin))
        return {
            "query": query,
            "total": 3,
            "count": 2,
            "total_pages": 1,
            "pages_fetched": 1,
            "truncated": False,
            "items": [
                {
                    "anime_id": "20260336",
                    "title": "龙珠超 比鲁斯",
                    "detail_url": "http://www.agedm.io/detail/20260336",
                    "cover_url": "https://img.test/1.jpg",
                    "episode": "第11集",
                    "metadata": {"地区": "日本"},
                    "description": "本周番剧",
                },
                {
                    "anime_id": "777777",
                    "title": "旧番测试",
                    "detail_url": "http://www.agedm.io/detail/777777",
                    "cover_url": "https://img.test/old.jpg",
                    "episode": "第2集",
                    "metadata": {"地区": "日本"},
                    "description": "旧番简介",
                },
            ],
        }

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.temp_dir.cleanup()

    def request(self, path, *, method="GET", body=None, raw_body=None):
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
        elif raw_body is not None:
            data = raw_body
        request = Request(
            self.base + path,
            data=data,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=5) as response:
                payload = response.read()
                return response.status, json.loads(payload) if payload else None
        except HTTPError as error:
            try:
                payload = error.read()
                return error.code, json.loads(payload) if payload else None
            finally:
                error.close()

    def test_star_monitor_download_and_unstar_flow(self):
        status, payload = self.request("/api/library")
        self.assertEqual(status, 200)
        self.assertEqual(payload["summary"]["star_count"], 0)
        self.assertEqual(payload["downloads"], [])
        self.assertEqual(
            payload["storage"]["download_dir"], str(self.config.download_dir)
        )
        self.assertGreater(payload["storage"]["total_bytes"], 0)
        self.assertGreaterEqual(payload["storage"]["free_bytes"], 0)

        status, payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "20260336"}
        )
        self.assertEqual(status, 201)
        self.assertTrue(payload["created"])
        self.assertIsNone(payload["queued_download"])
        self.assertEqual(payload["library"]["summary"]["star_count"], 1)
        self.assertEqual(payload["star"]["last_seen_episode"], 11)
        self.assertEqual(payload["library"]["downloads"], [])

        status, payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "20260336"}
        )
        self.assertEqual(status, 200)
        self.assertFalse(payload["created"])
        self.assertEqual(payload["library"]["summary"]["star_count"], 1)

        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 13)
        )
        status, payload = self.request("/api/monitor/check", method="POST")
        self.assertEqual(status, 200)
        self.assertEqual(payload["result"]["new_episodes"], 1)
        self.assertEqual(payload["result"]["queued"], 1)
        job = payload["library"]["downloads"][0]
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["episode"], 12)

        completed = self.manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        destination = Path(completed["file_path"])
        self.assertEqual(
            destination,
            self.config.download_dir
            / "龙珠超 比鲁斯"
            / "龙珠超 比鲁斯-Episode-12.mp4",
        )
        self.assertTrue(destination.is_file())

        status, payload = self.request("/api/library")
        self.assertEqual(payload["downloads"][0]["status"], "completed")
        self.assertEqual(
            payload["downloads"][0]["file_path"], str(destination)
        )
        self.assertEqual(payload["stars"][0]["last_seen_episode"], 12)

        status, payload = self.request(
            "/api/stars/20260336", method="DELETE"
        )
        self.assertEqual(status, 200)
        self.assertTrue(payload["removed"])
        self.assertEqual(payload["library"]["stars"], [])
        # Existing download history is retained after unstaring.
        self.assertEqual(len(payload["library"]["downloads"]), 1)

        status, payload = self.request("/api/stars/20260336", method="DELETE")
        self.assertEqual(status, 404)

    def test_retry_endpoint_and_error_states(self):
        status, _payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "20260336"}
        )
        self.assertEqual(status, 201)
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 13)
        )
        self.downloader.failures = 10
        self.request("/api/monitor/check", method="POST")
        failed = self.manager.process_next_download(timeout=1)
        self.assertEqual(failed["status"], "failed")

        status, payload = self.request(
            f"/api/downloads/{failed['id']}/retry", method="POST"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["job"]["status"], "queued")
        self.assertIsNone(payload["job"]["error"])

        self.downloader.failures = 0
        completed = self.manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        status, payload = self.request(
            f"/api/downloads/{failed['id']}/retry", method="POST"
        )
        self.assertEqual(status, 409)
        self.assertIn("Only failed downloads", payload["error"])

        status, payload = self.request(
            "/api/downloads/no-such-job/retry", method="POST"
        )
        self.assertEqual(status, 404)

        status, payload = self.request(
            "/api/stars", method="POST", raw_body=b"{not-json"
        )
        self.assertEqual(status, 400)
        self.assertIn("not valid JSON", payload["error"])

        status, payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "not-an-id"}
        )
        self.assertEqual(status, 400)
        self.assertIn("numeric anime ID", payload["error"])

        status, payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "404404"}
        )
        self.assertEqual(status, 404)
        self.assertIn("not found on the source site", payload["error"])

    def test_detail_and_watch_endpoints(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336",
            self.item["title"],
            [],
            episodes_by_source={4: [1, 2, 3], 1: [1, 2, 3, 4], 2: [1, 2]},
            description="一段简介。",
            metadata={"地区": "日本", "动画种类": "TV"},
        )

        status, payload = self.request("/api/anime/20260336")
        self.assertEqual(status, 200)
        self.assertEqual(payload["anime"]["title"], "龙珠超 比鲁斯")
        self.assertEqual(payload["anime"]["description"], "一段简介。")
        self.assertEqual(payload["anime"]["metadata"]["地区"], "日本")
        self.assertEqual(
            [source["source_id"] for source in payload["sources"]],
            [4, 1, 2],
        )
        self.assertEqual(
            [source["name"] for source in payload["sources"]],
            ["无尽", "西瓜", "非凡"],
        )
        self.assertEqual(
            [episode["number"] for episode in payload["sources"][0]["episodes"]],
            [1, 2, 3],
        )
        self.assertEqual(
            [episode["number"] for episode in payload["sources"][1]["episodes"]],
            [1, 2, 3, 4],
        )
        self.assertEqual(payload["default_source_id"], 4)

        status, payload = self.request(
            "/api/anime/20260336/sources/1/episodes/4/watch"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["label"], "第04集")
        self.assertEqual(
            payload["embed_url"],
            "https://player.test/embed?episode=https://www.agedm.io/play/20260336/1/4",
        )
        self.assertEqual(
            payload["play_url"],
            "https://www.agedm.io/play/20260336/1/4",
        )

        status, payload = self.request(
            "/api/anime/20260336/sources/1/episodes/4/stream"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["direct_url"], "https://cdn.test/video/index.m3u8")
        self.assertTrue(payload["is_hls"])
        self.assertEqual(payload["label"], "第04集")
        playback_url = payload["playback_url"]
        self.assertTrue(playback_url.startswith("/api/stream/proxy?"))
        proxy_query = parse_qs(urlsplit(playback_url).query)
        self.assertEqual(proxy_query["url"], [payload["direct_url"]])
        self.assertEqual(proxy_query["ref"], [payload["referer"]])
        session_id = payload["session_id"]
        self.assertRegex(session_id, r"^[0-9a-f]{32}$")
        self.assertEqual(proxy_query["sid"], [session_id])
        self.assertTrue(
            self.server.stream_proxy.verify(
                proxy_query["url"][0],
                proxy_query["ref"][0],
                proxy_query["sig"][0],
                session_id,
            )
        )
        session_dir = self.server.stream_cache.sessions_dir / session_id
        self.assertTrue(session_dir.is_dir())
        status, released = self.request(
            f"/api/stream/cache/{session_id}", method="DELETE"
        )
        self.assertEqual(status, 200)
        self.assertTrue(released["released"])
        self.assertFalse(session_dir.exists())
        status, released = self.request(
            f"/api/stream/cache/{session_id}", method="DELETE"
        )
        self.assertEqual(status, 200)
        self.assertFalse(released["released"])

        status, payload = self.request(
            "/api/anime/20260336/sources/4/episodes/4/watch"
        )
        self.assertEqual(status, 404)
        self.assertIn("does not offer episode 4", payload["error"])

        status, payload = self.request("/api/anime/404404")
        self.assertEqual(status, 404)
        self.assertIn("not found on the source site", payload["error"])

    def test_search_endpoint_returns_all_matches_with_weekly_flags(self):
        status, payload = self.request("/api/search?q=" + quote("龙珠"))
        self.assertEqual(status, 200)
        self.assertEqual(payload["query"], "龙珠")
        self.assertEqual(payload["count"], 2)
        self.assertEqual(payload["weekly_matches"], 1)
        self.assertTrue(payload["items"][0]["in_weekly_catalog"])
        self.assertFalse(payload["items"][1]["in_weekly_catalog"])
        self.assertEqual(payload["items"][1]["title"], "旧番测试")
        self.assertEqual(self.search_calls, [("龙珠", "https://www.agedm.io")])

        status, payload = self.request("/api/search?q=" + quote("龙珠"))
        self.assertEqual(status, 200)
        self.assertEqual(len(self.search_calls), 1)  # cached

        status, payload = self.request("/api/search?q=")
        self.assertEqual(status, 400)
        self.assertIn("must not be empty", payload["error"])
        status, payload = self.request("/api/search?q=" + "x" * 65)
        self.assertEqual(status, 400)
        self.assertIn("64 characters", payload["error"])
        status, payload = self.request("/api/search?q=x", method="POST")
        self.assertEqual(status, 405)

    def test_anime_outside_the_weekly_catalog_has_detail_and_star_api(self):
        old_url = "https://www.agedm.io/detail/777777"
        old_details = make_details(
            "777777", "旧番测试", [1, 2], description="旧番简介"
        )
        old_details.detail_url = old_url
        old_details.cover_url = "https://img.test/old.jpg"
        self.source.details[old_url] = old_details

        status, payload = self.request("/api/anime/777777")
        self.assertEqual(status, 200)
        self.assertEqual(payload["anime"]["title"], "旧番测试")
        self.assertEqual(payload["anime"]["cover_url"], "https://img.test/old.jpg")
        self.assertFalse(payload["anime"]["is_starred"])

        status, payload = self.request(
            "/api/stars", method="POST", body={"anime_id": "777777"}
        )
        self.assertEqual(status, 201)
        self.assertEqual(payload["star"]["title"], "旧番测试")
        self.assertTrue(payload["library"]["stars"][0]["anime_id"] == "777777")

    def test_manual_download_endpoint_queues_selected_episodes(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 14)
        )
        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={
                "anime_id": "20260336",
                "episodes": [13, 12],
                "source_id": 5,
                "labels": {"12": "第12集", "13": "第13集"},
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(
            [job["episode"] for job in payload["queued"]], [12, 13]
        )
        self.assertEqual(payload["existing"], [])
        self.assertEqual(payload["queued"][0]["requested_source_id"], 5)
        self.assertEqual(payload["library"]["summary"]["star_count"], 0)
        self.assertEqual(payload["library"]["summary"]["queued_downloads"], 2)

        first = self.manager.process_next_download(timeout=1)
        second = self.manager.process_next_download(timeout=1)
        self.assertEqual(first["status"], "completed")
        self.assertEqual(second["status"], "completed")
        self.assertEqual(first["source"], "hnm3u8")
        self.assertEqual(
            Path(first["file_path"]).name, "龙珠超 比鲁斯-Episode-12.mp4"
        )
        self.assertEqual(
            Path(second["file_path"]).name, "龙珠超 比鲁斯-Episode-13.mp4"
        )
        self.assertTrue(Path(first["file_path"]).is_file())
        self.assertTrue(Path(second["file_path"]).is_file())

        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [12, 13]},
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["queued"], [])
        self.assertEqual(
            sorted(job["episode"] for job in payload["existing"]), [12, 13]
        )

        for body in (
            {"anime_id": "20260336", "episodes": []},
            {"anime_id": "20260336", "episodes": ["12"]},
            {"anime_id": "20260336", "episodes": [12], "source_id": "5"},
            {"anime_id": "20260336", "episodes": [12], "labels": []},
            {"anime_id": "bad", "episodes": [12]},
        ):
            with self.subTest(body=body):
                status, payload = self.request(
                    "/api/downloads", method="POST", body=body
                )
                self.assertEqual(status, 400)
                self.assertIn("error", payload)

        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "404404", "episodes": [1]},
        )
        self.assertEqual(status, 404)

    def test_downloaded_library_lists_and_streams_completed_episodes(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 14)
        )
        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [13, 12]},
        )
        self.assertEqual(status, 201)
        queued_jobs = payload["queued"]

        status, payload = self.request("/api/downloads")
        self.assertEqual(status, 200)
        self.assertEqual(payload["animes"], [])
        storage = payload["storage"]
        self.assertEqual(storage["download_dir"], str(self.config.download_dir))
        self.assertGreater(storage["total_bytes"], 0)
        self.assertGreaterEqual(storage["used_bytes"], 0)
        self.assertGreaterEqual(storage["free_bytes"], 0)
        self.assertLessEqual(storage["free_bytes"], storage["total_bytes"])
        self.assertEqual(
            payload["summary"],
            {"anime_count": 0, "episode_count": 0, "total_bytes": 0},
        )

        status, payload = self.request(
            f"/api/downloads/{queued_jobs[0]['id']}/stream"
        )
        self.assertEqual(status, 404)
        self.assertIn("has not finished downloading", payload["error"])

        first = self.manager.process_next_download(timeout=1)
        second = self.manager.process_next_download(timeout=1)
        self.assertEqual(first["status"], "completed")
        self.assertEqual(second["status"], "completed")

        status, payload = self.request("/api/downloads")
        self.assertEqual(status, 200)
        self.assertEqual(payload["summary"]["anime_count"], 1)
        self.assertEqual(payload["summary"]["episode_count"], 2)
        anime = payload["animes"][0]
        self.assertEqual(anime["anime_id"], "20260336")
        self.assertEqual(anime["title"], self.item["title"])
        self.assertEqual(anime["cover_url"], self.item["cover_url"])
        self.assertEqual(anime["detail_url"], self.item["detail_url"])
        self.assertEqual(anime["episode_count"], 2)
        self.assertEqual(
            [episode["episode"] for episode in anime["episodes"]],
            [12, 13],
        )
        total_size = sum(
            episode["size_bytes"] for episode in anime["episodes"]
        )
        self.assertEqual(anime["total_bytes"], total_size)
        self.assertEqual(payload["summary"]["total_bytes"], total_size)
        episode = anime["episodes"][0]
        job = first if first["episode"] == 12 else second
        stream_path = episode["stream_url"]
        self.assertEqual(
            stream_path, f"/api/downloads/{job['id']}/stream"
        )
        file_path = Path(job["file_path"])
        file_bytes = file_path.read_bytes()
        self.assertEqual(episode["file_name"], file_path.name)
        self.assertEqual(episode["size_bytes"], len(file_bytes))
        self.assertNotIn("file_path", episode)

        with urlopen(self.base + stream_path, timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Type"], "video/mp4")
            self.assertEqual(response.headers["Accept-Ranges"], "bytes")
            self.assertEqual(response.headers["Content-Length"], str(len(file_bytes)))
            self.assertIn("inline;", response.headers["Content-Disposition"])
            self.assertEqual(response.read(), file_bytes)

        range_request = Request(
            self.base + stream_path,
            headers={"Range": "bytes=5-13"},
        )
        with urlopen(range_request, timeout=5) as response:
            self.assertEqual(response.status, 206)
            self.assertEqual(
                response.headers["Content-Range"],
                f"bytes 5-13/{len(file_bytes)}",
            )
            self.assertEqual(response.headers["Content-Length"], "9")
            self.assertEqual(response.read(), file_bytes[5:14])

        suffix_request = Request(
            self.base + stream_path,
            headers={"Range": "bytes=-4"},
        )
        with urlopen(suffix_request, timeout=5) as response:
            self.assertEqual(response.status, 206)
            self.assertEqual(
                response.headers["Content-Range"],
                f"bytes {len(file_bytes) - 4}-{len(file_bytes) - 1}/{len(file_bytes)}",
            )
            self.assertEqual(response.read(), file_bytes[-4:])

        open_ended_request = Request(
            self.base + stream_path,
            headers={"Range": f"bytes={len(file_bytes) - 2}-"},
        )
        with urlopen(open_ended_request, timeout=5) as response:
            self.assertEqual(response.status, 206)
            self.assertEqual(response.read(), file_bytes[-2:])

        head_request = Request(self.base + stream_path, method="HEAD")
        with urlopen(head_request, timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers["Content-Length"], str(len(file_bytes)))
            self.assertEqual(response.read(), b"")

        for invalid_range in ("bytes=999999-", "bytes=10-5", "items=0-1", "bytes=0-1,4-5"):
            with self.subTest(range=invalid_range):
                bad_request = Request(
                    self.base + stream_path,
                    headers={"Range": invalid_range},
                )
                with self.assertRaises(HTTPError) as caught:
                    urlopen(bad_request, timeout=5)
                error = caught.exception
                try:
                    self.assertEqual(error.code, 416)
                    self.assertEqual(
                        error.headers["Content-Range"],
                        f"bytes */{len(file_bytes)}",
                    )
                    self.assertEqual(error.headers["Accept-Ranges"], "bytes")
                finally:
                    error.close()

        file_path.unlink()
        status, payload = self.request("/api/downloads")
        self.assertEqual(status, 200)
        self.assertEqual(payload["summary"]["episode_count"], 1)
        self.assertEqual(
            [episode["episode"] for episode in payload["animes"][0]["episodes"]],
            [13] if first["episode"] == 12 else [12],
        )
        status, payload = self.request(stream_path)
        self.assertEqual(status, 404)
        self.assertIn("no longer available", payload["error"])

        status, payload = self.request("/api/downloads/missing-job/stream")
        self.assertEqual(status, 404)
        self.assertIn("was not found", payload["error"])

    def test_delete_downloaded_anime_removes_files_and_allows_redownload(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 14)
        )
        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [12, 13]},
        )
        self.assertEqual(status, 201)
        first = self.manager.process_next_download(timeout=1)
        second = self.manager.process_next_download(timeout=1)
        self.assertEqual(first["status"], "completed")
        self.assertEqual(second["status"], "completed")
        paths = [Path(first["file_path"]), Path(second["file_path"])]
        total_size = sum(path.stat().st_size for path in paths)
        stream_path = f"/api/downloads/{first['id']}/stream"

        status, payload = self.request(
            "/api/downloads/animes/20260336", method="DELETE"
        )
        self.assertEqual(status, 200)
        deleted = payload["deleted"]
        self.assertEqual(deleted["anime_id"], "20260336")
        self.assertEqual(deleted["title"], self.item["title"])
        self.assertEqual(deleted["deleted_episodes"], 2)
        self.assertEqual(deleted["deleted_files"], 2)
        self.assertEqual(deleted["freed_bytes"], total_size)
        self.assertEqual(payload["downloaded"]["animes"], [])
        self.assertEqual(
            payload["downloaded"]["summary"],
            {"anime_count": 0, "episode_count": 0, "total_bytes": 0},
        )
        self.assertEqual(payload["library"]["downloads"], [])
        self.assertIn("storage", payload["downloaded"])
        self.assertIn("storage", payload["library"])
        for path in paths:
            self.assertFalse(path.exists())
            self.assertFalse(path.parent.exists())

        status, payload = self.request("/api/downloads")
        self.assertEqual(status, 200)
        self.assertEqual(payload["animes"], [])
        status, payload = self.request(stream_path)
        self.assertEqual(status, 404)
        status, payload = self.request(
            "/api/downloads/animes/20260336", method="DELETE"
        )
        self.assertEqual(status, 404)
        self.assertIn("No downloaded episodes", payload["error"])
        status, payload = self.request("/api/downloads/animes/20260336")
        self.assertEqual(status, 405)

        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [12]},
        )
        self.assertEqual(status, 201)
        self.assertEqual(len(payload["queued"]), 1)
        self.assertEqual(payload["existing"], [])
        redownloaded = self.manager.process_next_download(timeout=1)
        self.assertEqual(redownloaded["status"], "completed")
        self.assertTrue(Path(redownloaded["file_path"]).is_file())

    def test_delete_downloaded_anime_blocks_while_downloads_are_active(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 14)
        )
        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [12, 13]},
        )
        self.assertEqual(status, 201)
        first = self.manager.process_next_download(timeout=1)
        self.assertEqual(first["status"], "completed")

        status, payload = self.request(
            "/api/downloads/animes/20260336", method="DELETE"
        )
        self.assertEqual(status, 409)
        self.assertIn("active downloads", payload["error"])
        self.assertTrue(Path(first["file_path"]).is_file())

        second = self.manager.process_next_download(timeout=1)
        self.assertEqual(second["status"], "completed")
        status, payload = self.request(
            "/api/downloads/animes/20260336", method="DELETE"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["deleted"]["deleted_episodes"], 2)

    def test_delete_downloaded_episode_removes_only_selected_file(self):
        self.source.details[self.item["detail_url"]] = make_details(
            "20260336", self.item["title"], range(1, 15)
        )
        status, payload = self.request(
            "/api/downloads",
            method="POST",
            body={"anime_id": "20260336", "episodes": [12, 13, 14]},
        )
        self.assertEqual(status, 201)
        queued_jobs = payload["queued"]
        first = self.manager.process_next_download(timeout=1)
        second = self.manager.process_next_download(timeout=1)
        self.assertEqual(first["status"], "completed")
        self.assertEqual(second["status"], "completed")
        first_path = Path(first["file_path"])
        second_path = Path(second["file_path"])
        first_size = first_path.stat().st_size
        second_size = second_path.stat().st_size

        status, payload = self.request(
            f"/api/downloads/episodes/{first['id']}", method="DELETE"
        )
        self.assertEqual(status, 200)
        deleted = payload["deleted"]
        self.assertEqual(deleted["job_id"], first["id"])
        self.assertEqual(deleted["anime_id"], "20260336")
        self.assertEqual(deleted["title"], self.item["title"])
        self.assertEqual(deleted["episode"], first["episode"])
        self.assertEqual(deleted["episode_label"], first["episode_label"])
        self.assertEqual(deleted["deleted_files"], 1)
        self.assertEqual(deleted["freed_bytes"], first_size)
        self.assertFalse(first_path.exists())
        self.assertTrue(second_path.is_file())
        self.assertTrue(second_path.parent.is_dir())
        self.assertEqual(payload["downloaded"]["summary"]["episode_count"], 1)
        self.assertEqual(payload["downloaded"]["summary"]["total_bytes"], second_size)
        self.assertEqual(
            [episode["episode"] for episode in payload["downloaded"]["animes"][0]["episodes"]],
            [second["episode"]],
        )
        self.assertEqual(
            [job["id"] for job in payload["library"]["downloads"]],
            [queued_jobs[2]["id"], second["id"]],
        )
        status, payload = self.request(f"/api/downloads/{first['id']}/stream")
        self.assertEqual(status, 404)
        with urlopen(
            self.base + f"/api/downloads/{second['id']}/stream",
            timeout=5,
        ) as response:
            self.assertEqual(response.status, 200)

        status, payload = self.request(
            f"/api/downloads/episodes/{queued_jobs[2]['id']}", method="DELETE"
        )
        self.assertEqual(status, 409)
        self.assertIn("Only completed", payload["error"])
        status, payload = self.request(
            f"/api/downloads/episodes/{first['id']}", method="DELETE"
        )
        self.assertEqual(status, 404)
        status, payload = self.request(
            f"/api/downloads/episodes/{first['id']}"
        )
        self.assertEqual(status, 405)

        status, payload = self.request(
            f"/api/downloads/episodes/{second['id']}", method="DELETE"
        )
        self.assertEqual(status, 200)
        self.assertEqual(payload["downloaded"]["animes"], [])
        self.assertFalse(second_path.exists())
        self.assertFalse(second_path.parent.exists())
        self.assertEqual(
            [job["id"] for job in payload["library"]["downloads"]],
            [queued_jobs[2]["id"]],
        )

        remaining = self.manager.process_next_download(timeout=1)
        self.assertEqual(remaining["status"], "completed")
        self.assertTrue(Path(remaining["file_path"]).is_file())

    def test_stream_proxy_requires_signature_and_rewrites_playlists(self):
        status, payload = self.request(
            "/api/stream/proxy?url=https%3A%2F%2Fcdn.test%2Fmaster.m3u8&ref=&sig=bad"
        )
        self.assertEqual(status, 403)
        self.assertIn("signature", payload["error"])

        upstream = "https://cdn.test/show/master.m3u8?token=abc"
        referer = "https://player.test/embed"
        session_id = self.server.stream_cache.create_session()
        proxy_url = self.server.stream_proxy.build_url(
            upstream, referer, session_id
        )
        playlist = (
            "#EXTM3U\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=800000\n"
            "720p/index.m3u8\n"
        ).encode()
        fake_playlist = FakeResponse(
            headers={"Content-Type": "application/vnd.apple.mpegurl"},
            url=upstream,
            body=playlist,
        )
        with patch(
            "backend.stream_proxy.requests.request",
            return_value=fake_playlist,
        ) as request:
            with urlopen(self.base + proxy_url, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertTrue(
                    response.headers["Content-Type"].startswith(
                        "application/vnd.apple.mpegurl"
                    )
                )
                rewritten = response.read().decode("utf-8")
            with urlopen(self.base + proxy_url, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(
                    response.read().decode("utf-8"), rewritten
                )
        self.assertIn("/api/stream/proxy?url=", rewritten)
        self.assertNotIn("\n720p/index.m3u8\n", rewritten)
        child_line = [
            line
            for line in rewritten.splitlines()
            if line and not line.startswith("#")
        ][0]
        child_query = parse_qs(urlsplit(child_line).query)
        self.assertEqual(
            child_query["url"], ["https://cdn.test/show/720p/index.m3u8"]
        )
        self.assertEqual(child_query["ref"], [referer])
        self.assertEqual(child_query["sid"], [session_id])
        request.assert_called_once()
        self.assertEqual(request.call_args.args[0], "GET")
        self.assertEqual(request.call_args.args[1], upstream)
        self.assertEqual(request.call_args.kwargs["headers"]["Referer"], referer)

        segment_url = "https://cdn.test/show/720p/0001.ts"
        signed_segment = self.server.stream_proxy.build_url(
            segment_url, referer, session_id
        )
        fake_segment = FakeResponse(
            status_code=200,
            headers={
                "Content-Type": "video/mp2t",
                "Content-Length": "10",
            },
            url=segment_url,
            body=b"0123456789",
        )
        with patch(
            "backend.stream_proxy.requests.request",
            return_value=fake_segment,
        ) as request:
            range_request = Request(
                self.base + signed_segment,
                headers={"Range": "bytes=0-3"},
            )
            with urlopen(range_request, timeout=5) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(response.headers["Content-Range"], "bytes 0-3/10")
                self.assertEqual(response.headers["Content-Type"], "video/mp2t")
                self.assertEqual(response.read(), b"0123")
            deadline = time.time() + 3
            cached = None
            while time.time() < deadline:
                cached = self.server.stream_cache.get_binary(
                    segment_url, referer, session_id
                )
                if isinstance(cached, CachedBinary):
                    break
                time.sleep(0.01)
            self.assertIsInstance(cached, CachedBinary)
            self.assertEqual(cached.path.read_bytes(), b"0123456789")

            later_range = Request(
                self.base + signed_segment,
                headers={"Range": "bytes=6-9"},
            )
            with urlopen(later_range, timeout=5) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(response.headers["Content-Range"], "bytes 6-9/10")
                self.assertEqual(response.read(), b"6789")
            with urlopen(self.base + signed_segment, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.read(), b"0123456789")
        request.assert_called_once()
        self.assertIsNone(
            request.call_args.kwargs["headers"].get("Range")
        )
        status, released = self.request(
            f"/api/stream/cache/{session_id}/release", method="POST"
        )
        self.assertEqual(status, 200)
        self.assertTrue(released["released"])
        status, payload = self.request(proxy_url)
        self.assertEqual(status, 502)
        self.assertIn("session has ended", payload["error"])

        # After release, the signed URL is rejected and cached files are gone.
        self.assertFalse(
            (self.server.stream_cache.sessions_dir / session_id).exists()
        )

    def test_stream_proxy_streams_before_background_cache_completes(self):
        upstream = "https://cdn.test/movie.mp4"
        referer = "https://player.test/embed"
        session_id = self.server.stream_cache.create_session()
        signed = self.server.stream_proxy.build_url(
            upstream, referer, session_id
        )
        gate = threading.Event()
        slow = SlowResponse(b"1234", b"5678", gate)
        with patch(
            "backend.stream_proxy.requests.request", return_value=slow
        ) as request:
            range_request = Request(
                self.base + signed,
                headers={"Range": "bytes=0-3"},
            )
            with urlopen(range_request, timeout=5) as response:
                self.assertEqual(response.status, 206)
                self.assertEqual(
                    response.headers["Content-Range"], "bytes 0-3/8"
                )
                self.assertEqual(response.headers["Content-Length"], "4")
                self.assertEqual(response.read(), b"1234")
            # Playback bytes arrived while the rest is still being cached.
            self.assertFalse(gate.is_set())
            in_progress = self.server.stream_cache.get_binary(
                upstream, referer, session_id
            )
            self.assertIsInstance(in_progress, ProgressiveDownload)

            gate.set()
            deadline = time.time() + 3
            cached = None
            while time.time() < deadline:
                cached = self.server.stream_cache.get_binary(
                    upstream, referer, session_id
                )
                if isinstance(cached, CachedBinary):
                    break
                time.sleep(0.01)
            self.assertIsInstance(cached, CachedBinary)
            self.assertEqual(cached.path.read_bytes(), b"12345678")
            with urlopen(self.base + signed, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.read(), b"12345678")
        request.assert_called_once()


if __name__ == "__main__":
    unittest.main()
