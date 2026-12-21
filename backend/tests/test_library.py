from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from backend.anime_source import (
    AnimeDetails,
    AnimePageNotFoundError,
    EpisodeCandidate,
    ResolvedEmbed,
    ResolvedVideo,
    SourceError,
)
from backend.config import load_config
from backend.downloader import DownloadError, DownloadResult
from backend.library import (
    InvalidDownloadStateError,
    AnimeNotFoundError,
    DownloadNotFoundError,
    EpisodeNotFoundError,
    LibraryManager,
    episode_destination,
    episode_filename,
    sanitize_path_component,
)

PANE_NAMES = {
    1: "xigua",
    2: "ffm3u8",
    3: "bfzym3u8",
    4: "wjm3u8",
    5: "hnm3u8",
    6: "lzm3u8",
}

SOURCE_NAMES = {
    1: "西瓜",
    2: "非凡",
    3: "暴风",
    4: "无尽",
    5: "红牛",
    6: "计算云",
}


def make_details(
    anime_id,
    title,
    numbers,
    source_ids=(4, 5, 2),
    episodes_by_source=None,
    description="",
    metadata=None,
    related_animes=None,
    recommended_animes=None,
):
    episodes = []
    episode_map = episodes_by_source or {
        source_id: list(numbers) for source_id in source_ids
    }
    for source_id, source_numbers in episode_map.items():
        for number in source_numbers:
            href = f"/play/{anime_id}/{source_id}/{number}"
            episodes.append(
                EpisodeCandidate(
                    number=number,
                    label=f"第{number:02d}集",
                    source_id=source_id,
                    pane_id=PANE_NAMES.get(source_id, f"source-{source_id}"),
                    href=href,
                    play_url=f"https://www.agedm.io{href}",
                )
            )
    latest = max(numbers) if numbers else 0
    if episode_map:
        all_numbers = [number for values in episode_map.values() for number in values]
        latest = max(all_numbers) if all_numbers else 0
    used_source_ids = list(episode_map)
    return AnimeDetails(
        anime_id=anime_id,
        title=title,
        detail_url=f"http://www.agedm.io/detail/{anime_id}",
        episodes=episodes,
        latest_episode=latest,
        latest_label=f"第{latest:02d}集" if latest else "",
        description=description,
        metadata=metadata or {},
        source_names={
            source_id: SOURCE_NAMES.get(source_id, PANE_NAMES.get(source_id, "source"))
            for source_id in used_source_ids
        },
        source_badges={1: "VIP"},
        related_animes=related_animes or [],
        recommended_animes=recommended_animes or [],
    )


class FakeSource:
    def __init__(self):
        self.details: dict[str, AnimeDetails | Exception] = {}
        self.resolved_play_urls = []

    def fetch_details(self, detail_url):
        value = self.details.get(detail_url)
        if value is None:
            raise AnimePageNotFoundError(f"no fixture for {detail_url}")
        if isinstance(value, Exception):
            raise value
        return value

    def resolve_video(self, play_url):
        self.resolved_play_urls.append(play_url)
        if "/999/" in play_url and "/4/" not in play_url:
            raise SourceError("source temporarily unavailable")
        return ResolvedVideo(
            url="https://cdn.test/video/index.m3u8",
            referer="https://player.test/embed",
            iframe_url="https://player.test/embed",
        )

    def resolve_embed(self, play_url):
        self.resolved_play_urls.append(("embed", play_url))
        return ResolvedEmbed(
            embed_url=f"https://player.test/embed?episode={play_url}",
            play_url=play_url,
        )


class FakeDownloader:
    def __init__(self, failures=0):
        self.failures = failures
        self.calls = []

    def __call__(self, video, destination, config, progress_callback):
        self.calls.append((video.url, Path(destination)))
        if self.failures > 0:
            self.failures -= 1
            progress_callback(0.1, 10, None)
            raise DownloadError("simulated source failure")
        destination = Path(destination)
        destination.parent.mkdir(parents=True, exist_ok=True)
        payload = f"fake video for {destination.name}".encode("utf-8")
        destination.write_bytes(payload)
        progress_callback(0.5, len(payload), len(payload))
        progress_callback(1.0, len(payload), len(payload))
        return DownloadResult(bytes_written=len(payload))


class LibraryManagerTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.items = [
            {
                "title": "龙珠超 比鲁斯",
                "detail_url": "http://www.agedm.io/detail/20260336",
                "cover_url": "https://img.test/1.jpg",
                "episode": "第11集",
                "source_domain": "https://www.agedm.io",
                "scraped_at": "2026-12-20T17:53:42+00:00",
            },
            {
                "title": "Re:Zero / 测试",
                "detail_url": "http://www.agedm.io/detail/999",
                "cover_url": "https://img.test/2.jpg",
                "episode": "PV",
                "source_domain": "https://www.agedm.io",
                "scraped_at": "2026-12-20T17:53:42+00:00",
            },
        ]
        self.source = FakeSource()
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 12)
        )
        self.source.details[self.items[1]["detail_url"]] = make_details(
            "999", self.items[1]["title"], []
        )
        self.downloader = FakeDownloader()
        self.managers: list[LibraryManager] = []

    def tearDown(self):
        for manager in self.managers:
            manager.shutdown()
        self.temp_dir.cleanup()

    def make_config(self, **overrides):
        payload = {
            "download_dir": str(self.root / "downloads"),
            "state_file": str(self.root / "state" / "user_state.json"),
            "check_interval_minutes": 15,
            "download_latest_on_star": False,
            "preferred_source_order": [1, 4, 5, 2, 3, 6],
            "request_timeout_seconds": 5,
            "filename_template": "{anime_name}-Episode-{episode}",
            "ffmpeg_path": "",
            "user_agent": "TestAgent/1.0",
        }
        payload.update(overrides)
        path = self.root / "config.json"
        path.write_text(json.dumps(payload), encoding="utf-8")
        return load_config(path)

    def make_manager(
        self,
        config=None,
        source=None,
        downloader=None,
        search_fn=None,
        start_background=False,
    ):
        manager = LibraryManager(
            config or self.make_config(),
            catalog_loader=lambda: {"items": self.items},
            source_client=source or self.source,
            downloader=downloader or self.downloader,
            search_fn=search_fn,
            start_background=start_background,
        )
        self.managers.append(manager)
        return manager

    def test_default_destination_uses_anime_folder_and_episode_filename(self):
        config = self.make_config()
        destination = episode_destination(config, "龙珠超 比鲁斯", 12)
        self.assertEqual(
            destination,
            config.download_dir / "龙珠超 比鲁斯" / "龙珠超 比鲁斯-Episode-12.mp4",
        )
        self.assertEqual(
            episode_filename("{anime_name}-Episode-{episode}", "龙珠超 比鲁斯", 12),
            "龙珠超 比鲁斯-Episode-12.mp4",
        )

    def test_unsafe_names_are_sanitized(self):
        self.assertEqual(sanitize_path_component("Re:Zero / 第2期"), "Re_Zero _ 第2期")
        self.assertEqual(sanitize_path_component(".."), "untitled")
        self.assertEqual(sanitize_path_component("CON"), "_CON")
        self.assertEqual(sanitize_path_component("  a\x00b. "), "a_b")
        long_name = sanitize_path_component("龙" * 200)
        self.assertLessEqual(len(long_name.encode("utf-8")), 160)

    def test_custom_filename_template_is_rendered(self):
        config = self.make_config(filename_template="{anime_name} — EP{episode}")
        destination = episode_destination(config, "龙珠超 比鲁斯", 3)
        self.assertEqual(destination.name, "龙珠超 比鲁斯 — EP3.mp4")
        self.assertEqual(destination.parent.name, "龙珠超 比鲁斯")

    def test_downloaded_library_only_serves_files_inside_download_dir(self):
        config = self.make_config()
        download_dir = config.download_dir / self.items[0]["title"]
        download_dir.mkdir(parents=True)
        valid_file = download_dir / "valid.mp4"
        valid_file.write_bytes(b"valid video bytes")
        outside_file = self.root / "outside.mp4"
        outside_file.write_bytes(b"secret bytes")
        symlink_file = download_dir / "escape.mp4"
        symlink_file.symlink_to(outside_file)
        state = {
            "version": 1,
            "stars": {},
            "downloads": [
                {
                    "id": "valid-job",
                    "anime_id": "20260336",
                    "anime_name": self.items[0]["title"],
                    "detail_url": self.items[0]["detail_url"],
                    "episode": 2,
                    "episode_label": "第02集",
                    "status": "completed",
                    "file_path": str(valid_file),
                    "completed_at": "2026-12-21T05:00:00+00:00",
                },
                {
                    "id": "outside-job",
                    "anime_id": "999",
                    "anime_name": "Outside",
                    "episode": 1,
                    "status": "completed",
                    "file_path": str(outside_file),
                    "completed_at": "2026-12-21T05:00:01+00:00",
                },
                {
                    "id": "symlink-job",
                    "anime_id": "999",
                    "anime_name": "Outside",
                    "episode": 2,
                    "status": "completed",
                    "file_path": str(symlink_file),
                    "completed_at": "2026-12-21T05:00:02+00:00",
                },
                {
                    "id": "queued-job",
                    "anime_id": "999",
                    "anime_name": "Outside",
                    "episode": 3,
                    "status": "queued",
                    "file_path": str(valid_file),
                },
            ],
            "monitor": {},
        }
        config.state_file.parent.mkdir(parents=True, exist_ok=True)
        config.state_file.write_text(json.dumps(state), encoding="utf-8")
        manager = self.make_manager(config=config)

        payload = manager.downloaded_library()
        self.assertEqual(payload["summary"]["anime_count"], 1)
        self.assertEqual(payload["summary"]["episode_count"], 1)
        self.assertEqual(payload["animes"][0]["anime_id"], "20260336")
        self.assertEqual(
            payload["animes"][0]["episodes"][0]["job_id"], "valid-job"
        )
        self.assertEqual(manager.get_download_file("valid-job"), valid_file)
        for job_id in ("outside-job", "symlink-job"):
            with self.subTest(job_id=job_id):
                with self.assertRaises(DownloadNotFoundError):
                    manager.get_download_file(job_id)
        with self.assertRaises(DownloadNotFoundError):
            manager.get_download_file("queued-job")
        with self.assertRaises(DownloadNotFoundError):
            manager.get_download_file("missing-job")

        removed = manager.delete_downloaded_anime("20260336")
        self.assertEqual(removed["deleted_episodes"], 1)
        self.assertEqual(removed["deleted_files"], 1)
        self.assertEqual(removed["freed_bytes"], len(b"valid video bytes"))
        self.assertFalse(valid_file.exists())
        # The untracked symlink remains, so the folder is not forced empty.
        self.assertTrue(valid_file.parent.exists())
        self.assertTrue(outside_file.is_file())

    def test_completed_download_path_falls_back_to_current_download_dir(self):
        config = self.make_config()
        expected = episode_destination(
            config, self.items[0]["title"], 12
        )
        expected.parent.mkdir(parents=True)
        expected.write_bytes(b"moved episode bytes")
        state = {
            "version": 1,
            "stars": {},
            "downloads": [
                {
                    "id": "moved-job",
                    "anime_id": "20260336",
                    "anime_name": self.items[0]["title"],
                    "episode": 12,
                    "episode_label": "第12集",
                    "status": "completed",
                    "file_path": "/old/deploy/downloads/"
                    f"{self.items[0]['title']}/{expected.name}",
                    "file_name": expected.name,
                    "completed_at": "2026-12-21T05:00:00+00:00",
                }
            ],
            "monitor": {},
        }
        config.state_file.parent.mkdir(parents=True, exist_ok=True)
        config.state_file.write_text(json.dumps(state), encoding="utf-8")
        manager = self.make_manager(config=config)

        payload = manager.downloaded_library()
        self.assertEqual(payload["summary"]["anime_count"], 1)
        self.assertEqual(payload["summary"]["episode_count"], 1)
        self.assertEqual(
            payload["animes"][0]["episodes"][0]["job_id"], "moved-job"
        )
        self.assertEqual(
            payload["animes"][0]["episodes"][0]["file_name"], expected.name
        )
        self.assertEqual(manager.get_download_file("moved-job"), expected)

    def test_delete_downloaded_anime_never_unlinks_files_outside_download_dir(self):
        config = self.make_config()
        outside_file = self.root / "outside.mp4"
        outside_file.write_bytes(b"secret bytes")
        state = {
            "version": 1,
            "stars": {},
            "downloads": [
                {
                    "id": "outside-job",
                    "anime_id": "999",
                    "anime_name": "Outside",
                    "episode": 1,
                    "status": "completed",
                    "file_path": str(outside_file),
                    "completed_at": "2026-12-21T05:00:00+00:00",
                }
            ],
            "monitor": {},
        }
        config.state_file.parent.mkdir(parents=True, exist_ok=True)
        config.state_file.write_text(json.dumps(state), encoding="utf-8")
        manager = self.make_manager(config=config)

        removed = manager.delete_downloaded_anime("999")
        self.assertEqual(removed["deleted_episodes"], 1)
        self.assertEqual(removed["deleted_files"], 0)
        self.assertEqual(removed["freed_bytes"], 0)
        self.assertTrue(outside_file.is_file())
        self.assertEqual(manager.downloaded_library()["animes"], [])

    def test_download_storage_reports_free_space_and_handles_fs_errors(self):
        config = self.make_config()
        self.assertFalse(config.download_dir.exists())
        manager = self.make_manager(config=config)
        fake_usage = SimpleNamespace(total=1000, used=400, free=600)

        with patch(
            "backend.library.shutil.disk_usage", return_value=fake_usage
        ) as disk_usage:
            storage = manager.download_storage()
            snapshot_storage = manager.snapshot()["storage"]

        # A not-yet-created download folder probes its existing parent.
        self.assertEqual(disk_usage.call_args.args[0], self.root)
        self.assertEqual(
            storage,
            {
                "download_dir": str(config.download_dir),
                "total_bytes": 1000,
                "used_bytes": 400,
                "free_bytes": 600,
            },
        )
        self.assertEqual(snapshot_storage, storage)

        with patch(
            "backend.library.shutil.disk_usage",
            side_effect=OSError("capacity unavailable"),
        ):
            with self.assertLogs("anime_watcher.library", level="WARNING"):
                failed = manager.download_storage()
        self.assertEqual(
            failed,
            {
                "download_dir": str(config.download_dir),
                "total_bytes": None,
                "used_bytes": None,
                "free_bytes": None,
            },
        )

    def test_detail_payload_groups_episodes_by_each_source(self):
        manager = self.make_manager()
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336",
            self.items[0]["title"],
            [],
            episodes_by_source={4: [1, 2, 3], 1: [1, 2, 3, 4], 2: [1, 2]},
            description="一段简介。",
            metadata={"地区": "日本", "动画种类": "TV"},
            related_animes=[
                {
                    "anime_id": "20260335",
                    "title": "相关作品",
                    "detail_url": "http://www.agedm.io/detail/20260335",
                }
            ],
            recommended_animes=[
                {
                    "anime_id": "20260334",
                    "title": "推荐作品",
                    "detail_url": "http://www.agedm.io/detail/20260334",
                    "cover_url": "https://img.test/rec.jpg",
                    "episode": "第12集",
                }
            ],
        )

        payload = manager.get_anime_detail("20260336")
        self.assertEqual(payload["anime"]["title"], "龙珠超 比鲁斯")
        self.assertEqual(payload["anime"]["description"], "一段简介。")
        self.assertEqual(payload["anime"]["metadata"]["地区"], "日本")
        self.assertEqual(payload["anime"]["latest_episode"], 4)
        self.assertFalse(payload["anime"]["is_starred"])
        self.assertEqual([s["source_id"] for s in payload["sources"]], [4, 1, 2])
        self.assertEqual(
            [s["name"] for s in payload["sources"]], ["无尽", "西瓜", "非凡"]
        )
        self.assertEqual(payload["sources"][1]["badge"], "VIP")
        self.assertEqual(
            [ep["number"] for ep in payload["sources"][0]["episodes"]],
            [1, 2, 3],
        )
        self.assertEqual(
            [ep["number"] for ep in payload["sources"][1]["episodes"]],
            [1, 2, 3, 4],
        )
        self.assertEqual(
            [ep["label"] for ep in payload["sources"][2]["episodes"]],
            ["第01集", "第02集"],
        )
        # VIP source 1 is first in preferred order and is now the default,
        # even though source 4 comes first on the page.
        self.assertEqual(payload["default_source_id"], 1)
        self.assertEqual(
            payload["related_animes"],
            [
                {
                    "anime_id": "20260335",
                    "title": "相关作品",
                    "detail_url": "http://www.agedm.io/detail/20260335",
                }
            ],
        )
        self.assertEqual(
            payload["recommended_animes"],
            [
                {
                    "anime_id": "20260334",
                    "title": "推荐作品",
                    "detail_url": "http://www.agedm.io/detail/20260334",
                    "cover_url": "https://img.test/rec.jpg",
                    "episode": "第12集",
                }
            ],
        )

        manager.star_anime("20260336")
        self.assertTrue(manager.get_anime_detail("20260336")["anime"]["is_starred"])
        with self.assertRaises(AnimeNotFoundError):
            manager.get_anime_detail("404404")

    def test_anime_outside_weekly_catalog_gets_detail_star_and_download(self):
        old_url = "https://www.agedm.io/detail/777777"
        old_details = make_details(
            "777777",
            "旧番测试",
            [1, 2],
            description="一部不在本周列表里的旧番。",
            metadata={"地区": "日本", "动画种类": "TV"},
        )
        old_details.cover_url = "https://img.test/old.jpg"
        old_details.detail_url = old_url
        self.source.details[old_url] = old_details
        manager = self.make_manager()

        payload = manager.get_anime_detail("777777")
        self.assertEqual(payload["anime"]["title"], "旧番测试")
        self.assertEqual(payload["anime"]["cover_url"], "https://img.test/old.jpg")
        self.assertEqual(payload["anime"]["latest_episode"], 2)
        self.assertFalse(payload["anime"]["is_starred"])
        self.assertEqual(
            [episode["number"] for episode in payload["sources"][0]["episodes"]],
            [1, 2],
        )

        watch = manager.resolve_watch("777777", 4, 2)
        self.assertEqual(watch["label"], "第02集")
        self.assertIn("/play/777777/4/2", watch["play_url"])

        starred = manager.star_anime("777777")
        self.assertTrue(starred["created"])
        self.assertEqual(starred["star"]["title"], "旧番测试")
        self.assertEqual(starred["star"]["cover_url"], "https://img.test/old.jpg")
        self.assertEqual(starred["star"]["last_seen_episode"], 2)
        self.assertTrue(manager.get_anime_detail("777777")["anime"]["is_starred"])

        queued = manager.queue_downloads("777777", [1], source_id=4)
        self.assertEqual(len(queued["queued"]), 1)
        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["anime_name"], "旧番测试")
        expected = (
            manager.config.download_dir
            / "旧番测试"
            / "旧番测试-Episode-1.mp4"
        )
        self.assertEqual(completed["file_path"], str(expected))
        self.assertTrue(expected.is_file())

    def test_search_anime_marks_weekly_matches_and_caches(self):
        calls = []

        def fake_search(query, *, origin, timeout, user_agent):
            calls.append((query, origin, timeout, user_agent))
            return {
                "query": query,
                "total": 3,
                "count": 3,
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
                        "metadata": {},
                        "description": "",
                    },
                    {
                        "anime_id": "777777",
                        "title": "旧番测试",
                        "detail_url": "http://www.agedm.io/detail/777777",
                        "cover_url": "https://img.test/old.jpg",
                        "episode": "第2集",
                        "metadata": {},
                        "description": "",
                    },
                    {
                        "anime_id": "888888",
                        "title": "另一部旧番",
                        "detail_url": "http://www.agedm.io/detail/888888",
                        "cover_url": "https://img.test/other.jpg",
                        "episode": "第1集",
                        "metadata": {},
                        "description": "",
                    },
                ],
            }

        manager = self.make_manager(search_fn=fake_search)
        result = manager.search_anime("  龙珠  ")
        self.assertEqual(result["query"], "龙珠")
        self.assertEqual(result["count"], 3)
        self.assertEqual(result["total"], 3)
        self.assertEqual(result["weekly_matches"], 1)
        self.assertTrue(result["items"][0]["in_weekly_catalog"])
        self.assertFalse(result["items"][1]["in_weekly_catalog"])
        self.assertEqual(result["items"][1]["source_domain"], "https://www.agedm.io")
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], "龙珠")
        self.assertEqual(calls[0][1], "https://www.agedm.io")
        self.assertEqual(calls[0][2], manager.config.request_timeout_seconds)
        self.assertEqual(calls[0][3], manager.config.user_agent)

        cached = manager.search_anime("龙珠")
        self.assertEqual(cached, result)
        self.assertEqual(len(calls), 1)
        manager.search_anime("异世界")
        self.assertEqual(len(calls), 2)

        with self.assertRaises(ValueError):
            manager.search_anime("   ")
        with self.assertRaises(ValueError):
            manager.search_anime("x" * 65)

    def test_watch_resolution_returns_embed_for_selected_source_and_episode(self):
        manager = self.make_manager()
        payload = manager.resolve_watch("20260336", 4, 11)
        self.assertEqual(payload["label"], "第11集")
        self.assertEqual(payload["source_id"], 4)
        self.assertEqual(payload["episode"], 11)
        self.assertEqual(
            payload["embed_url"],
            "https://player.test/embed?episode=https://www.agedm.io/play/20260336/4/11",
        )
        self.assertEqual(payload["play_url"], "https://www.agedm.io/play/20260336/4/11")
        with self.assertRaises(EpisodeNotFoundError):
            manager.resolve_watch("20260336", 4, 99)
        with self.assertRaises(EpisodeNotFoundError):
            manager.resolve_watch("20260336", 99, 11)
        with self.assertRaises(AnimeNotFoundError):
            manager.resolve_watch("404404", 4, 11)

    def test_stream_resolution_returns_a_direct_video_url(self):
        manager = self.make_manager()
        payload = manager.resolve_stream("20260336", 4, 11)
        self.assertEqual(payload["label"], "第11集")
        self.assertEqual(payload["source_id"], 4)
        self.assertEqual(payload["episode"], 11)
        self.assertEqual(payload["direct_url"], "https://cdn.test/video/index.m3u8")
        self.assertEqual(payload["referer"], "https://player.test/embed")
        self.assertIn("https://www.agedm.io/play/20260336/4/11", self.source.resolved_play_urls)
        with self.assertRaises(EpisodeNotFoundError):
            manager.resolve_stream("20260336", 4, 99)
        with self.assertRaises(AnimeNotFoundError):
            manager.resolve_stream("404404", 4, 11)

    def test_manual_queue_downloads_selected_episodes_from_chosen_source(self):
        manager = self.make_manager()
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        result = manager.queue_downloads(
            "20260336",
            [12, 11],
            source_id=5,
            labels={"11": "第11集", "12": "第12集"},
        )
        self.assertEqual([job["episode"] for job in result["queued"]], [11, 12])
        self.assertEqual(result["existing"], [])
        self.assertEqual(result["queued"][0]["status"], "queued")
        self.assertEqual(result["queued"][0]["requested_source_id"], 5)
        self.assertEqual(manager.snapshot()["summary"]["star_count"], 0)

        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["episode"], 11)
        self.assertEqual(completed["status"], "completed")
        # Source 5 was requested even though source 4 is earlier in config.
        self.assertEqual(completed["source"], "hnm3u8")
        self.assertEqual(
            Path(completed["file_path"]).name, "龙珠超 比鲁斯-Episode-11.mp4"
        )
        completed_second = manager.process_next_download(timeout=1)
        self.assertEqual(completed_second["episode"], 12)

        duplicate = manager.queue_downloads(
            "20260336", [11, 12], source_id=5
        )
        self.assertEqual(duplicate["queued"], [])
        self.assertEqual(
            sorted(job["episode"] for job in duplicate["existing"]), [11, 12]
        )

        with self.assertRaises(ValueError):
            manager.queue_downloads("20260336", [])
        with self.assertRaises(AnimeNotFoundError):
            manager.queue_downloads("404404", [1])

    def test_manual_queue_can_requeue_a_failed_episode_with_new_source(self):
        manager = self.make_manager()
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        manager.queue_downloads("20260336", [12], source_id=4)
        self.downloader.failures = 10
        failed = manager.process_next_download(timeout=1)
        self.assertEqual(failed["status"], "failed")

        self.downloader.failures = 0
        requeued = manager.queue_downloads("20260336", [12], source_id=2)
        self.assertEqual(len(requeued["queued"]), 1)
        self.assertEqual(requeued["queued"][0]["status"], "queued")
        self.assertEqual(requeued["queued"][0]["requested_source_id"], 2)
        self.assertEqual(requeued["existing"], [])
        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["source"], "ffm3u8")
        self.assertTrue(Path(completed["file_path"]).is_file())

    def test_star_records_baseline_without_downloading_existing_episode(self):
        manager = self.make_manager()
        result = manager.star_anime("20260336")

        self.assertTrue(result["created"])
        self.assertIsNone(result["queued_download"])
        star = result["star"]
        self.assertEqual(star["last_seen_episode"], 11)
        self.assertEqual(star["latest_episode"], 11)
        self.assertEqual(star["latest_label"], "第11集")
        self.assertTrue(star["baseline_ready"])
        self.assertIsNone(star["last_error"])

        snapshot = manager.snapshot()
        self.assertEqual(snapshot["summary"]["star_count"], 1)
        self.assertEqual(snapshot["downloads"], [])
        self.assertIsNone(manager.process_next_download(timeout=0))
        self.assertEqual(self.downloader.calls, [])
        self.assertTrue(manager.config.state_file.is_file())

        # Starring again is idempotent and does not fetch/queue anything.
        again = manager.star_anime("20260336")
        self.assertFalse(again["created"])
        self.assertEqual(manager.snapshot()["summary"]["star_count"], 1)

    def test_monitor_queues_and_downloads_only_a_new_episode(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )

        summary = manager.run_monitor_once()
        self.assertEqual(summary, {"checked": 1, "new_episodes": 1, "queued": 1, "errors": 0})
        queued = manager.snapshot()["downloads"][0]
        self.assertEqual(queued["episode"], 12)
        self.assertEqual(queued["status"], "queued")
        self.assertEqual(queued["episode_label"], "第12集")
        self.assertEqual(
            manager.snapshot()["stars"][0]["last_seen_episode"], 12
        )

        completed = manager.process_next_download(timeout=1)
        expected = (
            manager.config.download_dir
            / "龙珠超 比鲁斯"
            / "龙珠超 比鲁斯-Episode-12.mp4"
        )
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["progress"], 1.0)
        self.assertEqual(completed["file_path"], str(expected))
        self.assertEqual(completed["file_name"], expected.name)
        self.assertEqual(completed["source"], "wjm3u8")
        self.assertTrue(expected.is_file())
        self.assertEqual(self.downloader.calls[0][1], expected)
        self.assertEqual(expected.parent.name, "龙珠超 比鲁斯")
        self.assertEqual(self.source.resolved_play_urls, ["https://www.agedm.io/play/20260336/4/12"])

        # No duplicate job while the detail page still shows episode 12.
        summary = manager.run_monitor_once()
        self.assertEqual(summary["new_episodes"], 0)
        self.assertEqual(summary["queued"], 0)
        self.assertEqual(len(manager.snapshot()["downloads"]), 1)
        self.assertIsNone(manager.process_next_download(timeout=0))

        # The next update reuses the existing anime folder.
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 14)
        )
        self.assertEqual(manager.run_monitor_once()["queued"], 1)
        completed_13 = manager.process_next_download(timeout=1)
        self.assertEqual(completed_13["file_name"], "龙珠超 比鲁斯-Episode-13.mp4")
        self.assertEqual(Path(completed_13["file_path"]).parent, expected.parent)
        self.assertEqual(
            sorted(path.name for path in expected.parent.iterdir()),
            [
                "龙珠超 比鲁斯-Episode-12.mp4",
                "龙珠超 比鲁斯-Episode-13.mp4",
            ],
        )

    def test_download_latest_on_star_can_be_enabled_in_config(self):
        config = self.make_config(download_latest_on_star=True)
        manager = self.make_manager(config=config)
        result = manager.star_anime("20260336")
        self.assertEqual(result["queued_download"]["episode"], 11)
        self.assertEqual(manager.snapshot()["downloads"][0]["status"], "queued")
        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        destination = Path(completed["file_path"])
        self.assertEqual(destination.name, "龙珠超 比鲁斯-Episode-11.mp4")
        self.assertTrue(destination.is_file())

    def test_multiple_new_episodes_are_all_queued_in_order(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 14)
        )
        summary = manager.run_monitor_once()
        self.assertEqual(summary["new_episodes"], 2)
        self.assertEqual(summary["queued"], 2)
        queued = sorted(manager.snapshot()["downloads"], key=lambda job: job["episode"])
        self.assertEqual([job["episode"] for job in queued], [12, 13])

        first = manager.process_next_download(timeout=1)
        second = manager.process_next_download(timeout=1)
        self.assertEqual(first["episode"], 12)
        self.assertEqual(second["episode"], 13)
        self.assertEqual(
            [call[1].name for call in self.downloader.calls],
            ["龙珠超 比鲁斯-Episode-12.mp4", "龙珠超 比鲁斯-Episode-13.mp4"],
        )

    def test_failed_download_can_be_retried_without_another_monitor_cycle(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        manager.run_monitor_once()
        self.downloader.failures = 10

        failed = manager.process_next_download(timeout=1)
        self.assertEqual(failed["status"], "failed")
        self.assertIn("simulated source failure", failed["error"])
        self.assertIsNone(failed["file_path"])
        self.assertFalse((manager.config.download_dir / "龙珠超 比鲁斯").exists())

        self.downloader.failures = 0
        retried = manager.retry_download(failed["id"])
        self.assertEqual(retried["status"], "queued")
        self.assertIsNone(retried["error"])
        self.assertEqual(retried["progress"], 0.0)
        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertIsNone(completed["error"])
        self.assertTrue(Path(completed["file_path"]).is_file())
        with self.assertRaises(InvalidDownloadStateError):
            manager.retry_download(completed["id"])

    def test_download_tries_the_next_preferred_source_after_a_failure(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        manager.run_monitor_once()
        self.downloader.failures = 1  # first candidate fails, next should work

        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["source"], "hnm3u8")
        self.assertEqual(completed["source_id"], 5)
        self.assertEqual(len(self.downloader.calls), 2)
        self.assertTrue(Path(completed["file_path"]).is_file())

    def test_unstar_stops_future_downloads_and_is_idempotent(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.assertTrue(manager.unstar_anime("20260336"))
        self.assertFalse(manager.unstar_anime("20260336"))
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        summary = manager.run_monitor_once()
        self.assertEqual(summary["checked"], 0)
        self.assertEqual(summary["queued"], 0)
        self.assertEqual(manager.snapshot()["downloads"], [])
        self.assertIsNone(manager.process_next_download(timeout=0))

    def test_unknown_anime_id_is_rejected(self):
        manager = self.make_manager()
        from backend.library import AnimeNotFoundError

        with self.assertRaises(AnimeNotFoundError):
            manager.star_anime("404404")

    def test_failed_star_fetch_repairs_baseline_before_watching_for_updates(self):
        self.source.details[self.items[1]["detail_url"]] = SourceError("site timeout")
        manager = self.make_manager()
        result = manager.star_anime("999")
        self.assertTrue(result["created"])
        self.assertFalse(result["star"]["baseline_ready"])
        self.assertEqual(result["star"]["last_seen_episode"], 0)
        self.assertIn("site timeout", result["star"]["last_error"])
        self.assertEqual(manager.snapshot()["downloads"], [])

        # First successful check repairs the baseline and does not download
        # episodes that were already available when the user pressed star.
        self.source.details[self.items[1]["detail_url"]] = make_details(
            "999", self.items[1]["title"], [1, 2, 3]
        )
        summary = manager.run_monitor_once()
        self.assertEqual(summary["new_episodes"], 0)
        star = manager.snapshot()["stars"][0]
        self.assertTrue(star["baseline_ready"])
        self.assertEqual(star["last_seen_episode"], 3)
        self.assertEqual(manager.snapshot()["downloads"], [])

        self.source.details[self.items[1]["detail_url"]] = make_details(
            "999", self.items[1]["title"], [1, 2, 3, 4]
        )
        self.assertEqual(manager.run_monitor_once()["queued"], 1)
        completed = manager.process_next_download(timeout=1)
        self.assertEqual(
            completed["file_path"],
            str(
                manager.config.download_dir
                / "Re_Zero _ 测试"
                / "Re_Zero _ 测试-Episode-4.mp4"
            ),
        )
        self.assertTrue(Path(completed["file_path"]).is_file())

    def test_monitor_error_is_recorded_without_losing_high_water_mark(self):
        manager = self.make_manager()
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = SourceError("temporary outage")
        summary = manager.run_monitor_once()
        self.assertEqual(summary["errors"], 1)
        self.assertEqual(summary["queued"], 0)
        star = manager.snapshot()["stars"][0]
        self.assertEqual(star["last_seen_episode"], 11)
        self.assertIn("temporary outage", star["last_error"])
        self.assertEqual(manager.snapshot()["downloads"], [])

        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        self.assertEqual(manager.run_monitor_once()["queued"], 1)
        star = manager.snapshot()["stars"][0]
        self.assertIsNone(star["last_error"])
        self.assertEqual(star["last_seen_episode"], 12)

    def test_state_persists_across_restart_and_queued_jobs_resume(self):
        config = self.make_config()
        manager = self.make_manager(config=config)
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        manager.run_monitor_once()
        self.assertEqual(manager.snapshot()["downloads"][0]["status"], "queued")
        manager.shutdown()

        second_downloader = FakeDownloader()
        second_manager = self.make_manager(
            config=config, downloader=second_downloader
        )
        snapshot = second_manager.snapshot()
        self.assertEqual(snapshot["summary"]["star_count"], 1)
        self.assertEqual(snapshot["downloads"][0]["status"], "queued")
        completed = second_manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertTrue(Path(completed["file_path"]).is_file())

        # A completed download stays completed and is not queued again on
        # subsequent restarts.
        third_manager = self.make_manager(config=config, downloader=FakeDownloader())
        self.assertEqual(
            third_manager.snapshot()["downloads"][0]["status"], "completed"
        )
        self.assertIsNone(third_manager.process_next_download(timeout=0))

    def test_background_monitor_and_worker_download_automatically(self):
        config = self.make_config(check_interval_minutes=0.001)
        manager = self.make_manager(config=config, start_background=True)
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )

        deadline = time.monotonic() + 4
        job = None
        while time.monotonic() < deadline:
            jobs = manager.snapshot()["downloads"]
            if jobs and jobs[0]["status"] in {"completed", "failed"}:
                job = jobs[0]
                break
            time.sleep(0.03)

        self.assertIsNotNone(job, "background monitor/worker did not finish in time")
        self.assertEqual(job["status"], "completed")
        self.assertEqual(
            Path(job["file_path"]).name, "龙珠超 比鲁斯-Episode-12.mp4"
        )
        self.assertTrue(Path(job["file_path"]).is_file())
        manager.shutdown()

    def test_interrupted_downloading_job_is_requeued_on_restart(self):
        config = self.make_config()
        manager = self.make_manager(config=config)
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        manager.run_monitor_once()
        manager.shutdown()

        state = json.loads(config.state_file.read_text(encoding="utf-8"))
        state["downloads"][0]["status"] = "downloading"
        state["downloads"][0]["progress"] = 0.42
        config.state_file.write_text(json.dumps(state), encoding="utf-8")

        restarted = self.make_manager(config=config, downloader=FakeDownloader())
        job = restarted.snapshot()["downloads"][0]
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["progress"], 0.0)
        completed = restarted.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")

    def test_existing_destination_is_not_downloaded_again(self):
        config = self.make_config()
        manager = self.make_manager(config=config)
        manager.star_anime("20260336")
        self.source.details[self.items[0]["detail_url"]] = make_details(
            "20260336", self.items[0]["title"], range(1, 13)
        )
        existing = episode_destination(config, self.items[0]["title"], 12)
        existing.parent.mkdir(parents=True)
        existing.write_bytes(b"already downloaded")
        manager.run_monitor_once()

        completed = manager.process_next_download(timeout=1)
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["source"], "existing file")
        self.assertEqual(completed["file_path"], str(existing))
        self.assertEqual(existing.read_bytes(), b"already downloaded")
        self.assertEqual(self.downloader.calls, [])
        self.assertEqual(self.source.resolved_play_urls, [])


if __name__ == "__main__":
    unittest.main()
