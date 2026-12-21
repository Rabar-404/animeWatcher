import { describe, expect, it } from "vitest";
import {
  classifyEpisode,
  displayEpisode,
  filterItems,
  formatBytes,
  formatSpeed,
  formatTimestamp,
  getAnimeId,
  groupByDay,
  posterInitials,
  splitDayLabel,
  stripProtocol,
} from "./catalog.js";

const ITEMS = [
  {
    title: "龙珠超 比鲁斯",
    detail_url: "http://www.agedm.io/detail/20260336",
    episode: "第11集",
    update_day: "今天 (月曜日)",
  },
  {
    title: "战车椅子",
    detail_url: "http://www.agedm.io/detail/20260303",
    episode: "第12集(完结)",
    update_day: "今天 (月曜日)",
  },
  {
    title: "PV Show",
    detail_url: "http://www.agedm.io/detail/20260305",
    episode: "pv",
    update_day: "昨天 (日曜日)",
  },
];

describe("day labels", () => {
  it("splits the main label from the weekday", () => {
    expect(splitDayLabel("今天 (月曜日)")).toEqual({
      main: "今天",
      weekday: "月曜日",
    });
    expect(splitDayLabel("2026-12-18 (金曜日)")).toEqual({
      main: "2026-12-18",
      weekday: "金曜日",
    });
  });

  it("leaves labels without parentheses intact", () => {
    expect(splitDayLabel("Today")).toEqual({ main: "Today", weekday: "" });
    expect(splitDayLabel(null)).toEqual({ main: "", weekday: "" });
  });
});

describe("filterItems", () => {
  it("filters by exact day and returns everything for all", () => {
    expect(filterItems(ITEMS, { day: "今天 (月曜日)" })).toHaveLength(2);
    expect(filterItems(ITEMS, { day: "all" })).toHaveLength(3);
  });

  it("searches titles, episode labels, ids, and combines tokens", () => {
    expect(filterItems(ITEMS, { query: "龙珠" })).toHaveLength(1);
    expect(filterItems(ITEMS, { query: "完结" })).toHaveLength(1);
    expect(filterItems(ITEMS, { query: "20260305" })[0].title).toBe("PV Show");
    expect(filterItems(ITEMS, { query: "战车 20260303" })).toHaveLength(1);
    expect(filterItems(ITEMS, { query: "龙珠 20260303" })).toHaveLength(0);
  });

  it("is case-insensitive and combines day with search", () => {
    expect(filterItems(ITEMS, { query: "pv" })).toHaveLength(1);
    expect(
      filterItems(ITEMS, { day: "今天 (月曜日)", query: "PV" }),
    ).toHaveLength(0);
  });

  it("returns every item for an empty or whitespace query", () => {
    expect(filterItems(ITEMS, { query: "   " })).toHaveLength(3);
  });
});

describe("groupByDay", () => {
  it("preserves source order and collects matching cards", () => {
    const groups = groupByDay(ITEMS);
    expect(groups.map((group) => group.label)).toEqual([
      "今天 (月曜日)",
      "昨天 (日曜日)",
    ]);
    expect(groups[0].items).toHaveLength(2);
    expect(groups[0].main).toBe("今天");
    expect(groups[1].weekday).toBe("日曜日");
  });
});

describe("card metadata", () => {
  it("extracts the numeric detail-page id", () => {
    expect(getAnimeId("http://www.agedm.io/detail/20260336")).toBe("20260336");
    expect(getAnimeId("http://www.agedm.io/other")).toBe("");
    expect(getAnimeId(null)).toBe("");
  });

  it("classifies episode badges", () => {
    expect(classifyEpisode("pv")).toBe("pv");
    expect(classifyEpisode("PV")).toBe("pv");
    expect(classifyEpisode("第11集")).toBe("episode");
    expect(classifyEpisode("第12集(完结)")).toBe("complete");
    expect(classifyEpisode("已完结")).toBe("complete");
    expect(classifyEpisode("暂缺")).toBe("pending");
    expect(classifyEpisode("")).toBe("pending");
    expect(classifyEpisode("特别篇")).toBe("other");
    expect(displayEpisode("pv")).toBe("PV");
    expect(displayEpisode("第11集")).toBe("第11集");
  });

  it("makes readable poster initials and strips URL protocols", () => {
    expect(posterInitials("龙珠超 比鲁斯")).toBe("龙珠");
    expect(posterInitials("BanG Dream!")).toBe("Ba");
    expect(posterInitials("")).toBe("AN");
    expect(stripProtocol("https://www.agedm.io/")).toBe("www.agedm.io");
  });

  it("formats valid timestamps and handles invalid input", () => {
    const formatted = formatTimestamp("2026-12-20T17:52:20+00:00");
    expect(formatted.date).toMatch(/2026/);
    expect(formatted.time).toMatch(/\d{2}:\d{2}/);
    expect(formatted.full).toContain(formatted.date);
    expect(formatTimestamp(null).full).toBe("Not available");
    expect(formatTimestamp("not-a-date").full).toBe("Not available");
  });

  it("formats download byte counts", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-4)).toBe("0 B");
    expect(formatBytes(null)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1048576)).toBe("1.0 MB");
    expect(formatBytes(15728640)).toBe("15 MB");
    expect(formatBytes(5 * 1024 ** 4)).toBe("5.0 TB");
  });

  it("formats download speeds", () => {
    expect(formatSpeed(0)).toBe("0 KB/s");
    expect(formatSpeed(-2)).toBe("0 KB/s");
    expect(formatSpeed(null)).toBe("0 KB/s");
    expect(formatSpeed(512)).toBe("512 B/s");
    expect(formatSpeed(1536)).toBe("1.5 KB/s");
    expect(formatSpeed(1048576)).toBe("1.0 MB/s");
  });
});
