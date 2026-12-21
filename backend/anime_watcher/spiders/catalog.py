"""Scrape every page of AGE's full anime catalog.

The source URL is the all-filters catalog listing
``/catalog/all-all-all-all-all-time-1``.  Page 1 exposes the total page count;
the spider requests every page, parses each rich ``.cata_video_item`` card
(including its metadata rows), and keeps the source page/rank so the backend
can restore the original source order even when requests complete out of
order.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Iterator
from datetime import datetime, timezone
from urllib.parse import urljoin

import scrapy
from scrapy.exceptions import CloseSpider
from scrapy.http import Response

from backend.anime_watcher.items import CatalogItem
from backend.anime_watcher.settings import PROJECT_ROOT
from backend.anime_watcher.spiders.weekly_updates import clean_text, origin_from_url

CATALOG_URL = "https://www.agedm.io/catalog/all-all-all-all-all-time-1"
CATALOG_FIELDS = [
    "title",
    "detail_url",
    "episode",
    "cover_url",
    "catalog_page",
    "catalog_rank",
    "anime_type",
    "original_title",
    "alternative_titles",
    "first_aired",
    "status",
    "original_creator",
    "genres",
    "studio",
    "description",
    "source_domain",
    "scraped_at",
]

_PAGE_SUFFIX_RE = re.compile(r"^(.*?)(\d+)$")
_PAGE_TEXT_RE = re.compile(r"当前\s*(\d+)\s*/\s*(\d+)\s*页")
_COVER_ATTRIBUTES = ("data-original", "data-src", "data-lazy-src", "src")
_DETAIL_FIELD_MAP = {
    "动画种类": "anime_type",
    "原版名称": "original_title",
    "其他名称": "alternative_titles",
    "首播时间": "first_aired",
    "播放状态": "status",
    "原作": "original_creator",
    "剧情类型": "genres",
    "制作公司": "studio",
    "简介": "description",
}


def catalog_page_number(url: str) -> int:
    match = _PAGE_SUFFIX_RE.search(url.split("?", 1)[0].rstrip("/"))
    return int(match.group(2)) if match else 1


def catalog_page_url(url: str, page_number: int) -> str:
    clean_url = url.split("?", 1)[0].split("#", 1)[0].rstrip("/")
    match = _PAGE_SUFFIX_RE.search(clean_url)
    if not match:
        return clean_url
    return f"{match.group(1)}{int(page_number)}"


def extract_total_pages(response: Response) -> int:
    """Read the total page count from the pagination summary or tail link."""
    for anchor in response.css(".pagination .page-link"):
        text = clean_text(anchor.xpath("string(.)").get())
        match = _PAGE_TEXT_RE.search(text)
        if match:
            return max(1, int(match.group(2)))
    for anchor in response.css(".pagination a.page-link[href]"):
        if clean_text(anchor.xpath("string(.)").get()) != "尾页":
            continue
        href = anchor.attrib.get("href", "").strip()
        if href and not href.startswith("javascript:"):
            return max(1, catalog_page_number(urljoin(response.url, href)))
    return 1


def parse_detail_infos(card) -> dict[str, str]:
    """Turn each ``label：value`` metadata row into a structured mapping."""
    details: dict[str, str] = {}
    for row in card.css(".video_detail_info"):
        spans = row.css("span")
        if spans:
            raw_label = clean_text(spans[0].xpath("string(.)").get())
        else:
            raw_label = ""
        label = raw_label.rstrip("：:").strip()
        if not label:
            continue
        full_text = clean_text(row.xpath("string(.)").get())
        if raw_label and full_text.startswith(raw_label):
            value = full_text[len(raw_label) :].strip()
        else:
            value = full_text
        field = _DETAIL_FIELD_MAP.get(label)
        if field:
            details[field] = clean_text(value)
    return details


def extract_card_cover(card, base_url: str) -> str | None:
    image = card.css(".video_cover img")
    if not image:
        return None
    for attribute in _COVER_ATTRIBUTES:
        value = image[0].attrib.get(attribute, "").strip()
        if value:
            return urljoin(base_url, value)
    return None


class CatalogSpider(scrapy.Spider):
    """Crawl all pages of the all-filters anime catalog."""

    name = "catalog"
    custom_settings = {
        # The source rate-limits sustained parallel crawls (HTTP 429), so
        # keep this archive crawl at one gentle request per domain.
        "CONCURRENT_REQUESTS": 1,
        "CONCURRENT_REQUESTS_PER_DOMAIN": 1,
        "DOWNLOAD_DELAY": 0.8,
        "DOWNLOAD_DELAY_JITTER": 0.2,
        "AUTOTHROTTLE_START_DELAY": 0.8,
        "AUTOTHROTTLE_TARGET_CONCURRENCY": 1.0,
        "RETRY_TIMES": 8,
        "FEEDS": {
            str(PROJECT_ROOT / "data" / "catalog_anime.json"): {
                "format": "json",
                "encoding": "utf-8",
                "indent": 2,
                "mode": "overwrite",
            },
            str(PROJECT_ROOT / "data" / "catalog_anime.csv"): {
                "format": "csv",
                "encoding": "utf-8",
                "mode": "overwrite",
            },
        },
        "FEED_EXPORT_FIELDS": CATALOG_FIELDS,
    }

    def __init__(self, start_url: str = CATALOG_URL, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.start_url = start_url
        self._seen_pages: set[int] = set()
        self._seen_details: set[str] = set()
        self._failed_pages: set[int] = set()
        self._yielded = 0
        self._pages_completed = 0

    def start_requests(self) -> Iterator[scrapy.Request]:
        yield scrapy.Request(
            self.start_url,
            callback=self.parse_catalog,
            errback=self.handle_request_error,
            dont_filter=True,
        )

    async def start(self) -> AsyncIterator[scrapy.Request]:
        for request in self.start_requests():
            yield request

    def parse_catalog(self, response: Response) -> Iterator:
        page_number = catalog_page_number(response.url)
        if page_number in self._seen_pages:
            return
        self._seen_pages.add(page_number)
        self._pages_completed += 1

        cards = response.css("#cata_video_wrapper .cata_video_item")
        if not cards:
            self.logger.warning("Catalog page %s contained no cards", response.url)

        scraped_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        source_domain = origin_from_url(response.url) or ""
        page_yielded = 0

        for rank, card in enumerate(cards, start=1):
            anchor = card.css(".card-title a[href]")
            if not anchor:
                self.logger.warning(
                    "Skipping a catalog card without a titled link on %s",
                    response.url,
                )
                continue
            title = clean_text(anchor.xpath("string(.)").get())
            href = anchor.attrib.get("href", "").strip()
            detail_url = urljoin(response.url, href)
            if not title or not origin_from_url(detail_url):
                self.logger.warning(
                    "Skipping a malformed catalog card on %s", response.url
                )
                continue
            if detail_url in self._seen_details:
                continue
            self._seen_details.add(detail_url)

            details = parse_detail_infos(card)
            yield CatalogItem(
                title=title,
                detail_url=detail_url,
                episode=clean_text(
                    card.css(".video_play_status").xpath("string(.)").get()
                ),
                cover_url=extract_card_cover(card, response.url),
                catalog_page=page_number,
                catalog_rank=rank,
                anime_type=details.get("anime_type", ""),
                original_title=details.get("original_title", ""),
                alternative_titles=details.get("alternative_titles", ""),
                first_aired=details.get("first_aired", ""),
                status=details.get("status", ""),
                original_creator=details.get("original_creator", ""),
                genres=details.get("genres", ""),
                studio=details.get("studio", ""),
                description=details.get("description", ""),
                source_domain=source_domain,
                scraped_at=scraped_at,
            )
            page_yielded += 1
            self._yielded += 1

        self.logger.info(
            "Scraped %d catalog cards from page %d (%s)",
            page_yielded,
            page_number,
            response.url,
        )

        if page_number == 1:
            total_pages = extract_total_pages(response)
            self.logger.info("Catalog lists %d pages", total_pages)
            if total_pages <= 1:
                return
            for number in range(2, total_pages + 1):
                yield scrapy.Request(
                    catalog_page_url(response.url, number),
                    callback=self.parse_catalog,
                    errback=self.handle_request_error,
                )

    def handle_request_error(self, failure):
        request = getattr(failure, "request", None)
        url = request.url if request is not None else "<unknown>"
        if request is not None:
            self._failed_pages.add(catalog_page_number(url))
        self.logger.error(
            "Catalog request failed for %s: %s", url, failure.getErrorMessage()
        )

    def closed(self, reason):
        self.logger.info(
            "Catalog crawl closed (%s): %d cards from %d pages, %d failed pages",
            reason,
            self._yielded,
            self._pages_completed,
            len(self._failed_pages),
        )
        if self._failed_pages:
            self.logger.error(
                "Failed catalog pages: %s",
                ", ".join(str(page) for page in sorted(self._failed_pages)),
            )
