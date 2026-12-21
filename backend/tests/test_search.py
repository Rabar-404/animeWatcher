from __future__ import annotations

import unittest

from backend.search import (
    SearchError,
    parse_search_payload,
    search_all_anime,
    site_origin_from_catalog,
)


def make_video(anime_id):
    return {
        "id": int(anime_id),
        "name": f"番剧 {anime_id}",
        "uptodate": f"第{anime_id}集",
        "time": 1797782642,
        "status": "连载",
        "play_time": "22:30",
        "type": "TV",
        "name_original": f"Original {anime_id}",
        "name_other": f"Alternate {anime_id}",
        "premiere": "2026-04-01",
        "writer": "作者",
        "tags": "热血 冒险",
        "company": "工作室",
        "intro": f"这是 番剧 {anime_id} 的简介。",
        "tagsArr": ["热血", "冒险"],
        "cover": f"https://img.test/{anime_id}.jpg",
    }


def make_api_page(
    query,
    anime_ids,
    *,
    total=None,
    page=1,
    total_pages=1,
):
    total = len(anime_ids) if total is None else total
    return {
        "code": 200,
        "message": "",
        "data": {
            "videos": [make_video(anime_id) for anime_id in anime_ids],
            "total": total,
            "totalPage": total_pages,
            "conditions": {"page": page, "query": query},
        },
    }


class SearchPayloadParserTests(unittest.TestCase):
    def test_parses_api_videos_into_search_items(self):
        parsed = parse_search_payload(
            make_api_page("龙珠", ["101", "102"], total=50, page=1, total_pages=3),
            origin="https://www.agedm.io",
        )
        self.assertEqual(parsed["total"], 50)
        self.assertEqual(parsed["page"], 1)
        self.assertEqual(parsed["total_pages"], 3)
        self.assertEqual(len(parsed["items"]), 2)
        self.assertEqual(
            parsed["items"][0],
            {
                "anime_id": "101",
                "title": "番剧 101",
                "detail_url": "https://www.agedm.io/detail/101",
                "cover_url": "https://img.test/101.jpg",
                "episode": "第101集",
                "metadata": {
                    "动画种类": "TV",
                    "原版名称": "Original 101",
                    "其他名称": "Alternate 101",
                    "首播时间": "2026-04-01",
                    "播放状态": "连载",
                    "原作": "作者",
                    "剧情类型": "热血 冒险",
                    "制作公司": "工作室",
                },
                "description": "这是 番剧 101 的简介。",
            },
        )

    def test_handles_zero_results_and_single_page_responses(self):
        parsed = parse_search_payload(
            make_api_page("不存在", [], total=0, total_pages=0),
            origin="https://www.agedm.io",
        )
        self.assertEqual(parsed["total"], 0)
        self.assertEqual(parsed["items"], [])
        self.assertEqual(parsed["total_pages"], 1)

        parsed = parse_search_payload(
            make_api_page("龙珠", ["101", "102"]),
            origin="https://www.agedm.io",
        )
        self.assertEqual(parsed["total"], 2)
        self.assertEqual(parsed["total_pages"], 1)

    def test_uses_tags_array_when_tags_string_is_missing(self):
        page = make_api_page("x", ["101"])
        page["data"]["videos"][0]["tags"] = ""
        page["data"]["videos"][0]["tagsArr"] = ["穿越", "奇幻"]
        parsed = parse_search_payload(page, origin="https://www.agedm.io")
        self.assertEqual(parsed["items"][0]["metadata"]["剧情类型"], "穿越 奇幻")

    def test_rejects_api_error_codes_and_malformed_data(self):
        with self.assertRaisesRegex(SearchError, "rate limited"):
            parse_search_payload(
                {"code": 429, "message": "rate limited", "data": None},
                origin="https://www.agedm.io",
            )
        with self.assertRaisesRegex(SearchError, "missing its data"):
            parse_search_payload(
                {"code": 200, "message": "", "data": None},
                origin="https://www.agedm.io",
            )

    def test_site_origin_comes_from_latest_scrape(self):
        self.assertEqual(
            site_origin_from_catalog(
                {
                    "items": [
                        {"source_domain": "HTTPS://WWW.Agedm.IO/"},
                        {"detail_url": "http://other.test/detail/1"},
                    ]
                }
            ),
            "https://www.agedm.io",
        )
        self.assertEqual(site_origin_from_catalog({"items": []}), "")
        self.assertEqual(site_origin_from_catalog({}), "")


class AllResultsSearchTests(unittest.TestCase):
    def test_fetches_every_page_and_keeps_site_order_without_duplicates(self):
        pages = {
            1: make_api_page("的", ["1", "2"], total=5, page=1, total_pages=3),
            2: make_api_page("的", ["3", "4"], total=5, page=2, total_pages=3),
            3: make_api_page("的", ["2", "5"], total=5, page=3, total_pages=3),
        }
        calls = []

        def fetch_page(query, page):
            calls.append((query, page))
            return pages[page]

        result = search_all_anime(
            "的",
            origin="https://www.agedm.io",
            fetch_page=fetch_page,
            max_workers=3,
        )
        self.assertEqual(result["total"], 5)
        self.assertEqual(result["count"], 5)
        self.assertEqual(result["pages_fetched"], 3)
        self.assertEqual(result["total_pages"], 3)
        self.assertFalse(result["truncated"])
        self.assertEqual(
            [item["anime_id"] for item in result["items"]],
            ["1", "2", "3", "4", "5"],
        )
        self.assertEqual(sorted(calls), [("的", 1), ("的", 2), ("的", 3)])

    def test_respects_max_pages_and_reports_truncation(self):
        pages = {
            1: make_api_page("x", ["1", "2"], total=5, total_pages=3),
            2: make_api_page("x", ["3", "4"], total=5, page=2, total_pages=3),
            3: make_api_page("x", ["5"], total=5, page=3, total_pages=3),
        }
        result = search_all_anime(
            "x",
            origin="https://example.test",
            fetch_page=lambda query, page: pages[page],
            max_pages=2,
        )
        self.assertEqual(result["pages_fetched"], 2)
        self.assertEqual(result["count"], 4)
        self.assertTrue(result["truncated"])
        self.assertEqual(result["total"], 5)

    def test_failure_on_a_later_page_does_not_return_partial_results(self):
        def fetch_page(query, page):
            if page == 1:
                return make_api_page("x", ["1", "2"], total=4, total_pages=2)
            raise RuntimeError("network down")

        with self.assertRaisesRegex(SearchError, "page 2"):
            search_all_anime(
                "x", origin="https://example.test", fetch_page=fetch_page
            )

    def test_api_error_on_first_page_is_surfaced(self):
        with self.assertRaisesRegex(SearchError, "rate limited"):
            search_all_anime(
                "x",
                origin="https://example.test",
                fetch_page=lambda query, page: {
                    "code": 429,
                    "message": "rate limited",
                    "data": None,
                },
            )

    def test_empty_query_is_rejected(self):
        with self.assertRaises(ValueError):
            search_all_anime(
                "   ",
                origin="https://example.test",
                fetch_page=lambda query, page: {},
            )


if __name__ == "__main__":
    unittest.main()
