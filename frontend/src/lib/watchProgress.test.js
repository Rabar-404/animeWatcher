import { beforeEach, describe, expect, it } from "vitest";
import {
  MIN_RESUME_SECONDS,
  WATCH_PROGRESS_STORAGE_KEY,
  clearEpisodeProgress,
  episodeProgressKey,
  getEpisodeProgress,
  getResumePosition,
  isEpisodeFinished,
  readWatchProgress,
  saveEpisodeProgress,
} from "./watchProgress.js";

beforeEach(() => {
  window.localStorage.clear();
});

describe("watch progress storage", () => {
  it("builds stable per-episode keys", () => {
    expect(episodeProgressKey("20260336", 11)).toBe("20260336:11");
    expect(episodeProgressKey(20260336, "11")).toBe("20260336:11");
    expect(episodeProgressKey("20260336", null)).toBe("");
    expect(episodeProgressKey("", 11)).toBe("");
  });

  it("saves, reads, updates, and clears an episode position", () => {
    const key = episodeProgressKey("20260336", 11);
    expect(getEpisodeProgress(key)).toBeNull();

    saveEpisodeProgress(key, { position: 42.5, duration: 1440 });
    let entry = getEpisodeProgress(key);
    expect(entry.position).toBe(42.5);
    expect(entry.duration).toBe(1440);
    expect(entry.updatedAt).toEqual(expect.any(Number));

    saveEpisodeProgress(key, { position: 90, duration: 1440 });
    expect(getEpisodeProgress(key).position).toBe(90);

    saveEpisodeProgress(episodeProgressKey("20260336", 12), {
      position: 300,
      duration: 1440,
    });
    clearEpisodeProgress(key);
    expect(getEpisodeProgress(key)).toBeNull();
    expect(getEpisodeProgress("20260336:12").position).toBe(300);

    clearEpisodeProgress("20260336:12");
    expect(window.localStorage.getItem(WATCH_PROGRESS_STORAGE_KEY)).toBeNull();
  });

  it("ignores corrupt, malformed, and unavailable storage", () => {
    window.localStorage.setItem(WATCH_PROGRESS_STORAGE_KEY, "not json");
    expect(readWatchProgress()).toEqual({});

    window.localStorage.setItem(
      WATCH_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        good: { position: 30, duration: 60 },
        negative: { position: -1, duration: 60 },
        nan: { position: "nope", duration: 60 },
        list: [1, 2, 3],
      }),
    );
    expect(Object.keys(readWatchProgress())).toEqual(["good"]);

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
    expect(readWatchProgress(blocked)).toEqual({});
    expect(() =>
      saveEpisodeProgress("key", { position: 10, duration: 100 }, blocked),
    ).not.toThrow();
    expect(() => clearEpisodeProgress("key", blocked)).not.toThrow();
  });
});

describe("resume position", () => {
  it("resumes meaningful positions and ignores tiny ones", () => {
    expect(
      getResumePosition({ position: 42, duration: 1440 }, 1440),
    ).toBe(42);
    expect(
      getResumePosition(
        { position: MIN_RESUME_SECONDS - 0.01, duration: 1440 },
        1440,
      ),
    ).toBe(0);
    expect(getResumePosition(null, 1440)).toBe(0);
    expect(getResumePosition({ position: 42, duration: 1440 }, 0)).toBe(42);
  });

  it("clamps the old position to a shorter copy of the episode", () => {
    expect(getResumePosition({ position: 500, duration: 1440 }, 600)).toBe(500);
    expect(getResumePosition({ position: 500, duration: 1440 }, 300)).toBe(0);
  });

  it("treats the end of an episode as finished", () => {
    expect(isEpisodeFinished(1440, 1440)).toBe(true);
    expect(isEpisodeFinished(1420, 1440)).toBe(true);
    expect(isEpisodeFinished(1000, 1440)).toBe(false);
    expect(
      getResumePosition({ position: 1420, duration: 1440 }, 1440),
    ).toBe(0);
    expect(isEpisodeFinished(0, 0)).toBe(false);
  });
});
