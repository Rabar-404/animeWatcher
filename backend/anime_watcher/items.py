"""Item schema for a single anime card on the 一周更新 page."""

import scrapy


class AnimeItem(scrapy.Item):
    title = scrapy.Field()
    detail_url = scrapy.Field()
    episode = scrapy.Field()
    cover_url = scrapy.Field()
    update_day = scrapy.Field()
    source_domain = scrapy.Field()
    scraped_at = scrapy.Field()

