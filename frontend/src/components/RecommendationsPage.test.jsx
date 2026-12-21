import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecommendationsPage from "./RecommendationsPage.jsx";

const PAYLOAD = {
  items: [
    {
      title: "紫罗兰永恒花园",
      detail_url: "http://www.agedm.io/detail/20180027",
      episode: "第13集(完结)",
      cover_url: "https://img.test/violet.jpg",
      recommend_page: 1,
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:19:28+00:00",
    },
    {
      title: "剑姬神圣谭",
      detail_url: "http://www.agedm.io/detail/20170037",
      episode: "[TV 01-12]",
      cover_url: "https://img.test/sword.jpg",
      recommend_page: 1,
      source_domain: "https://www.agedm.io",
      scraped_at: "2026-12-21T14:19:28+00:00",
    },
  ],
  meta: {
    count: 2,
    page_count: 1,
    pages: [{ page: 1, count: 2 }],
    source_domain: "https://www.agedm.io",
    source_url: "https://www.agedm.io/recommend",
    scraped_at: "2026-12-21T14:19:28+00:00",
  },
};

function jsonResponse(payload, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => payload };
}

function renderPage(overrides = {}) {
  return render(
    <RecommendationsPage
      onGoHome={vi.fn()}
      onOpenAnime={vi.fn()}
      starredIds={new Set()}
      pendingStars={new Set()}
      onToggleStar={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RecommendationsPage", () => {
  it("loads daily picks and filters them by title", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(PAYLOAD));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { container } = renderPage();

    expect(
      await screen.findByRole("heading", { name: "Daily picks", level: 2 }),
    ).toBeInTheDocument();
    expect(document.title).toBe("Daily recommendations — Anime Watcher");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/recommendations",
      expect.objectContaining({ headers: { Accept: "application/json" } }),
    );
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      2,
    );
    expect(container.querySelector(".recommend-summary")).toHaveTextContent(
      "2 picks from 1 source page",
    );

    await user.type(
      screen.getByRole("searchbox", { name: "Filter recommendations" }),
      "紫罗兰",
    );
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      1,
    );
    expect(container.querySelector(".recommend-summary")).toHaveTextContent(
      "1 pick matching “紫罗兰”",
    );

    await user.type(
      screen.getByRole("searchbox", { name: "Filter recommendations" }),
      "不存在",
    );
    expect(
      screen.getByRole("heading", { name: /No picks match/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all picks" }));
    expect(container.querySelectorAll(".recommend-grid .anime-card")).toHaveLength(
      2,
    );
  });

  it("explains a missing export and recovers when retried", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(
          {
            error:
              "No recommendation export was found. Run `scrapy crawl recommendations` first.",
          },
          { ok: false, status: 503 },
        );
      }
      return jsonResponse(PAYLOAD);
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No recommendation export was found",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Daily picks", level: 2 }),
    ).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});
