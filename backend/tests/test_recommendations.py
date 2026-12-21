from __future__ import annotations

import logging
import unittest
from datetime import datetime

from scrapy.exceptions import CloseSpider
from scrapy.http import HtmlResponse, Request

from backend.anime_watcher.items import RecommendationItem
from backend.anime_watcher.spiders.recommendations import (
    RECOMMENDATIONS_URL,
    RecommendationsSpider,
    extract_next_page,
    recommendation_page_number,
)


def html_response(html: str, url: str) -> HtmlResponse:
    request = Request(url)
    return HtmlResponse(
        url=url,
        body=html.encode("utf-8"),
        encoding="utf-8",
        request=request,
    )


def page_html(cards: str, *, next_url: str = "") -> str:
    pagination = ""
    if next_url:
        pagination = f"""
        <nav class="pagination">
          <a class="page-link" href="javascript:;">上一页</a>
          <a class="page-link" href="{next_url}">下一页</a>
          <a class="page-link" href="http://www.agedm.io/recommend/5">尾页</a>
        </nav>
        """
    return f"""
    <html><body>
      <div id="recommend_video_wrapper">
        <div class="video_list_box today_recommend">
          <div class="video_list_box--bd">
            {cards}
          </div>
        </div>
      </div>
      {pagination}
    </body></html>
    """


def card_html(
    title: str,
    detail_url: str,
    episode: str = "第1集",
    cover: str = "https://img.example/cover.jpg",
) -> str:
    return f"""
    <div class="video_item">
      <div class="video_item--image">
        <img src="https://img.example/placeholder.jpg"
             data-original="{cover}" />
        <span class="video_item--info">{episode}</span>
      </div>
      <div class="video_item-title">
        <a href="{detail_url}">{title}</a>
      </div>
    </div>
    """


class RecommendationHelperTests(unittest.TestCase):
    def test_page_number_from_url(self):
        self.assertEqual(recommendation_page_number(RECOMMENDATIONS_URL), 1)
        self.assertEqual(recommendation_page_number("https://www.agedm.io/recommend/3"), 3)
        self.assertEqual(
            recommendation_page_number("https://www.agedm.io/recommend/4?x=1"), 4
        )

    def test_extract_next_page_uses_only_the_next_link(self):
        response = html_response(
            """
            <nav class="pagination">
              <a class="page-link" href="http://www.agedm.io/recommend/1">首页</a>
              <a class="page-link" href="http://www.agedm.io/recommend/3">下一页</a>
              <a class="page-link" href="http://www.agedm.io/recommend/5">尾页</a>
            </nav>
            """,
            "https://www.agedm.io/recommend/2",
        )
        self.assertEqual(
            extract_next_page(response), "http://www.agedm.io/recommend/3"
        )

    def test_extract_next_page_returns_none_on_last_page(self):
        response = html_response(
            """
            <nav class="pagination">
              <a class="page-link" href="http://www.agedm.io/recommend/4">上一页</a>
              <a class="page-link" href="http://www.agedm.io/recommend/1">首页</a>
            </nav>
            """,
            "https://www.agedm.io/recommend/5",
        )
        self.assertIsNone(extract_next_page(response))


class RecommendationSpiderTests(unittest.TestCase):
    def setUp(self):
        self.spider = RecommendationsSpider()
        logger = logging.getLogger(self.spider.name)
        self.addCleanup(logger.setLevel, logger.level)
        logger.setLevel(logging.CRITICAL)

    def test_start_requests_opens_recommend_page(self):
        requests = list(self.spider.start_requests())
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, RECOMMENDATIONS_URL)
        self.assertEqual(requests[0].callback, self.spider.parse_recommendations)

    def test_parse_page_yields_cards_with_cover_episode_and_page(self):
        response = html_response(
            page_html(
                card_html(
                    " 紫罗兰永恒花园 ",
                    "http://www.agedm.io/detail/20180027",
                    "第13集(完结)",
                    "https://img.example/a.jpg?x=1&amp;y=2",
                )
                + card_html(
                    "剑姬神圣谭",
                    "/detail/20170037",
                    "[TV 01-12]",
                    "https://img.example/b.jpg",
                ),
                next_url="http://www.agedm.io/recommend/2",
            ),
            RECOMMENDATIONS_URL,
        )

        results = list(self.spider.parse_recommendations(response))

        items = [result for result in results if isinstance(result, RecommendationItem)]
        requests = [result for result in results if isinstance(result, Request)]
        self.assertEqual(len(items), 2)
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, "http://www.agedm.io/recommend/2")
        self.assertEqual(requests[0].callback, self.spider.parse_recommendations)

        first, second = items
        self.assertEqual(first["title"], "紫罗兰永恒花园")
        self.assertEqual(first["detail_url"], "http://www.agedm.io/detail/20180027")
        self.assertEqual(first["episode"], "第13集(完结)")
        self.assertEqual(first["cover_url"], "https://img.example/a.jpg?x=1&y=2")
        self.assertEqual(first["recommend_page"], 1)
        self.assertEqual(first["source_domain"], "https://www.agedm.io")
        self.assertIsInstance(
            datetime.fromisoformat(first["scraped_at"].replace("Z", "+00:00")),
            datetime,
        )

        self.assertEqual(second["title"], "剑姬神圣谭")
        self.assertEqual(second["detail_url"], "https://www.agedm.io/detail/20170037")
        self.assertEqual(second["episode"], "[TV 01-12]")
        self.assertEqual(second["cover_url"], "https://img.example/b.jpg")

    def test_parse_page_deduplicates_titles_and_walks_pages(self):
        duplicate = card_html("重复作品", "http://www.agedm.io/detail/100")
        page1 = html_response(
            page_html(
                duplicate
                + card_html("第一页作品", "http://www.agedm.io/detail/101"),
                next_url="http://www.agedm.io/recommend/2",
            ),
            RECOMMENDATIONS_URL,
        )
        page2 = html_response(
            page_html(
                duplicate
                + card_html("第二页作品", "http://www.agedm.io/detail/102"),
            ),
            "https://www.agedm.io/recommend/2",
        )

        first_results = list(self.spider.parse_recommendations(page1))
        second_results = list(self.spider.parse_recommendations(page2))

        first_items = [r for r in first_results if isinstance(r, RecommendationItem)]
        second_items = [r for r in second_results if isinstance(r, RecommendationItem)]
        self.assertEqual([i["title"] for i in first_items], ["重复作品", "第一页作品"])
        self.assertEqual([i["title"] for i in second_items], ["第二页作品"])
        self.assertEqual(second_items[0]["recommend_page"], 2)
        self.assertEqual([r for r in second_results if isinstance(r, Request)], [])

    def test_parse_page_skips_malformed_cards(self):
        response = html_response(
            page_html(
                card_html("正常作品", "http://www.agedm.io/detail/200")
                + '<div class="video_item"><div class="video_item-title">无链接</div></div>'
                + card_html("坏链接", "javascript:alert(1)")
            ),
            RECOMMENDATIONS_URL,
        )
        items = [
            r
            for r in self.spider.parse_recommendations(response)
            if isinstance(r, RecommendationItem)
        ]
        self.assertEqual([item["title"] for item in items], ["正常作品"])

    def test_parse_page_stops_when_no_cards_are_found(self):
        with self.assertRaises(CloseSpider) as caught:
            list(
                self.spider.parse_recommendations(
                    html_response("<html><body>changed</body></html>", RECOMMENDATIONS_URL)
                )
            )
        self.assertEqual(caught.exception.reason, "recommendations_not_found")

    def test_custom_settings_export_only_recommendation_files(self):
        feeds = self.spider.custom_settings["FEEDS"]
        self.assertTrue(any(path.endswith("recommend_anime.json") for path in feeds))
        self.assertTrue(any(path.endswith("recommend_anime.csv") for path in feeds))
        self.assertFalse(any("weekly_anime" in path for path in feeds))
        fields = self.spider.custom_settings["FEED_EXPORT_FIELDS"]
        self.assertIn("recommend_page", fields)
        self.assertNotIn("update_day", fields)


if __name__ == "__main__":
    unittest.main()
