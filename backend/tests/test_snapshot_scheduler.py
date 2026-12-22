from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from backend.snapshot_scheduler import (
    SNAPSHOT_SPIDERS,
    SnapshotScheduler,
    seconds_until_next_hour,
)


class NextHourTests(unittest.TestCase):
    def test_seconds_until_next_hour(self):
        self.assertEqual(
            seconds_until_next_hour(datetime(2026, 12, 22, 1, 43, 10)), 1010.0
        )
        self.assertEqual(
            seconds_until_next_hour(datetime(2026, 12, 22, 23, 59, 59)), 1.0
        )
        self.assertEqual(
            seconds_until_next_hour(datetime(2026, 12, 22, 23, 0, 0)), 3600.0
        )

    def test_exactly_on_the_hour_waits_for_the_next_boundary(self):
        self.assertEqual(
            seconds_until_next_hour(datetime(2026, 12, 22, 12, 0, 0)), 3600.0
        )
        self.assertAlmostEqual(
            seconds_until_next_hour(datetime(2026, 12, 22, 12, 0, 0, 500000)),
            3599.5,
        )


class SnapshotSchedulerTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.log_path = Path(self.temp_dir.name) / "snapshot_refresh.log"

    def test_refresh_runs_every_spider_in_order_and_records_results(self):
        calls: list[str] = []

        def runner(spider: str) -> bool:
            calls.append(spider)
            return spider != "catalog"

        scheduler = SnapshotScheduler(runner=runner, log_path=self.log_path)
        results = scheduler.refresh_now()

        self.assertEqual(calls, list(SNAPSHOT_SPIDERS))
        self.assertEqual(
            results,
            {"weekly_updates": True, "recommendations": True, "catalog": False},
        )
        status = scheduler.status()
        self.assertFalse(status["refreshing"])
        self.assertEqual(status["refresh_count"], 1)
        self.assertEqual(status["last_results"], results)
        self.assertIsNotNone(status["last_refresh_started_at"])
        self.assertIsNotNone(status["last_refresh_finished_at"])
        log_text = self.log_path.read_text(encoding="utf-8")
        self.assertIn("[catalog] refresh failed", log_text)

    def test_runner_exception_does_not_stop_later_spiders(self):
        calls: list[str] = []

        def runner(spider: str) -> bool:
            calls.append(spider)
            if spider == "weekly_updates":
                raise RuntimeError("boom")
            return True

        scheduler = SnapshotScheduler(runner=runner, log_path=self.log_path)
        results = scheduler.refresh_now()

        self.assertEqual(calls, ["weekly_updates", "recommendations", "catalog"])
        self.assertFalse(results["weekly_updates"])
        self.assertTrue(results["recommendations"])
        self.assertTrue(results["catalog"])
        self.assertIn(
            "runner failed: boom", self.log_path.read_text(encoding="utf-8")
        )

    def test_run_loop_waits_for_next_hour_then_refreshes(self):
        delays: list[float] = []
        calls: list[str] = []

        def wait_fn(seconds: float) -> bool:
            delays.append(seconds)
            return len(delays) > 1

        def runner(spider: str) -> bool:
            calls.append(spider)
            return True

        scheduler = SnapshotScheduler(
            spiders=["weekly_updates"],
            runner=runner,
            log_path=self.log_path,
            now_fn=lambda: datetime(2026, 12, 22, 1, 43, 10),
            wait_fn=wait_fn,
        )
        scheduler._run_loop()

        self.assertEqual(delays, [1010.0, 1010.0])
        self.assertEqual(calls, ["weekly_updates"])
        self.assertEqual(scheduler.refresh_count, 1)

    def test_default_runner_invokes_scrapy_subprocess_in_project_root(self):
        root = Path(self.temp_dir.name)
        fake_completed = mock.Mock(returncode=0)

        def fake_run(*args, **kwargs):
            output = root / "backend" / "data" / "catalog_anime.json"
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text('[{"title": "Fresh catalog item"}]', encoding="utf-8")
            return fake_completed

        with mock.patch.dict(os.environ, {}, clear=True):
            with mock.patch(
                "backend.snapshot_scheduler.subprocess.run",
                side_effect=fake_run,
            ) as run:
                scheduler = SnapshotScheduler(
                    project_root=root, log_path=self.log_path
                )
                self.assertTrue(scheduler._run_spider("catalog"))

        args, kwargs = run.call_args
        self.assertEqual(
            args[0], [sys.executable, "-m", "scrapy", "crawl", "catalog"]
        )
        self.assertEqual(kwargs["cwd"], str(root))
        self.assertEqual(
            kwargs["env"]["SCRAPY_SETTINGS_MODULE"],
            "backend.anime_watcher.settings",
        )
        self.assertEqual(kwargs["stderr"], subprocess.STDOUT)
        self.assertFalse(kwargs["check"])
        self.assertEqual(kwargs["timeout"], 1800)
        log_text = self.log_path.read_text(encoding="utf-8")
        self.assertIn("Starting hourly snapshot spider: catalog", log_text)

    def test_default_runner_rejects_a_crawl_without_a_fresh_export(self):
        root = Path(self.temp_dir.name)
        output = root / "backend" / "data" / "weekly_anime.json"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text('[{"title": "Previous good snapshot"}]', encoding="utf-8")
        old_time = output.stat().st_mtime_ns - 60_000_000_000
        os.utime(output, ns=(old_time, old_time))

        with mock.patch(
            "backend.snapshot_scheduler.subprocess.run",
            return_value=mock.Mock(returncode=0),
        ):
            scheduler = SnapshotScheduler(
                project_root=root, log_path=self.log_path
            )
            self.assertFalse(scheduler._run_spider("weekly_updates"))

        self.assertIn(
            "Previous good snapshot",
            output.read_text(encoding="utf-8"),
        )
        self.assertIn(
            "without a fresh non-empty export",
            self.log_path.read_text(encoding="utf-8"),
        )

    def test_default_runner_rejects_a_fresh_but_empty_export(self):
        root = Path(self.temp_dir.name)
        output = root / "backend" / "data" / "weekly_anime.json"
        output.parent.mkdir(parents=True, exist_ok=True)

        def fake_run(*args, **kwargs):
            output.write_text("[]", encoding="utf-8")
            return mock.Mock(returncode=0)

        with mock.patch(
            "backend.snapshot_scheduler.subprocess.run",
            side_effect=fake_run,
        ):
            scheduler = SnapshotScheduler(
                project_root=root, log_path=self.log_path
            )
            self.assertFalse(scheduler._run_spider("weekly_updates"))

    def test_default_runner_reports_failed_exit_and_timeout(self):
        with mock.patch(
            "backend.snapshot_scheduler.subprocess.run",
            return_value=mock.Mock(returncode=1),
        ):
            scheduler = SnapshotScheduler(log_path=self.log_path)
            self.assertFalse(scheduler._run_spider("weekly_updates"))

        with mock.patch(
            "backend.snapshot_scheduler.subprocess.run",
            side_effect=subprocess.TimeoutExpired("scrapy", 1800),
        ):
            scheduler = SnapshotScheduler(log_path=self.log_path)
            self.assertFalse(scheduler._run_spider("catalog"))
        self.assertIn(
            "could not run spider", self.log_path.read_text(encoding="utf-8")
        )

    def test_start_is_idempotent_and_stop_ends_the_thread(self):
        scheduler = SnapshotScheduler(
            log_path=self.log_path,
            now_fn=lambda: datetime(2026, 12, 22, 1, 0, 0),
        )
        scheduler.start()
        first_thread = scheduler.thread
        scheduler.start()
        self.assertIs(scheduler.thread, first_thread)
        self.assertTrue(scheduler.status()["running"])
        scheduler.stop(timeout=3)
        self.assertFalse(scheduler.status()["running"])
        self.assertEqual(scheduler.refresh_count, 0)


if __name__ == "__main__":
    unittest.main()
