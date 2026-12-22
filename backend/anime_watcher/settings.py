"""Scrapy settings for the animeWatcher project."""

from pathlib import Path


BOT_NAME = "anime_watcher"

SPIDER_MODULES = ["backend.anime_watcher.spiders"]
NEWSPIDER_MODULE = "backend.anime_watcher.spiders"

PROJECT_ROOT = Path(__file__).resolve().parent.parent

# Respect both hosts' robots.txt files (both allow the two pages we crawl).
ROBOTSTXT_OBEY = True

USER_AGENT = "animeWatcher/1.0 (Scrapy weekly anime listing scraper)"
DEFAULT_REQUEST_HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

# Only four requests are needed, so stay deliberately gentle.
CONCURRENT_REQUESTS = 2
CONCURRENT_REQUESTS_PER_DOMAIN = 1
DOWNLOAD_DELAY = 0.5
DOWNLOAD_DELAY_JITTER = 0.5
DOWNLOAD_TIMEOUT = 30
RETRY_ENABLED = True
RETRY_TIMES = 2

AUTOTHROTTLE_ENABLED = True
AUTOTHROTTLE_START_DELAY = 0.5
AUTOTHROTTLE_MAX_DELAY = 15.0
AUTOTHROTTLE_TARGET_CONCURRENCY = 1.0

COOKIES_ENABLED = False
TELNETCONSOLE_ENABLED = False
FEED_EXPORT_ENCODING = "utf-8"
# A crawl that finds no usable items (for example a temporary upstream page
# change or empty response) must not truncate the last good export. Scrapy
# only opens the feed files lazily on the first item, so with this disabled
# the existing JSON/CSV snapshots stay intact until a non-empty crawl lands.
FEED_STORE_EMPTY = False

# Keep output column order stable in both JSON and CSV.
FEED_EXPORT_FIELDS = [
    "title",
    "detail_url",
    "episode",
    "cover_url",
    "update_day",
    "source_domain",
    "scraped_at",
]

# A normal `scrapy crawl weekly_updates` run writes both formats.
FEEDS = {
    str(PROJECT_ROOT / "data" / "weekly_anime.json"): {
        "format": "json",
        "encoding": "utf-8",
        "indent": 2,
        "mode": "overwrite",
    },
    str(PROJECT_ROOT / "data" / "weekly_anime.csv"): {
        "format": "csv",
        "encoding": "utf-8",
        "mode": "overwrite",
    },
}
