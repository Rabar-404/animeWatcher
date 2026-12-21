"""Scrape AGE's 每日推荐 (daily recommendations) pages.

The recommendation page lists 24 cards per page and links to the following
pages through its pagination bar. Start at ``/recommend`` and follow the
``下一页`` links until the last page, yielding every unique card exactly once.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Iterator
from datetime import datetime, timezone
from urllib.parse import urljoin

import scrapy
from scrapy.exceptions import CloseSpider
from scrapy.http import Response

from backend.anime_watcher.items import RecommendationItem
from backend.anime_watcher.settings import PROJECT_ROOT
from backend.anime_watcher.spiders.weekly_updates import clean_text, origin_from_url

RECOMMENDATIONS_URL = "https://www.agedm.io/recommend"
RECOMMENDATION_FIELDS = [
    "title",
    "detail_url",
    "episode",
    "cover_url",
    "recommend_page",
    "source_domain",
    "scraped_at",
]

_PAGE_NUMBER_RE = re.compile(r"/recommend/(\d+)(?:/|$)")
_COVER_ATTRIBUTES = ("data-original", "data-src", "data-lazy-src", "src")


def recommendation_page_number(url: str) -> int:
    match = _PAGE_NUMBER_RE.search(url.split("?", 1)[0])
    return int(match.group(1)) if match else 1


def extract_next_page(response: Response) -> str | None:
    """Return the resolved 下一页 link from the page's pagination bar."""
    for anchor in response.css(".pagination a.page-link[href]"):
        if clean_text(anchor.xpath("string(.)").get()) != "下一页":
            continue
        href = anchor.attrib.get("href", "").strip()
        if not href or href.startswith("javascript:"):
            continue
        candidate = urljoin(response.url, href)
        if origin_from_url(candidate):
            return candidate
    return None


def extract_cover(card, base_url: str) -> str | None:
    image = card.css("img")
    if not image:
        return None
    for attribute in _COVER_ATTRIBUTES:
        value = image[0].attrib.get(attribute, "").strip()
        if value:
            return urljoin(base_url, value)
    return None


class RecommendationsSpider(scrapy.Spider):
    """Crawl every page of AGE's daily recommendation list."""

    name = "recommendations"
    custom_settings = {
        "FEEDS": {
            str(PROJECT_ROOT / "data" / "recommend_anime.json"): {
                "format": "json",
                "encoding": "utf-8",
                "indent": 2,
                "mode": "overwrite",
            },
            str(PROJECT_ROOT / "data" / "recommend_anime.csv"): {
                "format": "csv",
                "encoding": "utf-8",
                "mode": "overwrite",
            },
        },
        "FEED_EXPORT_FIELDS": RECOMMENDATION_FIELDS,
    }

    def __init__(self, start_url: str = RECOMMENDATIONS_URL, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.start_url = start_url
        self._seen_pages: set[str] = set()
        self._seen_details: set[str] = set()
        self._yielded = 0

    def start_requests(self) -> Iterator[scrapy.Request]:
        yield scrapy.Request(
            self.start_url,
            callback=self.parse_recommendations,
            errback=self.handle_request_error,
            dont_filter=True,
        )

    async def start(self) -> AsyncIterator[scrapy.Request]:
        for request in self.start_requests():
            yield request

    def parse_recommendations(self, response: Response) -> Iterator:
        if response.url in self._seen_pages:
            return
        self._seen_pages.add(response.url)

        cards = response.css("#recommend_video_wrapper .video_item")
        if not cards:
            cards = response.css(".today_recommend .video_item")
        if not cards:
            if self._yielded == 0:
                self.logger.error(
                    "No recommendation cards were found on %s", response.url
                )
                raise CloseSpider("recommendations_not_found")
            self.logger.warning(
                "Recommendation page %s contained no cards", response.url
            )

        page_number = recommendation_page_number(response.url)
        scraped_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        source_domain = origin_from_url(response.url) or ""
        page_yielded = 0

        for card in cards:
            anchor = card.css(".video_item-title a[href]")
            if not anchor:
                self.logger.warning(
                    "Skipping a recommendation card without a titled link on %s",
                    response.url,
                )
                continue

            title = clean_text(anchor.xpath("string(.)").get())
            href = anchor.attrib.get("href", "").strip()
            detail_url = urljoin(response.url, href)
            if not title or not origin_from_url(detail_url):
                self.logger.warning(
                    "Skipping a malformed recommendation card on %s", response.url
                )
                continue
            if detail_url in self._seen_details:
                continue
            self._seen_details.add(detail_url)

            episode = clean_text(
                card.css(".video_item--info").xpath("string(.)").get()
            )
            yield RecommendationItem(
                title=title,
                detail_url=detail_url,
                episode=episode,
                cover_url=extract_cover(card, response.url),
                recommend_page=page_number,
                source_domain=source_domain,
                scraped_at=scraped_at,
            )
            page_yielded += 1
            self._yielded += 1

        self.logger.info(
            "Scraped %d recommendation cards from page %d (%s)",
            page_yielded,
            page_number,
            response.url,
        )

        next_url = extract_next_page(response)
        if next_url and next_url not in self._seen_pages:
            yield scrapy.Request(
                next_url,
                callback=self.parse_recommendations,
                errback=self.handle_request_error,
            )

    def handle_request_error(self, failure):
        request = getattr(failure, "request", None)
        url = request.url if request is not None else "<unknown>"
        self.logger.error("Request failed for %s: %s", url, failure.getErrorMessage())
        raise CloseSpider("request_failed")
