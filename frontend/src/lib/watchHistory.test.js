import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_WATCH_HISTORY_RECORDS,
  WATCH_HISTORY_STORAGE_KEY,
  clearWatchHistory,
  readWatchHistory,
  recordWatchEntry,
  updateWatchHistoryProgress,
} from "./watchHistory.js";

function makeEntry(index) {
  return {
    key: `anime:${index}`,
    animeId: "anime",
    animeTitle: `Anime ${index}`,
    episode: index,
    episodeLabel: `Episode ${index}`,
    coverUrl: `https://img.test/${index}.jpg`,
    sourceId: 4,
    sourceName: "无尽",
    watchedAt: 1000 + index,
    position: 60,
    duration: 600,
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("watch history storage", () => {
  it("records entries newest-first and deduplicates by episode key", () => {
    recordWatchEntry(makeEntry(1));
    recordWatchEntry(makeEntry(2));
    let entries = readWatchHistory();
    expect(entries.map((entry) => entry.key)).toEqual(["anime:2", "anime:1"]);

    recordWatchEntry({ ...makeEntry(1), watchedAt: 9000, position: 200 });
    entries = readWatchHistory();
    expect(entries.map((entry) => entry.key)).toEqual(["anime:1", "anime:2"]);
    expect(entries[0].position).toBe(200);
    expect(entries[0].watchedAt).toBe(9000);
  });

  it("keeps only the newest 100 records", () => {
    for (let index = 1; index <= 105; index += 1) {
      recordWatchEntry(makeEntry(index), window.localStorage);
    }
    const entries = readWatchHistory();
    expect(entries).toHaveLength(MAX_WATCH_HISTORY_RECORDS);
    expect(entries).toHaveLength(100);
    expect(entries[0].key).toBe("anime:105");
    expect(entries[99].key).toBe("anime:6");
    expect(window.localStorage.getItem(WATCH_HISTORY_STORAGE_KEY)).not.toBeNull();
  });

  it("updates progress for existing records and moves them to the front", () => {
    recordWatchEntry(makeEntry(1));
    recordWatchEntry(makeEntry(2));
    const before = Date.now();
    let entries = updateWatchHistoryProgress("anime:1", {
      position: 321,
      duration: 1440,
    });
    expect(entries.map((entry) => entry.key)).toEqual(["anime:1", "anime:2"]);
    expect(entries[0].position).toBe(321);
    expect(entries[0].duration).toBe(1440);
    expect(entries[0].watchedAt).toBeGreaterThanOrEqual(before);

    entries = updateWatchHistoryProgress("missing", { position: 10 });
    expect(entries).toHaveLength(2);
  });

  it("clears history", () => {
    recordWatchEntry(makeEntry(1));
    expect(readWatchHistory()).toHaveLength(1);
    clearWatchHistory();
    expect(readWatchHistory()).toEqual([]);
    expect(window.localStorage.getItem(WATCH_HISTORY_STORAGE_KEY)).toBeNull();
  });

  it("tolerates corrupt, malformed, and blocked storage", () => {
    window.localStorage.setItem(WATCH_HISTORY_STORAGE_KEY, "{oops");
    expect(readWatchHistory()).toEqual([]);

    window.localStorage.setItem(
      WATCH_HISTORY_STORAGE_KEY,
      JSON.stringify([
        makeEntry(1),
        { key: "missing-title", animeId: "x", animeTitle: "" },
        null,
        { ...makeEntry(2), position: "bad", watchedAt: "bad" },
      ]),
    );
    const entries = readWatchHistory();
    expect(entries.map((entry) => entry.key)).toEqual(["anime:1", "anime:2"]);
    expect(entries[1].position).toBe(0);
    expect(entries[1].watchedAt).toBe(0);

    const blocked = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
      removeItem() {
        throw new Error("blocked");
      },
    };
    expect(readWatchHistory(blocked)).toEqual([]);
    expect(() => recordWatchEntry(makeEntry(1), blocked)).not.toThrow();
    expect(() =>
      updateWatchHistoryProgress("anime:1", { position: 5 }, blocked),
    ).not.toThrow();
    expect(() => clearWatchHistory(blocked)).not.toThrow();
  });
});
