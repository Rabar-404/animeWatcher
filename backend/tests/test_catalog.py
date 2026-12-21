from __future__ import annotations

import logging
import unittest
from datetime import datetime

from scrapy.http import HtmlResponse, Request

from backend.anime_watcher.items import CatalogItem
from backend.anime_watcher.spiders.catalog import (
    CATALOG_URL,
    CatalogSpider,
    catalog_page_number,
    catalog_page_url,
    extract_total_pages,
    parse_detail_infos,
)


def html_response(html: str, url: str = CATALOG_URL) -> HtmlResponse:
    request = Request(url)
    return HtmlResponse(
        url=url,
        body=html.encode("utf-8"),
        encoding="utf-8",
        request=request,
    )


def card_html(
    title: str,
    detail_url: str,
    *,
    episode: str = "第1集",
    cover: str = "https://img.example/cover.jpg",
    first_aired: str = "2026-10-05",
    anime_type: str = "TV",
    status: str = "完结",
    genres: str = "奇幻 恋爱",
) -> str:
    return f"""
    <div class="card cata_video_item py-4">
      <div class="d-flex">
        <div class="video_cover">
          <div class="video_cover_wrapper">
            <a href="{detail_url}">
              <img src="https://img.example/placeholder.jpg"
                   data-original="{cover}" />
            </a>
            <span class="video_play_status">{episode}</span>
          </div>
        </div>
        <div class="card-body">
          <h5 class="card-title"><a href="{detail_url}">{title}</a></h5>
          <div class="video_detail_info"><span>动画种类：</span>{anime_type}</div>
          <div class="video_detail_info"><span>原版名称：</span>Original {title}</div>
          <div class="video_detail_info"><span>其他名称：</span>Alt {title} / Second</div>
          <div class="video_detail_info"><span>首播时间：</span>{first_aired}</div>
          <div class="video_detail_info"><span>播放状态：</span>{status}</div>
          <div class="video_detail_info"><span>原作：</span>Creator {title}</div>
          <div class="video_detail_info"><span>剧情类型：</span>{genres}</div>
          <div class="video_detail_info"><span>制作公司：</span>Studio {title}</div>
          <div class="video_detail_info desc"><span>简介：</span>Synopsis for {title}</div>
        </div>
      </div>
    </div>
    """


def page_html(cards: str, total_text: str = "共 <strong>50</strong> 条记录，当前 <strong>1/3</strong> 页") -> str:
    return f"""
    <html><body>
      <div id="cata_video_wrapper">
        <div id="cata_video_list" class="row">{cards}</div>
      </div>
      <nav class="pagination">
        <a class="page-link" href="javascript:;">{total_text}</a>
        <a class="page-link" href="http://www.agedm.io/catalog/all-all-all-all-all-time-1">首页</a>
        <a class="page-link" href="http://www.agedm.io/catalog/all-all-all-all-all-time-2">下一页</a>
        <a class="page-link" href="http://www.agedm.io/catalog/all-all-all-all-all-time-3">尾页</a>
      </nav>
    </body></html>
    """


class CatalogHelperTests(unittest.TestCase):
    def test_page_number_and_url_helpers(self):
        self.assertEqual(catalog_page_number(CATALOG_URL), 1)
        self.assertEqual(
            catalog_page_number(
                "https://www.agedm.io/catalog/all-all-all-all-all-time-241"
            ),
            241,
        )
        self.assertEqual(
            catalog_page_url(CATALOG_URL, 7),
            "https://www.agedm.io/catalog/all-all-all-all-all-time-7",
        )
        self.assertEqual(
            catalog_page_url(
                "https://www.agedm.io/catalog/all-all-all-all-all-time-241", 2
            ),
            "https://www.agedm.io/catalog/all-all-all-all-all-time-2",
        )

    def test_extract_total_pages_from_summary_or_tail_link(self):
        response = html_response(page_html(""))
        self.assertEqual(extract_total_pages(response), 3)

        response = html_response(
            """
            <html><body><nav class="pagination">
              <a class="page-link" href="http://www.agedm.io/catalog/all-all-all-all-all-time-9">尾页</a>
            </nav></body></html>
            """
        )
        self.assertEqual(extract_total_pages(response), 9)
        self.assertEqual(
            extract_total_pages(html_response("<html><body></body></html>")), 1
        )

    def test_parse_detail_infos_strips_labels_and_decodes_entities(self):
        response = html_response(
            page_html(card_html("龙珠超 比鲁斯", "http://www.agedm.io/detail/20260336"))
        )
        card = response.css(".cata_video_item")[0]
        details = parse_detail_infos(card)
        self.assertEqual(details["anime_type"], "TV")
        self.assertEqual(details["original_title"], "Original 龙珠超 比鲁斯")
        self.assertEqual(details["alternative_titles"], "Alt 龙珠超 比鲁斯 / Second")
        self.assertEqual(details["first_aired"], "2026-10-05")
        self.assertEqual(details["status"], "完结")
        self.assertEqual(details["original_creator"], "Creator 龙珠超 比鲁斯")
        self.assertEqual(details["genres"], "奇幻 恋爱")
        self.assertEqual(details["studio"], "Studio 龙珠超 比鲁斯")
        self.assertEqual(details["description"], "Synopsis for 龙珠超 比鲁斯")


class CatalogSpiderTests(unittest.TestCase):
    def setUp(self):
        self.spider = CatalogSpider()
        logger = logging.getLogger(self.spider.name)
        self.addCleanup(logger.setLevel, logger.level)
        logger.setLevel(logging.CRITICAL)

    def test_start_requests_opens_catalog_page(self):
        requests = list(self.spider.start_requests())
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url, CATALOG_URL)
        self.assertEqual(requests[0].callback, self.spider.parse_catalog)

    def test_parse_catalog_yields_rich_items_and_requests_remaining_pages(self):
        response = html_response(
            page_html(
                card_html(
                    "龙珠超 比鲁斯",
                    "http://www.agedm.io/detail/20260336",
                    episode="第11集",
                    cover="https://img.example/a.jpg?x=1&amp;y=2",
                )
                + card_html(
                    "剑姬神圣谭",
                    "/detail/20170037",
                    episode="[TV 01-12]",
                    first_aired="2017-04-14",
                    status="连载",
                    genres="动作 奇幻",
                )
            )
        )

        results = list(self.spider.parse_catalog(response))
        items = [result for result in results if isinstance(result, CatalogItem)]
        requests = [result for result in results if isinstance(result, Request)]

        self.assertEqual(len(items), 2)
        self.assertEqual([request.url for request in requests], [
            "https://www.agedm.io/catalog/all-all-all-all-all-time-2",
            "https://www.agedm.io/catalog/all-all-all-all-all-time-3",
        ])
        self.assertTrue(
            all(request.callback == self.spider.parse_catalog for request in requests)
        )

        first, second = items
        self.assertEqual(first["title"], "龙珠超 比鲁斯")
        self.assertEqual(first["detail_url"], "http://www.agedm.io/detail/20260336")
        self.assertEqual(first["episode"], "第11集")
        self.assertEqual(first["cover_url"], "https://img.example/a.jpg?x=1&y=2")
        self.assertEqual(first["catalog_page"], 1)
        self.assertEqual(first["catalog_rank"], 1)
        self.assertEqual(first["anime_type"], "TV")
        self.assertEqual(first["first_aired"], "2026-10-05")
        self.assertEqual(first["status"], "完结")
        self.assertEqual(first["genres"], "奇幻 恋爱")
        self.assertEqual(first["studio"], "Studio 龙珠超 比鲁斯")
        self.assertEqual(first["description"], "Synopsis for 龙珠超 比鲁斯")
        self.assertEqual(first["source_domain"], "https://www.agedm.io")
        self.assertIsInstance(
            datetime.fromisoformat(first["scraped_at"].replace("Z", "+00:00")),
            datetime,
        )

        self.assertEqual(second["title"], "剑姬神圣谭")
        self.assertEqual(second["detail_url"], "https://www.agedm.io/detail/20170037")
        self.assertEqual(second["catalog_rank"], 2)
        self.assertEqual(second["first_aired"], "2017-04-14")
        self.assertEqual(second["status"], "连载")
        self.assertEqual(second["genres"], "动作 奇幻")

    def test_later_pages_do_not_schedule_more_requests_or_duplicates(self):
        duplicate = card_html("重复作品", "http://www.agedm.io/detail/100")
        first_page = html_response(
            page_html(
                duplicate
                + card_html("第一页作品", "http://www.agedm.io/detail/101")
            ),
            CATALOG_URL,
        )
        second_page = html_response(
            page_html(
                duplicate
                + card_html("第二页作品", "http://www.agedm.io/detail/102"),
                "共 <strong>50</strong> 条记录，当前 <strong>2/3</strong> 页",
            ),
            "https://www.agedm.io/catalog/all-all-all-all-all-time-2",
        )

        first_results = list(self.spider.parse_catalog(first_page))
        second_results = list(self.spider.parse_catalog(second_page))
        first_items = [r for r in first_results if isinstance(r, CatalogItem)]
        second_items = [r for r in second_results if isinstance(r, CatalogItem)]

        self.assertEqual([item["title"] for item in first_items], ["重复作品", "第一页作品"])
        self.assertEqual([item["title"] for item in second_items], ["第二页作品"])
        self.assertEqual(second_items[0]["catalog_page"], 2)
        self.assertEqual(second_items[0]["catalog_rank"], 2)
        self.assertEqual([r for r in second_results if isinstance(r, Request)], [])

    def test_parse_empty_page_logs_and_yields_nothing(self):
        results = list(
            self.spider.parse_catalog(html_response("<html><body></body></html>"))
        )
        self.assertEqual(results, [])

    def test_custom_settings_export_only_catalog_files(self):
        feeds = self.spider.custom_settings["FEEDS"]
        self.assertTrue(any(path.endswith("catalog_anime.json") for path in feeds))
        self.assertTrue(any(path.endswith("catalog_anime.csv") for path in feeds))
        self.assertFalse(any("weekly_anime" in path for path in feeds))
        self.assertFalse(any("recommend_anime" in path for path in feeds))
        fields = self.spider.custom_settings["FEED_EXPORT_FIELDS"]
        self.assertIn("catalog_page", fields)
        self.assertIn("catalog_rank", fields)
        self.assertIn("anime_type", fields)
        self.assertIn("description", fields)


if __name__ == "__main__":
    unittest.main()
