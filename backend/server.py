"""Small HTTP service for the animeWatcher React frontend.

It exposes the latest Scrapy export over a read-only JSON API and serves the
built React single-page app from ``frontend/dist``.  Only Python's standard
library is required, so the service can run in the same environment as Scrapy.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import re
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlsplit

from requests.exceptions import RequestException

from backend.anime_source import SourceError
from backend.config import (
    DEFAULT_CONFIG_PATH,
    ConfigError,
    load_config,
)
from backend.library import (
    AnimeNotFoundError,
    DownloadNotFoundError,
    EpisodeNotFoundError,
    InvalidDownloadStateError,
    LibraryError,
    LibraryManager,
)
from backend.search import SearchError
from backend.snapshot_scheduler import SnapshotScheduler
from backend.stream_cache import (
    CachedBinary,
    ProgressiveDownload,
    StreamCache,
    StreamCacheError,
)
from backend.stream_proxy import StreamProxy, StreamProxyError

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ROOT = Path(__file__).resolve().parent
DEFAULT_DATA_PATH = BACKEND_ROOT / "data" / "weekly_anime.json"
DEFAULT_CSV_PATH = BACKEND_ROOT / "data" / "weekly_anime.csv"
DEFAULT_RECOMMENDATIONS_PATH = BACKEND_ROOT / "data" / "recommend_anime.json"
DEFAULT_RECOMMENDATIONS_CSV_PATH = BACKEND_ROOT / "data" / "recommend_anime.csv"
RECOMMENDATIONS_SOURCE_URL = "https://www.agedm.io/recommend"
DEFAULT_CATALOG_PATH = BACKEND_ROOT / "data" / "catalog_anime.json"
DEFAULT_CATALOG_CSV_PATH = BACKEND_ROOT / "data" / "catalog_anime.csv"
CATALOG_SOURCE_URL = "https://www.agedm.io/catalog/all-all-all-all-all-time-1"
DEFAULT_FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
_ID_RE = re.compile(r"^\d+$")


def build_catalog_payload(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Add order-preserving summary metadata to the raw Scrapy records."""
    if not isinstance(items, list):
        raise ValueError("weekly_anime.json must contain a JSON array")
    if not all(isinstance(item, dict) for item in items):
        raise ValueError("every weekly anime record must be a JSON object")

    day_counts: dict[str, int] = {}
    for item in items:
        label = str(item.get("update_day") or "Unknown")
        day_counts[label] = day_counts.get(label, 0) + 1

    source_domain = next(
        (
            item["source_domain"]
            for item in items
            if isinstance(item.get("source_domain"), str) and item["source_domain"]
        ),
        "",
    )
    scraped_times = [
        item["scraped_at"]
        for item in items
        if isinstance(item.get("scraped_at"), str) and item["scraped_at"]
    ]

    return {
        "items": items,
        "meta": {
            "count": len(items),
            "day_count": len(day_counts),
            "days": [
                {"label": label, "count": count}
                for label, count in day_counts.items()
            ],
            "source_domain": source_domain,
            "scraped_at": max(scraped_times) if scraped_times else None,
        },
    }


def load_catalog(data_path: Path | str = DEFAULT_DATA_PATH) -> dict[str, Any]:
    """Read the latest Scrapy JSON export and build the API payload."""
    raw = json.loads(Path(data_path).read_text(encoding="utf-8"))
    return build_catalog_payload(raw)


def build_recommendations_payload(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Add source-page metadata to the daily recommendation records."""
    if not isinstance(items, list):
        raise ValueError("recommend_anime.json must contain a JSON array")
    if not all(isinstance(item, dict) for item in items):
        raise ValueError("every recommendation record must be a JSON object")

    page_counts: dict[int, int] = {}
    for item in items:
        try:
            page = int(item.get("recommend_page"))
        except (TypeError, ValueError):
            continue
        page_counts[page] = page_counts.get(page, 0) + 1

    source_domain = next(
        (
            item["source_domain"]
            for item in items
            if isinstance(item.get("source_domain"), str) and item["source_domain"]
        ),
        "",
    )
    scraped_times = [
        item["scraped_at"]
        for item in items
        if isinstance(item.get("scraped_at"), str) and item["scraped_at"]
    ]

    return {
        "items": items,
        "meta": {
            "count": len(items),
            "page_count": len(page_counts),
            "pages": [
                {"page": page, "count": page_counts[page]}
                for page in sorted(page_counts)
            ],
            "source_domain": source_domain,
            "source_url": (
                f"{source_domain.rstrip('/')}/recommend"
                if source_domain
                else RECOMMENDATIONS_SOURCE_URL
            ),
            "scraped_at": max(scraped_times) if scraped_times else None,
        },
    }


def load_recommendations(
    data_path: Path | str = DEFAULT_RECOMMENDATIONS_PATH,
) -> dict[str, Any]:
    """Read the latest daily-recommendation Scrapy export."""
    raw = json.loads(Path(data_path).read_text(encoding="utf-8"))
    return build_recommendations_payload(raw)


def _catalog_page(item: dict[str, Any]) -> int:
    try:
        return int(item.get("catalog_page"))
    except (TypeError, ValueError):
        return 0


def _catalog_rank(item: dict[str, Any]) -> int:
    try:
        return int(item.get("catalog_rank"))
    except (TypeError, ValueError):
        return 0


def build_catalog_archive_payload(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Add archive metadata and restore source page order for full-catalog rows."""
    if not isinstance(items, list):
        raise ValueError("catalog_anime.json must contain a JSON array")
    if not all(isinstance(item, dict) for item in items):
        raise ValueError("every catalog record must be a JSON object")

    ordered_items = sorted(
        items, key=lambda item: (_catalog_page(item), _catalog_rank(item))
    )
    page_numbers = {
        page for page in (_catalog_page(item) for item in items) if page > 0
    }
    years = sorted(
        {
            str(item.get("first_aired"))[:4]
            for item in items
            if re.match(r"^\d{4}", str(item.get("first_aired") or ""))
        },
        reverse=True,
    )
    source_domain = next(
        (
            item["source_domain"]
            for item in items
            if isinstance(item.get("source_domain"), str) and item["source_domain"]
        ),
        "",
    )
    scraped_times = [
        item["scraped_at"]
        for item in items
        if isinstance(item.get("scraped_at"), str) and item["scraped_at"]
    ]

    return {
        "items": ordered_items,
        "meta": {
            "count": len(ordered_items),
            "page_count": max(page_numbers) if page_numbers else 0,
            "years": years,
            "source_domain": source_domain,
            "source_url": (
                f"{source_domain.rstrip('/')}/catalog/all-all-all-all-all-time-1"
                if source_domain
                else CATALOG_SOURCE_URL
            ),
            "scraped_at": max(scraped_times) if scraped_times else None,
        },
    }


def load_catalog_archive(
    data_path: Path | str = DEFAULT_CATALOG_PATH,
) -> dict[str, Any]:
    """Read the full-catalog Scrapy export."""
    raw = json.loads(Path(data_path).read_text(encoding="utf-8"))
    return build_catalog_archive_payload(raw)


def make_handler(
    *,
    dist_dir: Path = DEFAULT_FRONTEND_DIST,
    data_path: Path = DEFAULT_DATA_PATH,
    csv_path: Path = DEFAULT_CSV_PATH,
    recommendations_path: Path = DEFAULT_RECOMMENDATIONS_PATH,
    recommendations_csv_path: Path = DEFAULT_RECOMMENDATIONS_CSV_PATH,
    catalog_path: Path = DEFAULT_CATALOG_PATH,
    catalog_csv_path: Path = DEFAULT_CATALOG_CSV_PATH,
    manager: LibraryManager | None = None,
    stream_proxy: StreamProxy | None = None,
    stream_cache: StreamCache | None = None,
    snapshot_scheduler: SnapshotScheduler | None = None,
    log_requests: bool = True,
):
    """Create a request handler bound to the supplied paths (handy in tests)."""
    dist_dir = Path(dist_dir).resolve()
    data_path = Path(data_path)
    csv_path = Path(csv_path)
    recommendations_path = Path(recommendations_path)
    recommendations_csv_path = Path(recommendations_csv_path)
    catalog_path = Path(catalog_path)
    catalog_csv_path = Path(catalog_csv_path)
    if stream_proxy is None:
        config = getattr(manager, "config", None)
        stream_proxy = StreamProxy(
            user_agent=getattr(
                config, "user_agent", "animeWatcher/1.1 (Scrapy + React anime tracker)"
            ),
            timeout=getattr(config, "request_timeout_seconds", 30.0),
        )
    if stream_cache is None:
        cache_dir = getattr(getattr(manager, "config", None), "cache_dir", None)
        if cache_dir is not None:
            stream_cache = StreamCache(cache_dir, stream_proxy)

    # Scrapy truncates and rewrites its feed files while crawling.  Keep the
    # last successfully parsed snapshot in memory and serve it if a request
    # lands mid-write, so the hourly refresh never turns the API into a 503.
    payload_cache: dict[str, dict[str, Any]] = {}

    def load_with_cache(key: str, loader, path: Path):
        try:
            payload = loader(path)
        except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
            cached = payload_cache.get(key)
            if cached is not None:
                return cached
            raise
        payload_cache[key] = payload
        return payload

    class CatalogHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(dist_dir), **kwargs)

        def end_headers(self) -> None:
            route = urlsplit(self.path).path
            if route.startswith("/api/") or route in {"/", "/index.html"}:
                self.send_header("Cache-Control", "no-store")
            elif route.startswith("/assets/"):
                self.send_header(
                    "Cache-Control", "public, max-age=31536000, immutable"
                )
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            super().end_headers()

        def _send_bytes(
            self,
            body: bytes,
            *,
            content_type: str,
            status: int = HTTPStatus.OK,
            headers: dict[str, str] | None = None,
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _send_json(
            self,
            payload: Any,
            status: int = HTTPStatus.OK,
            headers: dict[str, str] | None = None,
        ) -> None:
            body = json.dumps(
                payload, ensure_ascii=False, separators=(",", ":")
            ).encode("utf-8")
            self._send_bytes(
                body,
                content_type="application/json; charset=utf-8",
                status=status,
                headers=headers,
            )

        def _send_text(
            self,
            text: str,
            status: int = HTTPStatus.OK,
            content_type: str = "text/plain; charset=utf-8",
        ) -> None:
            self._send_bytes(
                text.encode("utf-8"), content_type=content_type, status=status
            )

        @staticmethod
        def _parse_byte_range(
            header_value: str, file_size: int
        ) -> tuple[int, int] | None:
            """Parse one RFC 9110 bytes range into inclusive offsets."""
            unit, separator, raw_spec = header_value.strip().partition("=")
            if separator != "=" or unit.strip().lower() != "bytes":
                return None
            spec = raw_spec.strip()
            if not spec or "," in spec:
                return None
            start_text, dash, end_text = spec.partition("-")
            if not dash:
                return None
            start_text = start_text.strip()
            end_text = end_text.strip()
            try:
                if not start_text:
                    if not end_text:
                        return None
                    suffix_length = int(end_text)
                    if suffix_length <= 0 or file_size <= 0:
                        return None
                    start = max(0, file_size - suffix_length)
                    end = file_size - 1
                else:
                    start = int(start_text)
                    if start < 0 or start >= file_size:
                        return None
                    if end_text:
                        end = int(end_text)
                        if end < start:
                            return None
                        end = min(end, file_size - 1)
                    else:
                        end = file_size - 1
            except ValueError:
                return None
            return start, end

        def _send_download_file(
            self, path: Path, *, content_type: str | None = None
        ) -> None:
            """Stream a local episode with byte-range support for video seeking."""
            try:
                file_size = path.stat().st_size
            except OSError:
                self._send_json(
                    {"error": "The downloaded file is no longer available"},
                    HTTPStatus.NOT_FOUND,
                )
                return
            if file_size <= 0:
                self._send_json(
                    {"error": "The downloaded file is empty"},
                    HTTPStatus.NOT_FOUND,
                )
                return

            range_header = self.headers.get("Range")
            byte_range: tuple[int, int] | None = None
            if range_header:
                byte_range = self._parse_byte_range(range_header, file_size)
                if byte_range is None:
                    self._send_json(
                        {"error": "Requested range not satisfiable"},
                        HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
                        headers={
                            "Accept-Ranges": "bytes",
                            "Content-Range": f"bytes */{file_size}",
                        },
                    )
                    return

            start, end = byte_range or (0, file_size - 1)
            length = end - start + 1
            status = (
                HTTPStatus.PARTIAL_CONTENT if byte_range else HTTPStatus.OK
            )
            content_type = (
                content_type
                or mimetypes.guess_type(path.name)[0]
                or "video/mp4"
            )
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            if byte_range:
                self.send_header(
                    "Content-Range", f"bytes {start}-{end}/{file_size}"
                )
            self.send_header(
                "Content-Disposition",
                f"inline; filename*=UTF-8''{quote(path.name, safe='')}",
            )
            self.end_headers()
            if self.command == "HEAD":
                return

            try:
                with path.open("rb") as handle:
                    handle.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = handle.read(min(64 * 1024, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError, RequestException):
                pass

        def _downloads_payload(self, manager: LibraryManager) -> dict[str, Any]:
            payload = manager.downloaded_library()
            for anime in payload["animes"]:
                for episode in anime["episodes"]:
                    episode["stream_url"] = (
                        "/api/downloads/"
                        f"{quote(episode['job_id'], safe='')}/stream"
                    )
            return payload

        def _relay_proxy_response(
            self, proxy_response, referer: str
        ) -> None:
            if stream_proxy.is_playlist(proxy_response, proxy_response.url or ""):
                playlist = stream_proxy.read_playlist(
                    proxy_response,
                    base_url=proxy_response.url,
                    referer=referer,
                )
                self._send_bytes(
                    playlist.encode("utf-8"),
                    content_type="application/vnd.apple.mpegurl; charset=utf-8",
                )
                return

            self.send_response(proxy_response.status_code)
            self.send_header(
                "Content-Type",
                stream_proxy.content_type(
                    proxy_response, proxy_response.url or ""
                ),
            )
            for header_name in ("Content-Length", "Content-Range"):
                header_value = proxy_response.headers.get(header_name)
                if header_value:
                    self.send_header(header_name, header_value)
            self.send_header(
                "Accept-Ranges",
                proxy_response.headers.get("Accept-Ranges", "bytes"),
            )
            self.end_headers()
            if self.command == "HEAD":
                return
            try:
                for chunk in proxy_response.iter_content(chunk_size=64 * 1024):
                    if chunk:
                        self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def _send_proxy_playlist(
            self, playlist, referer: str, session_id: str
        ) -> None:
            rewritten = stream_proxy.rewrite_playlist(
                playlist.text,
                base_url=playlist.base_url,
                referer=referer,
                session_id=session_id,
            )
            self._send_bytes(
                rewritten.encode("utf-8"),
                content_type="application/vnd.apple.mpegurl; charset=utf-8",
            )

        def _stream_progressive_cache(
            self, state: ProgressiveDownload, range_header: str | None
        ) -> None:
            try:
                info = state.wait_for_headers(
                    timeout=stream_proxy.timeout + 5.0
                )
            except StreamCacheError as exc:
                self._send_json(
                    {"error": str(exc)}, HTTPStatus.BAD_GATEWAY
                )
                return
            total_size = info["total_size"]
            content_type = str(
                info["content_type"] or "application/octet-stream"
            )
            byte_range: tuple[int, int] | None = None
            if (
                range_header
                and isinstance(total_size, int)
                and total_size > 0
            ):
                byte_range = self._parse_byte_range(range_header, total_size)
                if byte_range is None:
                    self._send_json(
                        {"error": "Requested range not satisfiable"},
                        HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
                        headers={
                            "Accept-Ranges": "bytes",
                            "Content-Range": f"bytes */{total_size}",
                        },
                    )
                    return

            if isinstance(total_size, int) and total_size > 0:
                start, end = byte_range or (0, total_size - 1)
                length: int | None = end - start + 1
                status = (
                    HTTPStatus.PARTIAL_CONTENT
                    if byte_range
                    else HTTPStatus.OK
                )
            else:
                start, end, length = 0, None, None
                status = HTTPStatus.OK

            self.send_response(status)
            self.send_header("Content-Type", content_type)
            if length is not None:
                self.send_header("Content-Length", str(length))
            if byte_range and isinstance(total_size, int):
                self.send_header(
                    "Content-Range",
                    f"bytes {start}-{end}/{total_size}",
                )
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            if self.command == "HEAD":
                return
            try:
                for chunk in state.iter_range(
                    start, end, timeout=stream_proxy.timeout
                ):
                    self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                # The background cache worker keeps downloading the full file.
                pass

        def _method_not_allowed(self) -> None:
            self._send_json(
                {"error": "Method not allowed"}, HTTPStatus.METHOD_NOT_ALLOWED
            )

        def _read_json_body(self) -> dict[str, Any]:
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError as exc:
                raise ValueError("Invalid Content-Length header") from exc
            if length <= 0:
                raise ValueError("A JSON request body is required")
            if length > 1_000_000:
                raise ValueError("Request body is too large")
            try:
                raw = self.rfile.read(length).decode("utf-8")
                payload = json.loads(raw)
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ValueError(f"Request body is not valid JSON: {exc}") from exc
            if not isinstance(payload, dict):
                raise ValueError("Request body must be a JSON object")
            return payload

        def _handle_library_api(self, route: str, method: str) -> bool:
            release_cache_match = re.fullmatch(
                r"/api/stream/cache/([^/]+)(/release)?", route
            )
            if release_cache_match:
                if release_cache_match.group(2):
                    if method != "POST":
                        self._method_not_allowed()
                        return True
                elif method != "DELETE":
                    self._method_not_allowed()
                    return True
                session_id = unquote(release_cache_match.group(1))
                released = (
                    stream_cache.release_session(session_id)
                    if stream_cache is not None
                    else False
                )
                self._send_json({"released": bool(released)})
                return True

            if route == "/api/search":
                if method != "GET":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                query = parse_qs(urlsplit(self.path).query).get("q", [""])[0]
                try:
                    payload = manager.search_anime(query)
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                except SearchError as exc:
                    self._send_json(
                        {"error": f"Search failed: {exc}"},
                        HTTPStatus.BAD_GATEWAY,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Search failed: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(payload)
                return True

            detail_match = re.fullmatch(r"/api/anime/(\d+)", route)
            if detail_match:
                if method != "GET":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                anime_id = detail_match.group(1)
                try:
                    payload = manager.get_anime_detail(anime_id)
                except AnimeNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except SourceError as exc:
                    self._send_json(
                        {"error": f"Could not load anime details: {exc}"},
                        HTTPStatus.BAD_GATEWAY,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not load anime details: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(payload)
                return True

            watch_match = re.fullmatch(
                r"/api/anime/(\d+)/sources/(\d+)/episodes/(\d+)/watch", route
            )
            if watch_match:
                if method != "GET":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                anime_id, source_id, episode = (
                    watch_match.group(1),
                    int(watch_match.group(2)),
                    int(watch_match.group(3)),
                )
                try:
                    payload = manager.resolve_watch(
                        anime_id, source_id, episode
                    )
                except (AnimeNotFoundError, EpisodeNotFoundError) as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except SourceError as exc:
                    self._send_json(
                        {"error": f"Could not prepare this episode: {exc}"},
                        HTTPStatus.BAD_GATEWAY,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not prepare this episode: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(payload)
                return True

            stream_match = re.fullmatch(
                r"/api/anime/(\d+)/sources/(\d+)/episodes/(\d+)/stream", route
            )
            if stream_match:
                if method != "GET":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                anime_id, source_id, episode = (
                    stream_match.group(1),
                    int(stream_match.group(2)),
                    int(stream_match.group(3)),
                )
                try:
                    payload = manager.resolve_stream(
                        anime_id, source_id, episode
                    )
                except (AnimeNotFoundError, EpisodeNotFoundError) as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except SourceError as exc:
                    self._send_json(
                        {"error": f"Could not resolve this video source: {exc}"},
                        HTTPStatus.BAD_GATEWAY,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not resolve this video source: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    if payload.get("direct_url"):
                        session_id = ""
                        try:
                            if stream_cache is not None:
                                session_id = stream_cache.create_session()
                            payload["playback_url"] = stream_proxy.build_url(
                                payload["direct_url"],
                                payload.get("referer") or "",
                                session_id=session_id,
                            )
                            if session_id:
                                payload["session_id"] = session_id
                        except (StreamProxyError, StreamCacheError) as exc:
                            if session_id and stream_cache is not None:
                                stream_cache.release_session(session_id)
                            self._send_json(
                                {"error": str(exc)}, HTTPStatus.BAD_GATEWAY
                            )
                            return True
                    self._send_json(payload)
                return True

            if route == "/api/library":
                if method != "GET":
                    self._method_not_allowed()
                elif manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                else:
                    self._send_json(manager.snapshot())
                return True

            if route == "/api/stars":
                if method != "POST":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                try:
                    body = self._read_json_body()
                    anime_id = str(body.get("anime_id", "")).strip()
                    if not _ID_RE.fullmatch(anime_id):
                        raise ValueError("'anime_id' must be a numeric anime ID")
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                    return True
                try:
                    result = manager.star_anime(anime_id)
                except AnimeNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except SourceError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_GATEWAY)
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not star this anime: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(
                        {"library": manager.snapshot(), **result},
                        HTTPStatus.CREATED
                        if result["created"]
                        else HTTPStatus.OK,
                    )
                return True

            if route.startswith("/api/stars/"):
                if method != "DELETE":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                anime_id = unquote(route.removeprefix("/api/stars/")).strip("/")
                if not _ID_RE.fullmatch(anime_id):
                    self._send_json(
                        {"error": "Invalid anime ID"}, HTTPStatus.BAD_REQUEST
                    )
                    return True
                if not manager.unstar_anime(anime_id):
                    self._send_json(
                        {"error": f"Anime {anime_id} is not starred"},
                        HTTPStatus.NOT_FOUND,
                    )
                else:
                    self._send_json(
                        {"removed": True, "library": manager.snapshot()}
                    )
                return True

            if route == "/api/monitor/check":
                if method != "POST":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                try:
                    result = manager.run_monitor_once()
                except Exception as exc:
                    self._send_json(
                        {"error": f"Update check failed: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(
                        {"result": result, "library": manager.snapshot()}
                    )
                return True

            if route == "/api/downloads":
                if method == "GET":
                    if manager is None:
                        self._send_json(
                            {"error": "The library service is not configured"},
                            HTTPStatus.SERVICE_UNAVAILABLE,
                        )
                    else:
                        self._send_json(self._downloads_payload(manager))
                    return True
                if method != "POST":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                try:
                    body = self._read_json_body()
                    anime_id = str(body.get("anime_id", "")).strip()
                    if not _ID_RE.fullmatch(anime_id):
                        raise ValueError("'anime_id' must be a numeric anime ID")
                    raw_episodes = body.get("episodes")
                    if (
                        not isinstance(raw_episodes, list)
                        or not raw_episodes
                        or len(raw_episodes) > 2000
                    ):
                        raise ValueError(
                            "'episodes' must be a non-empty list of up to 2000 episode numbers"
                        )
                    episodes: list[int] = []
                    for episode in raw_episodes:
                        if (
                            isinstance(episode, bool)
                            or not isinstance(episode, int)
                            or episode <= 0
                        ):
                            raise ValueError(
                                "'episodes' must contain positive integers"
                            )
                        episodes.append(episode)

                    source_id = body.get("source_id")
                    if source_id is not None and (
                        isinstance(source_id, bool)
                        or not isinstance(source_id, int)
                        or source_id <= 0
                    ):
                        raise ValueError(
                            "'source_id' must be a positive integer or null"
                        )
                    raw_labels = body.get("labels", {})
                    if not isinstance(raw_labels, dict):
                        raise ValueError("'labels' must be an object")
                    labels: dict[str, str] = {}
                    for key, value in raw_labels.items():
                        if not _ID_RE.fullmatch(str(key)):
                            raise ValueError("'labels' keys must be episode numbers")
                        if value is not None:
                            labels[str(key)] = str(value)[:80]
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                    return True
                try:
                    result = manager.queue_downloads(
                        anime_id,
                        episodes,
                        source_id=source_id,
                        labels=labels,
                    )
                except AnimeNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except SourceError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_GATEWAY)
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not queue downloads: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(
                        {
                            "queued": result["queued"],
                            "existing": result["existing"],
                            "library": manager.snapshot(),
                        },
                        HTTPStatus.CREATED
                        if result["queued"]
                        else HTTPStatus.OK,
                    )
                return True

            delete_episode_match = re.fullmatch(
                r"/api/downloads/episodes/([^/]+)", route
            )
            if delete_episode_match:
                if method != "DELETE":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                job_id = unquote(delete_episode_match.group(1))
                try:
                    deleted = manager.delete_downloaded_episode(job_id)
                except DownloadNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except InvalidDownloadStateError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.CONFLICT)
                except LibraryError as exc:
                    self._send_json(
                        {"error": str(exc)},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not delete the downloaded episode: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(
                        {
                            "deleted": deleted,
                            "downloaded": self._downloads_payload(manager),
                            "library": manager.snapshot(),
                        }
                    )
                return True

            delete_anime_match = re.fullmatch(
                r"/api/downloads/animes/(\d+)", route
            )
            if delete_anime_match:
                if method != "DELETE":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                anime_id = delete_anime_match.group(1)
                try:
                    deleted = manager.delete_downloaded_anime(anime_id)
                except DownloadNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except InvalidDownloadStateError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.CONFLICT)
                except LibraryError as exc:
                    self._send_json(
                        {"error": str(exc)},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                except Exception as exc:
                    self._send_json(
                        {"error": f"Could not delete downloads: {exc}"},
                        HTTPStatus.INTERNAL_SERVER_ERROR,
                    )
                else:
                    self._send_json(
                        {
                            "deleted": deleted,
                            "downloaded": self._downloads_payload(manager),
                            "library": manager.snapshot(),
                        }
                    )
                return True

            download_stream_match = re.fullmatch(
                r"/api/downloads/([^/]+)/stream", route
            )
            if download_stream_match:
                if method != "GET":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                job_id = unquote(download_stream_match.group(1))
                try:
                    path = manager.get_download_file(job_id)
                except DownloadNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                else:
                    self._send_download_file(path)
                return True

            retry_match = re.fullmatch(r"/api/downloads/([^/]+)/retry", route)
            if retry_match:
                if method != "POST":
                    self._method_not_allowed()
                    return True
                if manager is None:
                    self._send_json(
                        {"error": "The library service is not configured"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                    return True
                job_id = unquote(retry_match.group(1))
                try:
                    job = manager.retry_download(job_id)
                except DownloadNotFoundError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.NOT_FOUND)
                except InvalidDownloadStateError as exc:
                    self._send_json({"error": str(exc)}, HTTPStatus.CONFLICT)
                else:
                    self._send_json({"job": job, "library": manager.snapshot()})
                return True

            return False

        def _handle_api(self, route: str) -> bool:
            if route == "/api/stream/proxy":
                query = parse_qs(urlsplit(self.path).query)
                upstream_url = query.get("url", [""])[0]
                referer = query.get("ref", [""])[0]
                session_id = query.get("sid", [""])[0]
                signature = query.get("sig", [""])[0]
                if not stream_proxy.verify(
                    upstream_url, referer, signature, session_id
                ):
                    self._send_json(
                        {"error": "Invalid or expired stream signature"},
                        HTTPStatus.FORBIDDEN,
                    )
                    return True
                try:
                    if stream_cache is None:
                        proxy_response = stream_proxy.open(
                            upstream_url,
                            referer,
                            range_header=self.headers.get("Range"),
                            method=(
                                "HEAD" if self.command == "HEAD" else "GET"
                            ),
                        )
                        try:
                            self._relay_proxy_response(proxy_response, referer)
                        finally:
                            proxy_response.close()
                    elif stream_proxy.is_playlist_url(
                        upstream_url
                    ) or stream_cache.is_cached_playlist(
                        upstream_url, session_id
                    ):
                        playlist = stream_cache.get_playlist(
                            upstream_url, referer, session_id
                        )
                        self._send_proxy_playlist(
                            playlist, referer, session_id
                        )
                    else:
                        cached = stream_cache.get_binary(
                            upstream_url, referer, session_id
                        )
                        if isinstance(cached, CachedBinary):
                            self._send_download_file(
                                cached.path,
                                content_type=cached.content_type,
                            )
                        else:
                            self._stream_progressive_cache(
                                cached,
                                self.headers.get("Range"),
                            )
                except (StreamProxyError, StreamCacheError, OSError) as exc:
                    self._send_json(
                        {"error": str(exc)}, HTTPStatus.BAD_GATEWAY
                    )
                return True

            if route == "/api/anime":
                try:
                    payload = load_with_cache("weekly", load_catalog, data_path)
                except FileNotFoundError:
                    self._send_json(
                        {
                            "error": "No scrape export was found. Run `scrapy crawl weekly_updates` first."
                        },
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
                    self._send_json(
                        {"error": f"The scrape export could not be read: {exc}"},
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                else:
                    self._send_json(payload)
                return True

            if route == "/api/recommendations":
                try:
                    payload = load_with_cache(
                        "recommendations",
                        load_recommendations,
                        recommendations_path,
                    )
                except FileNotFoundError:
                    self._send_json(
                        {
                            "error": "No recommendation export was found. Run `scrapy crawl recommendations` first."
                        },
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
                    self._send_json(
                        {
                            "error": f"The recommendation export could not be read: {exc}"
                        },
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                else:
                    self._send_json(payload)
                return True

            if route == "/api/catalog":
                try:
                    payload = load_with_cache(
                        "catalog", load_catalog_archive, catalog_path
                    )
                except FileNotFoundError:
                    self._send_json(
                        {
                            "error": "No catalog export was found. Run `scrapy crawl catalog` first."
                        },
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                except (json.JSONDecodeError, UnicodeDecodeError, ValueError) as exc:
                    self._send_json(
                        {
                            "error": f"The catalog export could not be read: {exc}"
                        },
                        HTTPStatus.SERVICE_UNAVAILABLE,
                    )
                else:
                    self._send_json(payload)
                return True

            if route == "/api/health":
                ready = data_path.is_file()
                self._send_json(
                    {
                        "status": "ok" if ready else "missing_data",
                        "data_available": ready,
                        "recommendations_available": recommendations_path.is_file(),
                        "catalog_available": catalog_path.is_file(),
                        "snapshot_refresh": (
                            snapshot_scheduler.status()
                            if snapshot_scheduler is not None
                            else None
                        ),
                    },
                    HTTPStatus.OK if ready else HTTPStatus.SERVICE_UNAVAILABLE,
                )
                return True

            if route in {"/api/export.csv", "/api/anime.csv"}:
                try:
                    body = csv_path.read_bytes()
                except FileNotFoundError:
                    self._send_json(
                        {"error": "No CSV export was found."},
                        HTTPStatus.NOT_FOUND,
                    )
                else:
                    self._send_bytes(
                        body,
                        content_type="text/csv; charset=utf-8",
                        headers={
                            "Content-Disposition": 'attachment; filename="weekly_anime.csv"'
                        },
                    )
                return True

            if route in {
                "/api/recommendations/export.csv",
                "/api/recommendations.csv",
            }:
                try:
                    body = recommendations_csv_path.read_bytes()
                except FileNotFoundError:
                    self._send_json(
                        {"error": "No recommendation CSV export was found."},
                        HTTPStatus.NOT_FOUND,
                    )
                else:
                    self._send_bytes(
                        body,
                        content_type="text/csv; charset=utf-8",
                        headers={
                            "Content-Disposition": 'attachment; filename="recommend_anime.csv"'
                        },
                    )
                return True

            if route in {"/api/catalog/export.csv", "/api/catalog.csv"}:
                try:
                    body = catalog_csv_path.read_bytes()
                except FileNotFoundError:
                    self._send_json(
                        {"error": "No catalog CSV export was found."},
                        HTTPStatus.NOT_FOUND,
                    )
                else:
                    self._send_bytes(
                        body,
                        content_type="text/csv; charset=utf-8",
                        headers={
                            "Content-Disposition": 'attachment; filename="catalog_anime.csv"'
                        },
                    )
                return True

            if route.startswith("/api/"):
                self._send_json({"error": "API route not found"}, HTTPStatus.NOT_FOUND)
                return True

            return False

        def _is_static_file(self, route: str) -> bool:
            relative = unquote(route).lstrip("/")
            try:
                candidate = (dist_dir / relative).resolve()
                candidate.relative_to(dist_dir)
            except (OSError, ValueError):
                return False
            return candidate.is_file()

        def _serve_static(self, *, head: bool = False) -> None:
            if not (dist_dir / "index.html").is_file():
                self._send_text(
                    "The frontend has not been built yet. Run: npm --prefix frontend run build",
                    HTTPStatus.SERVICE_UNAVAILABLE,
                )
                return

            route = urlsplit(self.path).path
            if route != "/" and not self._is_static_file(route):
                asset_like = route.startswith("/assets/") or bool(
                    Path(route).suffix
                )
                if asset_like:
                    self.send_error(HTTPStatus.NOT_FOUND, "File not found")
                    return
                # Allow harmless client-side routes to boot the single-page app.
                self.path = "/index.html"
            if head:
                super().do_HEAD()
            else:
                super().do_GET()

        def do_GET(self) -> None:  # noqa: N802 (stdlib naming convention)
            route = urlsplit(self.path).path
            if self._handle_library_api(route, "GET"):
                return
            if self._handle_api(route):
                return
            self._serve_static()

        def do_HEAD(self) -> None:  # noqa: N802 (stdlib naming convention)
            route = urlsplit(self.path).path
            if self._handle_library_api(route, "GET"):
                return
            if self._handle_api(route):
                return
            self._serve_static(head=True)

        def do_POST(self) -> None:  # noqa: N802 (stdlib naming convention)
            route = urlsplit(self.path).path
            if self._handle_library_api(route, "POST"):
                return
            if route.startswith("/api/"):
                self._send_json(
                    {"error": "API route not found"}, HTTPStatus.NOT_FOUND
                )
            else:
                self._method_not_allowed()

        def do_DELETE(self) -> None:  # noqa: N802 (stdlib naming convention)
            route = urlsplit(self.path).path
            if self._handle_library_api(route, "DELETE"):
                return
            if route.startswith("/api/"):
                self._send_json(
                    {"error": "API route not found"}, HTTPStatus.NOT_FOUND
                )
            else:
                self._method_not_allowed()

        def log_message(self, msg_format: str, *args) -> None:
            # Keep the default access-log shape and avoid noisy reverse-DNS work.
            if log_requests:
                print(f"{self.address_string()} - {msg_format % args}", flush=True)

    return CatalogHandler


class CatalogServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    library_manager: LibraryManager | None = None
    stream_proxy: StreamProxy | None = None
    stream_cache: StreamCache | None = None
    snapshot_scheduler: SnapshotScheduler | None = None

    def server_close(self) -> None:
        scheduler = self.snapshot_scheduler
        if scheduler is not None:
            scheduler.stop()
        manager = self.library_manager
        if manager is not None:
            manager.shutdown()
        super().server_close()


def create_server(
    host: str = "127.0.0.1",
    port: int = 8000,
    *,
    dist_dir: Path = DEFAULT_FRONTEND_DIST,
    data_path: Path = DEFAULT_DATA_PATH,
    csv_path: Path = DEFAULT_CSV_PATH,
    recommendations_path: Path = DEFAULT_RECOMMENDATIONS_PATH,
    recommendations_csv_path: Path = DEFAULT_RECOMMENDATIONS_CSV_PATH,
    catalog_path: Path = DEFAULT_CATALOG_PATH,
    catalog_csv_path: Path = DEFAULT_CATALOG_CSV_PATH,
    config_path: Path | str = DEFAULT_CONFIG_PATH,
    manager: LibraryManager | None = None,
    start_background: bool = True,
    snapshot_scheduler: SnapshotScheduler | None = None,
    start_snapshot_scheduler: bool | None = None,
    log_requests: bool = True,
) -> CatalogServer:
    if manager is None:
        config = load_config(config_path)
        manager = LibraryManager(
            config,
            catalog_loader=lambda: load_catalog(data_path),
            start_background=start_background,
        )
    config = manager.config
    stream_proxy = StreamProxy(
        user_agent=config.user_agent,
        timeout=config.request_timeout_seconds,
    )
    stream_cache = StreamCache(config.cache_dir, stream_proxy)
    if start_snapshot_scheduler is None:
        start_snapshot_scheduler = start_background
    if snapshot_scheduler is None and start_snapshot_scheduler:
        snapshot_scheduler = SnapshotScheduler(
            log_path=Path(data_path).parent / "snapshot_refresh.log"
        )
    if snapshot_scheduler is not None and start_snapshot_scheduler:
        snapshot_scheduler.start()
    handler = make_handler(
        dist_dir=dist_dir,
        data_path=data_path,
        csv_path=csv_path,
        recommendations_path=recommendations_path,
        recommendations_csv_path=recommendations_csv_path,
        catalog_path=catalog_path,
        catalog_csv_path=catalog_csv_path,
        manager=manager,
        stream_proxy=stream_proxy,
        stream_cache=stream_cache,
        snapshot_scheduler=snapshot_scheduler,
        log_requests=log_requests,
    )
    server = CatalogServer((host, port), handler)
    server.library_manager = manager
    server.stream_proxy = stream_proxy
    server.stream_cache = stream_cache
    server.snapshot_scheduler = snapshot_scheduler
    return server


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Serve the animeWatcher API and built React frontend."
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--dist", type=Path, default=DEFAULT_FRONTEND_DIST)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA_PATH)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV_PATH)
    parser.add_argument(
        "--recommendations-data",
        type=Path,
        default=DEFAULT_RECOMMENDATIONS_PATH,
    )
    parser.add_argument(
        "--recommendations-csv",
        type=Path,
        default=DEFAULT_RECOMMENDATIONS_CSV_PATH,
    )
    parser.add_argument(
        "--catalog-data",
        type=Path,
        default=DEFAULT_CATALOG_PATH,
    )
    parser.add_argument(
        "--catalog-csv",
        type=Path,
        default=DEFAULT_CATALOG_CSV_PATH,
    )
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG_PATH)
    parser.add_argument(
        "--no-hourly-snapshots",
        action="store_true",
        help="Disable automatic Scrapy snapshot refreshes at the top of each hour.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    try:
        config = load_config(args.config)
    except ConfigError as exc:
        raise SystemExit(f"Configuration error: {exc}") from exc

    manager = LibraryManager(
        config,
        catalog_loader=lambda: load_catalog(args.data),
        start_background=True,
    )
    server = create_server(
        args.host,
        args.port,
        dist_dir=args.dist,
        data_path=args.data,
        csv_path=args.csv,
        recommendations_path=args.recommendations_data,
        recommendations_csv_path=args.recommendations_csv,
        catalog_path=args.catalog_data,
        catalog_csv_path=args.catalog_csv,
        manager=manager,
        start_snapshot_scheduler=not args.no_hourly_snapshots,
    )
    print(
        f"animeWatcher is running at http://{args.host}:{server.server_port}/ "
        "(Ctrl+C to stop)",
        flush=True,
    )
    print(
        f"Download folder: {config.download_dir} · "
        f"checking starred anime every {config.check_interval_minutes:g} min",
        flush=True,
    )
    print(
        "Hourly snapshots: enabled (weekly_updates, recommendations, catalog at HH:00)"
        if not args.no_hourly_snapshots
        else "Hourly snapshots: disabled",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping animeWatcher.", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
