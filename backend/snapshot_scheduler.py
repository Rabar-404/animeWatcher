"""Refresh scraped snapshots automatically at the top of every hour.

The server runs this as a small daemon thread.  Each run executes the Scrapy
spiders in separate subprocesses (Scrapy's Twisted reactor cannot be restarted
in-process), one after another, and writes the output to a rotating-by-append
log file.  The web server reads the JSON exports on every request, so the new
snapshots appear immediately without restarting.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterable
from datetime import datetime, timedelta
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_ROOT.parent
DEFAULT_SNAPSHOT_LOG = BACKEND_ROOT / "data" / "snapshot_refresh.log"
SNAPSHOT_SPIDERS = ("weekly_updates", "recommendations", "catalog")
SNAPSHOT_EXPORTS = {
    "weekly_updates": Path("backend/data/weekly_anime.json"),
    "recommendations": Path("backend/data/recommend_anime.json"),
    "catalog": Path("backend/data/catalog_anime.json"),
}


def seconds_until_next_hour(now: datetime | None = None) -> float:
    """Return the delay until the next local top-of-hour boundary.

    At exactly HH:00:00 the next boundary is the following hour, so a refresh
    is never scheduled twice for the same boundary.
    """
    current = now or datetime.now()
    next_hour = current.replace(minute=0, second=0, microsecond=0) + timedelta(
        hours=1
    )
    return max(0.0, (next_hour - current).total_seconds())


class SnapshotScheduler:
    """Run the configured Scrapy spiders at the top of each hour."""

    def __init__(
        self,
        *,
        spiders: Iterable[str] = SNAPSHOT_SPIDERS,
        project_root: Path = PROJECT_ROOT,
        log_path: Path = DEFAULT_SNAPSHOT_LOG,
        runner: Callable[[str], bool] | None = None,
        now_fn: Callable[[], datetime] = datetime.now,
        wait_fn: Callable[[float], bool] | None = None,
        spider_timeout_seconds: float = 1800,
    ):
        self.spiders = tuple(spiders)
        self.project_root = Path(project_root)
        self.log_path = Path(log_path)
        self.runner = runner
        self.now_fn = now_fn
        self.spider_timeout_seconds = spider_timeout_seconds
        self._wait_fn = wait_fn
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._run_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self.refreshing = False
        self.refresh_count = 0
        self.last_refresh_started_at: str | None = None
        self.last_refresh_finished_at: str | None = None
        self.next_refresh_at: str | None = None
        self.last_results: dict[str, bool] = {}

    # ----------------------------------------------------------- lifecycle

    def start(self) -> None:
        """Start the daemon scheduler thread (idempotent)."""
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(
            target=self._run_loop,
            name="anime-snapshot-scheduler",
            daemon=True,
        )
        self._thread.start()

    def stop(self, timeout: float = 2.0) -> None:
        self._stop_event.set()
        thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=timeout)

    @property
    def thread(self) -> threading.Thread | None:
        return self._thread

    # ------------------------------------------------------------ scheduling

    def _wait(self, seconds: float) -> bool:
        if self._wait_fn is not None:
            return bool(self._wait_fn(seconds))
        return self._stop_event.wait(seconds)

    def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            now = self.now_fn()
            delay = seconds_until_next_hour(now)
            with self._state_lock:
                self.next_refresh_at = (
                    now + timedelta(seconds=delay)
                ).isoformat(timespec="seconds")
            if self._wait(delay):
                break
            if self._stop_event.is_set():
                break
            self.refresh_now()
        with self._state_lock:
            self.next_refresh_at = None

    # -------------------------------------------------------------- refresh

    def refresh_now(self) -> dict[str, bool]:
        """Run every spider once, sequentially, and return per-spider results."""
        with self._run_lock:
            with self._state_lock:
                self.refreshing = True
                self.last_refresh_started_at = datetime.now().isoformat(
                    timespec="seconds"
                )
            results: dict[str, bool] = {}
            try:
                for spider in self.spiders:
                    if self._stop_event.is_set():
                        break
                    try:
                        ok = bool(self._run_spider(spider))
                    except Exception as exc:  # keep later spiders running
                        self._write_log(f"[{spider}] runner failed: {exc}")
                        ok = False
                    results[spider] = ok
                    self._write_log(
                        f"[{spider}] refresh {'succeeded' if ok else 'failed'}"
                    )
            finally:
                with self._state_lock:
                    self.refreshing = False
                    self.refresh_count += 1
                    self.last_refresh_finished_at = datetime.now().isoformat(
                        timespec="seconds"
                    )
                    self.last_results = results
            return results

    def _run_spider(self, spider: str) -> bool:
        if self.runner is not None:
            return bool(self.runner(spider))

        command = [sys.executable, "-m", "scrapy", "crawl", spider]
        environment = os.environ.copy()
        environment.setdefault(
            "SCRAPY_SETTINGS_MODULE", "backend.anime_watcher.settings"
        )
        try:
            self.log_path.parent.mkdir(parents=True, exist_ok=True)
            started_ns = time.time_ns()
            with self.log_path.open("a", encoding="utf-8") as log_file:
                log_file.write(
                    f"\n[{datetime.now().isoformat(timespec='seconds')}] "
                    f"Starting hourly snapshot spider: {spider}\n"
                )
                log_file.flush()
                completed = subprocess.run(
                    command,
                    cwd=str(self.project_root),
                    env=environment,
                    stdin=subprocess.DEVNULL,
                    stdout=log_file,
                    stderr=subprocess.STDOUT,
                    timeout=self.spider_timeout_seconds,
                    check=False,
                )
            if completed.returncode != 0:
                return False
            if not self._export_is_fresh(spider, started_ns):
                self._write_log(
                    f"[{spider}] finished without a fresh non-empty export; "
                    "keeping the previous snapshot"
                )
                return False
            return True
        except (OSError, subprocess.SubprocessError) as exc:
            self._write_log(f"[{spider}] could not run spider: {exc}")
            return False

    def _export_is_fresh(self, spider: str, started_ns: int) -> bool:
        """Check that the crawl replaced its export with a non-empty snapshot."""
        relative_path = SNAPSHOT_EXPORTS.get(spider)
        if relative_path is None:
            return True
        path = self.project_root / relative_path
        try:
            if path.stat().st_mtime_ns < started_ns:
                return False
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        return isinstance(payload, list) and bool(payload)

    def _write_log(self, message: str) -> None:
        try:
            self.log_path.parent.mkdir(parents=True, exist_ok=True)
            with self.log_path.open("a", encoding="utf-8") as log_file:
                log_file.write(
                    f"[{datetime.now().isoformat(timespec='seconds')}] {message}\n"
                )
        except OSError:
            # A read-only or full log file should never kill the scheduler.
            pass

    def status(self) -> dict[str, object]:
        with self._state_lock:
            return {
                "running": bool(self._thread and self._thread.is_alive()),
                "refreshing": self.refreshing,
                "refresh_count": self.refresh_count,
                "last_refresh_started_at": self.last_refresh_started_at,
                "last_refresh_finished_at": self.last_refresh_finished_at,
                "next_refresh_at": self.next_refresh_at,
                "last_results": dict(self.last_results),
                "spiders": list(self.spiders),
            }
