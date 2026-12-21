"""Inspect AGE detail/play pages and resolve a downloadable video URL."""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import requests
from parsel import Selector

DEFAULT_USER_AGENT = "animeWatcher/1.1 (Scrapy + React anime tracker)"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ROOT = Path(__file__).resolve().parent
PLAYER_RESOLVER_SCRIPT = PROJECT_ROOT / "frontend" / "scripts" / "resolve-player.mjs"
BUNDLED_PLAYWRIGHT_LIBS = BACKEND_ROOT / ".playwright-libs"

_DETAIL_ID_RE = re.compile(r"/detail/(\d+)", re.IGNORECASE)
_PLAY_PATH_RE = re.compile(r"/play/(\d+)/(\d+)/(\d+)", re.IGNORECASE)
_EPISODE_NUMBER_RE = re.compile(r"(\d+)(?:\s*[-~]\s*(\d+))?\s*集")
_VURL_RE = re.compile(r"""\bVurl\s*=\s*(["'])(.*?)\1""", re.DOTALL)
_DIRECT_VIDEO_RE = re.compile(
    r"""https?://[^\s'"<>]+?\.(?:m3u8|mp4)(?:\?[^\s'"<>]*)?(?:&amp;[^\s'"<>]*)*""",
    re.IGNORECASE,
)


class SourceError(Exception):
    """The upstream site could not be inspected or a source was unavailable."""


class UnsupportedPlayerError(SourceError):
    """The player uses an encrypted/scripted format that cannot be resolved."""


class AnimePageNotFoundError(SourceError):
    """The requested detail page no longer exists on the source site."""


def clean_text(value: Any) -> str:
    return " ".join(str(value or "").split())


def get_anime_id(detail_url: Any) -> str:
    match = _DETAIL_ID_RE.search(str(detail_url or ""))
    return match.group(1) if match else ""


def episode_number_from_label(label: Any, fallback_index: int | None = None) -> int | None:
    """Extract an episode number from labels such as ``第12集(完结)``.

    ``第01-02集`` is a combined release and resolves to the later episode.
    Preview-only entries return ``None``. Non-numbered releases such as
    ``正片``/``HD`` fall back to their playlist position so a movie still has
    a stable episode number.
    """
    text = clean_text(label)
    if not text:
        return max(1, int(fallback_index)) if fallback_index is not None else None
    if re.search(r"(?<![a-z])pv(?![a-z])|预告", text, re.IGNORECASE):
        return None
    match = _EPISODE_NUMBER_RE.search(text)
    if match:
        return int(match.group(2) or match.group(1))
    if fallback_index is not None:
        return max(1, int(fallback_index))
    return None


@dataclass(frozen=True)
class EpisodeCandidate:
    number: int
    label: str
    source_id: int
    pane_id: str
    href: str
    play_url: str


@dataclass
class AnimeDetails:
    anime_id: str
    title: str
    detail_url: str
    episodes: list[EpisodeCandidate] = field(default_factory=list)
    latest_episode: int = 0
    latest_label: str = ""
    description: str = ""
    metadata: dict[str, str] = field(default_factory=dict)
    source_names: dict[int, str] = field(default_factory=dict)
    source_badges: dict[int, str] = field(default_factory=dict)
    cover_url: str = ""
    related_animes: list[dict[str, str]] = field(default_factory=list)
    recommended_animes: list[dict[str, str]] = field(default_factory=list)

    def candidates_for_episode(
        self, episode: int, preferred_source_order: tuple[int, ...] | list[int] = ()
    ) -> list[EpisodeCandidate]:
        """Return one candidate per source, in the user's preferred order."""
        by_source: dict[int, EpisodeCandidate] = {}
        for candidate in self.episodes:
            if candidate.number == episode:
                # If a source lists the same number twice (e.g. a combined
                # release plus a normal episode), prefer its later entry.
                by_source[candidate.source_id] = candidate

        ordered: list[EpisodeCandidate] = []
        for source_id in preferred_source_order:
            candidate = by_source.pop(source_id, None)
            if candidate is not None:
                ordered.append(candidate)
        ordered.extend(by_source.values())
        return ordered

    def label_for_episode(self, episode: int) -> str:
        for candidate in self.episodes:
            if candidate.number == episode:
                return candidate.label
        return f"Episode {episode}"


@dataclass(frozen=True)
class ResolvedVideo:
    url: str
    referer: str
    iframe_url: str


@dataclass(frozen=True)
class ResolvedEmbed:
    embed_url: str
    play_url: str


class AnimeSourceClient:
    """Synchronous client for the source HTML pages.

    The site is small and only starred anime are inspected, so straightforward
    synchronous requests are easier to reason about than another browser.
    """

    def __init__(
        self,
        *,
        timeout: float = 30,
        user_agent: str = DEFAULT_USER_AGENT,
        browser_fallback: bool = True,
        browser_resolver: Any | None = None,
    ):
        self.timeout = float(timeout)
        self.user_agent = user_agent
        self.browser_fallback = browser_fallback
        self.browser_resolver = browser_resolver

    def _get_text(
        self, url: str, headers: dict[str, str] | None = None
    ) -> tuple[str, str]:
        request_headers = {
            "User-Agent": self.user_agent,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        }
        if headers:
            request_headers.update(headers)
        try:
            response = requests.get(
                url,
                headers=request_headers,
                timeout=self.timeout,
            )
            response.raise_for_status()
        except requests.HTTPError as exc:
            status = exc.response.status_code if exc.response is not None else None
            if status == 404:
                raise AnimePageNotFoundError(
                    f"GET {url} returned 404 (not found)"
                ) from exc
            raise SourceError(f"GET {url} failed: {exc}") from exc
        except requests.RequestException as exc:
            raise SourceError(f"GET {url} failed: {exc}") from exc

        content_type = response.headers.get("content-type", "")
        if "charset=" not in content_type.lower():
            response.encoding = "utf-8"
        if not response.text.strip():
            raise SourceError(f"GET {url} returned an empty page")
        return response.text, response.url

    def fetch_details(self, detail_url: str) -> AnimeDetails:
        text, final_url = self._get_text(detail_url)
        selector = Selector(text=text)
        raw_title = clean_text(selector.css("title::text").get())
        if "页面被AGE君丢失" in raw_title or raw_title.startswith("对不起"):
            raise AnimePageNotFoundError(
                f"Anime page was not found at {detail_url}"
            )

        page_type = selector.css(
            'meta[property="agefans:pageType"]::attr(content)'
        ).get()
        if page_type and page_type != "detail":
            raise SourceError(
                f"{detail_url} is not an anime detail page (pageType={page_type})"
            )
        if not page_type and "AGE动漫" not in (selector.css("title::text").get() or ""):
            raise SourceError(f"{detail_url} did not look like an AGE detail page")

        meta_title = clean_text(
            selector.css('meta[property="og:title"]::attr(content)').get()
        )
        title = re.sub(r"\s*[-–|]\s*AGE动漫\s*$", "", meta_title).strip()
        h2_title = clean_text(
            selector.css(".video_detail_title").xpath("string(.)").get()
        )
        if h2_title:
            title = h2_title
        anime_id = get_anime_id(final_url) or get_anime_id(detail_url)

        description = clean_text(
            selector.css(".video_detail_desc").xpath("string(.)").get()
        )
        cover_url = (
            selector.css(
                ".video_detail_cover img::attr(data-original)"
            ).get()
            or selector.css(".video_detail_cover img::attr(src)").get()
            or selector.css('meta[property="og:image"]::attr(content)').get()
            or ""
        ).strip()
        metadata: dict[str, str] = {}
        for info_item in selector.css(".detail_imform_list li"):
            label = clean_text(
                info_item.css(".detail_imform_tag").xpath("string(.)").get()
            ).rstrip("：:").strip()
            value = clean_text(
                info_item.css(".detail_imform_value").xpath("string(.)").get()
            )
            if label and value:
                metadata[label] = value

        source_buttons: dict[str, dict[str, str]] = {}
        for button in selector.css(
            'button[data-bs-target^="#playlist-source-"]'
        ):
            target = button.attrib.get("data-bs-target", "")
            pane_key = target.removeprefix("#playlist-source-")
            raw_label = clean_text(button.xpath("string(.)").get())
            badge = clean_text(button.css(".badge").xpath("string(.)").get())
            name = raw_label
            if badge and name.startswith(badge):
                name = name[len(badge) :].strip()
            source_buttons[pane_key] = {
                "name": name or pane_key,
                "badge": badge,
            }

        episodes: list[EpisodeCandidate] = []
        for pane in selector.css('.tab-pane[id^="playlist-source-"]'):
            pane_id = pane.attrib.get("id", "").removeprefix("playlist-source-")
            for link in pane.css("a.video_detail_spisode_link[href]"):
                href = link.attrib.get("href", "").strip()
                play_match = _PLAY_PATH_RE.search(href)
                if not play_match:
                    continue

                source_id = int(play_match.group(2))
                link_index = int(play_match.group(3))
                raw_label = clean_text(link.xpath("string(.)").get())
                number = episode_number_from_label(raw_label, link_index)
                if number is None:
                    continue

                episodes.append(
                    EpisodeCandidate(
                        number=number,
                        label=raw_label,
                        source_id=source_id,
                        pane_id=pane_id,
                        href=href,
                        play_url=urljoin(final_url, href),
                    )
                )

        source_pane_by_id: dict[int, str] = {}
        for candidate in episodes:
            source_pane_by_id.setdefault(candidate.source_id, candidate.pane_id)
        source_names: dict[int, str] = {}
        source_badges: dict[int, str] = {}
        for source_id, pane_key in source_pane_by_id.items():
            info = source_buttons.get(pane_key, {})
            source_names[source_id] = info.get("name") or pane_key or f"Source {source_id}"
            source_badges[source_id] = info.get("badge", "")

        if episodes:
            latest = max(episodes, key=lambda candidate: candidate.number)
            latest_episode = latest.number
            latest_label = latest.label
        else:
            latest_episode = 0
            latest_label = ""

        related_animes: list[dict[str, str]] = []
        seen_related: set[str] = set()
        for link in selector.css("ul.detail_related_list li a[href]"):
            href = (link.attrib.get("href") or "").strip()
            related_id = get_anime_id(href)
            related_title = clean_text(link.xpath("string(.)").get())
            if (
                not related_id
                or not related_title
                or related_id == anime_id
                or related_id in seen_related
            ):
                continue
            seen_related.add(related_id)
            related_animes.append(
                {
                    "anime_id": related_id,
                    "title": related_title,
                    "detail_url": urljoin(final_url, href),
                }
            )

        recommended_animes: list[dict[str, str]] = []
        seen_recommended: set[str] = set()
        for card in selector.css(
            ".video_detail_recommend_wrapper .video_item"
        ):
            href = (
                card.css(".video_item-title a[href]::attr(href)").get() or ""
            ).strip()
            if not href:
                continue
            recommended_id = get_anime_id(href)
            recommended_title = clean_text(
                card.css(".video_item-title a[href]")
                .xpath("string(.)")
                .get()
                or card.css(".video_item-title a[href]::attr(title)").get()
            )
            if (
                not recommended_id
                or not recommended_title
                or recommended_id == anime_id
                or recommended_id in seen_recommended
            ):
                continue
            seen_recommended.add(recommended_id)
            cover = (
                card.css("img::attr(data-original)").get()
                or card.css("img::attr(data-src)").get()
                or card.css("img::attr(src)").get()
                or ""
            ).strip()
            episode = clean_text(
                card.css(".video_item--info").xpath("string(.)").get()
            )
            if episode.lower() in {"[null]", "null", "none"}:
                episode = ""
            recommended_animes.append(
                {
                    "anime_id": recommended_id,
                    "title": recommended_title,
                    "detail_url": urljoin(final_url, href),
                    "cover_url": cover,
                    "episode": episode,
                }
            )

        return AnimeDetails(
            anime_id=anime_id,
            title=title,
            detail_url=final_url,
            episodes=episodes,
            latest_episode=latest_episode,
            latest_label=latest_label,
            description=description,
            metadata=metadata,
            source_names=source_names,
            source_badges=source_badges,
            cover_url=cover_url,
            related_animes=related_animes,
            recommended_animes=recommended_animes,
        )

    def _resolve_iframe(self, play_url: str) -> tuple[str, str]:
        play_text, final_play_url = self._get_text(play_url)
        selector = Selector(text=play_text)
        iframe_src = selector.css("#iframeForVideo::attr(src)").get()
        if not iframe_src:
            iframe_src = selector.css("iframe::attr(src)").get()
        if not iframe_src:
            raise UnsupportedPlayerError(
                f"No playable iframe was found on {play_url}"
            )
        return final_play_url, urljoin(final_play_url, iframe_src.strip())

    def resolve_embed(self, play_url: str) -> ResolvedEmbed:
        """Return the provider iframe URL used to watch an episode in a page."""
        final_play_url, iframe_url = self._resolve_iframe(play_url)
        return ResolvedEmbed(embed_url=iframe_url, play_url=final_play_url)

    def _resolve_with_browser(self, play_url: str) -> ResolvedVideo:
        if self.browser_resolver is not None:
            return self.browser_resolver(play_url)
        node = shutil.which("node")
        if not node or not PLAYER_RESOLVER_SCRIPT.is_file():
            raise UnsupportedPlayerError(
                "This source uses an encrypted browser player. Install Node.js and run "
                "`npm --prefix frontend install` plus `(cd frontend && npx playwright install chromium)` "
                "to enable the optional browser resolver."
            )
        try:
            resolver_env = os.environ.copy()
            if BUNDLED_PLAYWRIGHT_LIBS.is_dir():
                library_path = resolver_env.get("LD_LIBRARY_PATH", "")
                resolver_env["LD_LIBRARY_PATH"] = (
                    f"{BUNDLED_PLAYWRIGHT_LIBS}"
                    f"{os.pathsep}{library_path}"
                    if library_path
                    else str(BUNDLED_PLAYWRIGHT_LIBS)
                )
            result = subprocess.run(
                [node, str(PLAYER_RESOLVER_SCRIPT), play_url],
                capture_output=True,
                text=True,
                timeout=max(45.0, self.timeout + 15),
                check=False,
                env=resolver_env,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise UnsupportedPlayerError(
                f"The browser player resolver could not run: {exc}"
            ) from exc
        if result.returncode != 0:
            detail = (result.stderr or result.stdout or "unknown error").strip()
            raise UnsupportedPlayerError(
                f"The browser player resolver failed: {detail[-450:]}"
            )
        try:
            output = json.loads(result.stdout.strip().splitlines()[-1])
            url = output["url"]
            referer = output.get("referer") or play_url
        except (IndexError, KeyError, TypeError, json.JSONDecodeError) as exc:
            raise UnsupportedPlayerError(
                "The browser player resolver returned invalid output"
            ) from exc
        if not isinstance(url, str) or not url.startswith(("http://", "https://")):
            raise UnsupportedPlayerError(
                "The browser player resolver did not return an HTTP(S) video URL"
            )
        return ResolvedVideo(url=url, referer=referer, iframe_url=referer)

    def resolve_video(self, play_url: str) -> ResolvedVideo:
        """Open a play page's provider iframe and extract its direct media URL."""
        final_play_url, iframe_url = self._resolve_iframe(play_url)
        iframe_text, final_iframe_url = self._get_text(
            iframe_url, headers={"Referer": final_play_url}
        )

        direct_url: str | None = None
        match = _VURL_RE.search(iframe_text)
        if match:
            candidate = html.unescape(match.group(2).strip()).replace("\\/", "/")
            if candidate.lower().startswith(("http://", "https://")):
                direct_url = candidate
            elif self.browser_fallback:
                # The provider keeps its video URL encrypted and decrypts it
                # in a browser/WASM player. Let headless Chromium execute it
                # and report the resulting media request.
                return self._resolve_with_browser(final_play_url)

        if direct_url is None and match is None:
            fallback = _DIRECT_VIDEO_RE.search(iframe_text.replace("\\/", "/"))
            if fallback:
                direct_url = html.unescape(fallback.group(0)).replace("\\/", "/")

        if direct_url is None and self.browser_fallback:
            return self._resolve_with_browser(final_play_url)

        if direct_url is None:
            raise UnsupportedPlayerError(
                "This source uses an encrypted JavaScript player; trying the next source."
            )

        parsed = urlsplit(direct_url)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
            raise UnsupportedPlayerError("The player returned an invalid video URL")

        return ResolvedVideo(
            url=direct_url,
            referer=final_iframe_url or iframe_url,
            iframe_url=final_iframe_url or iframe_url,
        )
