"""Persistent star library, episode monitor, and download worker."""

from __future__ import annotations

import copy
import json
import logging
import os
import queue
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlsplit

from backend.anime_detail import (
    build_anime_detail_payload,
    find_episode_candidate,
)
from backend.anime_source import (
    AnimeDetails,
    AnimePageNotFoundError,
    AnimeSourceClient,
    ResolvedVideo,
    SourceError,
    clean_text,
    episode_number_from_label,
    get_anime_id,
)
from backend.config import AppConfig
from backend.downloader import DownloadError, DownloadResult, download_media
from backend.search import search_all_anime, site_origin_from_catalog

logger = logging.getLogger("anime_watcher.library")

_INVALID_PATH_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WINDOWS_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{index}" for index in range(1, 10)),
    *(f"LPT{index}" for index in range(1, 10)),
}
_SEARCH_CACHE_TTL_SECONDS = 300


class LibraryError(Exception):
    """Base error for library operations."""


class AnimeNotFoundError(LibraryError):
    pass


class EpisodeNotFoundError(LibraryError):
    pass


class DownloadNotFoundError(LibraryError):
    pass


class InvalidDownloadStateError(LibraryError):
    pass


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _truncate_utf8(text: str, max_bytes: int) -> str:
    """Trim a string without cutting a multi-byte character in half."""
    encoded = text.encode("utf-8")
    if len(encoded) <= max_bytes:
        return text
    return encoded[:max_bytes].decode("utf-8", errors="ignore").rstrip()


def sanitize_path_component(value: Any, fallback: str = "untitled") -> str:
    """Make a safe single folder/file component while preserving its wording."""
    text = _INVALID_PATH_CHARS.sub("_", str(value or "")).strip()
    text = re.sub(r"\s+", " ", text)
    text = text.rstrip(". ")
    if text.startswith("."):
        text = "_" + text.lstrip(".")
    text = _truncate_utf8(text, 160).rstrip(". ")
    if not text:
        return fallback
    if text.upper() in _WINDOWS_RESERVED_NAMES:
        text = f"_{text}"
    return text


def episode_filename(template: str, anime_name: str, episode: int) -> str:
    """Render the configured filename and append the MP4 extension."""
    safe_name = sanitize_path_component(anime_name)
    stem = template.format(anime_name=safe_name, episode=int(episode))
    stem = sanitize_path_component(stem, fallback=f"{safe_name}-Episode-{episode}")
    if stem.lower().endswith(".mp4"):
        return stem
    return f"{stem}.mp4"


def episode_destination(
    config: AppConfig, anime_name: str, episode: int
) -> Path:
    """Return ``<download_dir>/<anime name>/<animeName>-Episode-<number>.mp4``."""
    folder = config.download_dir / sanitize_path_component(anime_name)
    return folder / episode_filename(config.filename_template, anime_name, episode)


def _default_download(
    video: ResolvedVideo,
    destination: Path,
    config: AppConfig,
    progress_callback,
) -> DownloadResult:
    return download_media(
        video.url,
        destination,
        referer=video.referer,
        timeout=config.request_timeout_seconds,
        user_agent=config.user_agent,
        ffmpeg_path=config.ffmpeg_path,
        hls_concurrency=config.hls_download_concurrency,
        progress_callback=progress_callback,
    )


class LibraryManager:
    """Owns persistent stars/downloads and runs the monitor + download threads."""

    def __init__(
        self,
        config: AppConfig,
        *,
        catalog_loader: Callable[[], dict[str, Any]],
        source_client: AnimeSourceClient | None = None,
        downloader: Callable[
            [ResolvedVideo, Path, AppConfig, Callable], DownloadResult
        ]
        | None = None,
        search_fn: Callable[..., dict[str, Any]] | None = None,
        start_background: bool = True,
    ):
        self.config = config
        self._catalog_loader = catalog_loader
        self._source = source_client or AnimeSourceClient(
            timeout=config.request_timeout_seconds,
            user_agent=config.user_agent,
        )
        self._download_fn = downloader or _default_download
        self._search_fn = search_fn or search_all_anime
        self._search_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._search_cache_lock = threading.Lock()
        self._state_path = Path(config.state_file)
        self._lock = threading.RLock()
        self._monitor_lock = threading.Lock()
        self._download_queue: queue.Queue[str | None] = queue.Queue()
        self._stop_event = threading.Event()
        self._monitor_wake = threading.Event()
        self._worker_thread: threading.Thread | None = None
        self._monitor_thread: threading.Thread | None = None
        self._last_progress_save: dict[str, float] = {}
        self._state = self._load_state()

        changed = False
        with self._lock:
            self._state.setdefault("monitor", {})
            self._state["monitor"]["running"] = False
            for job in self._state["downloads"]:
                if job.get("status") == "downloading":
                    job["status"] = "queued"
                    job["progress"] = 0.0
                    job["bytes_downloaded"] = 0
                    job["started_at"] = None
                    job["error"] = None
                    changed = True
                if job.get("status") == "queued":
                    self._download_queue.put(job["id"])
            if changed:
                self._save_locked()

        if start_background:
            self.start()

    # ------------------------------------------------------------------ state

    def _empty_state(self) -> dict[str, Any]:
        return {
            "version": 1,
            "stars": {},
            "downloads": [],
            "monitor": {
                "running": False,
                "last_run_at": None,
                "last_summary": None,
            },
        }

    def _load_state(self) -> dict[str, Any]:
        if not self._state_path.is_file():
            return self._empty_state()
        try:
            raw = json.loads(self._state_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise LibraryError(
                f"Could not read state file {self._state_path}: {exc}"
            ) from exc
        if not isinstance(raw, dict):
            raise LibraryError(f"State file {self._state_path} must contain an object")

        state = self._empty_state()
        if isinstance(raw.get("stars"), dict):
            state["stars"] = raw["stars"]
        if isinstance(raw.get("downloads"), list):
            state["downloads"] = [
                job for job in raw["downloads"] if isinstance(job, dict)
            ]
        if isinstance(raw.get("monitor"), dict):
            state["monitor"].update(raw["monitor"])
        state["monitor"]["running"] = False
        return state

    def _save_locked(self) -> None:
        self._state_path.parent.mkdir(parents=True, exist_ok=True)
        temp_path = self._state_path.with_name(self._state_path.name + ".tmp")
        temp_path.write_text(
            json.dumps(self._state, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(temp_path, self._state_path)

    def _find_job_locked(self, job_id: str) -> dict[str, Any] | None:
        return next(
            (job for job in self._state["downloads"] if job.get("id") == job_id),
            None,
        )

    def _enqueue_locked(
        self,
        star: dict[str, Any],
        episode: int,
        episode_label: str,
        *,
        requested_source_id: int | None = None,
    ) -> dict[str, Any] | None:
        """Create a queued job; the caller saves and puts its ID on the queue."""
        for existing in self._state["downloads"]:
            if (
                existing.get("anime_id") == star["anime_id"]
                and existing.get("episode") == episode
            ):
                return None

        job = {
            "id": f"{star['anime_id']}-{episode}-{uuid.uuid4().hex[:8]}",
            "anime_id": star["anime_id"],
            "anime_name": star["title"],
            "detail_url": star["detail_url"],
            "episode": int(episode),
            "episode_label": episode_label or f"Episode {episode}",
            "status": "queued",
            "progress": 0.0,
            "bytes_downloaded": 0,
            "bytes_total": None,
            "file_path": None,
            "file_name": None,
            "source": None,
            "source_id": None,
            "source_url": None,
            "requested_source_id": requested_source_id,
            "error": None,
            "created_at": utc_now(),
            "started_at": None,
            "completed_at": None,
        }
        self._state["downloads"].append(job)
        return job

    def snapshot(self) -> dict[str, Any]:
        """Return the frontend-facing library state with summary counts."""
        storage = self.download_storage()
        with self._lock:
            stars = sorted(
                (copy.deepcopy(star) for star in self._state["stars"].values()),
                key=lambda star: star.get("starred_at") or "",
                reverse=True,
            )
            downloads = [
                copy.deepcopy(job) for job in reversed(self._state["downloads"])
            ]
            monitor = copy.deepcopy(self._state["monitor"])
            counts = {
                status: sum(1 for job in downloads if job.get("status") == status)
                for status in ("queued", "downloading", "completed", "failed")
            }
            return {
                "stars": stars,
                "downloads": downloads,
                "config": self.config.public_dict(),
                "storage": storage,
                "monitor": monitor,
                "summary": {
                    "star_count": len(stars),
                    **{f"{key}_downloads": value for key, value in counts.items()},
                },
            }

    def download_storage(self) -> dict[str, Any]:
        """Report disk capacity for the download folder's filesystem."""
        target = self.config.download_dir
        probe = target
        try:
            while not probe.exists() and probe != probe.parent:
                probe = probe.parent
            usage = shutil.disk_usage(probe)
        except OSError as exc:
            logger.warning(
                "Could not read download storage capacity for %s: %s",
                target,
                exc,
            )
            return {
                "download_dir": str(target),
                "total_bytes": None,
                "used_bytes": None,
                "free_bytes": None,
            }
        return {
            "download_dir": str(target),
            "total_bytes": int(usage.total),
            "used_bytes": int(usage.used),
            "free_bytes": int(usage.free),
        }

    def _completed_download_path(self, job: dict[str, Any]) -> Path | None:
        """Return a completed job's file only when it is safely inside the download folder."""
        if job.get("status") != "completed":
            return None
        raw_path = job.get("file_path")
        download_root = self.config.download_dir.resolve()
        candidates: list[Path] = []
        if isinstance(raw_path, str) and raw_path.strip():
            candidates.append(Path(raw_path))
        # State files can outlive a project move or container path change.
        # Fall back to the canonical download-dir layout using the stable
        # anime folder + file name recorded on the job.
        file_name = job.get("file_name")
        anime_name = job.get("anime_name")
        if (
            isinstance(file_name, str)
            and isinstance(anime_name, str)
            and anime_name.strip()
            and Path(file_name).name
        ):
            candidates.append(
                download_root
                / sanitize_path_component(anime_name)
                / Path(file_name).name
            )
        for candidate in candidates:
            try:
                path = candidate.resolve(strict=True)
                path.relative_to(download_root)
                if path.is_file() and path.stat().st_size > 0:
                    return path
            except (OSError, RuntimeError, ValueError):
                continue
        return None

    def downloaded_library(self) -> dict[str, Any]:
        """Group playable completed downloads by anime for the local watch page."""
        with self._lock:
            jobs = [copy.deepcopy(job) for job in self._state["downloads"]]
            stars = {
                anime_id: copy.deepcopy(star)
                for anime_id, star in self._state["stars"].items()
                if isinstance(star, dict)
            }

        catalog_by_id: dict[str, dict[str, Any]] = {}
        try:
            catalog = self._catalog_loader()
            for item in catalog.get("items", []):
                if not isinstance(item, dict):
                    continue
                anime_id = get_anime_id(item.get("detail_url"))
                if anime_id:
                    catalog_by_id[anime_id] = item
        except Exception:
            logger.warning("Could not enrich downloads from the weekly catalog", exc_info=True)

        groups: dict[str, dict[str, Any]] = {}
        for job in jobs:
            path = self._completed_download_path(job)
            if path is None:
                continue
            anime_id = str(job.get("anime_id") or "").strip()
            if not anime_id:
                continue
            try:
                episode_number = int(job.get("episode"))
                size_bytes = path.stat().st_size
            except (TypeError, ValueError, OSError):
                continue

            catalog_item = catalog_by_id.get(anime_id, {})
            star = stars.get(anime_id, {})
            title = str(
                job.get("anime_name")
                or catalog_item.get("title")
                or star.get("title")
                or f"Anime {anime_id}"
            )
            cover_url = str(
                catalog_item.get("cover_url") or star.get("cover_url") or ""
            )
            detail_url = str(
                job.get("detail_url")
                or catalog_item.get("detail_url")
                or star.get("detail_url")
                or ""
            )
            completed_at = job.get("completed_at")

            group = groups.get(anime_id)
            if group is None:
                group = {
                    "anime_id": anime_id,
                    "title": title,
                    "cover_url": cover_url,
                    "detail_url": detail_url,
                    "episodes": [],
                    "episode_count": 0,
                    "total_bytes": 0,
                    "latest_completed_at": None,
                }
                groups[anime_id] = group
            else:
                if cover_url and not group["cover_url"]:
                    group["cover_url"] = cover_url
                if detail_url and not group["detail_url"]:
                    group["detail_url"] = detail_url

            job_id = str(job.get("id") or "")
            label = str(job.get("episode_label") or f"Episode {episode_number}")
            group["episodes"].append(
                {
                    "job_id": job_id,
                    "episode": episode_number,
                    "label": label,
                    "file_name": path.name,
                    "size_bytes": size_bytes,
                    "completed_at": completed_at,
                    "source": job.get("source"),
                }
            )
            group["total_bytes"] += size_bytes
            if isinstance(completed_at, str) and (
                group["latest_completed_at"] is None
                or completed_at > group["latest_completed_at"]
            ):
                group["latest_completed_at"] = completed_at

        animes = sorted(
            groups.values(),
            key=lambda anime: (
                anime["latest_completed_at"] or "",
                anime["title"].casefold(),
            ),
            reverse=True,
        )
        for anime in animes:
            anime["episodes"].sort(
                key=lambda episode: (
                    episode["episode"],
                    episode["label"].casefold(),
                    episode["job_id"],
                )
            )
            anime["episode_count"] = len(anime["episodes"])

        return {
            "animes": animes,
            "storage": self.download_storage(),
            "summary": {
                "anime_count": len(animes),
                "episode_count": sum(
                    anime["episode_count"] for anime in animes
                ),
                "total_bytes": sum(anime["total_bytes"] for anime in animes),
            },
        }

    def get_download_file(self, job_id: str) -> Path:
        """Resolve one playable completed download by its job ID."""
        with self._lock:
            job = self._find_job_locked(job_id)
            if job is None:
                raise DownloadNotFoundError(
                    f"Download job {job_id} was not found"
                )
            job_copy = copy.deepcopy(job)
        if job_copy.get("status") != "completed":
            raise DownloadNotFoundError(
                f"Download job {job_id} has not finished downloading"
            )
        path = self._completed_download_path(job_copy)
        if path is None:
            raise DownloadNotFoundError(
                f"The file for download job {job_id} is no longer available"
            )
        return path

    def _unlink_completed_downloads_locked(
        self, jobs: list[dict[str, Any]]
    ) -> tuple[int, int]:
        """Delete completed files for jobs; caller holds the lock."""
        files: list[Path] = []
        seen: set[Path] = set()
        freed_bytes = 0
        for job in jobs:
            path = self._completed_download_path(job)
            if path is None or path in seen:
                continue
            seen.add(path)
            try:
                freed_bytes += path.stat().st_size
            except OSError:
                continue
            files.append(path)

        for path in files:
            try:
                path.unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                raise LibraryError(
                    f"Could not delete downloaded episode {path.name}: {exc}"
                ) from exc

        download_root = self.config.download_dir.resolve()
        for parent in {path.parent for path in files}:
            try:
                parent.relative_to(download_root)
                if parent != download_root:
                    parent.rmdir()
            except (OSError, ValueError):
                pass
        return freed_bytes, len(files)

    def delete_downloaded_anime(self, anime_id: str) -> dict[str, Any]:
        """Delete every completed file and history entry for one anime."""
        anime_id = str(anime_id)
        with self._lock:
            completed = [
                job
                for job in self._state["downloads"]
                if str(job.get("anime_id")) == anime_id
                and job.get("status") == "completed"
            ]
            if not completed:
                raise DownloadNotFoundError(
                    f"No downloaded episodes were found for anime {anime_id}"
                )
            active = [
                job
                for job in self._state["downloads"]
                if str(job.get("anime_id")) == anime_id
                and job.get("status") in {"queued", "downloading"}
            ]
            if active:
                raise InvalidDownloadStateError(
                    "Cannot delete this anime while it has active downloads"
                )

            freed_bytes, deleted_files = (
                self._unlink_completed_downloads_locked(completed)
            )

            self._state["downloads"] = [
                job
                for job in self._state["downloads"]
                if not (
                    str(job.get("anime_id")) == anime_id
                    and job.get("status") == "completed"
                )
            ]
            self._save_locked()

        title = (
            completed[-1].get("anime_name")
            or completed[-1].get("title")
            or f"Anime {anime_id}"
        )
        return {
            "anime_id": anime_id,
            "title": str(title),
            "deleted_episodes": len(completed),
            "deleted_files": deleted_files,
            "freed_bytes": freed_bytes,
        }

    def delete_downloaded_episode(self, job_id: str) -> dict[str, Any]:
        """Delete one completed episode file and its history entry."""
        job_id = str(job_id)
        with self._lock:
            job = self._find_job_locked(job_id)
            if job is None:
                raise DownloadNotFoundError(
                    f"Download job {job_id} was not found"
                )
            if job.get("status") != "completed":
                raise InvalidDownloadStateError(
                    "Only completed downloaded episodes can be deleted"
                )
            freed_bytes, deleted_files = (
                self._unlink_completed_downloads_locked([job])
            )
            self._state["downloads"] = [
                candidate
                for candidate in self._state["downloads"]
                if candidate.get("id") != job_id
            ]
            self._save_locked()
            anime_id = str(job.get("anime_id") or "")
            title = str(
                job.get("anime_name") or f"Anime {anime_id}"
            )
            episode_number = int(job.get("episode") or 0)
            episode_label = str(
                job.get("episode_label")
                or f"Episode {episode_number}"
            )

        return {
            "job_id": job_id,
            "anime_id": anime_id,
            "title": title,
            "episode": episode_number,
            "episode_label": episode_label,
            "deleted_files": deleted_files,
            "freed_bytes": freed_bytes,
        }

    def _catalog_item(self, anime_id: str) -> dict[str, Any] | None:
        catalog = self._catalog_loader()
        return next(
            (
                candidate
                for candidate in catalog.get("items", [])
                if get_anime_id(candidate.get("detail_url")) == anime_id
            ),
            None,
        )

    def _site_origin(self) -> str:
        origin = site_origin_from_catalog(self._catalog_loader())
        if not origin:
            raise LibraryError(
                "No source domain is available from the latest weekly scrape"
            )
        return origin

    @staticmethod
    def _origin_of(url: str) -> str:
        try:
            parsed = urlsplit(url)
        except ValueError:
            return ""
        if parsed.scheme.lower() in {"http", "https"} and parsed.netloc:
            return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
        return ""

    def _item_from_details(
        self, details: AnimeDetails, anime_id: str
    ) -> dict[str, Any]:
        return {
            "title": details.title or f"Anime {anime_id}",
            "detail_url": details.detail_url,
            "cover_url": details.cover_url,
            "source_domain": self._origin_of(details.detail_url),
            "episode": details.latest_label,
            "update_day": "",
            "scraped_at": None,
        }

    def _detail_context(
        self, anime_id: str
    ) -> tuple[dict[str, Any], AnimeDetails]:
        """Resolve a catalog or any other on-site anime to its details."""
        item = self._catalog_item(anime_id)
        if item is not None:
            detail_url = item["detail_url"]
        else:
            detail_url = f"{self._site_origin()}/detail/{anime_id}"
        try:
            details = self._source.fetch_details(detail_url)
        except AnimePageNotFoundError as exc:
            raise AnimeNotFoundError(
                f"Anime {anime_id} was not found on the source site"
            ) from exc
        if item is None:
            item = self._item_from_details(details, anime_id)
        return item, details

    def search_anime(self, query: str) -> dict[str, Any]:
        """Search every anime on the source site, returning every match page."""
        query = clean_text(query)
        if not query:
            raise ValueError("Search query must not be empty")
        if len(query) > 64:
            raise ValueError("Search query must be 64 characters or fewer")
        cache_key = query.casefold()
        now = time.monotonic()
        with self._search_cache_lock:
            cached = self._search_cache.get(cache_key)
            if cached is not None and cached[0] > now:
                return copy.deepcopy(cached[1])

        catalog = self._catalog_loader()
        origin = site_origin_from_catalog(catalog)
        if not origin:
            raise LibraryError(
                "No source domain is available from the latest weekly scrape"
            )
        payload = self._search_fn(
            query,
            origin=origin,
            timeout=self.config.request_timeout_seconds,
            user_agent=self.config.user_agent,
        )
        weekly_ids = {
            get_anime_id(item.get("detail_url"))
            for item in catalog.get("items", [])
        }
        items: list[dict[str, Any]] = []
        for raw_item in payload.get("items", []):
            item = copy.deepcopy(raw_item)
            item["source_domain"] = origin
            item["in_weekly_catalog"] = item.get("anime_id") in weekly_ids
            items.append(item)
        result = {
            **payload,
            "query": query,
            "items": items,
            "count": len(items),
            "weekly_matches": sum(
                1 for item in items if item["in_weekly_catalog"]
            ),
        }
        with self._search_cache_lock:
            self._search_cache[cache_key] = (
                time.monotonic() + _SEARCH_CACHE_TTL_SECONDS,
                copy.deepcopy(result),
            )
        return result

    # ---------------------------------------------------- detail/watch helpers

    def get_anime_detail(self, anime_id: str) -> dict[str, Any]:
        """Load anime metadata, available sources, and per-source episodes."""
        anime_id = str(anime_id)
        item, details = self._detail_context(anime_id)
        with self._lock:
            is_starred = anime_id in self._state["stars"]
        return build_anime_detail_payload(
            item,
            details,
            preferred_source_order=self.config.preferred_source_order,
            is_starred=is_starred,
        )

    def resolve_watch(
        self, anime_id: str, source_id: int, episode: int
    ) -> dict[str, Any]:
        """Return the embeddable provider iframe for a source/episode choice."""
        anime_id = str(anime_id)
        _item, details = self._detail_context(anime_id)
        candidate = find_episode_candidate(details, int(source_id), int(episode))
        if candidate is None:
            raise EpisodeNotFoundError(
                f"Source {source_id} does not offer episode {episode} for anime {anime_id}"
            )
        embed = self._source.resolve_embed(candidate.play_url)
        return {
            "anime_id": anime_id,
            "source_id": int(source_id),
            "episode": int(episode),
            "label": candidate.label,
            "embed_url": embed.embed_url,
            "play_url": embed.play_url,
        }

    def resolve_stream(
        self, anime_id: str, source_id: int, episode: int
    ) -> dict[str, Any]:
        """Resolve an episode to a direct MP4/HLS URL for native playback."""
        anime_id = str(anime_id)
        _item, details = self._detail_context(anime_id)
        candidate = find_episode_candidate(details, int(source_id), int(episode))
        if candidate is None:
            raise EpisodeNotFoundError(
                f"Source {source_id} does not offer episode {episode} for anime {anime_id}"
            )
        video = self._source.resolve_video(candidate.play_url)
        return {
            "anime_id": anime_id,
            "source_id": int(source_id),
            "episode": int(episode),
            "label": candidate.label,
            "direct_url": video.url,
            "is_hls": ".m3u8" in urlsplit(video.url).path.lower(),
            "referer": video.referer,
            "iframe_url": video.iframe_url,
        }

    def queue_downloads(
        self,
        anime_id: str,
        episodes: list[int],
        *,
        source_id: int | None = None,
        labels: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        """Manually queue selected episodes; chosen source is tried first."""
        anime_id = str(anime_id)
        item, _details = self._detail_context(anime_id)
        normalized = sorted({int(episode) for episode in episodes})
        if not normalized:
            raise ValueError("At least one episode must be selected")
        labels = labels or {}

        queued: list[dict[str, Any]] = []
        existing: list[dict[str, Any]] = []
        with self._lock:
            changed = False
            for number in normalized:
                raw_label = labels.get(str(number)) or labels.get(number)
                label = str(raw_label or f"Episode {number}").strip()
                existing_job = next(
                    (
                        job
                        for job in self._state["downloads"]
                        if job.get("anime_id") == anime_id
                        and job.get("episode") == number
                    ),
                    None,
                )
                if existing_job is not None:
                    if existing_job.get("status") == "failed":
                        existing_job.update(
                            status="queued",
                            progress=0.0,
                            bytes_downloaded=0,
                            bytes_total=None,
                            file_path=None,
                            file_name=None,
                            source=None,
                            source_id=None,
                            source_url=None,
                            requested_source_id=source_id,
                            episode_label=label,
                            error=None,
                            started_at=None,
                            completed_at=None,
                        )
                        queued.append(existing_job)
                        changed = True
                    else:
                        existing.append(copy.deepcopy(existing_job))
                    continue

                base = {
                    "anime_id": anime_id,
                    "title": item.get("title") or "",
                    "detail_url": item.get("detail_url") or "",
                }
                job = self._enqueue_locked(
                    base,
                    number,
                    label,
                    requested_source_id=source_id,
                )
                if job is not None:
                    queued.append(job)
                    changed = True
            if changed:
                self._save_locked()
            queued_copy = [copy.deepcopy(job) for job in queued]
            existing_copy = [copy.deepcopy(job) for job in existing]

        for job in queued_copy:
            self._download_queue.put(job["id"])
        return {"queued": queued_copy, "existing": existing_copy}

    # --------------------------------------------------------------- star CRUD

    def star_anime(self, anime_id: str) -> dict[str, Any]:
        """Star an anime, recording its current latest episode as the baseline."""
        anime_id = str(anime_id)
        with self._lock:
            existing = self._state["stars"].get(anime_id)
            if existing is not None:
                return {
                    "star": copy.deepcopy(existing),
                    "created": False,
                    "queued_download": None,
                }

        catalog = self._catalog_loader()
        item = next(
            (
                candidate
                for candidate in catalog.get("items", [])
                if get_anime_id(candidate.get("detail_url")) == anime_id
            ),
            None,
        )
        origin = site_origin_from_catalog(catalog)
        if item is None:
            if not origin:
                raise LibraryError(
                    "No source domain is available from the latest weekly scrape"
                )
            detail_url = f"{origin}/detail/{anime_id}"
            listing_episode = ""
        else:
            detail_url = str(item.get("detail_url") or "").strip()
            listing_episode = str(item.get("episode") or "").strip()

        details: AnimeDetails | None = None
        latest = 0
        latest_label = listing_episode
        baseline_ready = False
        last_error: str | None = None

        try:
            details = self._source.fetch_details(detail_url)
            if item is None:
                item = self._item_from_details(details, anime_id)
                listing_episode = str(item.get("episode") or "").strip()
            latest = details.latest_episode
            latest_label = details.latest_label or listing_episode
            baseline_ready = True
        except AnimePageNotFoundError as exc:
            raise AnimeNotFoundError(
                f"Anime {anime_id} was not found on the source site"
            ) from exc
        except Exception as exc:  # network failures should not prevent starring
            if item is None:
                raise SourceError(
                    f"Could not inspect anime {anime_id} before starring: {exc}"
                ) from exc
            last_error = str(exc)
            fallback_number = episode_number_from_label(listing_episode)
            latest = fallback_number or 0
            baseline_ready = fallback_number is not None

        title = str(item.get("title") or "").strip()
        if not title and details is not None:
            title = details.title
        detail_url = str(item.get("detail_url") or detail_url).strip()
        cover_url = (
            item.get("cover_url")
            or (details.cover_url if details is not None else "")
            or ""
        )
        star = {
            "anime_id": anime_id,
            "title": title,
            "detail_url": detail_url,
            "cover_url": cover_url,
            "source_domain": item.get("source_domain") or origin or "",
            "listing_episode": listing_episode,
            "starred_at": utc_now(),
            "baseline_ready": baseline_ready,
            "last_seen_episode": latest,
            "latest_episode": latest,
            "latest_label": latest_label,
            "last_checked_at": utc_now() if last_error is None else None,
            "last_error": last_error,
        }

        queued_job: dict[str, Any] | None = None
        with self._lock:
            existing = self._state["stars"].get(anime_id)
            if existing is not None:
                return {
                    "star": copy.deepcopy(existing),
                    "created": False,
                    "queued_download": None,
                }
            self._state["stars"][anime_id] = star
            if self.config.download_latest_on_star and latest > 0:
                queued_job = self._enqueue_locked(star, latest, latest_label)
            self._save_locked()

        if queued_job is not None:
            self._download_queue.put(queued_job["id"])

        return {
            "star": copy.deepcopy(star),
            "created": True,
            "queued_download": copy.deepcopy(queued_job) if queued_job else None,
        }

    def unstar_anime(self, anime_id: str) -> bool:
        anime_id = str(anime_id)
        with self._lock:
            existed = self._state["stars"].pop(anime_id, None) is not None
            if existed:
                self._save_locked()
            return existed

    # -------------------------------------------------------- monitor/checking

    def run_monitor_once(self) -> dict[str, int]:
        """Check every starred anime for newer episodes and queue downloads."""
        with self._monitor_lock:
            with self._lock:
                stars_snapshot = [
                    copy.deepcopy(star) for star in self._state["stars"].values()
                ]
                self._state["monitor"]["running"] = True
                self._save_locked()

            summary = {
                "checked": len(stars_snapshot),
                "new_episodes": 0,
                "queued": 0,
                "errors": 0,
            }
            try:
                for star in stars_snapshot:
                    if self._stop_event.is_set():
                        break
                    anime_id = star["anime_id"]
                    try:
                        details = self._source.fetch_details(star["detail_url"])
                    except Exception as exc:
                        summary["errors"] += 1
                        with self._lock:
                            current = self._state["stars"].get(anime_id)
                            if current is not None:
                                current["last_checked_at"] = utc_now()
                                current["last_error"] = str(exc)
                                self._save_locked()
                        logger.warning("Could not check %s: %s", anime_id, exc)
                        continue

                    new_jobs: list[dict[str, Any]] = []
                    with self._lock:
                        current = self._state["stars"].get(anime_id)
                        if current is None:
                            continue
                        previous = int(current.get("last_seen_episode") or 0)
                        latest = details.latest_episode
                        current["last_checked_at"] = utc_now()
                        current["last_error"] = None

                        if not current.get("baseline_ready", False):
                            # Repair a baseline that could not be read at star
                            # time without mistaking old episodes for new ones.
                            current["last_seen_episode"] = max(previous, latest)
                            current["baseline_ready"] = True
                            current["latest_episode"] = max(previous, latest)
                            if latest >= previous:
                                current["latest_label"] = (
                                    details.latest_label
                                    or current.get("latest_label")
                                    or ""
                                )
                        elif latest > previous:
                            numbers = sorted(
                                {
                                    candidate.number
                                    for candidate in details.episodes
                                    if candidate.number > previous
                                }
                            )
                            for number in numbers:
                                label = details.label_for_episode(number)
                                job = self._enqueue_locked(current, number, label)
                                if job is not None:
                                    new_jobs.append(job)
                            current["last_seen_episode"] = max(previous, latest)
                            current["latest_episode"] = max(previous, latest)
                            current["latest_label"] = (
                                details.latest_label
                                or current.get("latest_label")
                                or ""
                            )
                            summary["new_episodes"] += len(numbers)
                            summary["queued"] += len(new_jobs)
                        elif latest >= previous:
                            current["latest_episode"] = latest
                            current["latest_label"] = (
                                details.latest_label
                                or current.get("latest_label")
                                or ""
                            )
                        self._save_locked()

                    for job in new_jobs:
                        self._download_queue.put(job["id"])
            finally:
                with self._lock:
                    monitor = self._state["monitor"]
                    monitor["running"] = False
                    monitor["last_run_at"] = utc_now()
                    monitor["last_summary"] = summary
                    self._save_locked()
            return summary

    # --------------------------------------------------------------- downloads

    def retry_download(self, job_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._find_job_locked(job_id)
            if job is None:
                raise DownloadNotFoundError(f"Download job {job_id} was not found")
            if job.get("status") != "failed":
                raise InvalidDownloadStateError(
                    f"Only failed downloads can be retried (job is {job.get('status')})"
                )
            job.update(
                status="queued",
                progress=0.0,
                bytes_downloaded=0,
                bytes_total=None,
                file_path=None,
                file_name=None,
                source=None,
                source_id=None,
                source_url=None,
                error=None,
                started_at=None,
                completed_at=None,
            )
            self._save_locked()
            job_copy = copy.deepcopy(job)
        self._download_queue.put(job_id)
        return job_copy

    def _update_progress(
        self,
        job_id: str,
        fraction: float | None,
        downloaded: int,
        total: int | None,
    ) -> None:
        with self._lock:
            job = self._find_job_locked(job_id)
            if job is None or job.get("status") != "downloading":
                return
            if fraction is not None:
                job["progress"] = round(max(0.0, min(0.99, float(fraction))), 4)
            job["bytes_downloaded"] = max(0, int(downloaded or 0))
            if total is not None:
                job["bytes_total"] = max(0, int(total))
            now = time.monotonic()
            last = self._last_progress_save.get(job_id, 0.0)
            if now - last >= 0.4:
                self._save_locked()
                self._last_progress_save[job_id] = now

    def process_download_job(self, job_id: str) -> dict[str, Any] | None:
        """Process one queued download job; safe to call directly in tests."""
        with self._lock:
            job = self._find_job_locked(job_id)
            if job is None or job.get("status") != "queued":
                return copy.deepcopy(job) if job else None
            job.update(
                status="downloading",
                progress=0.0,
                bytes_downloaded=0,
                bytes_total=None,
                source=None,
                source_id=None,
                source_url=None,
                error=None,
                started_at=utc_now(),
                completed_at=None,
            )
            self._save_locked()
            job_copy = copy.deepcopy(job)

        try:
            destination = episode_destination(
                self.config, job_copy["anime_name"], job_copy["episode"]
            )
            if destination.is_file() and destination.stat().st_size > 0:
                size = destination.stat().st_size
                with self._lock:
                    current = self._find_job_locked(job_id)
                    if current is not None:
                        current.update(
                            status="completed",
                            progress=1.0,
                            bytes_downloaded=size,
                            bytes_total=size,
                            file_path=str(destination),
                            file_name=destination.name,
                            source="existing file",
                            source_id=None,
                            source_url=None,
                            error=None,
                            completed_at=utc_now(),
                        )
                        self._save_locked()
                        return copy.deepcopy(current)

            details = self._source.fetch_details(job_copy["detail_url"])
            preferred_order = list(self.config.preferred_source_order)
            requested_source = job_copy.get("requested_source_id")
            if requested_source is not None:
                requested_source = int(requested_source)
                preferred_order = [requested_source] + [
                    source_id
                    for source_id in preferred_order
                    if source_id != requested_source
                ]
            candidates = details.candidates_for_episode(
                job_copy["episode"], preferred_order
            )
            if not candidates:
                raise DownloadError(
                    f"Episode {job_copy['episode']} is no longer listed for this anime"
                )

            errors: list[str] = []
            success: tuple[Any, ResolvedVideo, int] | None = None
            for candidate in candidates:
                try:
                    with self._lock:
                        current = self._find_job_locked(job_id)
                        if current is not None:
                            current.update(
                                progress=0.0,
                                bytes_downloaded=0,
                                bytes_total=None,
                                source=candidate.pane_id or str(candidate.source_id),
                                source_id=candidate.source_id,
                                source_url=candidate.play_url,
                            )
                            self._save_locked()
                    video = self._source.resolve_video(candidate.play_url)
                    result = self._download_fn(
                        video,
                        destination,
                        self.config,
                        lambda fraction, downloaded, total, current_job_id=job_id: self._update_progress(
                            current_job_id, fraction, downloaded, total
                        ),
                    )
                    success = (candidate, video, result.bytes_written)
                    break
                except Exception as exc:
                    errors.append(
                        f"{candidate.pane_id or candidate.source_id}: {exc}"
                    )
                    logger.warning(
                        "Source %s failed for %s episode %s: %s",
                        candidate.pane_id or candidate.source_id,
                        job_copy["anime_name"],
                        job_copy["episode"],
                        exc,
                    )

            if success is None:
                raise DownloadError("; ".join(errors)[:1800] or "All sources failed")

            candidate, _video, size = success
            with self._lock:
                current = self._find_job_locked(job_id)
                if current is not None:
                    current.update(
                        status="completed",
                        progress=1.0,
                        bytes_downloaded=size,
                        bytes_total=size,
                        file_path=str(destination),
                        file_name=destination.name,
                        source=candidate.pane_id or str(candidate.source_id),
                        source_id=candidate.source_id,
                        source_url=candidate.play_url,
                        error=None,
                        completed_at=utc_now(),
                    )
                    self._save_locked()
                    completed = copy.deepcopy(current)
                else:
                    completed = None
            self._last_progress_save.pop(job_id, None)
            if completed is not None:
                logger.info(
                    "Downloaded %s episode %s to %s",
                    completed["anime_name"],
                    completed["episode"],
                    destination,
                )
            return completed
        except Exception as exc:
            logger.error("Download job %s failed: %s", job_id, exc)
            with self._lock:
                current = self._find_job_locked(job_id)
                if current is not None:
                    current.update(
                        status="failed",
                        error=str(exc)[:1800],
                        completed_at=utc_now(),
                    )
                    self._save_locked()
                    failed = copy.deepcopy(current)
                else:
                    failed = None
            self._last_progress_save.pop(job_id, None)
            return failed

    def process_next_download(self, timeout: float | None = None) -> dict[str, Any] | None:
        """Consume one queued download synchronously (used by tests)."""
        try:
            job_id = self._download_queue.get(timeout=timeout)
        except queue.Empty:
            return None
        try:
            if job_id is None:
                return None
            return self.process_download_job(job_id)
        finally:
            self._download_queue.task_done()

    # ------------------------------------------------------------- background

    def start(self) -> None:
        """Start the monitor and download daemon threads once."""
        if self._worker_thread is not None and self._worker_thread.is_alive():
            return
        self._stop_event.clear()
        self._worker_thread = threading.Thread(
            target=self._worker_loop,
            name="anime-downloads",
            daemon=True,
        )
        self._monitor_thread = threading.Thread(
            target=self._monitor_loop,
            name="anime-monitor",
            daemon=True,
        )
        self._worker_thread.start()
        self._monitor_thread.start()

    def shutdown(self) -> None:
        self._stop_event.set()
        self._monitor_wake.set()
        self._download_queue.put(None)
        for thread in (self._monitor_thread, self._worker_thread):
            if thread is not None and thread.is_alive():
                thread.join(timeout=5)

    def _worker_loop(self) -> None:
        while True:
            job_id = self._download_queue.get()
            try:
                if job_id is None or self._stop_event.is_set():
                    return
                self.process_download_job(job_id)
            except Exception:
                logger.exception("Unexpected download worker error")
            finally:
                self._download_queue.task_done()

    def _monitor_loop(self) -> None:
        interval = max(0.05, self.config.check_interval_minutes * 60)
        next_run = time.monotonic()
        while not self._stop_event.is_set():
            delay = max(0.0, next_run - time.monotonic())
            woken = self._monitor_wake.wait(delay)
            if self._stop_event.is_set():
                return
            if woken:
                self._monitor_wake.clear()
            try:
                self.run_monitor_once()
            except Exception:
                logger.exception("Unexpected monitor error")
            next_run = time.monotonic() + interval
