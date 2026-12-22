from __future__ import annotations

import asyncio
import logging
import unittest
from datetime import datetime

from scrapy.exceptions import CloseSpider
from scrapy.http import HtmlResponse, Request

from backend.anime_watcher.items import AnimeItem
from backend.anime_watcher import settings as spider_settings
from backend.anime_watcher.spiders.weekly_updates import (
    GITHUB_PAGE_URL,
    WeeklyUpdatesSpider,
    clean_text,
    extract_latest_domain,
    origin_from_url,
)


def html_response(
    html: str,
    url: str = GITHUB_PAGE_URL,
    meta: dict | None = None,
) -> HtmlResponse:
    request = Request(url, meta=meta or {}) if meta else None
    return HtmlResponse(
        url=url,
        body=html.encode("utf-8"),
        encoding="utf-8",
        request=request,
    )


class HelperTests(unittest.TestCase):
    def test_empty_crawls_do_not_overwrite_existing_exports(self):
        self.assertFalse(spider_settings.FEED_STORE_EMPTY)

    def test_clean_text(self):
        self.assertEqual(clean_text("  第11集 \n\t (完结)  "), "第11集 (完结)")
        self.assertEqual(clean_text(None), "")

    def test_origin_from_url_strips_tracking_and_path(self):
        self.assertEqual(
            origin_from_url("https://www.agedm.io?ref=github"),
            "https://www.agedm.io",
        )
        self.assertEqual(
            origin_from_url("HTTPS://WWW.Agedm.IO/detail/1?x=1#top"),
            "https://www.agedm.io",
        )
        self.assertEqual(
            origin_from_url("//example.com/path"),
            "https://example.com",
        )
        self.assertEqual(
            origin_from_url("http://example.com:8080/path"),
            "http://example.com:8080",
        )
        self.assertEqual(
            origin_from_url("https://[2001:db8::1]:8443/path"),
            "https://[2001:db8::1]:8443",
        )

    def test_origin_from_url_rejects_non_http_urls(self):
        for value in (
            "",
            "javascript:alert(1)",
            "ftp://example.com/file",
            "https://",
            "https://user:pass@example.com/",
            "https://example.com:not-a-port/",
        ):
            with self.subTest(value=value):
                self.assertIsNone(origin_from_url(value))


class DomainExtractionTests(unittest.TestCase):
    def test_reads_link_after_latest_domain_label_only(self):
        response = html_response(
            """
            <html><body>
              <article class="markdown-body entry-content">
                <blockquote>
                  <p>最新域名：<a href="https://new.example/?ref=github">https://new.example</a></p>
                  <p><del>弃用域名：<a href="https://old.example/?ref=github">https://old.example</a></del></p>
                </blockquote>
                <p>易记域名：<a href="https://mirror.example/?ref=github">https://mirror.example</a></p>
              </article>
            </body></html>
            """
        )
        self.assertEqual(extract_latest_domain(response), "https://new.example")

    def test_handles_plain_text_url_and_full_width_or_ascii_colon(self):
        for line in (
            "<p>最新域名：https://plain.example/path?ref=github</p>",
            "<p>最新域名: https://plain.example/path</p>",
        ):
            with self.subTest(line=line):
                response = html_response(f"<html><body><article>{line}</article></body></html>")
                self.assertEqual(extract_latest_domain(response), "https://plain.example")

    def test_falls_back_to_article_text_when_layout_changes(self):
        response = html_response(
            "<html><body><article><div>最新域名：https://changed.example/x</div></article></body></html>"
        )
        self.assertEqual(extract_latest_domain(response), "https://changed.example")

    def test_returns_none_when_label_or_valid_url_is_missing(self):
        for html in (
            "<html><body><article><p>暂无公告</p></article></body></html>",
            "<html><body><article><p>最新域名：javascript:alert(1)</p></article></body></html>",
        ):
            with self.subTest(html=html):
                self.assertIsNone(extract_latest_domain(html_response(html)))


class SpiderFlowTests(unittest.TestCase):
    def setUp(self):
        self.spider = WeeklyUpdatesSpider()
        logger = logging.getLogger(self.spider.name)
        self.addCleanup(logger.setLevel, logger.level)
        logger.setLevel(logging.CRITICAL)

    def test_parse_domain_requests_extracted_origin(self):
        response = html_response(
            """
            <html><body><article class="markdown-body">
              <p>最新域名：<a href="https://new.example/?ref=github">https://new.example</a></p>
            </article></body></html>
            """
        )

        requests = list(self.spider.parse_domain(response))

        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, "https://new.example/")
        self.assertEqual(requests[0].callback, self.spider.parse_homepage)
        self.assertEqual(requests[0].meta["latest_domain"], "https://new.example")
        self.assertEqual(self.spider.latest_domain, "https://new.example")

    def test_async_start_submits_github_page_first(self):
        async def collect_requests():
            return [request async for request in self.spider.start()]

        requests = asyncio.run(collect_requests())

        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, GITHUB_PAGE_URL)
        self.assertEqual(requests[0].callback, self.spider.parse_domain)

    def test_parse_domain_stops_when_label_is_missing(self):
        with self.assertRaises(CloseSpider) as caught:
            list(self.spider.parse_domain(html_response("<html><body>changed</body></html>")))
        self.assertEqual(caught.exception.reason, "latest_domain_not_found")

    def test_parse_homepage_follows_the_exact_update_tab(self):
        response = html_response(
            """
            <html><body>
              <ul class="head-nav">
                <li><a href="/">首页</a></li>
                <li><a href="/update" class="nav-link active">一周更新</a></li>
                <li><a href="/rank">排行榜</a></li>
              </ul>
              <footer><a href="/other">查看一周更新说明</a></footer>
            </body></html>
            """,
            url="https://www.agedm.io/",
            meta={"latest_domain": "https://www.agedm.io"},
        )

        requests = list(self.spider.parse_homepage(response))

        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, "https://www.agedm.io/update")
        self.assertEqual(requests[0].callback, self.spider.parse_updates)
        self.assertEqual(
            requests[0].meta["latest_domain"], "https://www.agedm.io"
        )

    def test_parse_homepage_supports_absolute_tab_url_and_whitespace(self):
        response = html_response(
            '<html><body><a href="https://www.agedm.io/update?x=1">\n 一周更新 \n</a></body></html>',
            url="https://www.agedm.io/",
        )
        requests = list(self.spider.parse_homepage(response))
        self.assertEqual(requests[0].url, "https://www.agedm.io/update?x=1")

    def test_parse_homepage_stops_when_tab_is_missing(self):
        with self.assertRaises(CloseSpider) as caught:
            list(self.spider.parse_homepage(html_response("<html></html>")))
        self.assertEqual(caught.exception.reason, "weekly_update_tab_not_found")

    def test_parse_updates_yields_every_card_in_every_day_group(self):
        response = html_response(
            """
            <html><body>
              <section>
                <div class="video_list_box recent_update mb-3 pb-3">
                  <button type="button">今天 (月曜日)</button>
                  <div class="video_item">
                    <div class="video_item--image">
                      <img src="https://img.example/placeholder.jpg"
                           data-original="https://img.example/cover.jpg?x=1&amp;y=2">
                      <span class="video_item--info rounded-1">第11集</span>
                    </div>
                    <div class="video_item-title">
                      <a href="http://www.agedm.io/detail/20260336"> 龙珠超   比鲁斯 </a>
                    </div>
                  </div>
                  <div class="video_item">
                    <div class="video_item--image">
                      <img src="https://img.example/fallback.jpg">
                      <span class="video_item--info">PV</span>
                    </div>
                    <div class="video_item-title">
                      <a href="/detail/20260337">新番预告</a>
                    </div>
                  </div>
                  <div class="video_item"><div class="video_item-title">无链接卡片</div></div>
                </div>
                <div class="video_list_box recent_update mb-3 pb-3">
                  <button type="button">2026-12-18 (金曜日)</button>
                  <div class="video_item">
                    <div class="video_item--image">
                      <img data-src="https://img.example/lazy.jpg">
                      <span class="video_item--info">第12集(完结)</span>
                    </div>
                    <div class="video_item-title">
                      <a href="/detail/20260338">战车椅子</a>
                    </div>
                  </div>
                </div>
              </section>
            </body></html>
            """,
            url="https://www.agedm.io/update",
            meta={"latest_domain": "https://www.agedm.io"},
        )

        items = list(self.spider.parse_updates(response))

        self.assertEqual(len(items), 3)
        self.assertTrue(all(isinstance(item, AnimeItem) for item in items))

        first, second, third = items
        self.assertEqual(first["title"], "龙珠超 比鲁斯")
        self.assertEqual(first["detail_url"], "http://www.agedm.io/detail/20260336")
        self.assertEqual(first["episode"], "第11集")
        self.assertEqual(first["cover_url"], "https://img.example/cover.jpg?x=1&y=2")
        self.assertEqual(first["update_day"], "今天 (月曜日)")
        self.assertEqual(first["source_domain"], "https://www.agedm.io")
        self.assertIsInstance(
            datetime.fromisoformat(first["scraped_at"].replace("Z", "+00:00")),
            datetime,
        )

        self.assertEqual(second["detail_url"], "https://www.agedm.io/detail/20260337")
        self.assertEqual(second["cover_url"], "https://img.example/fallback.jpg")
        self.assertEqual(second["episode"], "PV")

        self.assertEqual(third["title"], "战车椅子")
        self.assertEqual(third["update_day"], "2026-12-18 (金曜日)")
        self.assertEqual(third["episode"], "第12集(完结)")
        self.assertEqual(third["cover_url"], "https://img.example/lazy.jpg")

    def test_parse_updates_stops_when_no_day_groups_exist(self):
        with self.assertRaises(CloseSpider) as caught:
            list(self.spider.parse_updates(html_response("<html></html>")))
        self.assertEqual(caught.exception.reason, "weekly_updates_not_found")


if __name__ == "__main__":
    unittest.main()
