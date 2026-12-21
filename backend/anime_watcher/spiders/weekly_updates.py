"""Follow AGE's published redirect and scrape every card in 一周更新.

Flow:
1. Read the repository page at https://github.com/agefanscom/website.
2. Extract the link that follows the "最新域名：" label and reduce it to an
   origin (dropping tracking parameters such as ``?ref=github``).
3. Load that origin, find the "一周更新" navigation tab, and follow its href.
4. Yield one item per ``.video_item`` in the page's day-grouped update lists.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Iterator
from datetime import datetime, timezone
from urllib.parse import urljoin, urlsplit, urlunsplit

import scrapy
from scrapy.exceptions import CloseSpider
from scrapy.http import Response

from backend.anime_watcher.items import AnimeItem

GITHUB_PAGE_URL = "https://github.com/agefanscom/website"
LATEST_DOMAIN_LABEL = "最新域名："
UPDATE_TAB_LABEL = "一周更新"

_LABEL_URL_RE = re.compile(
    r"最新域名\s*[：:]\s*(https?://[^\s<>\"'）)\]]+)", re.IGNORECASE
)


def clean_text(value: str | None) -> str:
    """Collapse HTML whitespace and strip the result."""
    return " ".join((value or "").split())


def origin_from_url(raw_url: str) -> str | None:
    """Return a normalized HTTP(S) origin, or ``None`` for an invalid URL.

    Paths, query strings (e.g. GitHub's ``?ref=github``), and fragments are
    intentionally discarded.
    """
    candidate = raw_url.strip()
    if not candidate:
        return None
    if candidate.startswith("//"):
        candidate = f"https:{candidate}"

    try:
        parsed = urlsplit(candidate)
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https"}:
            return None
        if parsed.username or parsed.password or not parsed.hostname:
            return None

        host = parsed.hostname.lower()
        if ":" in host:  # IPv6 literal
            host = f"[{host}]"
        netloc = f"{host}:{parsed.port}" if parsed.port is not None else host
    except ValueError:
        return None

    return urlunsplit((scheme, netloc, "", "", ""))


def extract_latest_domain(response: Response) -> str | None:
    """Find the URL adjacent to ``最新域名：`` on the GitHub repository page."""
    article = response.css("article.markdown-body")
    root = article[0] if article else response

    # GitHub renders README paragraphs in <p> (and occasionally <li>) tags.
    # Scope to single lines so deprecated-domain links cannot be selected.
    line_nodes = root.xpath(
        './/*[(self::p or self::li) and contains(normalize-space(.), $label)]',
        label=LATEST_DOMAIN_LABEL,
    )
    for line in line_nodes:
        for href in line.css("a::attr(href)").getall():
            origin = origin_from_url(urljoin(response.url, href))
            if origin:
                return origin

        text = clean_text(line.xpath("string(.)").get())
        match = _LABEL_URL_RE.search(text)
        if match:
            origin = origin_from_url(match.group(1))
            if origin:
                return origin

    # Fallback for a README layout that no longer uses paragraph/list nodes.
    text = clean_text(root.xpath("string(.)").get())
    match = _LABEL_URL_RE.search(text)
    if match:
        return origin_from_url(match.group(1))
    return None


class WeeklyUpdatesSpider(scrapy.Spider):
    """Discover AGE's current domain and export all weekly update cards."""

    name = "weekly_updates"

    def __init__(self, github_url: str = GITHUB_PAGE_URL, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.github_url = github_url
        self.latest_domain: str | None = None
        self.update_tab_url: str | None = None

    def start_requests(self) -> Iterator[scrapy.Request]:
        yield scrapy.Request(
            self.github_url,
            callback=self.parse_domain,
            errback=self.handle_request_error,
            dont_filter=True,
        )

    async def start(self) -> AsyncIterator[scrapy.Request]:
        """Scrapy 2.13+ entry point; delegates to the legacy hook below."""
        for request in self.start_requests():
            yield request

    def parse_domain(self, response: Response) -> Iterator[scrapy.Request]:
        latest_domain = extract_latest_domain(response)
        if not latest_domain:
            self.logger.error(
                "Could not find a URL next to %r on %s",
                LATEST_DOMAIN_LABEL,
                response.url,
            )
            raise CloseSpider("latest_domain_not_found")

        self.latest_domain = latest_domain
        homepage_url = f"{latest_domain}/"
        self.logger.info("Latest domain from GitHub: %s", homepage_url)

        yield scrapy.Request(
            homepage_url,
            callback=self.parse_homepage,
            errback=self.handle_request_error,
            dont_filter=True,
            meta={"latest_domain": latest_domain},
        )

    def parse_homepage(self, response: Response) -> Iterator[scrapy.Request]:
        anchors = response.css("a[href]")
        exact_matches = []
        partial_matches = []
        for anchor in anchors:
            label = clean_text(anchor.xpath("string(.)").get())
            if label == UPDATE_TAB_LABEL:
                exact_matches.append(anchor)
            elif UPDATE_TAB_LABEL in label:
                partial_matches.append(anchor)

        candidates = exact_matches or partial_matches
        if not candidates:
            self.logger.error(
                "Could not find the %r tab on %s", UPDATE_TAB_LABEL, response.url
            )
            raise CloseSpider("weekly_update_tab_not_found")

        href = candidates[0].attrib.get("href", "").strip()
        update_url = urljoin(response.url, href)
        if not origin_from_url(update_url):
            self.logger.error("Invalid URL for the %r tab: %r", UPDATE_TAB_LABEL, href)
            raise CloseSpider("invalid_weekly_update_tab_url")

        self.update_tab_url = update_url
        self.logger.info("Following %s tab: %s", UPDATE_TAB_LABEL, update_url)
        response_meta = getattr(response, "meta", {})
        yield scrapy.Request(
            update_url,
            callback=self.parse_updates,
            errback=self.handle_request_error,
            dont_filter=True,
            meta={
                "latest_domain": response_meta.get(
                    "latest_domain", self.latest_domain
                )
            },
        )

    def parse_updates(self, response: Response) -> Iterator[AnimeItem]:
        groups = response.css(".recent_update")
        if not groups:
            self.logger.error(
                "No .recent_update day groups were found on %s", response.url
            )
            raise CloseSpider("weekly_updates_not_found")

        response_meta = getattr(response, "meta", {})
        source_domain = (
            response_meta.get("latest_domain")
            or self.latest_domain
            or origin_from_url(response.url)
            or ""
        )
        scraped_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        yielded = 0

        for group in groups:
            update_day = clean_text(group.css("button::text").get())
            for card in group.css(".video_item"):
                anchor = card.css(".video_item-title a[href]")
                if not anchor:
                    self.logger.warning(
                        "Skipping a card without a titled detail-page link on %s",
                        response.url,
                    )
                    continue

                title = clean_text(anchor.xpath("string(.)").get())
                href = anchor.attrib.get("href", "").strip()
                detail_url = urljoin(response.url, href)
                if not title or not origin_from_url(detail_url):
                    self.logger.warning(
                        "Skipping a malformed weekly update card on %s", response.url
                    )
                    continue

                episode = clean_text(
                    card.css(".video_item--info").xpath("string(.)").get()
                )

                image = card.css("img")
                cover_url: str | None = None
                if image:
                    for attr in (
                        "data-original",
                        "data-src",
                        "data-lazy-src",
                        "src",
                    ):
                        raw_cover = image[0].attrib.get(attr, "").strip()
                        if raw_cover:
                            cover_url = urljoin(response.url, raw_cover)
                            break

                yield AnimeItem(
                    title=title,
                    detail_url=detail_url,
                    episode=episode,
                    cover_url=cover_url,
                    update_day=update_day,
                    source_domain=source_domain,
                    scraped_at=scraped_at,
                )
                yielded += 1

        self.logger.info(
            "Scraped %d anime entries across %d update-day groups from %s",
            yielded,
            len(groups),
            response.url,
        )

    def handle_request_error(self, failure):
        request = getattr(failure, "request", None)
        url = request.url if request is not None else "<unknown>"
        self.logger.error("Request failed for %s: %s", url, failure.getErrorMessage())
        raise CloseSpider("request_failed")
