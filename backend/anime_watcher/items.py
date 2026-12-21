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


class RecommendationItem(scrapy.Item):
    title = scrapy.Field()
    detail_url = scrapy.Field()
    episode = scrapy.Field()
    cover_url = scrapy.Field()
    recommend_page = scrapy.Field()
    source_domain = scrapy.Field()
    scraped_at = scrapy.Field()


class CatalogItem(scrapy.Item):
    title = scrapy.Field()
    detail_url = scrapy.Field()
    episode = scrapy.Field()
    cover_url = scrapy.Field()
    catalog_page = scrapy.Field()
    catalog_rank = scrapy.Field()
    anime_type = scrapy.Field()
    original_title = scrapy.Field()
    alternative_titles = scrapy.Field()
    first_aired = scrapy.Field()
    status = scrapy.Field()
    original_creator = scrapy.Field()
    genres = scrapy.Field()
    studio = scrapy.Field()
    description = scrapy.Field()
    source_domain = scrapy.Field()
    scraped_at = scrapy.Field()
