"""Search the site's complete catalog through its mobile JSON API."""

from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Callable
from urllib.parse import urlsplit

import requests

from backend.anime_source import DEFAULT_USER_AGENT, clean_text

SEARCH_API_BASE = "https://api.agedm.io/v2"
_MAX_PAGES = 200
_DEFAULT_WORKERS = 4
_MAX_ATTEMPTS = 5
_MIN_REQUEST_INTERVAL_SECONDS = 0.08
_RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504, 522, 524}
_THROTTLE_LOCK = threading.Lock()
_LAST_REQUEST_AT = 0.0

_METADATA_FIELDS = (
    ("动画种类", "type"),
    ("原版名称", "name_original"),
    ("其他名称", "name_other"),
    ("首播时间", "premiere"),
    ("播放状态", "status"),
    ("原作", "writer"),
    ("剧情类型", "tags"),
    ("制作公司", "company"),
)


class SearchError(Exception):
    """The site-wide search could not be completed."""


def site_origin_from_catalog(catalog: dict[str, Any]) -> str:
    """Return the currently valid source origin from the latest scrape."""
    for item in catalog.get("items", []):
        raw = str(item.get("source_domain") or item.get("detail_url") or "")
        try:
            parsed = urlsplit(raw)
        except ValueError:
            continue
        if parsed.scheme.lower() in {"http", "https"} and parsed.netloc:
            return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
    return ""


def _throttle_requests() -> None:
    """Spread out API requests slightly so ordinary queries are gentle."""
    global _LAST_REQUEST_AT
    with _THROTTLE_LOCK:
        now = time.monotonic()
        wait = _LAST_REQUEST_AT + _MIN_REQUEST_INTERVAL_SECONDS - now
        if wait > 0:
            time.sleep(wait)
        _LAST_REQUEST_AT = time.monotonic()


def _retry_delay(response: requests.Response | None, attempt: int) -> float:
    """Respect Retry-After (the API sends 60s on 429), else back off."""
    if response is not None:
        header = response.headers.get("Retry-After", "").strip()
        if header:
            try:
                return max(0.2, min(float(header) + 0.5, 75.0))
            except ValueError:
                pass
        if response.status_code == 429:
            return min(2.0 * (2**attempt), 30.0)
    return min(0.5 * (2**attempt), 8.0)


def _fetch_search_json(
    query: str,
    page: int,
    *,
    api_base: str,
    timeout: float,
    user_agent: str,
) -> dict[str, Any]:
    url = api_base.rstrip("/") + "/search"
    headers = {
        "User-Agent": user_agent,
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    last_error: Exception | None = None
    for attempt in range(_MAX_ATTEMPTS):
        _throttle_requests()
        try:
            response = requests.get(
                url,
                params={"query": query, "page": page},
                headers=headers,
                timeout=timeout,
            )
        except requests.RequestException as exc:
            last_error = exc
            if attempt < _MAX_ATTEMPTS - 1:
                time.sleep(_retry_delay(None, attempt))
                continue
            raise SearchError(f"Search request failed: {exc}") from exc

        if response.status_code == 200:
            try:
                payload = response.json()
            except ValueError as exc:
                last_error = exc
                if attempt < _MAX_ATTEMPTS - 1:
                    time.sleep(_retry_delay(response, attempt))
                    continue
                raise SearchError(
                    f"Search page {page} returned invalid JSON"
                ) from exc
            if not isinstance(payload, dict):
                raise SearchError(
                    f"Search page {page} returned an unexpected payload"
                )
            return payload

        if (
            response.status_code in _RETRYABLE_STATUS
            and attempt < _MAX_ATTEMPTS - 1
        ):
            time.sleep(_retry_delay(response, attempt))
            continue
        raise SearchError(
            f"Search page {page} returned HTTP {response.status_code}"
        )
    raise SearchError(f"Search request failed: {last_error}")


def parse_search_payload(
    payload: dict[str, Any], *, origin: str, page_hint: int = 1
) -> dict[str, Any]:
    """Normalize one page of the mobile search API into app search items."""
    code = payload.get("code")
    if code not in (200, "200"):
        message = clean_text(payload.get("message") or "")
        raise SearchError(
            message or f"Search API returned code {code!r}"
        )
    data = payload.get("data")
    if not isinstance(data, dict):
        raise SearchError("Search API response is missing its data")
    videos = data.get("videos") or []
    if not isinstance(videos, list):
        raise SearchError("Search API response has an invalid videos list")

    items: list[dict[str, Any]] = []
    for video in videos:
        if not isinstance(video, dict):
            continue
        raw_id = video.get("id")
        try:
            anime_id = str(int(raw_id))
        except (TypeError, ValueError):
            continue
        title = clean_text(video.get("name") or "")
        if not title:
            continue
        metadata: dict[str, str] = {}
        for label, key in _METADATA_FIELDS:
            value = clean_text(video.get(key) or "")
            if value:
                metadata[label] = value
        if not metadata.get("剧情类型"):
            tags = video.get("tagsArr")
            if isinstance(tags, list):
                joined = clean_text(" ".join(str(tag) for tag in tags if tag))
                if joined:
                    metadata["剧情类型"] = joined
        items.append(
            {
                "anime_id": anime_id,
                "title": title,
                "detail_url": f"{origin.rstrip('/')}/detail/{anime_id}",
                "cover_url": str(video.get("cover") or "").strip(),
                "episode": clean_text(video.get("uptodate") or ""),
                "metadata": metadata,
                "description": clean_text(video.get("intro") or ""),
            }
        )

    try:
        total = int(data.get("total", len(items)))
    except (TypeError, ValueError):
        total = len(items)
    total = max(0, total)
    try:
        total_pages = int(data.get("totalPage") or 1)
    except (TypeError, ValueError):
        total_pages = 1
    if total_pages < 1:
        total_pages = (
            max(1, math.ceil(total / len(items)))
            if items and total > len(items)
            else 1
        )
    return {
        "items": items,
        "total": total,
        "page": page_hint,
        "total_pages": total_pages,
    }


def search_all_anime(
    query: str,
    *,
    origin: str,
    timeout: float = 30,
    user_agent: str = DEFAULT_USER_AGENT,
    max_workers: int = _DEFAULT_WORKERS,
    max_pages: int = _MAX_PAGES,
    fetch_page: Callable[[str, int], dict[str, Any]] | None = None,
    api_base: str = SEARCH_API_BASE,
) -> dict[str, Any]:
    """Fetch every result page for ``query`` and return all unique matches.

    The source API returns 24 cards per page plus a total page count. The
    first page reveals the page count; remaining pages are fetched with
    bounded concurrency and merged back in the site's original relevance
    order. If the API asks us to wait for its rate limit, the Retry-After
    delay is honoured and the page is retried, so broad queries still return
    every match instead of failing partway through.
    """
    query = clean_text(query)
    if not query:
        raise ValueError("Search query must not be empty")

    if fetch_page is None:

        def fetch_page(search_query: str, page: int) -> dict[str, Any]:
            return _fetch_search_json(
                search_query,
                page,
                api_base=api_base,
                timeout=timeout,
                user_agent=user_agent,
            )

    try:
        first_payload = fetch_page(query, 1)
    except SearchError:
        raise
    except Exception as exc:
        raise SearchError(f"Could not load search page 1: {exc}") from exc
    first = parse_search_payload(first_payload, origin=origin, page_hint=1)
    total = first["total"]
    total_pages = first["total_pages"]

    pages: dict[int, dict[str, Any]] = {1: first}
    pages_to_fetch = list(range(2, min(total_pages, max_pages) + 1))
    if pages_to_fetch:
        workers = max(1, min(max_workers, len(pages_to_fetch)))
        with ThreadPoolExecutor(
            max_workers=workers,
            thread_name_prefix="anime-search",
        ) as executor:
            futures = {
                executor.submit(fetch_page, query, page): page
                for page in pages_to_fetch
            }
            try:
                for future in as_completed(futures):
                    page = futures[future]
                    try:
                        payload = future.result()
                        pages[page] = parse_search_payload(
                            payload, origin=origin, page_hint=page
                        )
                    except SearchError:
                        raise
                    except Exception as exc:
                        raise SearchError(
                            f"Could not load search page {page}: {exc}"
                        ) from exc
            except Exception:
                for future in futures:
                    future.cancel()
                raise

    unique_items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for page in sorted(pages):
        for item in pages[page]["items"]:
            anime_id = item["anime_id"]
            if anime_id in seen_ids:
                continue
            seen_ids.add(anime_id)
            unique_items.append(item)

    truncated = total_pages > max_pages or len(unique_items) < total
    return {
        "query": query,
        "total": total,
        "count": len(unique_items),
        "total_pages": total_pages,
        "pages_fetched": len(pages),
        "truncated": truncated,
        "items": unique_items,
    }
