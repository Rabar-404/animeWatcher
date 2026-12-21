import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HistoryPage from "./HistoryPage.jsx";
import {
  WATCH_HISTORY_STORAGE_KEY,
  recordWatchEntry,
} from "../lib/watchHistory.js";

function makeEntry(overrides = {}) {
  return {
    key: "20260336:11",
    animeId: "20260336",
    animeTitle: "龙珠超 比鲁斯",
    episode: 11,
    episodeLabel: "第11集",
    coverUrl: "https://img.test/1.jpg",
    sourceId: 4,
    sourceName: "无尽",
    sourceBadge: "",
    watchedAt: 1797860000000,
    position: 321,
    duration: 1440,
    ...overrides,
  };
}

function renderPage(overrides = {}) {
  return render(
    <HistoryPage onGoHome={vi.fn()} onNavigate={vi.fn()} {...overrides} />,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("HistoryPage", () => {
  it("shows an empty state with the 100-record limit", async () => {
    const user = userEvent.setup();
    const onGoHome = vi.fn();
    renderPage({ onGoHome });
    expect(
      screen.getByRole("heading", { name: "Recently watched", level: 2 }),
    ).toBeInTheDocument();
    expect(screen.getByText("0", { selector: ".hero-stats dd" })).toBeInTheDocument();
    expect(screen.getByText("100", { selector: ".hero-stats dd" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "No watch history yet." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Only the latest 100 records/)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Browse weekly anime" }));
    expect(onGoHome).toHaveBeenCalledTimes(1);
  });

  it("lists recent watches newest-first with progress and continue targets", async () => {
    recordWatchEntry(makeEntry());
    recordWatchEntry(
      makeEntry({
        key: "20170037:3",
        animeId: "20170037",
        animeTitle: "剑姬神圣谭",
        episode: 3,
        episodeLabel: "第03集",
        sourceId: 1,
        sourceName: "西瓜",
        sourceBadge: "VIP",
        watchedAt: 1797861000000,
        position: 600,
        duration: 600,
      }),
    );
    recordWatchEntry(
      makeEntry({
        key: "20260305:12",
        animeId: "20260305",
        animeTitle: "杀手旅店 第2期",
        episode: 12,
        episodeLabel: "第12集",
        sourceId: null,
        sourceName: "Downloaded",
        downloadJobId: "job-dragon-12",
        watchedAt: 1797862000000,
        position: 0,
        duration: 0,
      }),
    );
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = renderPage({ onNavigate });

    const items = container.querySelectorAll(".history-item");
    expect(items).toHaveLength(3);
    expect(container.querySelector(".history-item__title")).toHaveTextContent(
      "杀手旅店 第2期",
    );
    expect(
      screen.getByRole("progressbar", {
        name: "龙珠超 比鲁斯 watch progress",
      }),
    ).toHaveAttribute("aria-valuenow", "22");
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByText(/5:21 \/ 24:00 · 22%/)).toBeInTheDocument();
    expect(screen.getByText("VIP · 西瓜")).toBeInTheDocument();
    expect(screen.getByText("Downloaded")).toBeInTheDocument();

    await user.click(
      screen.getByRole("link", {
        name: "Continue watching 龙珠超 比鲁斯 — 第11集",
      }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith(
      "/anime/20260336?episode=11&source=4",
    );

    await user.click(
      screen.getByRole("link", {
        name: "Continue watching 杀手旅店 第2期 — 第12集",
      }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith(
      "/downloads?anime=20260305&episode=job-dragon-12",
    );

    const firstItem = items[0];
    await user.click(within(firstItem).getByRole("link", { name: "Continue" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "/downloads?anime=20260305&episode=job-dragon-12",
    );
  });

  it("clears all watch history", async () => {
    recordWatchEntry(makeEntry());
    const user = userEvent.setup();
    const { container } = renderPage();
    expect(container.querySelectorAll(".history-item")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Clear history" }));
    expect(container.querySelectorAll(".history-item")).toHaveLength(0);
    expect(window.localStorage.getItem(WATCH_HISTORY_STORAGE_KEY)).toBeNull();
    expect(
      screen.getByRole("heading", { name: "No watch history yet." }),
    ).toBeInTheDocument();
  });
});
