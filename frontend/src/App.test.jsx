import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App.jsx";
import { THEME_STORAGE_KEY } from "./lib/theme.js";
import { recordWatchEntry } from "./lib/watchHistory.js";

const ITEMS = [
  {
    title: "龙珠超 比鲁斯",
    detail_url: "http://www.agedm.io/detail/20260336",
    episode: "第11集",
    cover_url: "https://img.test/1.jpg",
    update_day: "今天 (月曜日)",
    source_domain: "https://www.agedm.io",
    scraped_at: "2026-12-20T17:52:20+00:00",
  },
  {
    title: "战车椅子",
    detail_url: "http://www.agedm.io/detail/20260303",
    episode: "第12集(完结)",
    cover_url: "https://img.test/2.jpg",
    update_day: "今天 (月曜日)",
    source_domain: "https://www.agedm.io",
    scraped_at: "2026-12-20T17:52:20+00:00",
  },
  {
    title: "PV Show",
    detail_url: "http://www.agedm.io/detail/20260305",
    episode: "pv",
    cover_url: "https://img.test/3.jpg",
    update_day: "昨天 (日曜日)",
    source_domain: "https://www.agedm.io",
    scraped_at: "2026-12-20T17:52:20+00:00",
  },
];

const PAYLOAD = {
  items: ITEMS,
  meta: {
    count: 3,
    day_count: 2,
    days: [
      { label: "今天 (月曜日)", count: 2 },
      { label: "昨天 (日曜日)", count: 1 },
    ],
    source_domain: "https://www.agedm.io",
    scraped_at: "2026-12-20T17:52:20+00:00",
  },
};

const RECOMMENDATIONS_PAYLOAD = {
  items: [
    {
      title: "龙珠超 比鲁斯",
      detail_url: "http://www.agedm.io/detail/20260336",
      episode: "第11集",
      cover_url: "https://img.test/1.jpg",
      recommend_page: 1,
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:19:28+00:00",
    },
    {
      title: "剑姬神圣谭",
      detail_url: "http://www.agedm.io/detail/20170037",
      episode: "[TV 01-12]",
      cover_url: "https://img.test/rec-2.jpg",
      recommend_page: 1,
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:19:28+00:00",
    },
    {
      title: "High School D×D",
      detail_url: "http://www.agedm.io/detail/20120039",
      episode: "第14集(完结)",
      cover_url: "https://img.test/rec-3.jpg",
      recommend_page: 2,
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:19:30+00:00",
    },
  ],
  meta: {
    count: 3,
    page_count: 2,
    pages: [
      { page: 1, count: 2 },
      { page: 2, count: 1 },
    ],
    source_domain: "https://www.agedm.io",
    source_url: "https://www.agedm.io/recommend",
    scraped_at: "2026-12-21T14:19:30+00:00",
  },
};

const CATALOG_PAYLOAD = {
  items: [
    {
      title: "龙珠超 比鲁斯",
      detail_url: "http://www.agedm.io/detail/20260336",
      episode: "第11集",
      cover_url: "https://img.test/1.jpg",
      catalog_page: 1,
      catalog_rank: 1,
      anime_type: "TV",
      original_title: "ドラゴンボール超 ビルス",
      alternative_titles: "Dragon Ball Super",
      first_aired: "2026-10-11",
      status: "连载",
      original_creator: "鸟山明",
      genres: "热血 战斗",
      studio: "东映动画",
      description: "与魔人布欧的壮烈战斗过去数年。",
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:25:00+00:00",
    },
    {
      title: "剑姬神圣谭",
      detail_url: "http://www.agedm.io/detail/20170037",
      episode: "[TV 01-12]",
      cover_url: "https://img.test/rec-2.jpg",
      catalog_page: 1,
      catalog_rank: 2,
      anime_type: "TV",
      original_title: "ソード・オラトリア",
      alternative_titles: "Sword Oratoria",
      first_aired: "2017-04-14",
      status: "完结",
      original_creator: "大森藤ノ",
      genres: "动作 奇幻",
      studio: "J.C.STAFF",
      description: "剑与魔法的地下城冒险。",
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:25:00+00:00",
    },
    {
      title: "紫罗兰永恒花园 剧场版",
      detail_url: "http://www.agedm.io/detail/20180027",
      episode: "全集",
      cover_url: "https://img.test/rec-3.jpg",
      catalog_page: 1,
      catalog_rank: 3,
      anime_type: "剧场版",
      original_title: "劇場版 ヴァイオレット・エヴァーガーデン",
      alternative_titles: "Violet Evergarden the Movie",
      first_aired: "2020-09-18",
      status: "完结",
      original_creator: "暁佳奈",
      genres: "剧情 治愈",
      studio: "京都动画",
      description: "一段关于爱的话语。",
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:25:00+00:00",
    },
  ],
  meta: {
    count: 3,
    page_count: 1,
    years: ["2026", "2020", "2017"],
    source_domain: "https://www.agedm.io",
    source_url:
      "https://www.agedm.io/catalog/all-all-all-all-all-time-1",
    scraped_at: "2026-12-21T14:25:00+00:00",
  },
};

const DETAIL_PAYLOAD = {
  anime: {
    anime_id: "20260336",
    title: "龙珠超 比鲁斯",
    detail_url: "http://www.agedm.io/detail/20260336",
    cover_url: "https://img.test/1.jpg",
    source_domain: "https://www.agedm.io",
    update_day: "今天 (月曜日)",
    listing_episode: "第11集",
    scraped_at: "2026-12-20T17:52:20+00:00",
    latest_episode: 11,
    latest_label: "第11集",
    description: "与魔人布欧的壮烈战斗过去数年，地球恢复短暂和平。",
    metadata: {
      地区: "日本",
      动画种类: "TV",
      原版名称: "ドラゴンボール超 ビルス",
      原作: "鸟山明",
      制作公司: "东映动画",
      首播时间: "2026-10-11",
      播放状态: "连载",
      剧情类型: "热血 战斗",
      标签: "热血 战斗",
      官方网站: "https://dragonball-super.com/",
    },
    is_starred: false,
  },
  sources: [
    {
      source_id: 4,
      pane_id: "wjm3u8",
      name: "无尽",
      badge: "",
      episode_count: 5,
      latest_episode: 11,
      episodes: [
        { number: 1, label: "第01集" },
        { number: 2, label: "第02集" },
        { number: 3, label: "第03集" },
        { number: 10, label: "第10集" },
        { number: 11, label: "第11集" },
      ],
    },
    {
      source_id: 1,
      pane_id: "xigua",
      name: "西瓜",
      badge: "VIP",
      episode_count: 4,
      latest_episode: 4,
      episodes: [
        { number: 1, label: "第01集" },
        { number: 2, label: "第02集" },
        { number: 3, label: "第03集" },
        { number: 4, label: "第04集" },
      ],
    },
    {
      source_id: 2,
      pane_id: "ffm3u8",
      name: "非凡",
      badge: "",
      episode_count: 3,
      latest_episode: 3,
      episodes: [
        { number: 1, label: "第01集" },
        { number: 2, label: "第02集" },
        { number: 3, label: "第03集" },
      ],
    },
  ],
  default_source_id: 4,
  related_animes: [
    {
      anime_id: "20190026",
      title: "鬼灭之刃",
      detail_url: "http://www.agedm.io/detail/20190026",
    },
    {
      anime_id: "20260001",
      title: "鬼灭之刃 柱训练篇",
      detail_url: "http://www.agedm.io/detail/20260001",
    },
  ],
  recommended_animes: [
    {
      anime_id: "777777",
      title: "龙珠旧剧场版",
      detail_url: "http://www.agedm.io/detail/777777",
      cover_url: "https://img.test/old.jpg",
      episode: "全集",
    },
    {
      anime_id: "888888",
      title: "龙珠外传",
      detail_url: "http://www.agedm.io/detail/888888",
      cover_url: "",
      episode: "",
    },
  ],
};

const SEARCH_ITEMS = [
  {
    anime_id: "20260336",
    title: "龙珠超 比鲁斯",
    detail_url: "http://www.agedm.io/detail/20260336",
    cover_url: "https://img.test/1.jpg",
    episode: "第11集",
    metadata: {
      动画种类: "TV",
      首播时间: "2026-10-11",
      制作公司: "东映动画",
      剧情类型: "热血 战斗",
    },
    description: "本周正在更新的龙珠系列作品。",
    source_domain: "https://www.agedm.io",
    in_weekly_catalog: true,
  },
  {
    anime_id: "777777",
    title: "龙珠旧剧场版",
    detail_url: "http://www.agedm.io/detail/777777",
    cover_url: "https://img.test/old.jpg",
    episode: "全集",
    metadata: {
      动画种类: "剧场版",
      首播时间: "1996-03-02",
      制作公司: "东映动画",
      剧情类型: "热血 冒险",
      标签: "龙珠 经典",
    },
    description: "一部不在本周列表中的龙珠旧剧场版。",
    source_domain: "https://www.agedm.io",
    in_weekly_catalog: false,
  },
  {
    anime_id: "888888",
    title: "龙珠外传",
    detail_url: "http://www.agedm.io/detail/888888",
    cover_url: "https://img.test/other.jpg",
    episode: "第3集",
    metadata: {
      动画种类: "OVA",
      首播时间: "2008-09-21",
      制作公司: "东映动画",
      剧情类型: "冒险",
    },
    description: "另一部全站匹配的龙珠外传。",
    source_domain: "https://www.agedm.io",
    in_weekly_catalog: false,
  },
];

const DOWNLOADED_PAYLOAD = {
  animes: [
    {
      anime_id: "20260336",
      title: "龙珠超 比鲁斯",
      cover_url: "https://img.test/1.jpg",
      detail_url: "http://www.agedm.io/detail/20260336",
      episodes: [
        {
          job_id: "job-dragon-12",
          episode: 12,
          label: "第12集",
          file_name: "龙珠超 比鲁斯-Episode-12.mp4",
          size_bytes: 12 * 1024 * 1024,
          completed_at: "2026-12-21T05:00:00+00:00",
          source: "wjm3u8",
          stream_url: "/api/downloads/job-dragon-12/stream",
        },
        {
          job_id: "job-dragon-13",
          episode: 13,
          label: "第13集",
          file_name: "龙珠超 比鲁斯-Episode-13.mp4",
          size_bytes: 14 * 1024 * 1024,
          completed_at: "2026-12-21T05:30:00+00:00",
          source: "wjm3u8",
          stream_url: "/api/downloads/job-dragon-13/stream",
        },
      ],
      episode_count: 2,
      total_bytes: 26 * 1024 * 1024,
      latest_completed_at: "2026-12-21T05:30:00+00:00",
    },
    {
      anime_id: "20260303",
      title: "战车椅子",
      cover_url: "https://img.test/2.jpg",
      detail_url: "http://www.agedm.io/detail/20260303",
      episodes: [
        {
          job_id: "job-chair-12",
          episode: 12,
          label: "第12集(完结)",
          file_name: "战车椅子-Episode-12.mp4",
          size_bytes: 18 * 1024 * 1024,
          completed_at: "2026-12-21T04:45:00+00:00",
          source: "ffm3u8",
          stream_url: "/api/downloads/job-chair-12/stream",
        },
      ],
      episode_count: 1,
      total_bytes: 18 * 1024 * 1024,
      latest_completed_at: "2026-12-21T04:45:00+00:00",
    },
  ],
  summary: {
    anime_count: 2,
    episode_count: 3,
    total_bytes: 44 * 1024 * 1024,
  },
  storage: {
    download_dir: "/tmp/anime-downloads",
    total_bytes: 500 * 1024 ** 3,
    used_bytes: 200 * 1024 ** 3,
    free_bytes: 300 * 1024 ** 3,
  },
};

const CONFIG = {
  download_dir: "/tmp/anime-downloads",
  check_interval_minutes: 15,
  download_latest_on_star: false,
  preferred_source_order: [4, 5, 2, 3, 6, 1],
  request_timeout_seconds: 30,
  filename_template: "{anime_name}-Episode-{episode}",
};

const DEFAULT_STORAGE = {
  download_dir: "/tmp/anime-downloads",
  total_bytes: 500 * 1024 ** 3,
  used_bytes: 200 * 1024 ** 3,
  free_bytes: 300 * 1024 ** 3,
};

function animeIdOf(item) {
  return item.detail_url.split("/").pop();
}

function makeStar(item, overrides = {}) {
  const animeId = animeIdOf(item);
  return {
    anime_id: animeId,
    title: item.title,
    detail_url: item.detail_url,
    cover_url: item.cover_url,
    source_domain: item.source_domain,
    listing_episode: item.episode,
    starred_at: "2026-12-20T18:00:00+00:00",
    baseline_ready: true,
    last_seen_episode: 11,
    latest_episode: 11,
    latest_label: item.episode,
    last_checked_at: "2026-12-21T04:00:00+00:00",
    last_error: null,
    ...overrides,
  };
}

function makeDownload(item, overrides = {}) {
  return {
    id: `${animeIdOf(item)}-13-test`,
    anime_id: animeIdOf(item),
    anime_name: item.title,
    detail_url: item.detail_url,
    episode: 13,
    episode_label: "第13集",
    status: "queued",
    progress: 0,
    bytes_downloaded: 0,
    bytes_total: null,
    file_path: null,
    file_name: null,
    source: null,
    source_id: null,
    source_url: null,
    requested_source_id: null,
    error: null,
    created_at: "2026-12-21T04:30:00+00:00",
    started_at: null,
    completed_at: null,
    ...overrides,
  };
}

function makeLibrary({
  stars = [],
  downloads = [],
  config = {},
  monitor = {},
  storage = DEFAULT_STORAGE,
} = {}) {
  return {
    stars,
    downloads,
    config: { ...CONFIG, ...config },
    storage: { ...storage },
    monitor: {
      running: false,
      last_run_at: null,
      last_summary: null,
      ...monitor,
    },
    summary: {
      star_count: stars.length,
      queued_downloads: downloads.filter((job) => job.status === "queued").length,
      downloading_downloads: downloads.filter(
        (job) => job.status === "downloading",
      ).length,
      completed_downloads: downloads.filter(
        (job) => job.status === "completed",
      ).length,
      failed_downloads: downloads.filter((job) => job.status === "failed").length,
    },
  };
}

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => payload,
  };
}

function installApiMock({
  library = makeLibrary(),
  failInitialLoad = false,
  failDownloads = false,
  deleteAnimeFailure = false,
  downloadedLibrary = DOWNLOADED_PAYLOAD,
  detailFailure = false,
  searchItems = SEARCH_ITEMS,
  searchFailOnce = false,
  monitorResult = { checked: 0, new_episodes: 0, queued: 0, errors: 0 },
  starQueuedDownload = null,
  recommendations = RECOMMENDATIONS_PAYLOAD,
  catalogArchive = CATALOG_PAYLOAD,
} = {}) {
  let currentLibrary = structuredClone(library);
  let currentDownloaded = structuredClone(downloadedLibrary);
  let failNextCatalog = failInitialLoad;
  let failNextLibrary = failInitialLoad;
  let failNextDownloads = failDownloads;
  let failNextDelete = deleteAnimeFailure;
  let failNextSearch = searchFailOnce;
  let queueSequence = 0;

  function makeDetailFor(animeId) {
    if (detailFailure) return null;
    if (animeId === DETAIL_PAYLOAD.anime.anime_id) return DETAIL_PAYLOAD;
    const item = searchItems.find((entry) => entry.anime_id === animeId);
    if (!item) return null;
    return {
      anime: {
        anime_id: item.anime_id,
        title: item.title,
        detail_url: item.detail_url,
        cover_url: item.cover_url,
        source_domain: "https://www.agedm.io",
        update_day: "",
        listing_episode: item.episode,
        scraped_at: null,
        latest_episode: 1,
        latest_label: item.episode,
        description: item.description,
        metadata: item.metadata,
        is_starred: false,
      },
      sources: [
        {
          source_id: 4,
          pane_id: "wjm3u8",
          name: "无尽",
          badge: "",
          episode_count: 1,
          latest_episode: 1,
          episodes: [{ number: 1, label: item.episode || "正片" }],
        },
      ],
      default_source_id: 4,
    };
  }

  const fetchMock = vi.fn(async (url, options = {}) => {
    const method = options.method || "GET";

    if (url === "/api/anime") {
      if (failNextCatalog) {
        failNextCatalog = false;
        throw new TypeError("offline");
      }
      return jsonResponse(PAYLOAD);
    }

    if (url === "/api/library") {
      if (failNextLibrary) {
        failNextLibrary = false;
        throw new TypeError("offline");
      }
      return jsonResponse(currentLibrary);
    }

    if (url === "/api/recommendations" && method === "GET") {
      return jsonResponse(recommendations);
    }

    if (url === "/api/catalog" && method === "GET") {
      return jsonResponse(catalogArchive);
    }

    const streamCacheMatch = url.match(
      /^\/api\/stream\/cache\/([^/]+)(\/release)?$/,
    );
    if (streamCacheMatch) {
      const releaseBeacon = Boolean(streamCacheMatch[2]);
      if (
        (releaseBeacon && method === "POST") ||
        (!releaseBeacon && method === "DELETE")
      ) {
        return jsonResponse({ released: true });
      }
    }

    if (url === "/api/downloads" && method === "GET") {
      if (failNextDownloads) {
        failNextDownloads = false;
        return jsonResponse(
          { error: "The local downloads service is temporarily unavailable." },
          { ok: false, status: 502 },
        );
      }
      return jsonResponse(structuredClone(currentDownloaded));
    }

    const deleteAnimeMatch = url.match(/^\/api\/downloads\/animes\/(\d+)$/);
    if (deleteAnimeMatch && method === "DELETE") {
      const animeId = deleteAnimeMatch[1];
      const anime = currentDownloaded.animes.find(
        (entry) => entry.anime_id === animeId,
      );
      if (!anime) {
        return jsonResponse(
          { error: `No downloaded episodes were found for anime ${animeId}` },
          { ok: false, status: 404 },
        );
      }
      if (failNextDelete) {
        failNextDelete = false;
        return jsonResponse(
          { error: "Cannot delete this anime while it has active downloads" },
          { ok: false, status: 409 },
        );
      }
      const remaining = currentDownloaded.animes.filter(
        (entry) => entry.anime_id !== animeId,
      );
      const freedBytes = anime.total_bytes;
      const storage = currentDownloaded.storage
        ? {
            ...currentDownloaded.storage,
            free_bytes:
              Number(currentDownloaded.storage.free_bytes || 0) + freedBytes,
            used_bytes: Math.max(
              0,
              Number(currentDownloaded.storage.used_bytes || 0) - freedBytes,
            ),
          }
        : currentDownloaded.storage;
      currentDownloaded = {
        animes: remaining,
        summary: {
          anime_count: remaining.length,
          episode_count: remaining.reduce(
            (total, entry) => total + entry.episode_count,
            0,
          ),
          total_bytes: remaining.reduce(
            (total, entry) => total + entry.total_bytes,
            0,
          ),
        },
        storage,
      };
      currentLibrary = makeLibrary({
        stars: currentLibrary.stars,
        downloads: currentLibrary.downloads.filter(
          (job) => !(job.anime_id === animeId && job.status === "completed"),
        ),
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
        storage,
      });
      return jsonResponse({
        deleted: {
          anime_id: animeId,
          title: anime.title,
          deleted_episodes: anime.episode_count,
          deleted_files: anime.episode_count,
          freed_bytes: freedBytes,
        },
        downloaded: structuredClone(currentDownloaded),
        library: currentLibrary,
      });
    }

    const deleteEpisodeMatch = url.match(
      /^\/api\/downloads\/episodes\/([^/]+)$/,
    );
    if (deleteEpisodeMatch && method === "DELETE") {
      const jobId = decodeURIComponent(deleteEpisodeMatch[1]);
      let anime = null;
      let episode = null;
      for (const entry of currentDownloaded.animes) {
        const found = entry.episodes.find((item) => item.job_id === jobId);
        if (found) {
          anime = entry;
          episode = found;
          break;
        }
      }
      if (!anime || !episode) {
        return jsonResponse(
          { error: `Download job ${jobId} was not found` },
          { ok: false, status: 404 },
        );
      }
      const freedBytes = episode.size_bytes;
      const remaining = currentDownloaded.animes
        .map((entry) => {
          if (entry.anime_id !== anime.anime_id) return entry;
          const episodes = entry.episodes.filter(
            (item) => item.job_id !== jobId,
          );
          if (episodes.length === 0) return null;
          const completedTimes = episodes
            .map((item) => item.completed_at || "")
            .sort();
          return {
            ...entry,
            episodes,
            episode_count: episodes.length,
            total_bytes: episodes.reduce(
              (total, item) => total + item.size_bytes,
              0,
            ),
            latest_completed_at:
              completedTimes[completedTimes.length - 1] ||
              entry.latest_completed_at,
          };
        })
        .filter(Boolean);
      const storage = currentDownloaded.storage
        ? {
            ...currentDownloaded.storage,
            free_bytes:
              Number(currentDownloaded.storage.free_bytes || 0) + freedBytes,
            used_bytes: Math.max(
              0,
              Number(currentDownloaded.storage.used_bytes || 0) - freedBytes,
            ),
          }
        : currentDownloaded.storage;
      currentDownloaded = {
        animes: remaining,
        summary: {
          anime_count: remaining.length,
          episode_count: remaining.reduce(
            (total, entry) => total + entry.episode_count,
            0,
          ),
          total_bytes: remaining.reduce(
            (total, entry) => total + entry.total_bytes,
            0,
          ),
        },
        storage,
      };
      currentLibrary = makeLibrary({
        stars: currentLibrary.stars,
        downloads: currentLibrary.downloads.filter(
          (job) => job.id !== jobId,
        ),
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
        storage,
      });
      return jsonResponse({
        deleted: {
          job_id: jobId,
          anime_id: anime.anime_id,
          title: anime.title,
          episode: episode.episode,
          episode_label: episode.label,
          deleted_files: 1,
          freed_bytes: freedBytes,
        },
        downloaded: structuredClone(currentDownloaded),
        library: currentLibrary,
      });
    }

    if (url.startsWith("/api/search?") && method === "GET") {
      const query = new URL(url, "http://localhost").searchParams.get("q") || "";
      const trimmed = query.trim();
      if (!trimmed) {
        return jsonResponse(
          { error: "Search query must not be empty" },
          { ok: false, status: 400 },
        );
      }
      if (failNextSearch) {
        failNextSearch = false;
        return jsonResponse(
          { error: "Search service is temporarily unavailable." },
          { ok: false, status: 502 },
        );
      }
      const items =
        trimmed === "没有结果" ? [] : structuredClone(searchItems);
      return jsonResponse({
        query: trimmed,
        total: items.length,
        count: items.length,
        total_pages: 1,
        pages_fetched: 1,
        truncated: false,
        weekly_matches: items.filter((item) => item.in_weekly_catalog).length,
        items,
      });
    }

    const watchMatch = url.match(
      /^\/api\/anime\/(\d+)\/sources\/(\d+)\/episodes\/(\d+)\/watch$/,
    );
    if (watchMatch && method === "GET") {
      const [, animeId, sourceIdText, episodeText] = watchMatch;
      const source = DETAIL_PAYLOAD.sources.find(
        (entry) => String(entry.source_id) === sourceIdText,
      );
      const episode = source?.episodes.find(
        (entry) => entry.number === Number(episodeText),
      );
      if (!source || !episode) {
        return jsonResponse(
          { error: "This source does not offer that episode" },
          { ok: false, status: 404 },
        );
      }
      return jsonResponse({
        anime_id: animeId,
        source_id: source.source_id,
        episode: episode.number,
        label: episode.label,
        embed_url: `https://player.test/embed?source=${sourceIdText}&episode=${episodeText}`,
        play_url: `https://www.agedm.io/play/${animeId}/${sourceIdText}/${episodeText}`,
      });
    }

    const streamMatch = url.match(
      /^\/api\/anime\/(\d+)\/sources\/(\d+)\/episodes\/(\d+)\/stream$/,
    );
    if (streamMatch && method === "GET") {
      const [, animeId, sourceIdText, episodeText] = streamMatch;
      const source = DETAIL_PAYLOAD.sources.find(
        (entry) => String(entry.source_id) === sourceIdText,
      );
      const episode = source?.episodes.find(
        (entry) => entry.number === Number(episodeText),
      );
      if (!source || !episode) {
        return jsonResponse(
          { error: "This source does not offer that episode" },
          { ok: false, status: 404 },
        );
      }
      return jsonResponse({
        anime_id: animeId,
        source_id: source.source_id,
        episode: episode.number,
        label: episode.label,
        direct_url: `https://cdn.test/vip-stream.mp4?source=${sourceIdText}&episode=${episodeText}`,
        referer: "https://yyds.test/embed",
        session_id: `test-session-${sourceIdText}-${episodeText}`,
      });
    }

    const detailMatch = url.match(/^\/api\/anime\/(\d+)$/);
    if (detailMatch && method === "GET") {
      const detail = makeDetailFor(detailMatch[1]);
      if (!detail) {
        return jsonResponse(
          { error: "Anime 404404 was not found on the source site" },
          { ok: false, status: 404 },
        );
      }
      return jsonResponse(detail);
    }

    if (url === "/api/stars" && method === "POST") {
      const { anime_id: animeId } = JSON.parse(options.body);
      const item =
        ITEMS.find((entry) => animeIdOf(entry) === animeId) ||
        searchItems.find((entry) => entry.anime_id === animeId);
      if (!item) {
        return jsonResponse(
          { error: "Anime is not in the weekly catalog" },
          { ok: false, status: 404 },
        );
      }
      const existing = currentLibrary.stars.find(
        (star) => star.anime_id === animeId,
      );
      if (existing) {
        return jsonResponse({
          created: false,
          star: existing,
          queued_download: null,
          library: currentLibrary,
        });
      }
      const star = makeStar(item);
      const queued = starQueuedDownload
        ? makeDownload(item, starQueuedDownload)
        : null;
      currentLibrary = makeLibrary({
        stars: [star, ...currentLibrary.stars],
        downloads: queued
          ? [queued, ...currentLibrary.downloads]
          : currentLibrary.downloads,
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
      });
      return jsonResponse(
        {
          created: true,
          star,
          queued_download: queued,
          library: currentLibrary,
        },
        { status: 201 },
      );
    }

    if (url.startsWith("/api/stars/") && method === "DELETE") {
      const animeId = decodeURIComponent(url.split("/").pop());
      const existed = currentLibrary.stars.some(
        (star) => star.anime_id === animeId,
      );
      currentLibrary = makeLibrary({
        stars: currentLibrary.stars.filter(
          (star) => star.anime_id !== animeId,
        ),
        downloads: currentLibrary.downloads,
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
      });
      return existed
        ? jsonResponse({ removed: true, library: currentLibrary })
        : jsonResponse(
            { error: "Anime is not starred" },
            { ok: false, status: 404 },
          );
    }

    if (url === "/api/monitor/check" && method === "POST") {
      currentLibrary = {
        ...currentLibrary,
        monitor: {
          ...currentLibrary.monitor,
          last_run_at: "2026-12-21T05:30:00+00:00",
          last_summary: monitorResult,
        },
      };
      return jsonResponse({ result: monitorResult, library: currentLibrary });
    }

    if (url === "/api/downloads" && method === "POST") {
      const body = JSON.parse(options.body);
      const item = ITEMS.find((entry) => animeIdOf(entry) === body.anime_id);
      if (!item) {
        return jsonResponse(
          { error: "Anime is not in the weekly catalog" },
          { ok: false, status: 404 },
        );
      }
      const queued = [];
      const existing = [];
      let downloads = [...currentLibrary.downloads];
      const numbers = [...new Set(body.episodes)].sort((a, b) => a - b);
      for (const number of numbers) {
        const found = downloads.find(
          (job) =>
            job.anime_id === body.anime_id && job.episode === number,
        );
        if (found) {
          if (found.status === "failed") {
            const requeued = {
              ...found,
              status: "queued",
              progress: 0,
              bytes_downloaded: 0,
              bytes_total: null,
              file_path: null,
              file_name: null,
              source: null,
              source_id: null,
              source_url: null,
              requested_source_id: body.source_id,
              episode_label:
                body.labels?.[String(number)] || found.episode_label,
              error: null,
              started_at: null,
              completed_at: null,
            };
            downloads = downloads.map((job) =>
              job.id === found.id ? requeued : job,
            );
            queued.push(requeued);
          } else {
            existing.push(found);
          }
          continue;
        }
        queueSequence += 1;
        const job = makeDownload(item, {
          id: `${body.anime_id}-${number}-mock-${queueSequence}`,
          episode: number,
          episode_label:
            body.labels?.[String(number)] || `Episode ${number}`,
          requested_source_id: body.source_id,
        });
        downloads.push(job);
        queued.push(job);
      }
      currentLibrary = makeLibrary({
        stars: currentLibrary.stars,
        downloads,
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
      });
      return jsonResponse(
        { queued, existing, library: currentLibrary },
        { status: queued.length > 0 ? 201 : 200 },
      );
    }

    if (url.endsWith("/retry") && method === "POST") {
      const jobId = decodeURIComponent(url.split("/").at(-2));
      const job = currentLibrary.downloads.find((entry) => entry.id === jobId);
      if (!job) {
        return jsonResponse(
          { error: "Download job was not found" },
          { ok: false, status: 404 },
        );
      }
      if (job.status !== "failed") {
        return jsonResponse(
          { error: "Only failed downloads can be retried" },
          { ok: false, status: 409 },
        );
      }
      const updatedJob = {
        ...job,
        status: "queued",
        progress: 0,
        bytes_downloaded: 0,
        error: null,
        started_at: null,
        completed_at: null,
      };
      currentLibrary = makeLibrary({
        stars: currentLibrary.stars,
        downloads: currentLibrary.downloads.map((entry) =>
          entry.id === jobId ? updatedJob : entry,
        ),
        config: currentLibrary.config,
        monitor: currentLibrary.monitor,
      });
      return jsonResponse({ job: updatedJob, library: currentLibrary });
    }

    throw new Error(`Unhandled mock request: ${method} ${url}`);
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete navigator.sendBeacon;
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", "#f3eee4");
});

describe("Anime Watcher frontend", () => {
  it("loads and renders the catalog, then filters by day and search", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);

    expect(
      screen.getByRole("heading", { name: /Setting the stage/i }),
    ).toBeInTheDocument();

    expect(
      await screen.findByRole("heading", { name: /This week,\s*in motion/i }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/anime",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    expect(container.querySelectorAll(".anime-card")).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveTextContent(
      "3 titles across 2 update days",
    );

    await user.click(
      screen.getByRole("button", { name: "今天 (月曜日): 2 titles" }),
    );
    expect(container.querySelectorAll(".anime-card")).toHaveLength(2);
    expect(screen.getByText("战车椅子")).toBeInTheDocument();
    expect(screen.queryByText("PV Show")).not.toBeInTheDocument();

    const search = screen.getByRole("searchbox", {
      name: "Search anime titles and episodes",
    });
    await user.type(search, "完结");
    await waitFor(() =>
      expect(container.querySelectorAll(".anime-card")).toHaveLength(1),
    );
    expect(screen.getByText("战车椅子")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await user.click(
      screen.getByRole("button", { name: "All update days: 3 titles" }),
    );
    await user.type(search, "PV");
    await waitFor(() =>
      expect(container.querySelectorAll(".anime-card")).toHaveLength(1),
    );
    expect(screen.getByText("PV Show")).toBeInTheDocument();
    expect(screen.getByText("PV")).toBeInTheDocument();
  });

  it("shows an empty state and resets all filters", async () => {
    installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const search = screen.getByRole("searchbox");
    await user.type(search, "no-such-anime");

    const emptyHeading = await screen.findByRole("heading", {
      name: "No titles in this frame.",
    });
    expect(emptyHeading).toBeInTheDocument();
    expect(container.querySelectorAll(".anime-card")).toHaveLength(0);

    await user.click(
      within(emptyHeading.closest(".empty-state")).getByRole("button", {
        name: "Clear all filters",
      }),
    );
    expect(container.querySelectorAll(".anime-card")).toHaveLength(3);
    expect(search).toHaveValue("");
  });

  it("handles a failed API request and recovers on retry", async () => {
    const fetchMock = installApiMock({ failInitialLoad: true });
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "The signal dropped." }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/catalog service could not be reached/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: /This week/i }),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/api/anime"),
    ).toHaveLength(2);
  });

  it("surfaces an API error message instead of a blank page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (url === "/api/anime") {
          return jsonResponse(
            { error: "No scrape export was found. Run the crawler." },
            { ok: false, status: 503 },
          );
        }
        return jsonResponse(makeLibrary());
      }),
    );
    render(<App />);

    expect(
      await screen.findByText(/No scrape export was found/),
    ).toBeInTheDocument();
  });

  it("focuses search with the slash shortcut and clears it with Escape", async () => {
    installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const search = screen.getByRole("searchbox");
    await user.keyboard("/");
    expect(search).toHaveFocus();
    await user.type(search, "abc");
    expect(search).toHaveValue("abc");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
  });

  it("renders useful link metadata and download controls", async () => {
    installApiMock();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const animeLinks = screen.getAllByRole("link", {
      name: /View anime details/,
    });
    expect(animeLinks).toHaveLength(3);
    expect(animeLinks[0]).toHaveAttribute(
      "href",
      "/anime/20260336",
    );
    expect(animeLinks[0]).not.toHaveAttribute("target");

    expect(
      screen.queryByRole("link", { name: /Download CSV/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /^Source$/ }),
    ).not.toBeInTheDocument();
  });

  it("stars and unstars an anime from its card", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const starButton = screen.getByRole("button", {
      name: "Star 龙珠超 比鲁斯",
    });
    expect(starButton).toHaveAttribute("aria-pressed", "false");
    await user.click(starButton);

    const unstarButton = await screen.findByRole("button", {
      name: "Unstar 龙珠超 比鲁斯",
    });
    expect(unstarButton).toHaveAttribute("aria-pressed", "true");
    expect(unstarButton.closest(".anime-card")).toHaveClass("is-starred");
    expect(
      screen.getByRole("button", { name: "Open starred library (1 starred)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Starred “龙珠超 比鲁斯”\. New episodes will be downloaded/),
    ).toBeInTheDocument();

    const starCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/stars" && options.method === "POST",
    );
    expect(JSON.parse(starCall[1].body)).toEqual({ anime_id: "20260336" });
    expect(starCall[1].headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    });

    await user.click(unstarButton);
    expect(
      await screen.findByRole("button", { name: "Star 龙珠超 比鲁斯" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "Open starred library (0 starred)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Removed “龙珠超 比鲁斯” from your starred anime/),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/stars/20260336" && options.method === "DELETE",
      ),
    ).toBe(true);
  });

  it("reports when starring queues the current episode for download", async () => {
    installApiMock({ starQueuedDownload: { episode: 11, episode_label: "第11集" } });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }));
    expect(
      await screen.findByText(
        /Starred “龙珠超 比鲁斯”\. Episode 11 is queued for download\./,
      ),
    ).toBeInTheDocument();
  });

  it("shows a toast when starring fails", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    fetchMock.mockImplementationOnce(async () =>
      jsonResponse(
        { error: "The source site is temporarily unavailable." },
        { ok: false, status: 502 },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }));

    expect(
      await screen.findByText("The source site is temporarily unavailable."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("opens the starred library, shows download progress, and retries a failed job", async () => {
    const star = makeStar(ITEMS[0], {
      latest_episode: 12,
      latest_label: "第12集",
      last_seen_episode: 12,
    });
    const downloading = makeDownload(ITEMS[0], {
      id: "job-downloading",
      episode: 13,
      status: "downloading",
      progress: 0.42,
      bytes_downloaded: 1048576,
      bytes_total: 5242880,
      source: "wjm3u8",
      started_at: "2026-12-21T04:31:00+00:00",
    });
    const failed = makeDownload(ITEMS[1], {
      id: "job-failed",
      status: "failed",
      error: "All sources failed",
      completed_at: "2026-12-21T04:35:00+00:00",
    });
    const completed = makeDownload(ITEMS[0], {
      id: "job-completed",
      episode: 12,
      episode_label: "第12集",
      status: "completed",
      progress: 1,
      bytes_downloaded: 2000000,
      bytes_total: 2000000,
      file_path:
        "/tmp/anime-downloads/龙珠超 比鲁斯/龙珠超 比鲁斯-Episode-12.mp4",
      file_name: "龙珠超 比鲁斯-Episode-12.mp4",
      source: "wjm3u8",
      completed_at: "2026-12-21T04:34:00+00:00",
    });
    const fetchMock = installApiMock({
      library: makeLibrary({
        stars: [star],
        downloads: [downloading, failed, completed],
        monitor: {
          last_run_at: "2026-12-21T04:30:00+00:00",
          last_summary: {
            checked: 1,
            new_episodes: 1,
            queued: 1,
            errors: 0,
          },
        },
      }),
      monitorResult: { checked: 1, new_episodes: 0, queued: 0, errors: 0 },
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const opener = screen.getByRole("button", {
      name: "Open starred library (1 starred)",
    });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Starred & saved.",
    });
    expect(
      within(dialog).getByRole("link", { name: "龙珠超 比鲁斯" }),
    ).toHaveAttribute("href", "http://www.agedm.io/detail/20260336");
    expect(within(dialog).getByText("Starred anime")).toBeInTheDocument();
    expect(within(dialog).getByText("Downloads")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("progressbar", {
        name: "Downloading 龙珠超 比鲁斯, episode 13",
      }),
    ).toHaveAttribute("aria-valuenow", "42");
    expect(within(dialog).getByText(/All sources failed/)).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "/tmp/anime-downloads/龙珠超 比鲁斯/龙珠超 比鲁斯-Episode-12.mp4",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("/tmp/anime-downloads"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Free space")).toBeInTheDocument();
    expect(
      within(dialog).getByText("300 GB available of 500 GB"),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText("config.json")).toHaveLength(2);
    expect(
      within(dialog).getByText("{anime_name}-Episode-{episode}.mp4"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Wait for the next new episode"),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: "Retry download" }),
    );
    expect(await within(dialog).findByText("Queued")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/downloads/job-failed/retry" &&
          options.method === "POST",
      ),
    ).toBe(true);

    await user.click(
      within(dialog).getByRole("button", { name: "Check now" }),
    );
    expect(
      await screen.findByText("Check complete — no new episodes yet."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Last checked .*2026/),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: "Close starred library" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/monitor/check" && options.method === "POST",
      ),
    ).toBe(true);
  });

  it("removes a star from inside the library drawer", async () => {
    const star = makeStar(ITEMS[0]);
    installApiMock({ library: makeLibrary({ stars: [star] }) });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(
      screen.getByRole("button", { name: "Open starred library (1 starred)" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Starred & saved.",
    });
    await user.click(
      within(dialog).getByRole("button", {
        name: "Remove 龙珠超 比鲁斯 from starred library",
      }),
    );

    expect(
      await within(dialog).findByText("No starred anime yet."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open starred library (0 starred)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("opens anime details, switches source and episode, and watches", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    expect(window.location.pathname).toBe("/anime/20260336");
    expect(
      await screen.findByRole("heading", {
        name: "龙珠超 比鲁斯",
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/与魔人布欧的壮烈战斗过去数年/),
    ).toBeInTheDocument();
    expect(screen.getByText("Original creator")).toBeInTheDocument();
    expect(screen.getByText("鸟山明")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /dragonball-super\.com/ }),
    ).toHaveAttribute("href", "https://dragonball-super.com/");

    const firstPlayer = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第11集 via 无尽",
    );
    expect(firstPlayer.tagName).toBe("VIDEO");
    expect(firstPlayer).toHaveAttribute(
      "src",
      "https://cdn.test/vip-stream.mp4?source=4&episode=11",
    );
    expect(document.querySelector("iframe")).not.toBeInTheDocument();
    const firstSitePlayer = firstPlayer.closest(".site-player");
    expect(firstSitePlayer).not.toBeNull();
    expect(
      within(firstSitePlayer).getByRole("button", { name: "Play" }),
    ).toBeInTheDocument();
    expect(
      within(firstSitePlayer).getByRole("button", { name: "Enter fullscreen" }),
    ).toBeInTheDocument();
    const wujinSource = screen.getByRole("button", {
      name: "无尽 — 5 episodes",
    });
    expect(wujinSource).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "VIP 西瓜 — 4 episodes" }),
    ).toHaveAttribute("aria-pressed", "false");
    const firstGroup = screen.getByRole("group", {
      name: "Episodes available on 无尽",
    });
    expect(within(firstGroup).getAllByRole("button")).toHaveLength(5);
    expect(within(firstGroup).getAllByRole("checkbox")).toHaveLength(5);

    await user.click(
      within(firstGroup).getByRole("checkbox", {
        name: "Select 第10集 for download",
      }),
    );
    expect(
      screen.getByText("1 episode selected from 无尽"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "VIP 西瓜 — 4 episodes" }),
    );
    const vipPlayer = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第04集 via 西瓜",
    );
    expect(vipPlayer).toHaveAttribute(
      "src",
      "https://cdn.test/vip-stream.mp4?source=1&episode=4",
    );
    expect(vipPlayer.tagName).toBe("VIDEO");
    expect(vipPlayer).not.toHaveAttribute("controls");
    expect(vipPlayer.closest(".site-player")).not.toBeNull();
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/stream/cache/test-session-4-11" &&
          options.method === "DELETE",
      ),
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "VIP 西瓜 — 4 episodes" }),
    ).toHaveAttribute("aria-pressed", "true");
    const vipGroup = screen.getByRole("group", {
      name: "Episodes available on 西瓜",
    });
    expect(within(vipGroup).getAllByRole("checkbox")).toHaveLength(4);
    expect(
      within(vipGroup).queryByRole("checkbox", {
        name: "Select 第10集 for download",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Select episodes above to download them"),
    ).toBeInTheDocument();

    await user.click(
      within(vipGroup).getByRole("button", { name: "第02集" }),
    );
    const secondPlayer = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第02集 via 西瓜",
    );
    expect(secondPlayer).toHaveAttribute(
      "src",
      "https://cdn.test/vip-stream.mp4?source=1&episode=2",
    );
    expect(secondPlayer.tagName).toBe("VIDEO");
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/stream/cache/test-session-1-4" &&
          options.method === "DELETE",
      ),
    ).toBe(true);

    const watchCalls = fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.endsWith("/watch"));
    expect(watchCalls).toEqual([]);
    const streamCalls = fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.endsWith("/stream"));
    expect(streamCalls).toEqual(
      expect.arrayContaining([
        "/api/anime/20260336/sources/4/episodes/11/stream",
        "/api/anime/20260336/sources/1/episodes/4/stream",
        "/api/anime/20260336/sources/1/episodes/2/stream",
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Star anime" }));
    expect(
      await screen.findByRole("button", { name: "Starred" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Open starred library (1 starred)" }),
    ).toBeInTheDocument();

    await user.click(
      within(
        screen.getByRole("navigation", { name: "Breadcrumb" }),
      ).getByRole("link", { name: "Weekly index" }),
    );
    expect(window.location.pathname).toBe("/");
    expect(
      await screen.findByRole("heading", { name: /This week/i }),
    ).toBeInTheDocument();
  });

  it("remembers the watched position for an episode and resumes it on reopen", async () => {
    installApiMock();
    const playSpy = vi
      .spyOn(window.HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    const firstVideo = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第11集 via 无尽",
    );
    Object.defineProperty(firstVideo, "duration", {
      configurable: true,
      value: 1440,
    });
    fireEvent.loadedMetadata(firstVideo);
    firstVideo.currentTime = 321;
    fireEvent.timeUpdate(firstVideo);

    const episodeGroup = screen.getByRole("group", {
      name: "Episodes available on 无尽",
    });
    await user.click(within(episodeGroup).getByRole("button", { name: "第10集" }));
    await screen.findByTitle("Watch 龙珠超 比鲁斯 — 第10集 via 无尽");
    await user.click(within(episodeGroup).getByRole("button", { name: "第11集" }));

    const reopenedVideo = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第11集 via 无尽",
    );
    expect(reopenedVideo).not.toBe(firstVideo);
    expect(container.querySelectorAll("video")).toHaveLength(1);
    Object.defineProperty(reopenedVideo, "duration", {
      configurable: true,
      value: 1440,
    });
    fireEvent.loadedMetadata(reopenedVideo);

    expect(reopenedVideo.currentTime).toBe(321);
    expect(screen.getByText("Resumed from 5:21")).toBeInTheDocument();
    playSpy.mockRestore();
  });

  it("opens the daily recommendations page, filters picks, stars one, and opens it", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(screen.getByRole("link", { name: "Recommendations" }));
    expect(window.location.pathname).toBe("/recommendations");
    expect(
      await screen.findByRole("heading", {
        name: /Picked for today/i,
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Recommendations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/recommendations"),
    ).toBe(true);
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      3,
    );
    expect(container.querySelector(".recommend-summary")).toHaveTextContent(
      "3 picks from 2 source pages",
    );

    await user.type(
      screen.getByRole("searchbox", { name: "Filter recommendations" }),
      "剑姬",
    );
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("link", {
        name: /剑姬神圣谭 — \[TV 01-12\]\. View anime details/,
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Clear recommendation filter" }),
    );
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      3,
    );

    await user.click(screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }));
    expect(
      await screen.findByRole("button", { name: "Unstar 龙珠超 比鲁斯" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    expect(window.location.pathname).toBe("/anime/20260336");
    expect(
      await screen.findByRole("heading", { name: "龙珠超 比鲁斯", level: 1 }),
    ).toBeInTheDocument();
  });

  it("opens the full catalog page, searches, filters, stars, and opens a title", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(screen.getByRole("link", { name: "Catalog" }));
    expect(window.location.pathname).toBe("/catalog");
    expect(
      await screen.findByRole("heading", {
        name: "Every title, one shelf.",
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Catalog" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/catalog"),
    ).toBe(true);
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      3,
    );
    expect(container.querySelector(".catalog-results-head")).toHaveTextContent(
      "3 titles in the archive · showing 1–3",
    );
    expect(container.querySelector(".catalog-page-indicator")).toHaveTextContent(
      "Page 1 of 1",
    );

    const search = screen.getByRole("searchbox", {
      name: "Search the full catalog",
    });
    await user.type(search, "剑姬");
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("link", {
        name: /剑姬神圣谭 — \[TV 01-12\]\. View anime details/,
      }),
    ).toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).get("q")).toBe("剑姬");
    await user.click(
      screen.getByRole("button", { name: "Clear catalog search" }),
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      3,
    );

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Filter by genre" }),
      "奇幻",
    );
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      1,
    );
    expect(
      new URLSearchParams(window.location.search).get("genre"),
    ).toBe("奇幻");
    expect(
      container.querySelector(".catalog-results-head"),
    ).toHaveTextContent("1 title match these filters · showing 1–1");

    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(container.querySelectorAll(".catalog-grid .anime-card")).toHaveLength(
      3,
    );
    expect(window.location.search).toBe("");

    await user.click(screen.getByRole("button", { name: "Star 龙珠超 比鲁斯" }));
    expect(
      await screen.findByRole("button", { name: "Unstar 龙珠超 比鲁斯" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    expect(window.location.pathname).toBe("/anime/20260336");
    expect(
      await screen.findByRole("heading", { name: "龙珠超 比鲁斯", level: 1 }),
    ).toBeInTheDocument();
  });

  it("collapses header actions into an accessible responsive menu", async () => {
    installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    const menu = document.getElementById("header-actions-menu");
    expect(menu).not.toHaveClass("is-open");
    expect(menu).toHaveTextContent("Catalog");
    expect(menu).toHaveTextContent("Recommendations");
    expect(menu).toHaveTextContent("Downloads");
    expect(menu).toHaveTextContent("History");
    expect(menu).toHaveTextContent("Search");
    expect(menu).toHaveTextContent("Starred");
    expect(menu).toHaveTextContent("Dark theme");

    const openButton = screen.getByRole("button", {
      name: "Open navigation menu",
    });
    expect(openButton).toHaveAttribute("aria-expanded", "false");
    expect(openButton).toHaveAttribute("aria-controls", "header-actions-menu");

    await user.click(openButton);
    expect(
      screen.getByRole("button", { name: "Close navigation menu" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(menu).toHaveClass("is-open");

    await user.click(within(menu).getByRole("link", { name: "Full catalog" }));
    expect(window.location.pathname).toBe("/catalog");
    expect(
      screen.getByRole("button", { name: "Open navigation menu" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(menu).not.toHaveClass("is-open");

    await user.click(
      screen.getByRole("button", { name: "Open navigation menu" }),
    );
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("button", { name: "Open navigation menu" }),
    ).toHaveAttribute("aria-expanded", "false");

    await user.click(
      screen.getByRole("button", { name: "Open navigation menu" }),
    );
    await user.click(
      within(menu).getByRole("button", {
        name: /Switch to (light|dark) theme/i,
      }),
    );
    expect(
      screen.getByRole("button", { name: "Close navigation menu" }),
    ).toHaveAttribute("aria-expanded", "true");
    await user.click(
      screen.getByRole("heading", {
        name: "Every title, one shelf.",
        level: 1,
      }),
    );
    expect(
      screen.getByRole("button", { name: "Open navigation menu" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(menu).not.toHaveClass("is-open");

    await user.click(
      screen.getByRole("button", { name: "Open navigation menu" }),
    );
    await user.click(within(menu).getByRole("button", { name: "Search all anime" }));
    expect(window.location.pathname).toBe("/search");
    expect(
      screen.getByRole("button", { name: "Open navigation menu" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("opens watch history and continues the selected episode from the record", async () => {
    recordWatchEntry({
      key: "20260336:1",
      animeId: "20260336",
      animeTitle: "龙珠超 比鲁斯",
      episode: 1,
      episodeLabel: "第01集",
      coverUrl: "https://img.test/1.jpg",
      sourceId: 4,
      sourceName: "无尽",
      watchedAt: Date.now(),
      position: 120,
      duration: 1440,
    });
    installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(screen.getByRole("link", { name: "History" }));
    expect(window.location.pathname).toBe("/history");
    expect(
      await screen.findByRole("heading", {
        name: "Pick up where you left off.",
        level: 1,
      }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".history-item")).toHaveLength(1);
    expect(screen.getByText("第01集")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", {
        name: "龙珠超 比鲁斯 watch progress",
      }),
    ).toHaveAttribute("aria-valuenow", "8");

    await user.click(
      screen.getByRole("link", {
        name: "Continue watching 龙珠超 比鲁斯 — 第01集",
      }),
    );
    expect(window.location.pathname).toBe("/anime/20260336");
    expect(new URLSearchParams(window.location.search).get("episode")).toBe("1");
    expect(new URLSearchParams(window.location.search).get("source")).toBe("4");
    const video = await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第01集 via 无尽",
    );
    expect(video).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("group", { name: "Episodes available on 无尽" }),
      ).getByRole("button", { name: "第01集" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("shows related and recommended anime and opens a recommendation in-app", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });
    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    await screen.findByRole("heading", {
      name: "龙珠超 比鲁斯",
      level: 1,
    });

    expect(
      screen.getByRole("heading", { name: "Related anime" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "鬼灭之刃" }),
    ).toHaveAttribute("href", "/anime/20190026");
    expect(
      screen.getByRole("heading", { name: "You may also like" }),
    ).toBeInTheDocument();
    const recommended = screen.getByRole("link", {
      name: /龙珠旧剧场版/,
    });
    expect(recommended).toHaveAttribute("href", "/anime/777777");
    expect(recommended).toHaveTextContent("全集");
    expect(
      screen.queryByText("[NULL]"),
    ).not.toBeInTheDocument();

    await user.click(recommended);
    expect(window.location.pathname).toBe("/anime/777777");
    expect(
      await screen.findByRole("heading", { level: 1, name: "龙珠旧剧场版" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Related anime" }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/anime/777777"),
    ).toBe(true);
  });

  it("offers a collapsible anime introduction and photo toggle for the responsive watch layout", async () => {
    installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });
    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    await screen.findByRole("heading", {
      name: "龙珠超 比鲁斯",
      level: 1,
    });
    const toggle = screen.getByRole("button", {
      name: /Introduction/i,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", "detail-hero-content");
    const hero = toggle.closest(".detail-hero");
    expect(hero).not.toHaveClass("is-open");
    expect(document.getElementById("detail-hero-content")).toContainElement(
      screen.getByRole("heading", { level: 1, name: "龙珠超 比鲁斯" }),
    );
    const intro = document.getElementById("detail-hero-content");
    expect(
      within(intro).getByRole("heading", { name: "About this anime" }),
    ).toBeInTheDocument();
    expect(within(intro).getByText("Original title")).toBeInTheDocument();
    expect(
      within(intro).getByRole("link", { name: /dragonball-super\.com/ }),
    ).toHaveAttribute("href", "https://dragonball-super.com/");
    expect(document.querySelector(".detail-information")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(hero).toHaveClass("is-open");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(hero).not.toHaveClass("is-open");
  });

  it("keeps the star action outside the collapsible introduction on narrow screens", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query) => ({
        matches: query === "(max-width: 760px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });
    await user.click(
      screen.getByRole("link", {
        name: /龙珠超 比鲁斯 — 第11集\. View anime details/,
      }),
    );
    await screen.findByRole("heading", {
      name: "龙珠超 比鲁斯",
      level: 1,
    });

    const intro = document.getElementById("detail-hero-content");
    const starButton = screen.getByRole("button", { name: "Star anime" });
    expect(intro).not.toContainElement(starButton);
    expect(starButton.closest(".detail-mobile-head")).toBeInTheDocument();

    await user.click(starButton);
    expect(
      await screen.findByRole("button", { name: "Starred" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("releases temporary playback cache on page hide and player unmount", async () => {
    window.history.replaceState({}, "", "/anime/20260336");
    const fetchMock = installApiMock();
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true,
      value: sendBeacon,
    });
    const { unmount } = render(<App />);

    await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第11集 via 无尽",
    );
    window.dispatchEvent(new Event("pagehide"));
    expect(sendBeacon).toHaveBeenCalledWith(
      "/api/stream/cache/test-session-4-11/release",
    );

    unmount();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/stream/cache/test-session-4-11",
        expect.objectContaining({ method: "DELETE", keepalive: true }),
      ),
    );
    delete navigator.sendBeacon;
  });

  it("selects episodes and queues manual downloads from the chosen source", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });
    await user.click(
      screen.getByRole("link", { name: /龙珠超 比鲁斯.*View anime details/ }),
    );
    await screen.findByTitle(
      "Watch 龙珠超 比鲁斯 — 第11集 via 无尽",
    );

    const downloadButton = screen.getByRole("button", {
      name: "Download selected",
    });
    expect(downloadButton).toBeDisabled();
    await user.click(
      screen.getByRole("checkbox", {
        name: "Select 第10集 for download",
      }),
    );
    await user.click(
      screen.getByRole("checkbox", {
        name: "Select 第11集 for download",
      }),
    );
    expect(
      screen.getByText("2 episodes selected from 无尽"),
    ).toBeInTheDocument();
    expect(downloadButton).toBeEnabled();

    await user.click(downloadButton);
    expect(
      await screen.findByText("Queued 2 episodes from 无尽."),
    ).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(
      ([url, options]) =>
        url === "/api/downloads" && options.method === "POST",
    );
    expect(JSON.parse(call[1].body)).toEqual({
      anime_id: "20260336",
      episodes: [10, 11],
      source_id: 4,
      labels: { 10: "第10集", 11: "第11集" },
    });
    expect(
      screen.getByRole("checkbox", {
        name: "Select 第10集 for download",
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: "Select 第11集 for download",
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Download selected" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /View downloads/ }));
    const dialog = await screen.findByRole("dialog", {
      name: "Starred & saved.",
    });
    expect(within(dialog).getAllByText("Queued")).toHaveLength(2);
    expect(within(dialog).getByText("2 active")).toBeInTheDocument();
    expect(within(dialog).getAllByText("龙珠超 比鲁斯")).toHaveLength(2);
  });

  it("loads a detail URL directly and recovers gracefully from a missing anime", async () => {
    window.history.replaceState({}, "", "/anime/404404");
    installApiMock();
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: "We couldn't load this anime.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/404404 was not found on the source site/),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("link", { name: "Back to weekly index" }),
    );
    expect(window.location.pathname).toBe("/");
    expect(
      await screen.findByRole("heading", { name: /This week/i }),
    ).toBeInTheDocument();
  });

  it("searches all anime, shows every match, and opens or stars non-weekly results", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(
      screen.getByRole("button", { name: "Search all anime" }),
    );
    expect(window.location.pathname).toBe("/search");
    expect(
      await screen.findByRole("heading", {
        name: "Start with a title, a genre, or a studio.",
      }),
    ).toBeInTheDocument();
    const searchInput = screen.getByRole("searchbox", {
      name: "Search all anime",
    });
    expect(searchInput).toHaveFocus();

    await user.type(searchInput, "龙珠");
    await user.click(screen.getByRole("button", { name: "Search all" }));
    expect(window.location.pathname).toBe("/search");
    expect(window.location.search).toBe("?q=%E9%BE%99%E7%8F%A0");
    expect(
      await screen.findByRole("heading", {
        name: /3 matches for “龙珠”/,
      }),
    ).toBeInTheDocument();

    expect(screen.getByRole("searchbox", { name: "Search all anime" })).toHaveValue(
      "龙珠",
    );
    expect(screen.getByText(/All 3 matching titles/)).toBeInTheDocument();
    expect(screen.getByText(/1 in this week’s index/)).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(screen.getByText("This week")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "龙珠旧剧场版" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "龙珠外传" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/一部不在本周列表中的龙珠旧剧场版/)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url]) => url === "/api/search?q=%E9%BE%99%E7%8F%A0",
      ),
    ).toBe(true);

    const oldCard = screen
      .getByRole("heading", { level: 3, name: "龙珠旧剧场版" })
      .closest("article");
    await user.click(
      within(oldCard).getByRole("button", { name: "Star 龙珠旧剧场版" }),
    );
    expect(
      await within(oldCard).findByRole("button", {
        name: "Unstar 龙珠旧剧场版",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Open starred library (1 starred)" }),
    ).toBeInTheDocument();
    const starCall = fetchMock.mock.calls.find(
      ([url, options]) => url === "/api/stars" && options.method === "POST",
    );
    expect(JSON.parse(starCall[1].body)).toEqual({ anime_id: "777777" });

    await user.click(
      screen.getByRole("link", {
        name: "View anime details: 龙珠旧剧场版",
      }),
    );
    expect(window.location.pathname).toBe("/anime/777777");
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "龙珠旧剧场版",
      }),
    ).toBeInTheDocument();
    const player = await screen.findByTitle(
      "Watch 龙珠旧剧场版 — 全集 via 无尽",
    );
    expect(player).toHaveAttribute(
      "src",
      "https://cdn.test/vip-stream.mp4?source=4&episode=1",
    );
    expect(player.tagName).toBe("VIDEO");
    expect(document.querySelector("iframe")).not.toBeInTheDocument();
    expect(
      screen.getByText(/一部不在本周列表中的龙珠旧剧场版/),
    ).toBeInTheDocument();

    await user.click(
      within(
        screen.getByRole("navigation", { name: "Breadcrumb" }),
      ).getByRole("link", { name: "Weekly index" }),
    );
    expect(window.location.pathname).toBe("/");
    expect(
      await screen.findByRole("heading", { name: /This week/i }),
    ).toBeInTheDocument();
  });

  it("shows a no-results state and lets search suggestions run a new query", async () => {
    window.history.replaceState(
      {},
      "",
      `/search?q=${encodeURIComponent("没有结果")}`,
    );
    installApiMock();
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: /0 matches for “没有结果”/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/All 0 matching titles/)).toBeInTheDocument();
    const emptyHeading = screen.getByRole("heading", {
      name: "No anime matched “没有结果”.",
    });
    const emptyPanel = emptyHeading.closest(".search-no-results");
    await user.click(
      within(emptyPanel).getByRole("button", { name: "龙珠" }),
    );

    expect(window.location.search).toBe("?q=%E9%BE%99%E7%8F%A0");
    expect(
      await screen.findByRole("heading", {
        name: /3 matches for “龙珠”/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search all anime" })).toHaveValue(
      "龙珠",
    );
  });

  it("recovers from a search error with Try again", async () => {
    window.history.replaceState({}, "", "/search?q=%E9%BE%99%E7%8F%A0");
    const fetchMock = installApiMock({ searchFailOnce: true });
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Search hit a dead end." }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Search service is temporarily unavailable."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", {
        name: /3 matches for “龙珠”/,
      }),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) => url.startsWith("/api/search?")),
    ).toHaveLength(2);
  });

  it("renders every matched search result without truncating the list in the UI", async () => {
    const manyItems = Array.from({ length: 31 }, (_, index) => ({
      ...SEARCH_ITEMS[2],
      anime_id: String(900000 + index),
      title: `批量结果 ${index + 1}`,
      detail_url: `http://www.agedm.io/detail/${900000 + index}`,
      cover_url: "",
      description: `第 ${index + 1} 个批量搜索结果。`,
      in_weekly_catalog: false,
    }));
    window.history.replaceState({}, "", "/search?q=all");
    installApiMock({ searchItems: manyItems });
    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", { name: /31 matches for “all”/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/All 31 matching titles/)).toBeInTheDocument();
    expect(container.querySelectorAll(".search-card")).toHaveLength(31);
  });

  it("opens the downloads page, switches anime and episodes, and plays the local file", async () => {
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    await user.click(screen.getByRole("link", { name: "Downloads" }));

    expect(
      await screen.findByRole("heading", { name: "Downloaded episodes." }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Downloads" }),
    ).toHaveAttribute("aria-current", "page");
    expect(window.location.pathname).toBe("/downloads");
    expect(
      screen.getByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2", { selector: ".downloads-stats dd" })).toBeInTheDocument();
    const summaryStats = screen.getByLabelText("Downloads summary");
    expect(within(summaryStats).getByText("Free space")).toBeInTheDocument();
    expect(within(summaryStats).getByText("300 GB")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Download drive usage" }),
    ).toHaveAttribute("aria-valuenow", "40");
    expect(
      fetchMock.mock.calls.filter(
        ([url, options]) =>
          url === "/api/downloads" && (options.method || "GET") === "GET",
      ),
    ).toHaveLength(1);
    expect(container.querySelector(".downloads-grid")).toBeInTheDocument();
    expect(container.querySelectorAll(".downloads-grid__item")).toHaveLength(2);
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^战车椅子 — 1 episode/ }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /^龙珠超 比鲁斯 — 2 episodes/ }),
    );

    let video = container.querySelector("video");
    expect(video).toHaveAttribute(
      "src",
      "/api/downloads/job-dragon-13/stream",
    );
    expect(video).not.toHaveAttribute("controls");
    const sitePlayer = video.closest(".site-player");
    expect(sitePlayer).not.toBeNull();
    expect(within(sitePlayer).getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(
      within(sitePlayer).getByRole("button", { name: "Enter fullscreen" }),
    ).toBeInTheDocument();
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video).toHaveAttribute(
      "title",
      "Watch 龙珠超 比鲁斯 — 第13集",
    );
    expect(
      screen.getByRole("button", {
        name: "Now playing 第13集 — 龙珠超 比鲁斯",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    const playerCard = container.querySelector(".downloads-player");
    const episodeSection = container.querySelector(".downloads-episodes");
    expect(
      playerCard.compareDocumentPosition(episodeSection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(
      screen.getByRole("button", {
        name: "Play 第12集 — 龙珠超 比鲁斯",
      }),
    );
    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        "/api/downloads/job-dragon-12/stream",
      ),
    );
    expect(
      screen.getByRole("button", {
        name: "Now playing 第12集 — 龙珠超 比鲁斯",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      new URLSearchParams(window.location.search).get("episode"),
    ).toBe("job-dragon-12");

    await user.click(screen.getByRole("button", { name: "All downloads" }));
    expect(
      await screen.findByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(window.location.search).toBe("");
    await user.click(
      screen.getByRole("button", { name: /^战车椅子 — 1 episode/ }),
    );
    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        "/api/downloads/job-chair-12/stream",
      ),
    );
    expect(
      screen.getByRole("group", {
        name: "Downloaded episodes of 战车椅子",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Now playing 第12集(完结) — 战车椅子",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      new URLSearchParams(window.location.search).get("anime"),
    ).toBe("20260303");
    expect(
      new URLSearchParams(window.location.search).get("episode"),
    ).toBe("job-chair-12");
    expect(
      screen.getByRole("link", { name: "Anime details" }),
    ).toHaveAttribute("href", "/anime/20260303");
  });

  it("deep-links to a selected downloaded episode and anime", async () => {
    window.history.replaceState(
      {},
      "",
      "/downloads?anime=20260303&episode=job-chair-12",
    );
    installApiMock();
    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: /Downloaded episodes/i,
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        "/api/downloads/job-chair-12/stream",
      ),
    );
    expect(
      screen.queryByRole("heading", { name: "Your library" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "战车椅子", level: 2 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Now playing 第12集(完结) — 战车椅子",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("merges active downloads into existing anime cards and keeps them playable", async () => {
    window.history.replaceState({}, "", "/downloads");
    const downloading = makeDownload(ITEMS[0], {
      id: "job-active-downloading",
      episode: 14,
      episode_label: "第14集",
      status: "downloading",
      progress: 0.42,
      bytes_downloaded: 1024 * 1024,
      bytes_total: 5 * 1024 * 1024,
      source: "wjm3u8",
      started_at: new Date(Date.now() - 10_000).toISOString(),
    });
    const queued = makeDownload(ITEMS[1], {
      id: "job-active-queued",
      episode: 13,
      episode_label: "第13集",
      status: "queued",
    });
    installApiMock({
      library: makeLibrary({ downloads: [queued, downloading] }),
    });
    const { container } = render(<App />);
    const user = userEvent.setup();

    await screen.findByRole("heading", { name: "Your library" });
    expect(
      screen.queryByRole("heading", { name: "Downloading now" }),
    ).not.toBeInTheDocument();
    expect(container.querySelectorAll(".downloads-grid__item")).toHaveLength(2);
    expect(
      screen.getByText("2", { selector: ".downloads-library__count" }),
    ).toBeInTheDocument();
    const activeCards = container.querySelectorAll(
      ".downloads-grid__item--downloading",
    );
    expect(activeCards).toHaveLength(2);
    expect(activeCards[0]).toHaveTextContent("龙珠超 比鲁斯");
    expect(activeCards[1]).toHaveTextContent("战车椅子");
    const downloadingCard = screen.getByRole("button", {
      name: /^龙珠超 比鲁斯 — 2 episodes.*downloading 第14集, 42%$/,
    });
    expect(downloadingCard).toHaveClass(
      "downloads-grid__card--downloading",
    );
    expect(downloadingCard).toHaveClass("downloads-grid__card--playable");
    expect(downloadingCard).toHaveTextContent("Downloading");
    expect(downloadingCard).toHaveTextContent("42%");
    expect(downloadingCard).toHaveTextContent(
      "2 episodes · 26 MB · Downloading 第14集",
    );
    expect(downloadingCard).toHaveTextContent(/\d+ KB\/s/);
    expect(
      screen.getByRole("progressbar", {
        name: "Downloading 龙珠超 比鲁斯, episode 14",
      }),
    ).toHaveAttribute("aria-valuenow", "42");
    const queuedCard = screen.getByRole("button", {
      name: /^战车椅子 — 1 episode.*queued 第13集$/,
    });
    expect(queuedCard).toHaveClass("downloads-grid__card--downloading");
    expect(queuedCard).toHaveClass("downloads-grid__card--playable");
    expect(queuedCard).toHaveTextContent("Queued");
    expect(queuedCard).toHaveTextContent("Waiting");
    expect(queuedCard).toHaveTextContent("Queued 第13集");
    expect(
      screen.getByRole("progressbar", {
        name: "Queued 战车椅子, episode 13",
      }),
    ).toHaveAttribute("aria-valuenow", "0");
    expect(
      screen.getAllByRole("button", { name: /^龙珠超 比鲁斯 —/ }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: /^战车椅子 —/ }),
    ).toHaveLength(1);

    await user.click(downloadingCard);
    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        "/api/downloads/job-dragon-13/stream",
      ),
    );
    expect(
      screen.getByRole("heading", { name: "龙珠超 比鲁斯", level: 2 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", {
        name: "Downloaded episodes of 龙珠超 比鲁斯",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2 episodes saved · 1 active"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Now playing 第13集 — 龙珠超 比鲁斯",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    const activeEpisode = screen.getByRole("group", {
      name: "Downloading 第14集, 42% — 龙珠超 比鲁斯",
    });
    expect(activeEpisode).toHaveTextContent("第14集");
    expect(activeEpisode).toHaveTextContent(/42% · \d+ KB\/s/);
    expect(
      within(activeEpisode).getByRole("progressbar", {
        name: "Downloading 龙珠超 比鲁斯, episode 14",
      }),
    ).toHaveAttribute("aria-valuenow", "42");
    expect(
      within(activeEpisode).queryByRole("button"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All downloads" }));
    await screen.findByRole("heading", { name: "Your library" });
    await user.click(
      screen.getByRole("button", {
        name: /^战车椅子 — 1 episode.*queued 第13集$/,
      }),
    );
    await waitFor(() =>
      expect(container.querySelector("video")).toHaveAttribute(
        "src",
        "/api/downloads/job-chair-12/stream",
      ),
    );
    const queuedEpisode = screen.getByRole("group", {
      name: "Queued 第13集 — 战车椅子",
    });
    expect(queuedEpisode).toHaveTextContent("Queued · Waiting");
    expect(
      within(queuedEpisode).getByRole("progressbar", {
        name: "Queued 战车椅子, episode 13",
      }),
    ).toHaveAttribute("aria-valuenow", "0");
  });

  it("shows downloading anime in the library grid even before any download completes", async () => {
    window.history.replaceState({}, "", "/downloads");
    const downloading = makeDownload(ITEMS[0], {
      id: "job-only-downloading",
      episode: 13,
      episode_label: "第13集",
      status: "downloading",
      progress: 0.8,
      bytes_downloaded: 4 * 1024 * 1024,
      bytes_total: 5 * 1024 * 1024,
    });
    installApiMock({
      library: makeLibrary({ downloads: [downloading] }),
      downloadedLibrary: {
        animes: [],
        summary: { anime_count: 0, episode_count: 0, total_bytes: 0 },
        storage: DOWNLOADED_PAYLOAD.storage,
      },
    });
    const { container } = render(<App />);

    await screen.findByRole("heading", { name: "Your library" });
    expect(
      screen.queryByRole("heading", {
        name: "Your offline shelf is waiting.",
      }),
    ).not.toBeInTheDocument();
    expect(container.querySelectorAll(".downloads-grid__item")).toHaveLength(1);
    expect(container.querySelectorAll(".downloads-grid__item--downloading")).toHaveLength(1);
    expect(
      screen.getByRole("progressbar", {
        name: "Downloading 龙珠超 比鲁斯, episode 13",
      }),
    ).toHaveAttribute("aria-valuenow", "80");
    expect(
      screen.getByRole("group", {
        name: "龙珠超 比鲁斯 — downloading 第13集, 80%",
      }),
    ).toHaveTextContent("Downloading 第13集 · 80%");
  });

  it("confirms deletion from the grid and returns to the remaining library", async () => {
    window.history.replaceState({}, "", "/downloads");
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);

    await screen.findByRole("heading", { name: "Your library" });
    const dragonDelete = screen.getByRole("button", {
      name: "Delete downloaded episodes of 龙珠超 比鲁斯",
    });
    await user.click(dragonDelete);

    let dialog = await screen.findByRole("dialog", {
      name: /Delete “龙珠超 比鲁斯”\?/,
    });
    expect(dialog).toHaveAccessibleDescription(
      /permanently deletes 2 downloaded episodes \(26 MB\)/,
    );
    expect(
      within(dialog).getByRole("button", { name: "Keep downloads" }),
    ).toHaveFocus();

    await user.click(
      within(dialog).getByRole("button", { name: "Keep downloads" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(dragonDelete).toHaveFocus();
    expect(
      screen.getByRole("button", { name: /^龙珠超 比鲁斯 — 2 episodes/ }),
    ).toBeInTheDocument();

    await user.click(dragonDelete);
    await screen.findByRole("dialog", {
      name: /Delete “龙珠超 比鲁斯”\?/,
    });
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await user.click(dragonDelete);
    dialog = await screen.findByRole("dialog", {
      name: /Delete “龙珠超 比鲁斯”\?/,
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: /^龙珠超 比鲁斯 —/ }),
    ).not.toBeInTheDocument();
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^战车椅子 — 1 episode/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(
      await screen.findByText(
        /Deleted “龙珠超 比鲁斯” from downloads and freed 26 MB\./,
      ),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/downloads/animes/20260336" &&
          options.method === "DELETE",
      ),
    ).toBe(true);

    await user.click(
      screen.getByRole("button", {
        name: "Delete downloaded episodes of 战车椅子",
      }),
    );
    dialog = await screen.findByRole("dialog", {
      name: /Delete “战车椅子”\?/,
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Your offline shelf is waiting.",
      }),
    ).toBeInTheDocument();
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(window.location.search).toBe("");
    const emptyStats = screen.getByLabelText("Downloads summary");
    expect(within(emptyStats).getByText("Anime").nextElementSibling).toHaveTextContent(
      "0",
    );
    expect(
      screen.getByText(
        /Deleted “战车椅子” from downloads and freed 18 MB\./,
      ),
    ).toBeInTheDocument();
  });

  it("shows a deletion error in the dialog and lets the user retry", async () => {
    window.history.replaceState({}, "", "/downloads");
    const fetchMock = installApiMock({ deleteAnimeFailure: true });
    const user = userEvent.setup();
    render(<App />);

    await screen.findByRole("heading", { name: "Your library" });
    await user.click(
      screen.getByRole("button", {
        name: "Delete downloaded episodes of 龙珠超 比鲁斯",
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: /Delete “龙珠超 比鲁斯”\?/,
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );

    expect(
      await within(dialog).findByRole("alert"),
    ).toHaveTextContent(
      "Cannot delete this anime while it has active downloads",
    );
    expect(
      screen.getByRole("button", { name: /^龙珠超 比鲁斯 — 2 episodes/ }),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: /^龙珠超 比鲁斯 —/ }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([url, options]) =>
          url === "/api/downloads/animes/20260336" &&
          options.method === "DELETE",
      ),
    ).toHaveLength(2);
  });

  it("deletes one downloaded episode, keeps the rest, then removes the empty anime", async () => {
    window.history.replaceState({}, "", "/downloads");
    const fetchMock = installApiMock();
    const user = userEvent.setup();
    const { container } = render(<App />);

    await screen.findByRole("heading", { name: "Your library" });
    await user.click(
      screen.getByRole("button", { name: /^龙珠超 比鲁斯 — 2 episodes/ }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "Delete downloaded episode 第12集 of 龙珠超 比鲁斯",
      }),
    );
    let dialog = await screen.findByRole("dialog", {
      name: /Delete “第12集”\?/,
    });
    expect(dialog).toHaveAccessibleDescription(
      /permanently deletes 第12集 of “龙珠超 比鲁斯” \(12 MB\)/,
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    expect(
      screen.queryByRole("button", {
        name: "Play 第12集 — 龙珠超 比鲁斯",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Now playing 第13集 — 龙珠超 比鲁斯",
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector("video")).toHaveAttribute(
      "src",
      "/api/downloads/job-dragon-13/stream",
    );
    expect(screen.getByText("1 episode saved")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "龙珠超 比鲁斯", level: 2 }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Deleted 第12集 of “龙珠超 比鲁斯” and freed 12 MB\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Delete downloaded episode 第12集 of 龙珠超 比鲁斯",
      }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Delete downloaded episode 第13集 of 龙珠超 比鲁斯",
      }),
    );
    dialog = await screen.findByRole("dialog", {
      name: /Delete “第13集”\?/,
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Delete permanently" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    expect(
      screen.queryByRole("button", { name: /^龙珠超 比鲁斯 —/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^战车椅子 — 1 episode/ }),
    ).toBeInTheDocument();
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
    expect(
      screen.getByText(
        /Deleted 第13集 of “龙珠超 比鲁斯” and freed 14 MB\./,
      ),
    ).toBeInTheDocument();
    const summaryStats = screen.getByLabelText("Downloads summary");
    expect(
      within(summaryStats).getByText("Episodes").nextElementSibling,
    ).toHaveTextContent("1");
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/downloads/episodes/job-dragon-12" &&
          options.method === "DELETE",
      ),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.some(
        ([url, options]) =>
          url === "/api/downloads/episodes/job-dragon-13" &&
          options.method === "DELETE",
      ),
    ).toBe(true);
  });

  it("shows a helpful empty state on the downloads page", async () => {
    window.history.replaceState({}, "", "/downloads");
    installApiMock({
      downloadedLibrary: {
        animes: [],
        summary: { anime_count: 0, episode_count: 0, total_bytes: 0 },
        storage: DOWNLOADED_PAYLOAD.storage,
      },
    });
    const user = userEvent.setup();
    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: "Your offline shelf is waiting.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Completed downloads will appear here/),
    ).toBeInTheDocument();
    const emptySummaryStats = screen.getByLabelText("Downloads summary");
    expect(within(emptySummaryStats).getByText("Free space")).toBeInTheDocument();
    expect(within(emptySummaryStats).getByText("300 GB")).toBeInTheDocument();
    expect(container.querySelector("video")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Choose an episode" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("link", { name: "Browse weekly anime" }),
    );
    expect(window.location.pathname).toBe("/");
    expect(
      await screen.findByRole("heading", { name: /This week/i }),
    ).toBeInTheDocument();
  });

  it("recovers from a downloads API error and can refresh the library", async () => {
    window.history.replaceState({}, "", "/downloads");
    const fetchMock = installApiMock({ failDownloads: true });
    const user = userEvent.setup();
    render(<App />);

    expect(
      await screen.findByRole("heading", {
        name: "We couldn't load your downloads.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The local downloads service is temporarily unavailable."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Refresh library" }),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(
          ([url, options]) =>
            url === "/api/downloads" && (options.method || "GET") === "GET",
        ),
      ).toHaveLength(3),
    );
    expect(
      screen.getByRole("heading", { name: "Your library" }),
    ).toBeInTheDocument();
  });

  it("shows a back-to-top button after scrolling down and scrolls back to top", async () => {
    installApiMock();
    const user = userEvent.setup();
    const originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      writable: true,
      value: 0,
    });
    const scrollSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      render(<App />);
      await screen.findByRole("heading", { name: /This week/i });

      expect(
        screen.queryByRole("button", { name: "Back to top" }),
      ).not.toBeInTheDocument();

      window.scrollY = 640;
      fireEvent.scroll(window);
      const button = screen.getByRole("button", { name: "Back to top" });
      expect(button).toHaveClass("is-visible");
      expect(button).toHaveAttribute("tabindex", "0");

      await user.click(button);
      expect(scrollSpy).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: "smooth",
      });

      window.scrollY = 0;
      fireEvent.scroll(window);
      expect(
        screen.queryByRole("button", { name: "Back to top" }),
      ).not.toBeInTheDocument();
    } finally {
      scrollSpy.mockRestore();
      if (originalScrollY) {
        Object.defineProperty(window, "scrollY", originalScrollY);
      } else {
        delete window.scrollY;
      }
    }
  });

  it("toggles the dark theme from the header, persists it, and restores it after a reload", async () => {
    installApiMock();
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    expect(document.documentElement.dataset.theme).toBe("light");
    const darkButton = screen.getByRole("button", {
      name: "Switch to dark theme",
    });
    expect(darkButton).toHaveAttribute("title", "Switch to dark theme");
    await user.click(darkButton);

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Search all anime" }));
    await screen.findByRole("searchbox", { name: "Search all anime" });
    expect(window.location.pathname).toBe("/search");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();

    // Simulate a reload: the DOM starts without a preset, but localStorage stays.
    unmount();
    delete document.documentElement.dataset.theme;
    document.documentElement.style.colorScheme = "";
    render(<App />);
    await screen.findByRole("searchbox", { name: "Search all anime" });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Switch to light theme" }),
    );
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    ).toBeInTheDocument();
  });

  it("starts in dark mode when the system prefers dark and nothing is saved", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query) => ({
        matches: query === "(prefers-color-scheme: dark)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    installApiMock();
    render(<App />);
    await screen.findByRole("heading", { name: /This week/i });

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
  });
});
