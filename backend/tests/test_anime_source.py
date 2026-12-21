from __future__ import annotations

import unittest
from unittest.mock import patch

from backend.anime_source import (
    AnimeSourceClient,
    ResolvedVideo,
    SourceError,
    UnsupportedPlayerError,
    episode_number_from_label,
    get_anime_id,
)


DETAIL_HTML = """
<html>
  <head>
    <meta property="agefans:pageType" content="detail">
    <meta property="og:title" content="测试番剧 - AGE动漫">
  </head>
  <body>
    <h2 class="video_detail_title">测试番剧</h2>
    <div class="video_detail_desc">一段 测试 简介。</div>
    <ul class="detail_imform_list">
      <li><span class="detail_imform_tag">地区：</span><span class="detail_imform_value">日本</span></li>
      <li><span class="detail_imform_tag">动画种类：</span><span class="detail_imform_value">TV</span></li>
      <li><span class="detail_imform_tag">制作公司：</span><span class="detail_imform_value">测试工作室</span></li>
    </ul>
    <button data-bs-target="#playlist-source-wjm3u8" type="button">无尽</button>
    <button data-bs-target="#playlist-source-ffm3u8" type="button"><span class="badge">VIP</span> 非凡</button>
    <button data-bs-target="#playlist-source-hnm3u8" type="button">红牛</button>
    <div class="tab-pane" id="playlist-source-wjm3u8">
      <a class="video_detail_spisode_link" href="/play/555/4/1">第01集</a>
      <a class="video_detail_spisode_link" href="/play/555/4/2">第02集</a>
      <a class="video_detail_spisode_link" href="/play/555/4/12">第12集</a>
      <a class="video_detail_spisode_link" href="/play/555/4/13">第12集完结</a>
    </div>
    <div class="tab-pane" id="playlist-source-ffm3u8">
      <a class="video_detail_spisode_link" href="/play/555/2/1">第01-02集</a>
      <a class="video_detail_spisode_link" href="/play/555/2/12">第12集</a>
      <a class="video_detail_spisode_link" href="/play/555/2/13">PV</a>
    </div>
    <div class="tab-pane" id="playlist-source-hnm3u8">
      <a class="video_detail_spisode_link" href="/play/555/5/1">正片</a>
      <a class="video_detail_spisode_link" href="/play/555/5/2">HD</a>
    </div>
    <ul class="detail_related_list">
      <li><a href="/detail/556">相关 作品</a></li>
      <li><a href="/detail/555">测试番剧</a></li>
      <li><a href="/detail/556">重复推荐</a></li>
    </ul>
    <div class="video_detail_recommend_wrapper">
      <div class="video_item">
        <div class="video_item--image">
          <img src="/placeholder.jpg" data-original="https://img.test/rec.jpg" />
          <span class="video_item--info">第12集(完结)</span>
        </div>
        <div class="video_item-title">
          <a href="/detail/557">推荐 番剧</a>
        </div>
      </div>
      <div class="video_item">
        <div class="video_item--image">
          <img src="https://img.test/rec2.jpg" />
          <span class="video_item--info">[NULL]</span>
        </div>
        <div class="video_item-title">
          <a href="https://source.test/detail/558">无封面 推荐</a>
        </div>
      </div>
      <div class="video_item">
        <div class="video_item--image">
          <img data-original="https://img.test/self.jpg" />
          <span class="video_item--info">第01集</span>
        </div>
        <div class="video_item-title">
          <a href="/detail/555">当前番剧</a>
        </div>
      </div>
    </div>
  </body>
</html>
"""


class FakeTextSource(AnimeSourceClient):
    def __init__(self, pages, **kwargs):
        super().__init__(timeout=5, **kwargs)
        self.pages = pages
        self.calls = []

    def _get_text(self, url, headers=None):
        self.calls.append((url, headers or {}))
        if url not in self.pages:
            raise SourceError(f"missing page: {url}")
        value = self.pages[url]
        if isinstance(value, Exception):
            raise value
        if isinstance(value, tuple):
            return value
        return value, url


class LabelTests(unittest.TestCase):
    def test_numeric_labels(self):
        self.assertEqual(episode_number_from_label("第11集"), 11)
        self.assertEqual(episode_number_from_label("第01集"), 1)
        self.assertEqual(episode_number_from_label("第12集(完结)"), 12)
        self.assertEqual(episode_number_from_label("12集完结"), 12)
        self.assertEqual(episode_number_from_label("第01-02集"), 2)
        self.assertEqual(episode_number_from_label("第001集"), 1)

    def test_preview_labels_are_not_episodes(self):
        for label in ("pv", "PV", "PV01", "预告片", "第3集预告"):
            with self.subTest(label=label):
                self.assertIsNone(episode_number_from_label(label, 5))

    def test_non_numbered_releases_use_playlist_position(self):
        self.assertEqual(episode_number_from_label("正片", 1), 1)
        self.assertEqual(episode_number_from_label("HD", 3), 3)
        self.assertEqual(episode_number_from_label("", 2), 2)
        self.assertIsNone(episode_number_from_label("正片"))
        self.assertEqual(episode_number_from_label("正片", 0), 1)

    def test_get_anime_id(self):
        self.assertEqual(get_anime_id("http://www.agedm.io/detail/20260336"), "20260336")
        self.assertEqual(get_anime_id("https://x.test/detail/42?x=1"), "42")
        self.assertEqual(get_anime_id("nope"), "")
        self.assertEqual(get_anime_id(None), "")


class DetailParsingTests(unittest.TestCase):
    def setUp(self):
        self.client = FakeTextSource(
            {"https://source.test/detail/555": DETAIL_HTML},
            browser_fallback=False,
        )

    def test_fetch_details_builds_candidates_and_latest_episode(self):
        details = self.client.fetch_details("https://source.test/detail/555")
        self.assertEqual(details.anime_id, "555")
        self.assertEqual(details.title, "测试番剧")
        self.assertEqual(details.latest_episode, 12)
        self.assertEqual(details.latest_label, "第12集")
        self.assertEqual(details.description, "一段 测试 简介。")
        self.assertEqual(
            details.metadata,
            {"地区": "日本", "动画种类": "TV", "制作公司": "测试工作室"},
        )
        self.assertEqual(
            details.source_names, {4: "无尽", 2: "非凡", 5: "红牛"}
        )
        self.assertEqual(details.source_badges[2], "VIP")
        self.assertEqual(details.source_badges[4], "")
        self.assertEqual(
            details.related_animes,
            [
                {
                    "anime_id": "556",
                    "title": "相关 作品",
                    "detail_url": "https://source.test/detail/556",
                }
            ],
        )
        self.assertEqual(
            details.recommended_animes,
            [
                {
                    "anime_id": "557",
                    "title": "推荐 番剧",
                    "detail_url": "https://source.test/detail/557",
                    "cover_url": "https://img.test/rec.jpg",
                    "episode": "第12集(完结)",
                },
                {
                    "anime_id": "558",
                    "title": "无封面 推荐",
                    "detail_url": "https://source.test/detail/558",
                    "cover_url": "https://img.test/rec2.jpg",
                    "episode": "",
                },
            ],
        )

        # PV entries are skipped; a 01-02 range maps to episode 2.
        self.assertNotIn("PV", [candidate.label for candidate in details.episodes])
        self.assertEqual(
            [candidate.number for candidate in details.episodes if candidate.source_id == 2],
            [2, 12],
        )
        self.assertEqual(
            [candidate.number for candidate in details.episodes if candidate.source_id == 5],
            [1, 2],
        )

    def test_candidates_for_episode_follow_preferred_source_order(self):
        details = self.client.fetch_details("https://source.test/detail/555")
        candidates = details.candidates_for_episode(12, (4, 2))
        self.assertEqual([candidate.source_id for candidate in candidates], [4, 2])
        self.assertEqual(candidates[0].label, "第12集完结")
        self.assertEqual(candidates[0].play_url, "https://source.test/play/555/4/13")

        # Unknown sources are appended in source-page order.
        self.assertEqual(
            [candidate.source_id for candidate in details.candidates_for_episode(2, ())],
            [4, 2, 5],
        )
        self.assertEqual(details.label_for_episode(2), "第02集")
        self.assertEqual(details.label_for_episode(99), "Episode 99")

    def test_no_playlists_yields_zero_latest(self):
        html = "<html><head><meta property='agefans:pageType' content='detail'></head><body></body></html>"
        client = FakeTextSource({"https://source.test/detail/1": html})
        details = client.fetch_details("https://source.test/detail/1")
        self.assertEqual(details.latest_episode, 0)
        self.assertEqual(details.latest_label, "")
        self.assertEqual(details.episodes, [])

    def test_wrong_page_or_unrelated_title_is_rejected(self):
        client = FakeTextSource(
            {"https://source.test/play/1": "<html><head><meta property='agefans:pageType' content='play'></head></html>"}
        )
        with self.assertRaises(SourceError):
            client.fetch_details("https://source.test/play/1")
        with self.assertRaises(SourceError):
            self.client.fetch_details("https://source.test/detail/999")


class VideoResolutionTests(unittest.TestCase):
    def base_pages(self):
        return {
            "https://source.test/play/555/4/12": """
                <html><body><iframe id="iframeForVideo"
                  src="https://player.test/embed/page"></iframe></body></html>
            """,
            "https://player.test/embed/page": """
                <html><script>var Vurl = 'https://cdn.test/hls/index.m3u8?token=abc';</script></html>
            """,
        }

    def test_resolves_plain_hls_url_from_player_iframe(self):
        client = FakeTextSource(self.base_pages(), browser_fallback=False)
        video = client.resolve_video("https://source.test/play/555/4/12")
        self.assertEqual(video.url, "https://cdn.test/hls/index.m3u8?token=abc")
        self.assertEqual(video.referer, "https://player.test/embed/page")
        self.assertEqual(client.calls[1][1]["Referer"], "https://source.test/play/555/4/12")

    def test_resolve_embed_returns_the_provider_iframe(self):
        client = FakeTextSource(self.base_pages(), browser_fallback=False)
        embed = client.resolve_embed("https://source.test/play/555/4/12")
        self.assertEqual(embed.embed_url, "https://player.test/embed/page")
        self.assertEqual(embed.play_url, "https://source.test/play/555/4/12")
        self.assertEqual(len(client.calls), 1)

    def test_resolves_absolute_iframe_and_html_entities(self):
        pages = self.base_pages()
        pages["https://source.test/play/555/4/12"] = (
            '<iframe id="iframeForVideo" src="https://other.test/p?x=1&amp;y=2"></iframe>'
        )
        pages["https://other.test/p?x=1&y=2"] = (
            "<script>var Vurl = 'https://cdn.test/video.mp4?a=1&amp;b=2';</script>"
        )
        client = FakeTextSource(pages, browser_fallback=False)
        video = client.resolve_video("https://source.test/play/555/4/12")
        self.assertEqual(video.url, "https://cdn.test/video.mp4?a=1&b=2")

    def test_falls_back_to_scanning_iframe_for_media_url(self):
        pages = self.base_pages()
        pages["https://player.test/embed/page"] = (
            '<script>const source = "https:\\/\\/cdn.test\\/live\\/index.m3u8";</script>'
        )
        client = FakeTextSource(pages, browser_fallback=False)
        video = client.resolve_video("https://source.test/play/555/4/12")
        self.assertEqual(video.url, "https://cdn.test/live/index.m3u8")

    def test_encrypted_player_uses_browser_fallback_when_available(self):
        pages = self.base_pages()
        pages["https://player.test/embed/page"] = (
            '<script>var Vurl = "AABBCCDDEEFF00112233445566778899";</script>'
        )
        calls = []

        def resolver(url):
            calls.append(url)
            return ResolvedVideo(
                url="https://cdn.test/resolved.mp4",
                referer="https://player.test/browser",
                iframe_url="https://player.test/browser",
            )

        client = FakeTextSource(pages, browser_resolver=resolver)
        video = client.resolve_video("https://source.test/play/555/4/12")
        self.assertEqual(video.url, "https://cdn.test/resolved.mp4")
        self.assertEqual(calls, ["https://source.test/play/555/4/12"])

    def test_encrypted_player_without_fallback_is_a_clear_error(self):
        pages = self.base_pages()
        pages["https://player.test/embed/page"] = (
            '<script>var Vurl = "AABBCCDDEEFF00112233445566778899";</script>'
        )
        client = FakeTextSource(pages, browser_fallback=False)
        with self.assertRaisesRegex(UnsupportedPlayerError, "encrypted"):
            client.resolve_video("https://source.test/play/555/4/12")

    def test_missing_iframe_is_a_clear_error(self):
        client = FakeTextSource(
            {"https://source.test/play/555/4/12": "<html><body>no video</body></html>"},
            browser_fallback=False,
        )
        with self.assertRaisesRegex(UnsupportedPlayerError, "No playable iframe"):
            client.resolve_video("https://source.test/play/555/4/12")

    def test_browser_resolver_subprocess_contract(self):
        pages = self.base_pages()
        pages["https://player.test/embed/page"] = (
            '<script>var Vurl = "AABBCCDDEEFF00112233445566778899";</script>'
        )
        client = FakeTextSource(pages, browser_fallback=True)
        fake_result = type(
            "FakeResult",
            (),
            {
                "returncode": 0,
                "stdout": '{"url":"https://cdn.test/movie.mp4","referer":"https://player.test/x"}\n',
                "stderr": "",
            },
        )()
        with patch("backend.anime_source.shutil.which", return_value="/usr/bin/node"), patch(
            "backend.anime_source.subprocess.run", return_value=fake_result
        ) as run_mock:
            video = client.resolve_video("https://source.test/play/555/4/12")
        self.assertEqual(video.url, "https://cdn.test/movie.mp4")
        self.assertIn("/play/555/4/12", run_mock.call_args.args[0][-1])


if __name__ == "__main__":
    unittest.main()
